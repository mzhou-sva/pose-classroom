(function (global) {
  const STORE_KEY = 'desk-ripple-camera';

  const PROFILES = {
    default: {
      resolutions: [[2560, 1440], [1920, 1080], [1280, 720], [640, 480]],
      frameRate: 30,
      rotate: 0,
      focus: 'continuous',
      deviceLabel: '',
    },
  };

  function stored() {
    try {
      return JSON.parse(localStorage.getItem(STORE_KEY)) || {};
    } catch (error) {
      return {};
    }
  }

  function remember(patch) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ ...stored(), ...patch }));
    } catch (error) {
      return;
    }
  }

  function settings() {
    const query = new URLSearchParams(global.location ? global.location.search : '');
    const profile = { ...PROFILES.default, ...(PROFILES[query.get('camera')] || {}) };
    const saved = stored();
    if (saved.rotate !== undefined) profile.rotate = saved.rotate;
    if (query.has('rotate')) profile.rotate = Number(query.get('rotate')) || 0;
    if (query.has('fps')) profile.frameRate = Number(query.get('fps')) || profile.frameRate;
    const res = /^(\d+)x(\d+)$/.exec(query.get('res') || '');
    if (res) profile.resolutions = [[Number(res[1]), Number(res[2])], ...profile.resolutions];
    profile.deviceId = saved.deviceId || '';
    return profile;
  }

  async function list() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'videoinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }));
  }

  async function pickDevice(config) {
    if (config.deviceId) return config.deviceId;
    if (!config.deviceLabel) return '';
    const found = (await list()).find((d) => d.label.toLowerCase().includes(config.deviceLabel.toLowerCase()));
    return found ? found.id : '';
  }

  async function tune(stream, config) {
    const track = stream.getVideoTracks()[0];
    const caps = track && track.getCapabilities ? track.getCapabilities() : {};
    const advanced = {};
    if (config.focus && caps.focusMode && caps.focusMode.includes(config.focus)) advanced.focusMode = config.focus;
    if (caps.exposureMode && caps.exposureMode.includes('continuous')) advanced.exposureMode = 'continuous';
    if (!Object.keys(advanced).length) return;
    try {
      await track.applyConstraints({ advanced: [advanced] });
    } catch (error) {
      return;
    }
  }

  async function open(config = settings()) {
    const deviceId = await pickDevice(config);
    const device = deviceId ? { deviceId: { exact: deviceId } } : {};
    for (const [width, height] of config.resolutions) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { ...device, width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: config.frameRate } },
          audio: false,
        });
        await tune(stream, config);
        return stream;
      } catch (error) {
        if (['NotAllowedError', 'SecurityError', 'NotFoundError'].includes(error.name)) throw error;
      }
    }
    return navigator.mediaDevices.getUserMedia({ video: device.deviceId ? device : true, audio: false });
  }

  function orient(point, config, width, height) {
    const turns = (((Math.round(config.rotate / 90) % 4) + 4) % 4);
    let { x, y, angle } = point;
    let w = width;
    let h = height;
    for (let i = 0; i < turns; i++) {
      const px = (x / 100) * w;
      const py = (y / 100) * h;
      x = 100 - (py / h) * 100;
      y = (px / w) * 100;
      angle = Number.isFinite(angle) ? angle + Math.PI / 2 : angle;
      [w, h] = [h, w];
    }
    return { x, y, angle, width: w, height: h };
  }

  global.DeskCamera = { PROFILES, settings, list, open, orient, remember };
})(typeof window !== 'undefined' ? window : globalThis);
