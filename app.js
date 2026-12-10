const { DeskBoard, ZONES, ZONE_ORDER } = DeskSignals;

const video = document.getElementById('webcam');
const overlay = document.getElementById('overlay');
const overlayCtx = overlay.getContext('2d');
const screenEl = document.getElementById('screen');
const boardCanvas = document.getElementById('board');
const ctx = boardCanvas.getContext('2d');
const closers = document.getElementById('closers');
const peopleList = document.getElementById('people');
const papersLine = document.getElementById('papers');
const logList = document.getElementById('log');
const sim = document.getElementById('sim');
const startScreen = document.getElementById('start');
const startMessage = document.getElementById('startMessage');

const board = new DeskBoard();
const scanner = new QRScanner();
const barcodes = new BarcodeScanner();
const LOG_LIMIT = 8;
const BANNER_MS = 7000;
const W = boardCanvas.width;
const H = boardCanvas.height;
const SEAT_Y = 290;
const FONT = '"Helvetica Neue","PingFang SC",Arial,sans-serif';
const GREEN = '#3ecf8e';
const ORANGE = '#ffb547';
let running = false;
let cameraOn = false;
let lastKey = '';
let banner = { text: '', kind: '', at: -Infinity };

const seatX = (index) => (W / board.people.length) * (index + 0.5);
const zoneColor = (zone, fallback = '#4b5563') => (zone ? ZONES[zone].color : fallback);

function setOverlaySize(width, height) {
  overlay.width = width;
  overlay.height = height;
  board.aspect = width / height;
}
setOverlaySize(1600, 900);

function renderPeople(snapshot) {
  peopleList.innerHTML = '';
  for (const p of snapshot.people) {
    const li = document.createElement('li');
    li.className = 'person';
    li.dataset.zone = p.zone || '';
    li.dataset.talk = p.link ? '1' : '0';
    li.innerHTML = `<div class="avatar" style="background:${p.color}">${p.name}</div><div><div class="status">${p.status}</div><div class="detail">${p.hint || (p.pending ? `Moving to ${ZONES[p.pending].name}…` : '')}</div></div>`;
    peopleList.appendChild(li);
  }
  papersLine.textContent = cameraOn
    ? `Sheet corners seen: ${snapshot.papers.map((q) => `${q.id.toUpperCase()} ${q.corners}/4`).join('  ')}. Barcodes: ${{ idle: 'off', loading: 'loading…', ready: 'on', failed: 'not available (QR codes still work)' }[barcodes.state]}`
    : '';
}

function renderClosers(snapshot) {
  closers.innerHTML = '';
  for (const link of snapshot.links) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `Close: ${board.nameOf(link.asker)} and ${board.nameOf(link.helper)}`;
    button.addEventListener('click', () => refresh(board.close(link.asker, performance.now())));
    closers.appendChild(button);
  }
}

function say(event) {
  banner = { text: event.text, kind: event.kind, at: performance.now() };
  const li = document.createElement('li');
  li.textContent = event.text;
  logList.prepend(li);
  while (logList.children.length > LOG_LIMIT) logList.lastChild.remove();
}

function refresh(events) {
  events.forEach(say);
  const snapshot = board.snapshot();
  renderPeople(snapshot);
  renderClosers(snapshot);
  renderSim(snapshot);
}

const SIM_ZONES = [['focus', 'Focus'], ['interact', 'Interact'], ['feedback', 'Feedback']];

function renderSim(snapshot) {
  sim.innerHTML = '';
  for (const p of snapshot.people) {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<b>${p.name}</b>`;
    for (const [zone, label] of SIM_ZONES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('aria-pressed', String(p.zone === zone));
      button.addEventListener('click', () => refresh(board.place(p.id, zone, performance.now())));
      row.appendChild(button);
    }
    const off = document.createElement('button');
    off.type = 'button';
    off.textContent = 'Off';
    off.setAttribute('aria-pressed', String(!p.zone));
    off.addEventListener('click', () => refresh(board.place(p.id, null, performance.now())));
    row.insertBefore(off, row.children[1]);
    const select = document.createElement('select');
    select.setAttribute('aria-label', `Who ${p.name} turns toward`);
    select.disabled = !board.aimCandidates(p.id).length;
    select.innerHTML = '<option value="">Turned toward: nobody</option>'
      + board.aimCandidates(p.id).map((key) => `<option value="${key}">Turned toward: ${board.nameOf(key.slice(2))}</option>`).join('');
    select.value = p.aim || '';
    select.addEventListener('change', () => refresh(board.face(p.id, select.value || null, performance.now())));
    row.appendChild(select);
    sim.appendChild(row);
  }
}

async function openCamera() {
  const steps = [[2560, 1440], [1920, 1080], [1280, 720], [640, 480]];
  for (const [width, height] of steps) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: 30 } },
        audio: false,
      });
    } catch (error) {
      if (['NotAllowedError', 'SecurityError', 'NotFoundError'].includes(error.name)) throw error;
    }
  }
  return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
}

function begin() {
  startScreen.classList.add('hidden');
  refresh([]);
  if (!running) {
    running = true;
    requestAnimationFrame(tick);
  }
}

document.getElementById('startButton').addEventListener('click', async () => {
  startMessage.textContent = 'Opening camera…';
  try {
    video.srcObject = await openCamera();
    cameraOn = true;
  } catch (error) {
    console.error('Unable to access webcam:', error);
    startMessage.textContent = 'Could not open the camera. Allow camera access (needs http://localhost or HTTPS), or try the demo without a camera.';
    return;
  }
  board.useCamera();
  document.body.classList.add('camera');
  begin();
});

document.getElementById('demoButton').addEventListener('click', begin);

video.addEventListener('loadedmetadata', () => {
  setOverlaySize(video.videoWidth, video.videoHeight);
  scanner.reset(video.videoWidth, video.videoHeight);
  barcodes.reset(video.videoWidth, video.videoHeight);
  barcodes.start();
});

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else screenEl.requestFullscreen();
}
boardCanvas.addEventListener('dblclick', toggleFullscreen);
document.addEventListener('keydown', (event) => {
  if (event.key === 'f' && !/^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName)) toggleFullscreen();
});

function drawBox(location, color) {
  const { topLeftCorner: a, topRightCorner: b, bottomRightCorner: c, bottomLeftCorner: d } = location;
  overlayCtx.strokeStyle = color;
  overlayCtx.lineWidth = Math.max(3, overlay.width * 0.003);
  overlayCtx.beginPath();
  overlayCtx.moveTo(a.x, a.y);
  [b, c, d].forEach((p) => overlayCtx.lineTo(p.x, p.y));
  overlayCtx.closePath();
  overlayCtx.stroke();
}

function drawPreviewTag(x, y, text, color) {
  const size = Math.max(14, overlay.width * 0.014);
  overlayCtx.font = `600 ${size}px ${FONT}`;
  const width = overlayCtx.measureText(text).width + size;
  overlayCtx.fillStyle = 'rgba(14,16,19,0.85)';
  overlayCtx.fillRect(x, y, width, size * 1.7);
  overlayCtx.fillStyle = color;
  overlayCtx.textBaseline = 'middle';
  overlayCtx.fillText(text, x + size / 2, y + size * 0.85);
}

function drawPreview(detected, snapshot) {
  overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
  const byId = new Map(snapshot.people.map((p) => [p.id, p]));
  for (const { parsed, location } of detected) {
    if (parsed.kind === 'corner') {
      drawBox(location, snapshot.papers.find((q) => q.id === parsed.paper).corners >= 3 ? '#e8ecf0' : '#8b949e');
      continue;
    }
    const p = byId.get(parsed.id);
    const color = zoneColor(p.zone, p.color);
    drawBox(location, color);
    drawPreviewTag(Math.min(location.topLeftCorner.x, location.bottomLeftCorner.x), Math.max(location.bottomLeftCorner.y, location.bottomRightCorner.y) + 6, `${p.name} · ${p.status}`, color);
  }
}

function wrap(text, maxWidth) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function rings(x, y, color, now, period, maxRadius, count = 4, startRadius = 60) {
  for (let k = 0; k < count; k++) {
    const phase = (now / period + k / count) % 1;
    ctx.globalAlpha = (1 - phase) * 0.55;
    ctx.strokeStyle = color;
    ctx.lineWidth = 4 * (1 - phase) + 1;
    ctx.beginPath();
    ctx.arc(x, y, startRadius + phase * (maxRadius - startRadius), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawSeat(p, index, now) {
  const x = seatX(index);
  const color = zoneColor(p.zone);
  if (p.link) {
    rings(x, SEAT_Y, GREEN, now, 3000, 130, 2);
  } else if (p.zone === 'interact') {
    rings(x, SEAT_Y, GREEN, now, 2600, 420);
  } else if (p.zone === 'feedback' && p.request === 'open') {
    rings(x, SEAT_Y, ORANGE, now, 1900, 440);
  } else if (p.zone === 'focus') {
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, SEAT_Y, 78, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  ctx.fillStyle = p.zone ? p.color : '#2a2f38';
  ctx.beginPath();
  ctx.arc(x, SEAT_Y, 54, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = p.link ? GREEN : color;
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.fillStyle = '#0b0e14';
  ctx.font = `700 52px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(p.name, x, SEAT_Y + 2);

  ctx.fillStyle = p.link ? GREEN : p.zone ? color : '#6b7380';
  ctx.font = `700 32px ${FONT}`;
  ctx.fillText(p.zone ? `${p.name} in ${ZONES[p.zone].name}` : `${p.name} · ${p.status}`, x, SEAT_Y + 112);

  ctx.fillStyle = '#9aa4b2';
  ctx.font = `400 19px ${FONT}`;
  wrap(p.hint || '', 340).forEach((line, i) => ctx.fillText(line, x, SEAT_Y + 150 + i * 26));

  const chipW = 92;
  ZONE_ORDER.forEach((zone, i) => {
    const cx = x + (i - 1) * (chipW + 8);
    const cy = SEAT_Y + 235;
    const active = p.zone === zone;
    ctx.fillStyle = active ? ZONES[zone].color : 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.roundRect(cx - chipW / 2, cy - 15, chipW, 30, 15);
    ctx.fill();
    ctx.fillStyle = active ? '#0b0e14' : '#6b7380';
    ctx.font = `${active ? 700 : 500} 14px ${FONT}`;
    ctx.fillText(ZONES[zone].name, cx, cy + 1);
  });
}

function drawLink(link, snapshot, now) {
  const ia = board.indexOf(link.asker);
  const ib = board.indexOf(link.helper);
  const x1 = seatX(ia);
  const x2 = seatX(ib);
  const lift = Math.abs(ia - ib) > 1 ? 150 : 40;
  const mx = (x1 + x2) / 2;
  const my = SEAT_Y - lift;
  ctx.save();
  ctx.shadowColor = GREEN;
  ctx.shadowBlur = 24;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(x1, SEAT_Y);
  ctx.quadraticCurveTo(mx, my - lift, x2, SEAT_Y);
  ctx.stroke();
  ctx.restore();
  rings((x1 + x2) / 2, SEAT_Y, '#ffffff', now, 2400, 150, 3, 14);
  for (let k = 0; k < 3; k++) {
    const t = ((now / 1800) + k / 3) % 1;
    const px = (1 - t) * (1 - t) * x1 + 2 * (1 - t) * t * mx + t * t * x2;
    const py = (1 - t) * (1 - t) * SEAT_Y + 2 * (1 - t) * t * (my - lift) + t * t * SEAT_Y;
    ctx.fillStyle = GREEN;
    ctx.beginPath();
    ctx.arc(px, py, 7, 0, Math.PI * 2);
    ctx.fill();
  }
  const label = `${board.nameOf(link.asker)} can go talk to ${board.nameOf(link.helper)}`;
  ctx.font = `700 26px ${FONT}`;
  const width = ctx.measureText(label).width + 40;
  const ly = SEAT_Y - lift - lift / 2 - 18;
  ctx.fillStyle = 'rgba(11,14,20,0.92)';
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(mx - width / 2, ly - 22, width, 44, 22);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, mx, ly + 1);
}

function drawMeeting(question, now) {
  const xr = seatX(board.indexOf(question.asker));
  const names = question.helpers.map((h) => board.nameOf(h));
  const first = seatX(board.indexOf(question.helpers[0]));
  const mid = (xr + first) / 2;
  for (const h of question.helpers) {
    const xh = seatX(board.indexOf(h));
    const m = (xr + xh) / 2;
    for (let k = 0; k < 5; k++) {
      const t = (now / 1800 + k / 5) % 1;
      ctx.globalAlpha = 0.9 * Math.sin(Math.PI * t);
      ctx.fillStyle = ORANGE;
      ctx.beginPath();
      ctx.arc(xr + (m - xr) * t, SEAT_Y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = GREEN;
      ctx.beginPath();
      ctx.arc(xh + (m - xh) * t, SEAT_Y, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    rings(m, SEAT_Y, '#ffffff', now, 1800, 90, 2, 12);
  }
  const label = `Can ${joinList(names)} talk with ${board.nameOf(question.asker)}?`;
  ctx.font = `700 26px ${FONT}`;
  const width = ctx.measureText(label).width + 44;
  const y = SEAT_Y - 125;
  ctx.fillStyle = 'rgba(11,14,20,0.92)';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(mid - width / 2, y - 24, width, 48, 24);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, mid, y + 1);
}

function joinList(names) {
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0];
}

function drawScreen(snapshot, now) {
  ctx.fillStyle = '#0b0e14';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e8ecf0';
  ctx.font = `700 24px ${FONT}`;
  ctx.fillText('STUDIO SIGNALS', 40, 44);
  ctx.fillStyle = '#6b7380';
  ctx.font = `500 16px ${FONT}`;
  ctx.fillText('DESK RIPPLE', 40, 72);
  ctx.textAlign = 'right';
  ZONE_ORDER.slice().reverse().forEach((zone, i) => {
    ctx.fillStyle = ZONES[zone].color;
    ctx.font = `600 16px ${FONT}`;
    ctx.fillText(`● ${ZONES[zone].name}`, W - 40 - i * 120, 52);
  });

  snapshot.links.forEach((link) => drawLink(link, snapshot, now));
  snapshot.people.forEach((p, i) => drawSeat(p, i, now));
  snapshot.questions.forEach((q) => drawMeeting(q, now));

  if (snapshot.people.every((p) => !p.zone)) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#6b7380';
    ctx.font = `500 22px ${FONT}`;
    ctx.fillText('Put a doll on its sheet to begin', W / 2, SEAT_Y - 150);
  }

  const age = now - banner.at;
  if (banner.text && age < BANNER_MS) {
    ctx.globalAlpha = Math.min(1, (BANNER_MS - age) / 1000);
    ctx.font = `600 26px ${FONT}`;
    const width = Math.min(W - 120, ctx.measureText(banner.text).width + 56);
    const lines = wrap(banner.text, width - 56);
    const height = 20 + lines.length * 36;
    const top = H - 105 - height / 2;
    ctx.fillStyle = 'rgba(21,24,29,0.95)';
    ctx.strokeStyle = banner.kind === 'talk' ? GREEN : banner.kind === 'ask' ? ORANGE : '#3a4250';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(W / 2 - width / 2, top, width, height, 18);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e8ecf0';
    ctx.textAlign = 'center';
    lines.forEach((line, i) => ctx.fillText(line, W / 2, top + 28 + i * 36));
    ctx.globalAlpha = 1;
  }
}

function tick(now) {
  const dolls = [];
  const corners = [];
  const detected = [];
  if (cameraOn && video.readyState === video.HAVE_ENOUGH_DATA) {
    barcodes.update(video, now);
    const seen = [
      ...scanner.scan(video).map((code) => ({ ...code, angle: qrFacingOf(code.location), axis: false })),
      ...barcodes.current(now).map((code) => ({ ...code, angle: code.axis, axis: true })),
    ];
    for (const code of seen) {
      const parsed = DeskSignals.parseCode(code.data);
      if (!parsed) continue;
      const c = qrCenterOf(code.location);
      const x = (c.x / overlay.width) * 100;
      const y = (c.y / overlay.height) * 100;
      if (parsed.kind === 'corner') corners.push({ paper: parsed.paper, corner: parsed.corner, x, y });
      else dolls.push({ id: parsed.id, x, y, angle: code.angle, axis: code.axis });
      detected.push({ parsed, location: code.location });
    }
  }
  const events = board.observe(performance.now(), { dolls, corners });
  const snapshot = board.snapshot();
  if (cameraOn) drawPreview(detected, snapshot);
  drawScreen(snapshot, now);

  const key = JSON.stringify([snapshot.people.map((p) => [p.zone, p.status, p.hint, p.aim, p.request]), snapshot.papers, barcodes.state]);
  if (events.length || key !== lastKey) {
    lastKey = key;
    refresh(events);
  }
  requestAnimationFrame(tick);
}

refresh([]);
