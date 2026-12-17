(function (global) {
  const LM = { nose: 0, lSh: 11, rSh: 12, lWr: 15, rWr: 16, lHip: 23, rHip: 24 };
  const VISIBLE = 0.5;
  const VISIBLE_HAND = 0.25;
  const VISIBLE_NOSE = 0.35;
  const DEFAULTS = { handRaise: 0.2, headDrop: 0.45, motion: 0.06, lean: 25, turn: 0.2 };
  const HOLD_MS = { feedback: 400, focus: 1200, open: 800 };
  const ZONE_OF = { feedback: 'feedback', focus: 'focus', open: 'interact' };
  const ZONE_Y = { focus: 12 + (76 * 1) / 6, interact: 12 + (76 * 3) / 6, feedback: 12 + (76 * 5) / 6 };
  const MOTION_WINDOW_MS = 1500;
  const TRACK_TTL_MS = 2500;
  const SMOOTH = 0.5;
  const SENSITIVITY = {
    normal: { hold: 1, hand: 1, motion: 1 },
    high: { hold: 0.6, hand: 0.75, motion: 1.5 },
    max: { hold: 0.35, hand: 0.5, motion: 2 },
  };
  const MATCH_DISTANCE = 0.25;
  const CALIBRATION_PHASES = [
    { key: 'down', text: 'Look down at your work' },
    { key: 'up', text: 'Sit up, head up' },
    { key: 'hand', text: 'Raise one hand' },
  ];
  const PHASE_MS = 5000;
  const SKIP_MS = 1000;

  const seen = (p, min = VISIBLE) => p && (p.visibility === undefined || p.visibility >= min);
  const median = (list) => {
    if (!list.length) return null;
    const sorted = [...list].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  function features(lm) {
    const ls = lm[LM.lSh];
    const rs = lm[LM.rSh];
    if (!seen(ls) || !seen(rs)) return null;
    const width = Math.hypot(ls.x - rs.x, ls.y - rs.y);
    if (width < 0.02) return null;
    const mid = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 };
    const nose = lm[LM.nose];
    const noseSeen = seen(nose, VISIBLE_NOSE);
    const hands = [[lm[LM.lWr], ls], [lm[LM.rWr], rs]].filter(([w]) => seen(w, VISIBLE_HAND)).map(([w, s]) => (s.y - w.y) / width);
    const hips = [lm[LM.lHip], lm[LM.rHip]];
    let lean = null;
    if (seen(hips[0]) && seen(hips[1])) {
      const hip = { x: (hips[0].x + hips[1].x) / 2, y: (hips[0].y + hips[1].y) / 2 };
      lean = (Math.abs(Math.atan2(mid.x - hip.x, hip.y - mid.y)) * 180) / Math.PI;
    }
    return {
      cx: mid.x,
      cy: mid.y,
      width,
      headDrop: noseSeen ? (mid.y - nose.y) / width : null,
      handRaise: hands.length ? Math.max(...hands) : null,
      turn: noseSeen ? (nose.x - mid.x) / width : null,
      lean,
      points: [nose, ls, rs].filter((p) => seen(p, p === nose ? VISIBLE_NOSE : VISIBLE)).map((p) => [p.x, p.y]),
    };
  }

  function rawState(f, th) {
    if (f.handRaise !== null && f.handRaise > th.handRaise) return 'feedback';
    if (f.headDrop === null) return null;
    const handsDown = f.handRaise === null || f.handRaise < 0;
    if (f.headDrop < th.headDrop && handsDown && f.motion < th.motion) return 'focus';
    if (f.headDrop >= th.headDrop && (f.lean === null || f.lean < th.lean) && (f.handRaise === null || f.handRaise <= th.handRaise)) return 'open';
    return null;
  }

  function facingAngle(f, th) {
    if (f.turn === null) return Math.PI / 2;
    if (f.turn > th.turn) return 0;
    if (f.turn < -th.turn) return Math.PI;
    return Math.PI / 2;
  }

  class PoseEngine {
    constructor(ids = ['a', 'b', 'c']) {
      this.ids = ids;
      this.tracks = new Map();
      this.thresholds = new Map(ids.map((id) => [id, { ...DEFAULTS }]));
      this.calibration = null;
      this.sensitivity = 'normal';
    }

    setSensitivity(level) {
      if (SENSITIVITY[level]) this.sensitivity = level;
    }

    effective(id) {
      const k = SENSITIVITY[this.sensitivity];
      const th = this.thresholds.get(id);
      return { ...th, handRaise: th.handRaise * k.hand, motion: th.motion * k.motion };
    }

    assign(poses) {
      const taken = new Set();
      const result = new Map();
      const live = [...this.tracks].filter(([, t]) => t.cx !== null);
      const pairs = [];
      for (const [id, track] of live) {
        poses.forEach((p, i) => pairs.push({ id, i, d: Math.abs(p.cx - track.cx) }));
      }
      pairs.sort((a, b) => a.d - b.d);
      const usedPose = new Set();
      for (const { id, i, d } of pairs) {
        if (d > MATCH_DISTANCE || taken.has(id) || usedPose.has(i)) continue;
        taken.add(id);
        usedPose.add(i);
        result.set(id, poses[i]);
      }
      const free = this.ids.filter((id) => !taken.has(id) && !(this.tracks.get(id) && this.tracks.get(id).cx !== null));
      const rest = poses.map((p, i) => ({ p, i })).filter(({ i }) => !usedPose.has(i)).sort((a, b) => a.p.cx - b.p.cx);
      for (const { p } of rest) {
        const id = free.shift();
        if (id) result.set(id, p);
      }
      return result;
    }

    update(now, rawPoses) {
      const poses = rawPoses.map((lm) => features(lm)).filter(Boolean);
      const matched = this.assign(poses);
      for (const [id, f] of matched) {
        let track = this.tracks.get(id);
        if (!track) {
          track = { cx: null, lastSeen: -Infinity, state: null, cand: null, since: 0, history: [], f: null };
          this.tracks.set(id, track);
        }
        track.cx = f.cx;
        track.lastSeen = now;
        track.history.push({ t: now, points: f.points });
        while (track.history.length && now - track.history[0].t > MOTION_WINDOW_MS) track.history.shift();
        this.smooth(track, f);
        f.motion = this.motionOf(track, f.width);
        track.f = f;
        this.classify(id, track, f, now);
        this.collect(id, f, now);
      }
      const out = [];
      for (const [id, track] of this.tracks) {
        if (now - track.lastSeen > TRACK_TTL_MS) {
          track.cx = null;
          track.state = null;
          track.cand = null;
          track.history = [];
          track.sm = null;
          continue;
        }
        if (!track.state) continue;
        const th = this.effective(id);
        out.push({ id, zone: ZONE_OF[track.state], x: track.cx * 100, y: ZONE_Y[ZONE_OF[track.state]], angle: facingAngle(track.f, th) });
      }
      return out;
    }

    smooth(track, f) {
      const prev = track.sm;
      const mix = (a, b) => (a === null || b === null || b === undefined ? a : b + (a - b) * SMOOTH);
      if (prev) {
        f.headDrop = mix(f.headDrop, prev.headDrop);
        f.handRaise = mix(f.handRaise, prev.handRaise);
        f.turn = mix(f.turn, prev.turn);
        f.lean = mix(f.lean, prev.lean);
      }
      track.sm = { headDrop: f.headDrop, handRaise: f.handRaise, turn: f.turn, lean: f.lean };
    }

    motionOf(track, width) {
      const frames = track.history.filter((h) => h.points.length === 3);
      if (frames.length < 4) return 1;
      let total = 0;
      for (let k = 0; k < 3; k++) {
        const xs = frames.map((h) => h.points[k][0]);
        const ys = frames.map((h) => h.points[k][1]);
        const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
        const mx = mean(xs);
        const my = mean(ys);
        total += Math.sqrt(mean(xs.map((x) => (x - mx) ** 2)) + mean(ys.map((y) => (y - my) ** 2)));
      }
      return total / 3 / width;
    }

    classify(id, track, f, now) {
      const raw = rawState(f, this.effective(id));
      if (!raw) {
        track.cand = null;
        return;
      }
      if (raw === track.state) {
        track.cand = null;
        return;
      }
      if (track.cand !== raw) {
        track.cand = raw;
        track.since = now;
      } else if (now - track.since >= HOLD_MS[raw] * SENSITIVITY[this.sensitivity].hold) {
        track.state = raw;
        track.cand = null;
      }
    }

    startCalibration(now) {
      this.calibration = { start: now, samples: new Map(this.ids.map((id) => [id, { down: [], up: [], hand: [] }])) };
    }

    calibrationStep(now) {
      if (!this.calibration) return null;
      const elapsed = now - this.calibration.start;
      const index = Math.floor(elapsed / PHASE_MS);
      if (index >= CALIBRATION_PHASES.length) return { done: true };
      return { done: false, phase: CALIBRATION_PHASES[index], left: Math.ceil((PHASE_MS - (elapsed % PHASE_MS)) / 1000) };
    }

    collect(id, f, now) {
      const step = this.calibrationStep(now);
      if (!step || step.done) return;
      const into = (now - this.calibration.start) % PHASE_MS;
      if (into < SKIP_MS) return;
      this.calibration.samples.get(id)[step.phase.key].push(f);
    }

    finishCalibration() {
      const report = [];
      if (!this.calibration) return report;
      for (const [id, s] of this.calibration.samples) {
        if (!s.down.length || !s.up.length || !s.hand.length) continue;
        const pick = (list, key) => median(list.map((f) => f[key]).filter((v) => v !== null));
        const th = { ...DEFAULTS };
        const down = pick(s.down, 'headDrop');
        const up = pick(s.up, 'headDrop');
        if (down !== null && up !== null && up - down > 0.1) th.headDrop = (down + up) / 2;
        const rest = pick(s.up, 'handRaise');
        const raised = pick(s.hand, 'handRaise');
        if (raised !== null && (rest === null || raised - rest > 0.2)) th.handRaise = Math.min(0.8, Math.max(0.1, ((rest === null ? -0.3 : rest) + raised) / 2));
        const still = pick(s.down, 'motion');
        if (still !== null) th.motion = Math.max(DEFAULTS.motion, still * 1.5);
        this.thresholds.set(id, th);
        report.push(id);
      }
      this.calibration = null;
      return report;
    }
  }

  global.PoseSignals = {
    PoseEngine, SENSITIVITY, features, rawState, facingAngle, DEFAULTS, HOLD_MS, ZONE_OF, ZONE_Y, CALIBRATION_PHASES, PHASE_MS, LM,
  };
})(typeof window !== 'undefined' ? window : globalThis);
