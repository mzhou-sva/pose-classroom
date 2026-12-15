(function (global) {
  const SETTLE_MS = 500;
  const LEAVE_MS = 1500;
  const MAP_TTL_MS = 8000;
  const FADE_MS = 30000;
  const ZONE_MARGIN = 0.06;
  const OFF_MARGIN = 0.25;
  const AIM_ENTER = (22 * Math.PI) / 180;
  const AIM_EXIT = (35 * Math.PI) / 180;
  const AIM_HOLD_MS = 600;
  const PASS_ENTER = (130 * Math.PI) / 180;
  const PASS_HOLD_MS = 800;
  const ANGLE_SMOOTHING = 0.35;
  const DEFAULT_ASPECT = 16 / 9;
  const DEFAULT_ANGLE = Math.PI / 2;
  const FOCUS_RECEIVES_REQUESTS = false;

  const ZONES = {
    focus: { name: 'Focus', status: 'In Focus', color: '#7c8cff' },
    interact: { name: 'Interact', status: 'In Interact', color: '#3ecf8e' },
    feedback: { name: 'Feedback', status: 'In Feedback', color: '#ffb547' },
  };
  const ZONE_ORDER = ['focus', 'interact', 'feedback'];
  const ABSENT_STATUS = 'Not on desk';
  const TALK_STATUS = 'Discussing';

  const PEOPLE = [
    { id: 'a', code: 'phone', name: 'A', color: '#4aa8ff' },
    { id: 'b', code: 'object-a', name: 'B', color: '#ff6fb5' },
    { id: 'c', code: 'object-b', name: 'C', color: '#c58b4e' },
  ];
  const CORNERS = { tl: [0, 0], tr: [1, 0], bl: [0, 1], br: [1, 1] };
  const CORNER_ORDER = ['tl', 'tr', 'bl', 'br'];

  const cornerCode = (paper, corner) => `corner-${paper}-${corner}`;

  function parseCode(data) {
    const code = String(data).trim().toLowerCase();
    const person = PEOPLE.find((p) => p.code === code);
    if (person) return { kind: 'person', id: person.id };
    const match = /^corner-([abc])-(tl|tr|bl|br)$/.exec(code);
    if (match) return { kind: 'corner', paper: match[1], corner: match[2] };
    const shortCorner = /^([abc])([1-4])$/.exec(code);
    if (shortCorner) return { kind: 'corner', paper: shortCorner[1], corner: CORNER_ORDER[Number(shortCorner[2]) - 1] };
    const shortPerson = /^d([abc])$/.exec(code);
    return shortPerson ? { kind: 'person', id: shortPerson[1] } : null;
  }

  const shortCode = {
    person: (id) => `D${id.toUpperCase()}`,
    corner: (paper, corner) => `${paper.toUpperCase()}${CORNER_ORDER.indexOf(corner) + 1}`,
  };

  function det3(m) {
    return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
      - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
      + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  }

  function solve3(m, r) {
    const d = det3(m);
    if (Math.abs(d) < 1e-9) return null;
    return [0, 1, 2].map((col) => det3(m.map((row, i) => row.map((value, j) => (j === col ? r[i] : value)))) / d);
  }

  function fitPaper(points) {
    if (points.length < 3) return null;
    const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const rx = [0, 0, 0];
    const ry = [0, 0, 0];
    for (const { u, v, x, y } of points) {
      const row = [u, v, 1];
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) m[i][j] += row[i] * row[j];
        rx[i] += row[i] * x;
        ry[i] += row[i] * y;
      }
    }
    const fx = solve3(m, rx);
    const fy = solve3(m, ry);
    if (!fx || !fy) return null;
    const [a, b, c] = fx;
    const [d, e, f] = fy;
    const det = a * e - b * d;
    if (Math.abs(det) < 1e-9) return null;
    return (x, y) => ({ u: (e * (x - c) - b * (y - f)) / det, v: (a * (y - f) - d * (x - c)) / det });
  }

  function defaultMap(index) {
    const width = 100 / PEOPLE.length;
    const x0 = index * width + 4;
    const x1 = (index + 1) * width - 4;
    return (x, y) => ({ u: (x - x0) / (x1 - x0), v: (y - 12) / 76 });
  }

  function zoneAtV(v, current) {
    const n = ZONE_ORDER.length;
    const raw = Math.min(n - 1, Math.max(0, Math.floor(v * n)));
    if (!current || ZONE_ORDER[raw] === current) return ZONE_ORDER[raw];
    const index = ZONE_ORDER.indexOf(current);
    return v >= index / n - ZONE_MARGIN && v < (index + 1) / n + ZONE_MARGIN ? current : ZONE_ORDER[raw];
  }

  function simPosition(index, zone) {
    const width = 100 / PEOPLE.length;
    const v = (ZONE_ORDER.indexOf(zone) + 0.5) / ZONE_ORDER.length;
    return { x: (index + 0.5) * width, y: 12 + v * 76, u: 0.5, v };
  }

  function angleGap(a, b) {
    return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  }

  function joinNames(names) {
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  }

  class DeskBoard {
    constructor(people = PEOPLE) {
      this.people = people.map((p) => ({ ...p }));
      this.aspect = DEFAULT_ASPECT;
      this.poseMode = false;
      this.links = new Map();
      this.papers = new Map(this.people.map((p) => [p.id, { map: null, fitAt: -Infinity, seen: 0 }]));
      this.state = new Map(this.people.map((p) => [p.id, {
        zone: null,
        candidate: null,
        candidateSince: 0,
        lastSeen: -Infinity,
        rawZone: null,
        x: null,
        y: null,
        u: null,
        v: null,
        since: 0,
        angle: DEFAULT_ANGLE,
        vx: 0,
        vy: 1,
        axisMode: false,
        sim: false,
        simAim: null,
        aimCand: null,
        aimSince: 0,
        aim: null,
        blockAim: null,
        awaySince: null,
        request: null,
      }]));
    }

    person(id) {
      return this.people.find((p) => p.id === id);
    }

    nameOf(id) {
      return this.person(id).name;
    }

    indexOf(id) {
      return this.people.findIndex((p) => p.id === id);
    }

    inZone(zone) {
      return this.people.filter((p) => this.state.get(p.id).zone === zone).map((p) => p.id);
    }

    usePose() {
      this.useCamera();
      this.poseMode = true;
    }

    mapFor(id, now) {
      if (this.poseMode) return (x, y) => ({ u: 0.5, v: (y - 12) / 76 });
      const paper = this.papers.get(id);
      return paper.map && now - paper.fitAt < MAP_TTL_MS ? paper.map : defaultMap(this.indexOf(id));
    }

    updatePapers(now, corners) {
      const grouped = new Map();
      for (const { paper, corner, x, y } of corners) {
        if (!this.papers.has(paper) || !CORNERS[corner]) continue;
        if (!grouped.has(paper)) grouped.set(paper, new Map());
        grouped.get(paper).set(corner, { u: CORNERS[corner][0], v: CORNERS[corner][1], x, y });
      }
      for (const [id, paper] of this.papers) {
        const found = grouped.get(id);
        paper.seen = found ? found.size : 0;
        const fit = found ? fitPaper([...found.values()]) : null;
        if (fit) {
          paper.map = fit;
          paper.fitAt = now;
        }
      }
    }

    observe(now, { dolls = [], corners = [] } = {}) {
      const events = [];
      this.updatePapers(now, corners);
      const seen = new Set();
      for (const { id, x, y, angle, axis } of dolls) {
        const s = this.state.get(id);
        if (!s || seen.has(id)) continue;
        const { u, v } = this.mapFor(id, now)(x, y);
        if (u < -OFF_MARGIN || u > 1 + OFF_MARGIN || v < -OFF_MARGIN || v > 1 + OFF_MARGIN) continue;
        seen.add(id);
        s.lastSeen = now;
        s.sim = false;
        Object.assign(s, { x, y, u, v });
        if (Number.isFinite(angle)) {
          const a = axis ? angle * 2 : angle;
          if (s.axisMode !== !!axis) {
            s.axisMode = !!axis;
            s.vx = Math.cos(a);
            s.vy = Math.sin(a);
          }
          s.vx = (1 - ANGLE_SMOOTHING) * s.vx + ANGLE_SMOOTHING * Math.cos(a);
          s.vy = (1 - ANGLE_SMOOTHING) * s.vy + ANGLE_SMOOTHING * Math.sin(a);
          s.angle = Math.atan2(s.vy, s.vx) / (axis ? 2 : 1);
        }
        s.rawZone = zoneAtV(v, s.rawZone || s.zone);
        if (s.rawZone === s.zone) {
          s.candidate = null;
        } else if (s.candidate !== s.rawZone) {
          s.candidate = s.rawZone;
          s.candidateSince = now;
        }
        if (s.candidate && now - s.candidateSince >= SETTLE_MS) events.push(...this.commit(id, s.candidate, now));
      }
      for (const [id, s] of this.state) {
        if (seen.has(id) || s.sim || now - s.lastSeen < LEAVE_MS) continue;
        s.candidate = null;
        s.rawZone = null;
        if (s.zone !== null) events.push(...this.commit(id, null, now));
      }
      this.updateAims(now);
      events.push(...this.updateRequests(now));
      return events;
    }

    place(id, zone, now) {
      const s = this.state.get(id);
      s.candidate = null;
      s.rawZone = zone;
      if (zone) Object.assign(s, simPosition(this.indexOf(id), zone));
      else Object.assign(s, { x: null, y: null, u: null, v: null });
      s.lastSeen = zone ? Infinity : -Infinity;
      s.sim = !!zone;
      s.simAim = null;
      s.angle = DEFAULT_ANGLE;
      s.vx = 0;
      s.vy = 1;
      const events = s.zone === zone ? [] : this.commit(id, zone, now);
      this.updateAims(now);
      return [...events, ...this.updateRequests(now)];
    }

    face(id, key, now) {
      const s = this.state.get(id);
      s.simAim = key === 'away' || (key && this.targetPos(key)) ? key : null;
      if (s.simAim && s.simAim !== 'away') s.angle = this.angleToward(s, this.targetPos(s.simAim));
      this.updateAims(now);
      return this.updateRequests(now);
    }

    useCamera() {
      for (const s of this.state.values()) {
        if (!s.sim) continue;
        Object.assign(s, { sim: false, simAim: null, lastSeen: -Infinity, x: null, y: null, u: null, v: null, zone: null, aim: null, aimCand: null, awaySince: null, request: null });
      }
      this.links.clear();
    }

    targetPos(key) {
      const [kind, id] = key.split(':');
      const s = kind === 'p' ? this.state.get(id) : null;
      return s && s.zone && s.x !== null ? { x: s.x, y: s.y } : null;
    }

    angleToward(from, to) {
      if (this.poseMode) return to.x >= from.x ? 0 : Math.PI;
      return Math.atan2(to.y - from.y, (to.x - from.x) * this.aspect);
    }

    openRequesters() {
      return this.inZone('feedback').filter((id) => {
        const r = this.state.get(id).request;
        return r && r.state === 'open';
      });
    }

    canReceive(id) {
      const zone = this.state.get(id).zone;
      return zone === 'interact' || (FOCUS_RECEIVES_REQUESTS && zone === 'focus');
    }

    aimCandidates(id) {
      if (this.busy(id)) return [];
      const s = this.state.get(id);
      if (this.canReceive(id)) {
        return this.openRequesters().filter((r) => r !== id && !this.state.get(r).request.passed.has(id)).map((r) => `p:${r}`);
      }
      if (s.zone === 'feedback' && s.request && s.request.state === 'open') return this.offersTo(id).map((h) => `p:${h}`);
      return [];
    }

    offersTo(asker) {
      return this.inZone('interact').filter((h) => {
        const hs = this.state.get(h);
        return hs.aim === `p:${asker}` && !this.busy(h);
      });
    }

    updateAims(now) {
      const order = [...this.people].sort((a, b) => (this.state.get(a.id).zone === 'feedback') - (this.state.get(b.id).zone === 'feedback'));
      for (const p of order) {
        const s = this.state.get(p.id);
        if (!s.zone || s.x === null) {
          s.aim = null;
          s.aimCand = null;
          continue;
        }
        const keys = this.aimCandidates(p.id);
        if (s.sim) {
          s.aim = s.simAim && keys.includes(s.simAim) ? s.simAim : null;
          s.aimCand = s.aim;
        } else {
          const gaps = keys.map((key) => {
            const to = this.angleToward(s, this.targetPos(key));
            const gap = angleGap(s.angle, to);
            return { key, gap: s.axisMode ? Math.min(gap, angleGap(s.angle + Math.PI, to)) : gap };
          });
          const keep = gaps.find((g) => g.key === s.aimCand && g.gap < AIM_EXIT);
          const best = gaps.reduce((a, b) => (!a || b.gap < a.gap ? b : a), null);
          const cand = best && best.gap < AIM_ENTER ? best.key : keep ? keep.key : null;
          if (cand !== s.aimCand) {
            s.aimCand = cand;
            s.aimSince = now;
          }
          if (cand !== s.aim && now - s.aimSince >= AIM_HOLD_MS) s.aim = cand;
        }
        if (s.blockAim && s.aim !== s.blockAim) s.blockAim = null;
      }
    }

    busy(id) {
      for (const [asker, link] of this.links) if (asker === id || link.helper === id) return true;
      return false;
    }

    event(kind, id, text, now, extra = {}) {
      return { kind, id, from: null, to: null, text, at: now, ...extra };
    }

    updateRequests(now) {
      const events = [];
      for (const id of this.inZone('feedback')) {
        const s = this.state.get(id);
        if (s.request && s.request.state === 'open' && now - s.request.since >= FADE_MS) {
          s.request.state = 'faded';
          events.push(this.event('fade', id, `${this.nameOf(id)}'s ripple faded. Nobody is free right now.`, now));
        }
      }
      events.push(...this.updatePasses(now));
      for (const asker of this.inZone('feedback')) {
        const a = this.state.get(asker);
        if (!a.request || a.request.state !== 'open') {
          continue;
        }
        const offers = this.offersTo(asker);
        for (const helper of offers) {
          if (a.request.offered.has(helper)) continue;
          a.request.offered.add(helper);
          events.push(this.event('interest', asker, `${this.nameOf(helper)} is open to help ${this.nameOf(asker)}. ${this.nameOf(asker)}, turn toward ${this.nameOf(helper)} to accept.`, now, { with: helper }));
        }
        for (const helper of [...a.request.offered]) if (!offers.includes(helper)) a.request.offered.delete(helper);
        const match = offers.find((helper) => a.aim === `p:${helper}` && !this.state.get(helper).blockAim);
        if (match && !this.busy(asker)) {
          a.request.state = 'talk';
          this.links.set(asker, { helper: match, since: now });
          events.push(this.event('talk', asker, `${this.nameOf(match)} and ${this.nameOf(asker)} both said yes. ${this.nameOf(asker)} can go talk to ${this.nameOf(match)}.`, now, { with: match }));
        }
      }
      return events;
    }

    updatePasses(now) {
      const events = [];
      const reqs = this.openRequesters();
      for (const helper of this.inZone('interact')) {
        const h = this.state.get(helper);
        const targets = reqs.filter((r) => r !== helper && !this.state.get(r).request.passed.has(helper));
        let away = false;
        if (targets.length && !this.busy(helper) && h.x !== null) {
          away = h.sim
            ? h.simAim === 'away'
            : !h.axisMode && targets.every((r) => this.targetPos(`p:${r}`) && angleGap(h.angle, this.angleToward(h, this.targetPos(`p:${r}`))) > PASS_ENTER);
        }
        if (!away) {
          h.awaySince = null;
          continue;
        }
        if (h.awaySince === null) h.awaySince = now;
        if (!h.sim && now - h.awaySince < PASS_HOLD_MS) continue;
        for (const r of targets) {
          const request = this.state.get(r).request;
          request.passed.add(helper);
          request.offered.delete(helper);
        }
        h.aim = null;
        h.aimCand = null;
        events.push(this.event('pass', targets[0], 'One helper is busy right now.', now, { quiet: true }));
      }
      return events;
    }

    close(asker, now) {
      const link = this.links.get(asker);
      if (!link) return [];
      this.links.delete(asker);
      const a = this.state.get(asker);
      const h = this.state.get(link.helper);
      if (a.request) a.request.state = 'done';
      h.blockAim = `p:${asker}`;
      return [this.event('close', asker, `${this.nameOf(asker)} and ${this.nameOf(link.helper)} finished. Back to their own status.`, now, { with: link.helper })];
    }

    commit(id, zone, now) {
      const s = this.state.get(id);
      const from = s.zone;
      const name = this.nameOf(id);
      const events = [];
      for (const [asker, link] of [...this.links]) {
        if (asker === id || link.helper === id) {
          const partner = asker === id ? link.helper : asker;
          this.links.delete(asker);
          const a = this.state.get(asker);
          if (a.request) a.request.state = 'done';
          events.push(this.event('close', asker, `${this.nameOf(asker)} and ${this.nameOf(link.helper)} finished. Back to their own status.`, now, { with: partner }));
        }
      }
      s.zone = zone;
      s.candidate = null;
      s.since = now;
      s.request = zone === 'feedback' ? { state: 'open', since: now, passed: new Set(), offered: new Set() } : null;
      s.awaySince = null;
      for (const other of this.state.values()) if (other.request) other.request.passed.delete(id);
      s.aim = null;
      s.aimCand = null;
      s.blockAim = null;
      const move = (text, kind = 'move', extra = {}) => this.event(kind, id, text, now, { from, to: zone, ...extra });
      const others = (z) => this.inZone(z).filter((o) => o !== id);

      if (zone === 'focus') {
        events.push(move(`${name} is in Focus.`));
      } else if (zone === 'interact') {
        const asking = this.openRequesters().filter((o) => o !== id);
        events.push(asking.length
          ? move(`${name} is in Interact. ${joinNames(asking.map((o) => this.nameOf(o)))} ${asking.length > 1 ? 'need' : 'needs'} feedback.`, 'offer', { with: asking[0] })
          : move(`${name} is in Interact.`));
      } else if (zone === 'feedback') {
        const open = others('interact');
        events.push(open.length
          ? move(`${name} needs feedback. ${joinNames(open.map((o) => this.nameOf(o)))} ${open.length > 1 ? 'are' : 'is'} open to interact.`, 'ask', { with: open[0] })
          : move(`${name} needs feedback. Nobody is open yet; the ripple stays for a while.`, 'ask'));
      } else {
        events.push(move(`${name}'s doll left the desk.`, 'leave'));
      }
      return events;
    }

    hintFor(id) {
      const s = this.state.get(id);
      const link = this.linkOf(id);
      if (link) {
        return link.role === 'asker'
          ? `${this.nameOf(id)} can go talk to ${this.nameOf(link.id)}`
          : `${this.nameOf(link.id)} can come and talk`;
      }
      if (s.zone === 'feedback' && s.request) {
        if (s.request.state === 'open') {
          const offers = this.offersTo(id);
          if (offers.length) return `${joinNames(offers.map((o) => this.nameOf(o)))} ${offers.length > 1 ? 'are' : 'is'} open to help. Turn toward ${offers.length > 1 ? 'one of them' : this.nameOf(offers[0])} to accept.`;
          return this.resting(id) ? 'Nobody is free right now' : 'Waiting for someone free…';
        }
        if (s.request.state === 'faded') return 'Nobody is free right now';
        return 'Request closed';
      }
      if (s.zone === 'interact') {
        const mine = this.openRequesters().filter((o) => o !== id);
        if (mine.length && mine.every((o) => this.state.get(o).request.passed.has(id))) return 'Passed. Nobody is told.';
        if (s.aim && s.aim.startsWith('p:')) return `Waiting for ${this.nameOf(s.aim.slice(2))} to say yes`;
        const asking = this.openRequesters().filter((o) => o !== id);
        return asking.length ? `${joinNames(asking.map((o) => this.nameOf(o)))} could use feedback. Turn toward ${asking.length > 1 ? 'them' : this.nameOf(asking[0])} to help.` : 'Ready to help';
      }
      if (s.zone === 'focus') return 'Please do not disturb';
      return '';
    }

    resting(asker) {
      const request = this.state.get(asker).request;
      const helpers = this.inZone('interact').filter((h) => h !== asker && !this.busy(h));
      return !!request && request.state === 'open' && helpers.length > 0 && helpers.every((h) => request.passed.has(h));
    }

    questions() {
      return this.openRequesters()
        .filter((asker) => !this.busy(asker))
        .map((asker) => ({
          asker,
          helpers: this.inZone('interact').filter((h) => h !== asker && !this.busy(h) && !this.state.get(asker).request.passed.has(h)),
          offers: this.offersTo(asker),
        }))
        .filter((q) => q.helpers.length);
    }

    linkOf(id) {
      for (const [asker, link] of this.links) {
        if (asker === id) return { id: link.helper, role: 'asker' };
        if (link.helper === id) return { id: asker, role: 'helper' };
      }
      return null;
    }

    snapshot() {
      const people = this.people.map((p) => {
        const s = this.state.get(p.id);
        const link = this.linkOf(p.id);
        const target = s.aim && this.targetPos(s.aim);
        return {
          ...p,
          zone: s.zone,
          pending: s.candidate,
          status: link ? TALK_STATUS : s.zone ? ZONES[s.zone].status : ABSENT_STATUS,
          hint: this.hintFor(p.id),
          request: s.request ? s.request.state : null,
          requestAge: s.request ? s.request.since : null,
          resting: s.request ? this.resting(p.id) : false,
          link: link ? { with: this.nameOf(link.id), withId: link.id, role: link.role } : null,
          aim: s.aim,
          angle: s.sim && target ? this.angleToward(s, target) : s.angle,
          axis: s.axisMode,
          x: s.x,
          y: s.y,
          u: s.u,
          v: s.v,
          since: s.since,
        };
      });
      return {
        people,
        links: [...this.links].map(([asker, l]) => ({ asker, helper: l.helper, since: l.since })),
        questions: this.questions(),
        focus: this.inZone('focus').map((o) => this.nameOf(o)),
        interact: this.inZone('interact').map((o) => this.nameOf(o)),
        feedback: this.inZone('feedback').map((o) => this.nameOf(o)),
        papers: this.people.map((p) => ({ id: p.id, corners: this.papers.get(p.id).seen })),
      };
    }
  }

  global.DeskSignals = {
    DeskBoard, PEOPLE, ZONES, ZONE_ORDER, CORNERS, ABSENT_STATUS, TALK_STATUS,
    SETTLE_MS, LEAVE_MS, AIM_HOLD_MS, FADE_MS, cornerCode, shortCode, parseCode, fitPaper, zoneAtV,
  };
})(typeof window !== 'undefined' ? window : globalThis);
