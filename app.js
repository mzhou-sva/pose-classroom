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
let mode = document.body.dataset.mode === 'pose' ? 'pose' : 'dolls';
const scanner = mode === 'dolls' ? new QRScanner() : null;
const qrDetector = mode === 'dolls' ? new QRDetector() : null;
const barcodes = mode === 'dolls' ? new BarcodeScanner() : null;
const poseScanner = mode === 'pose' ? new PoseScanner() : null;
const poseEngine = mode === 'pose' ? new PoseSignals.PoseEngine(board.people.map((p) => p.id)) : null;
let calibrating = false;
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
let seenPeople = 0;
let lastKey = '';
let banner = { text: '', kind: '', at: -Infinity };

const seatX = (index) => (W / board.people.length) * (index + 0.5);
const zoneColor = (zone, fallback = '#4b5563') => (zone ? ZONES[zone].color : fallback);

const loadConfig = () => ({ ...DeskCamera.settings(), ...(mode === 'pose' ? { rotate: 0 } : {}) });
let cameraConfig = loadConfig();

function setOverlaySize(width, height) {
  overlay.width = width;
  overlay.height = height;
  const turned = DeskCamera.orient({ x: 0, y: 0, angle: 0 }, cameraConfig, width, height);
  board.aspect = turned.width / turned.height;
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
  if (mode === 'pose') {
    papersLine.textContent = cameraOn
      ? `Body posture mode. Pose model: ${{ idle: 'off', loading: 'loading…', ready: `on (${poseScanner.kind}, ${poseScanner.source})`, failed: `not available${poseScanner.error ? ` (${poseScanner.error})` : ''}. Reload the page` }[poseScanner.state]}. People seen: ${seenPeople}, tracked: ${snapshot.people.filter((p) => p.zone).length}`
      : '';
  } else papersLine.textContent = cameraOn
    ? `${DeskCamera.active().label || 'Camera'} (${DeskCamera.active().profile}${video.videoWidth ? `, ${video.videoWidth}×${video.videoHeight}` : ''}). Sheet corners seen: ${snapshot.papers.map((q) => `${q.id.toUpperCase()} ${q.corners}/4`).join('  ')}. Barcodes: ${{ idle: 'off', loading: 'loading…', ready: 'on', failed: 'not available (QR codes still work)' }[barcodes.state]}. QR reader: ${{ idle: 'off', loading: 'loading…', ready: 'fast', failed: 'basic (slower, needs bigger codes)' }[qrDetector.state]}`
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
  if (event.quiet) {
    const li = document.createElement('li');
    li.textContent = event.text;
    logList.prepend(li);
    return;
  }
  DeskSound.play(event.kind);
  addBursts(event, performance.now());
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

const SIM_ZONES = mode === 'pose'
  ? [['focus', 'Looking down'], ['interact', 'Head up'], ['feedback', 'Hand raised']]
  : [['focus', 'Focus'], ['interact', 'Interact'], ['feedback', 'Feedback']];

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
    const canPass = p.zone === 'interact' && board.openRequesters().some((r) => r !== p.id);
    select.disabled = !board.aimCandidates(p.id).length && !canPass;
    select.innerHTML = '<option value="">Turned toward: nobody</option>'
      + board.aimCandidates(p.id).map((key) => `<option value="${key}">Turned toward: ${board.nameOf(key.slice(2))}</option>`).join('')
      + (canPass ? '<option value="away">Turned right around (pass)</option>' : '');
    select.value = p.aim || (board.state.get(p.id).simAim === 'away' ? 'away' : '');
    select.addEventListener('change', () => refresh(board.face(p.id, select.value || null, performance.now())));
    row.appendChild(select);
    sim.appendChild(row);
  }
}

function begin() {
  startScreen.classList.add('hidden');
  refresh([]);
  if (!running) {
    running = true;
    requestAnimationFrame(tick);
  }
}

async function startCamera(chosen) {
  mode = chosen;
  DeskSound.start();
  startMessage.textContent = 'Opening camera…';
  try {
    cameraConfig = loadConfig();
    video.srcObject = await DeskCamera.open(cameraConfig);
    cameraOn = true;
  } catch (error) {
    console.error('Unable to access webcam:', error);
    startMessage.textContent = 'Could not open the camera. Allow camera access (needs http://localhost or HTTPS), or try the demo without a camera.';
    return;
  }
  if (mode === 'pose') {
    board.usePose();
    poseScanner.start();
    document.body.classList.add('pose');
  } else board.useCamera();
  document.body.classList.add('camera');
  begin();
}

document.getElementById('startButton').addEventListener('click', () => startCamera(mode));

document.getElementById('demoButton').addEventListener('click', () => {
  DeskSound.start();
  begin();
});

video.addEventListener('loadedmetadata', () => {
  setOverlaySize(video.videoWidth, video.videoHeight);
  if (mode === 'dolls') {
    scanner.reset(video.videoWidth, video.videoHeight);
    barcodes.reset(video.videoWidth, video.videoHeight);
    barcodes.start();
    qrDetector.start();
  }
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

function drawPose(poses, snapshot) {
  overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
  const w = overlay.width;
  const h = overlay.height;
  overlayCtx.lineWidth = Math.max(3, w * 0.003);
  for (const lm of poses) {
    const f = PoseSignals.features(lm);
    const id = f ? poseOwner(f.cx) : null;
    const p = id ? snapshot.people.find((q) => q.id === id) : null;
    const color = p ? zoneColor(p.zone, p.color) : '#8b949e';
    overlayCtx.strokeStyle = color;
    for (const [a, b] of POSE_LINKS) {
      if (!lm[a] || !lm[b] || lm[a].visibility < 0.5 || lm[b].visibility < 0.5) continue;
      overlayCtx.beginPath();
      overlayCtx.moveTo(lm[a].x * w, lm[a].y * h);
      overlayCtx.lineTo(lm[b].x * w, lm[b].y * h);
      overlayCtx.stroke();
    }
    if (p && f) drawPreviewTag(f.cx * w - 40, Math.max(0, lm[0].y * h - overlay.height * 0.12), `${p.name} · ${p.status}`, color);
  }
}

function poseOwner(cx) {
  let best = null;
  for (const [id, track] of poseEngine.tracks) {
    if (track.cx === null) continue;
    if (!best || Math.abs(track.cx - cx) < best.d) best = { id, d: Math.abs(track.cx - cx) };
  }
  return best && best.d < 0.05 ? best.id : null;
}

function calibrationText(now) {
  const step = poseEngine.calibrationStep(now);
  if (!step) return;
  if (step.done) {
    const done = poseEngine.finishCalibration();
    calibrating = false;
    banner = { text: done.length ? `Calibrated: ${done.map((id) => id.toUpperCase()).join(', ')}.` : 'Calibration found nobody. Try again.', kind: 'info', at: now };
    return;
  }
  banner = { text: `${step.phase.text} (${step.left})`, kind: 'info', at: now };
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

const dust = Array.from({ length: 46 }, (_, i) => ({
  x: ((i * 7919) % 1000) / 1000,
  y: ((i * 104729) % 1000) / 1000,
  r: 0.8 + ((i * 31) % 10) / 10,
  s: 0.15 + ((i * 17) % 10) / 40,
}));
const seatColors = new Map();
const bursts = [];

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function easeColor(id, target) {
  const goal = hexToRgb(target);
  const now = seatColors.get(id) || goal;
  const next = now.map((v, i) => v + (goal[i] - v) * 0.12);
  seatColors.set(id, next);
  return `rgb(${next.map(Math.round).join(',')})`;
}

function rgba(hex, alpha) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

function drawBackground(now) {
  const bg = ctx.createRadialGradient(W / 2, H * 0.42, 60, W / 2, H * 0.42, W * 0.7);
  bg.addColorStop(0, '#111a2b');
  bg.addColorStop(0.6, '#0a0e17');
  bg.addColorStop(1, '#06080d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  for (const d of dust) {
    const y = (d.y - ((now / 1000) * d.s * 0.02)) % 1;
    ctx.globalAlpha = 0.1 + 0.08 * Math.sin(now / 1500 + d.x * 12);
    ctx.fillStyle = '#9fb4d8';
    ctx.beginPath();
    ctx.arc(d.x * W, (y < 0 ? y + 1 : y) * H, d.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function waveRing(x, y, radius, now, wobble) {
  ctx.beginPath();
  const steps = 72;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const r = radius + wobble * Math.sin(a * 6 + now / 260) * Math.min(1, radius / 120);
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function rings(x, y, color, now, period, maxRadius, count = 4, startRadius = 60, strength = 1) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.shadowColor = color;
  ctx.shadowBlur = 16;
  for (let k = 0; k < count; k++) {
    const phase = (now / period + k / count) % 1;
    const radius = startRadius + phase * (maxRadius - startRadius);
    ctx.globalAlpha = (1 - phase) * 0.6 * strength;
    ctx.strokeStyle = color;
    ctx.lineWidth = 4 * (1 - phase) + 1;
    waveRing(x, y, radius, now + k * 400, 3 * (1 - phase));
    ctx.stroke();
  }
  const glow = ctx.createRadialGradient(x, y, startRadius * 0.4, x, y, Math.min(maxRadius, startRadius + 160));
  glow.addColorStop(0, rgba(color, 0.2 * strength));
  glow.addColorStop(1, rgba(color, 0));
  ctx.globalAlpha = 1;
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, y, Math.min(maxRadius, startRadius + 160), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBursts(now) {
  for (let i = bursts.length - 1; i >= 0; i--) {
    const b = bursts[i];
    const t = (now - b.at) / b.ms;
    if (t >= 1) {
      bursts.splice(i, 1);
      continue;
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.shadowColor = b.color;
    ctx.shadowBlur = 24;
    for (let k = 0; k < 2; k++) {
      const tt = Math.max(0, t - k * 0.12);
      ctx.globalAlpha = (1 - tt) * 0.8;
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 8 * (1 - tt) + 1;
      ctx.beginPath();
      ctx.arc(b.x, SEAT_Y, 40 + tt * b.radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function addBursts(event, now) {
  const seat = (id) => seatX(board.indexOf(id));
  if (event.kind === 'talk') {
    bursts.push({ x: (seat(event.id) + seat(event.with)) / 2, color: '#ffffff', at: now, ms: 1600, radius: 320 });
  } else if (event.id && ['move', 'ask', 'offer', 'leave'].includes(event.kind)) {
    const color = event.to ? zoneColor(event.to) : '#6b7380';
    bursts.push({ x: seat(event.id), color, at: now, ms: 1100, radius: 200 });
  } else if (event.kind === 'interest') {
    bursts.push({ x: seat(event.with), color: GREEN, at: now, ms: 900, radius: 120 });
  }
}

function drawSeat(p, index, now) {
  const x = seatX(index);
  const target = p.link ? GREEN : p.zone ? ZONES[p.zone].color : '#4b5563';
  const color = easeColor(p.id, target);
  const rest = p.resting ? 0.35 : 1;
  if (p.link) {
    rings(x, SEAT_Y, GREEN, now, 3000, 140, 2, 60);
  } else if (p.zone === 'interact') {
    rings(x, SEAT_Y, GREEN, now, 2600, 420);
  } else if (p.zone === 'feedback' && p.request === 'open') {
    rings(x, SEAT_Y, ORANGE, now, p.resting ? 4200 : 1900, 440, 4, 60, rest);
  }

  const breath = 1 + (p.zone && !p.link ? 0.025 * Math.sin(now / (p.zone === 'focus' ? 1800 : 700) + index) : 0);
  const radius = 54 * breath;
  if (p.zone === 'focus') {
    ctx.strokeStyle = rgba(ZONES.focus.color, 0.35);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, SEAT_Y, 80, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.save();
  ctx.shadowColor = p.zone ? color : 'transparent';
  ctx.shadowBlur = p.zone ? 30 : 0;
  const fill = ctx.createRadialGradient(x - 16, SEAT_Y - 18, 6, x, SEAT_Y, radius);
  fill.addColorStop(0, p.zone ? '#ffffff' : '#3a414d');
  fill.addColorStop(0.25, p.zone ? p.color : '#2a2f38');
  fill.addColorStop(1, p.zone ? p.color : '#1c2027');
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, SEAT_Y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = color;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(x, SEAT_Y, radius + 1, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#0b0e14';
  ctx.font = `700 52px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(p.name, x, SEAT_Y + 2);

  ctx.fillStyle = color;
  ctx.font = `700 32px ${FONT}`;
  ctx.fillText(p.zone ? `${p.name} in ${ZONES[p.zone].name}` : `${p.name} · ${p.status}`, x, SEAT_Y + 112);

  ctx.fillStyle = '#9aa4b2';
  ctx.font = `400 19px ${FONT}`;
  wrap(p.hint || '', 340).forEach((line, i) => ctx.fillText(line, x, SEAT_Y + 150 + i * 26));
}

function drawOffers(snapshot, now) {
  const byId = new Map(snapshot.people.map((p) => [p.id, p]));
  for (const p of snapshot.people) {
    if (p.link || !p.aim || !p.aim.startsWith('p:')) continue;
    const other = byId.get(p.aim.slice(2));
    const x1 = seatX(board.indexOf(p.id));
    const x2 = seatX(board.indexOf(other.id));
    const dir = Math.sign(x2 - x1);
    const from = x1 + dir * 70;
    const to = x2 - dir * 70;
    const color = p.zone === 'interact' ? GREEN : ORANGE;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.shadowColor = color;
    ctx.shadowBlur = 18;
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.setLineDash([2, 16]);
    ctx.lineDashOffset = -(now / 25) * dir;
    ctx.beginPath();
    ctx.moveTo(from, SEAT_Y);
    ctx.lineTo(to, SEAT_Y);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(to + dir * 6, SEAT_Y);
    ctx.lineTo(to - dir * 12, SEAT_Y - 10);
    ctx.lineTo(to - dir * 12, SEAT_Y + 10);
    ctx.closePath();
    ctx.fill();
  }
}

function pill(label, x, y, border, now) {
  ctx.font = `700 26px ${FONT}`;
  const width = ctx.measureText(label).width + 48;
  ctx.save();
  ctx.shadowColor = border;
  ctx.shadowBlur = 20 + 6 * Math.sin(now / 400);
  const fill = ctx.createLinearGradient(x, y - 24, x, y + 24);
  fill.addColorStop(0, 'rgba(30,38,54,0.96)');
  fill.addColorStop(1, 'rgba(12,16,24,0.96)');
  ctx.fillStyle = fill;
  ctx.strokeStyle = border;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x - width / 2, y - 24, width, 48, 24);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y + 1);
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
  ctx.globalCompositeOperation = 'lighter';
  ctx.shadowColor = GREEN;
  ctx.shadowBlur = 28;
  const line = ctx.createLinearGradient(x1, 0, x2, 0);
  line.addColorStop(0, ORANGE);
  line.addColorStop(0.5, '#ffffff');
  line.addColorStop(1, GREEN);
  ctx.strokeStyle = line;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(x1, SEAT_Y);
  ctx.quadraticCurveTo(mx, my - lift, x2, SEAT_Y);
  ctx.stroke();
  ctx.restore();
  rings(mx, SEAT_Y, '#ffffff', now, 2400, 150, 3, 14);
  for (let k = 0; k < 4; k++) {
    const t = ((now / 1800) + k / 4) % 1;
    const px = (1 - t) * (1 - t) * x1 + 2 * (1 - t) * t * mx + t * t * x2;
    const py = (1 - t) * (1 - t) * SEAT_Y + 2 * (1 - t) * t * (my - lift) + t * t * SEAT_Y;
    ctx.save();
    ctx.shadowColor = '#ffffff';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(px, py, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  pill(`${board.nameOf(link.asker)} can go talk to ${board.nameOf(link.helper)}`, mx, SEAT_Y - lift - lift / 2 - 18, GREEN, now);
}

function drawMeeting(question, now) {
  const xr = seatX(board.indexOf(question.asker));
  const names = question.helpers.map((h) => board.nameOf(h));
  const first = seatX(board.indexOf(question.helpers[0]));
  const mid = (xr + first) / 2;
  for (const h of question.helpers) {
    const xh = seatX(board.indexOf(h));
    const m = (xr + xh) / 2;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 5; k++) {
      const t = (now / 1800 + k / 5) % 1;
      ctx.globalAlpha = 0.9 * Math.sin(Math.PI * t);
      ctx.shadowBlur = 14;
      ctx.shadowColor = ORANGE;
      ctx.fillStyle = ORANGE;
      ctx.beginPath();
      ctx.arc(xr + (m - xr) * t, SEAT_Y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowColor = GREEN;
      ctx.fillStyle = GREEN;
      ctx.beginPath();
      ctx.arc(xh + (m - xh) * t, SEAT_Y, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    rings(m, SEAT_Y, '#ffffff', now, 1800, 90, 2, 12);
  }
  pill(`Can ${joinList(names)} talk with ${board.nameOf(question.asker)}?`, mid, SEAT_Y - 125, '#ffffff', now);
}

function joinList(names) {
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0];
}

function drawScreen(snapshot, now) {
  drawBackground(now);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e8ecf0';
  ctx.font = `700 24px ${FONT}`;
  ctx.fillText('STUDIO SIGNALS', 40, 44);
  ctx.fillStyle = '#6b7380';
  ctx.font = `500 16px ${FONT}`;
  ctx.fillText('DESK RIPPLE', 40, 72);

  snapshot.links.forEach((link) => drawLink(link, snapshot, now));
  drawOffers(snapshot, now);
  snapshot.people.forEach((p, i) => drawSeat(p, i, now));
  snapshot.questions.forEach((q) => drawMeeting(q, now));
  drawBursts(now);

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
    ctx.fillStyle = 'rgba(21,24,29,0.92)';
    ctx.strokeStyle = banner.kind === 'talk' || banner.kind === 'interest' ? GREEN : banner.kind === 'ask' ? ORANGE : '#3a4250';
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
  if (mode === 'dolls' && cameraOn && video.readyState === video.HAVE_ENOUGH_DATA) {
    barcodes.update(video, now);
    qrDetector.update(video, now);
    const qrCodes = qrDetector.state === 'ready' ? qrDetector.current(now) : qrDetector.state === 'failed' ? scanner.scan(video) : [];
    const seen = [
      ...qrCodes.map((code) => ({ ...code, angle: qrFacingOf(code.location), axis: false })),
      ...barcodes.current(now).map((code) => ({ ...code, angle: code.axis, axis: true })),
    ];
    for (const code of seen) {
      const parsed = DeskSignals.parseCode(code.data);
      if (!parsed) continue;
      const c = qrCenterOf(code.location);
      const o = DeskCamera.orient({ x: (c.x / overlay.width) * 100, y: (c.y / overlay.height) * 100, angle: code.angle }, cameraConfig, overlay.width, overlay.height);
      if (parsed.kind === 'corner') corners.push({ paper: parsed.paper, corner: parsed.corner, x: o.x, y: o.y });
      else dolls.push({ id: parsed.id, x: o.x, y: o.y, angle: o.angle, axis: code.axis });
      detected.push({ parsed, location: code.location });
    }
  }
  let poses = [];
  if (mode === 'pose' && cameraOn && video.readyState === video.HAVE_ENOUGH_DATA) {
    poses = poseScanner.detect(video, now);
    seenPeople = poses.length;
    const stamp = performance.now();
    dolls.push(...poseEngine.update(stamp, poses));
    if (calibrating) calibrationText(stamp);
  }
  const events = board.observe(performance.now(), { dolls, corners });
  const snapshot = board.snapshot();
  if (cameraOn) {
    if (mode === 'pose') drawPose(poses, snapshot);
    else drawPreview(detected, snapshot);
  }
  drawScreen(snapshot, now);

  const key = JSON.stringify([snapshot.people.map((p) => [p.zone, p.status, p.hint, p.aim, p.request, p.resting]), snapshot.papers, barcodes ? barcodes.state : '', qrDetector ? qrDetector.state : '', video.videoWidth, poseScanner ? poseScanner.state : '', seenPeople]);
  if (events.length || key !== lastKey) {
    lastKey = key;
    refresh(events);
  }
  requestAnimationFrame(tick);
}

refresh([]);

const cameraSelect = document.getElementById('cameraSelect');
const rotateSelect = document.getElementById('rotateSelect');
const previewBox = document.getElementById('preview');

async function fillCameras() {
  const cameras = await DeskCamera.list();
  cameraSelect.innerHTML = '<option value="">Default camera</option>'
    + cameras.map((c) => `<option value="${c.id}">${c.label}</option>`).join('');
  cameraSelect.value = DeskCamera.settings().deviceId;
}

function applyRotation() {
  previewBox.classList.toggle('turned', cameraConfig.rotate === 180);
  if (video.videoWidth) setOverlaySize(video.videoWidth, video.videoHeight);
}

cameraSelect.addEventListener('change', async () => {
  DeskCamera.remember({ deviceId: cameraSelect.value });
  if (!cameraOn) return;
  video.srcObject.getTracks().forEach((track) => track.stop());
  cameraConfig = loadConfig();
  video.srcObject = await DeskCamera.open(cameraConfig);
});
if (rotateSelect) rotateSelect.addEventListener('change', () => {
  DeskCamera.remember({ rotate: Number(rotateSelect.value) });
  cameraConfig = loadConfig();
  applyRotation();
});
document.getElementById('soundToggle').addEventListener('change', (event) => DeskSound.enable(event.target.checked));
if (rotateSelect) rotateSelect.value = String(cameraConfig.rotate);
applyRotation();
fillCameras();

const sensitivitySelect = document.getElementById('sensitivitySelect');
if (sensitivitySelect && poseEngine) {
  const saved = localStorage.getItem('desk-ripple-sensitivity');
  if (saved && PoseSignals.SENSITIVITY[saved]) sensitivitySelect.value = saved;
  poseEngine.setSensitivity(sensitivitySelect.value);
  sensitivitySelect.addEventListener('change', () => {
    poseEngine.setSensitivity(sensitivitySelect.value);
    localStorage.setItem('desk-ripple-sensitivity', sensitivitySelect.value);
  });
}

const calibrateButton = document.getElementById('calibrateButton');
if (calibrateButton) calibrateButton.addEventListener('click', () => {
  if (mode !== 'pose' || !cameraOn) return;
  calibrating = true;
  poseEngine.startCalibration(performance.now());
});
