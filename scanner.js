// QR scanner shared with the snack beat machine (../script.js): the frame is
// shrunk to SCAN_WIDTH, the first code found sets the code size, then the
// frame is cut into overlapping windows of 1.5x that size and every window is
// decoded (painting each found code white and decoding again, because jsQR
// returns one code per call).
(function (global) {
  const SCAN_WIDTH = 960;
  const WINDOW_RATIO = 1.5;
  const STEP_RATIO = 0.4;
  const SAME_CODE_RATIO = 0.6;
  const SEARCH_WINDOW_SIZES = [320, 480, 640];
  const MAX_DECODES_PER_WINDOW = 12;

  function sideOf({ topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner }) {
    const edges = [
      [topLeftCorner, topRightCorner],
      [topRightCorner, bottomRightCorner],
      [bottomRightCorner, bottomLeftCorner],
      [bottomLeftCorner, topLeftCorner],
    ];
    return edges.reduce((sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0) / 4;
  }

  function centerOf(location) {
    const points = [location.topLeftCorner, location.topRightCorner, location.bottomRightCorner, location.bottomLeftCorner];
    return {
      x: points.reduce((sum, p) => sum + p.x, 0) / 4,
      y: points.reduce((sum, p) => sum + p.y, 0) / 4,
    };
  }

  function mapLocation(location, fn) {
    return {
      topLeftCorner: fn(location.topLeftCorner),
      topRightCorner: fn(location.topRightCorner),
      bottomRightCorner: fn(location.bottomRightCorner),
      bottomLeftCorner: fn(location.bottomLeftCorner),
    };
  }

  // Start offsets for windows of `size` covering `dimension`, with a final
  // window flush against the far edge.
  function getTilePositions(dimension, size, step) {
    if (dimension <= size) return [0];
    const positions = [];
    for (let pos = 0; pos + size <= dimension; pos += step) positions.push(Math.round(pos));
    const last = dimension - size;
    if (positions[positions.length - 1] !== last) positions.push(last);
    return positions;
  }

  class QRScanner {
    constructor() {
      this.canvas = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.scale = 1;
      this.codeSide = null;
    }

    // Call when the video size changes or the camera is switched.
    reset(videoWidth, videoHeight) {
      this.scale = Math.min(1, SCAN_WIDTH / videoWidth);
      this.canvas.width = Math.round(videoWidth * this.scale);
      this.canvas.height = Math.round(videoHeight * this.scale);
      this.codeSide = null;
    }

    // Returns [{ data, location }] in original video-frame coordinates.
    scan(video) {
      this.ctx.drawImage(video, 0, 0, this.canvas.width, this.canvas.height);
      if (this.codeSide === null) this.codeSide = this.measureCodeSide();
      if (this.codeSide === null) return [];

      const size = Math.round(this.codeSide * WINDOW_RATIO);
      const step = this.codeSide * STEP_RATIO;
      const xs = getTilePositions(this.canvas.width, size, step);
      const ys = getTilePositions(this.canvas.height, size, step);
      const detections = [];
      for (const y of ys) {
        for (const x of xs) this.scanWindow(x, y, size, detections);
      }

      const unique = this.dedupe(detections);
      // Nothing found: the measured size may be stale, so measure again next frame.
      if (unique.length === 0) this.codeSide = null;
      const grow = (p) => ({ x: p.x / this.scale, y: p.y / this.scale });
      return unique.map((d) => ({ data: d.data, location: mapLocation(d.location, grow) }));
    }

    measureCodeSide() {
      for (const size of SEARCH_WINDOW_SIZES) {
        const xs = getTilePositions(this.canvas.width, size, size / 2);
        const ys = getTilePositions(this.canvas.height, size, size / 2);
        for (const y of ys) {
          for (const x of xs) {
            const found = this.decodeWindow(x, y, size);
            if (found) return sideOf(found.location);
          }
        }
      }
      return null;
    }

    decodeWindow(x, y, size) {
      const width = Math.min(size, this.canvas.width - x);
      const height = Math.min(size, this.canvas.height - y);
      const tile = this.ctx.getImageData(x, y, width, height);
      const code = jsQR(tile.data, width, height);
      if (!code) return null;
      const shift = (p) => ({ x: p.x + x, y: p.y + y });
      return { data: code.data, location: mapLocation(code.location, shift) };
    }

    scanWindow(x, y, size, detections) {
      for (let i = 0; i < MAX_DECODES_PER_WINDOW; i++) {
        const found = this.decodeWindow(x, y, size);
        if (!found) return;
        detections.push(found);
        this.whiteOut(found.location);
      }
    }

    whiteOut(location) {
      const corners = [location.topLeftCorner, location.topRightCorner, location.bottomRightCorner, location.bottomLeftCorner];
      const c = centerOf(location);
      // Grow the polygon a little so the code's edge modules are fully covered.
      const GROW = 1.08;
      this.ctx.fillStyle = '#ffffff';
      this.ctx.beginPath();
      corners.forEach((p, index) => {
        const px = c.x + (p.x - c.x) * GROW;
        const py = c.y + (p.y - c.y) * GROW;
        if (index === 0) this.ctx.moveTo(px, py);
        else this.ctx.lineTo(px, py);
      });
      this.ctx.closePath();
      this.ctx.fill();
    }

    dedupe(detections) {
      const unique = [];
      for (const detection of detections) {
        const center = centerOf(detection.location);
        const duplicate = unique.some((existing) => {
          const other = centerOf(existing.location);
          return Math.hypot(center.x - other.x, center.y - other.y) < this.codeSide * SAME_CODE_RATIO;
        });
        if (!duplicate) unique.push(detection);
      }
      return unique;
    }
  }

  // Where the top edge of the code points, in radians (0 = right, pi/2 = down in the
  // picture). The code sits on top of the figure with its top edge toward the face.
  function facingOf({ topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner }) {
    const x = (topLeftCorner.x + topRightCorner.x) / 2 - (bottomLeftCorner.x + bottomRightCorner.x) / 2;
    const y = (topLeftCorner.y + topRightCorner.y) / 2 - (bottomLeftCorner.y + bottomRightCorner.y) / 2;
    return Math.atan2(y, x);
  }

  const BARCODE_MODULE = 'https://cdn.jsdelivr.net/npm/barcode-detector@3.2.5/dist/es/ponyfill.min.js';
  const BARCODE_WIDTH = 1920;
  const BARCODE_STEPS = [0, 30, 60, 90, 120, 150];
  const BARCODE_KEEP_MS = 1200;

  function topEdgeAngle(points) {
    const [a, b, c, d] = points;
    return Math.atan2((a.y + b.y) / 2 - (d.y + c.y) / 2, (a.x + b.x) / 2 - (d.x + c.x) / 2);
  }

  const QR_KEEP_MS = 300;

  class QRDetector {
    constructor() {
      this.detector = null;
      this.state = 'idle';
      this.busy = false;
      this.found = [];
      this.foundAt = -Infinity;
    }

    async start() {
      if (this.state !== 'idle') return;
      this.state = 'loading';
      try {
        const { BarcodeDetector } = await import(BARCODE_MODULE);
        this.detector = new BarcodeDetector({ formats: ['qr_code'] });
        this.state = 'ready';
      } catch (error) {
        console.error('Fast QR reader could not be loaded:', error);
        this.state = 'failed';
      }
    }

    update(source, now) {
      if (this.state !== 'ready' || this.busy) return;
      this.busy = true;
      this.detector.detect(source)
        .then((codes) => {
          this.found = codes.map((code) => {
            const [a, b, c, d] = code.cornerPoints;
            return { data: code.rawValue, location: { topLeftCorner: a, topRightCorner: b, bottomRightCorner: c, bottomLeftCorner: d } };
          });
          this.foundAt = now;
        })
        .catch((error) => console.error('QR scan failed:', error))
        .finally(() => { this.busy = false; });
    }

    current(now) {
      return now - this.foundAt < QR_KEEP_MS ? this.found : [];
    }
  }

  class BarcodeScanner {
    constructor() {
      this.canvas = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.turned = document.createElement('canvas');
      this.turnedCtx = this.turned.getContext('2d', { willReadFrequently: true });
      this.detector = null;
      this.state = 'idle';
      this.busy = false;
      this.found = [];
      this.foundAt = -Infinity;
      this.scale = 1;
    }

    async start() {
      if (this.state !== 'idle') return;
      this.state = 'loading';
      try {
        const { BarcodeDetector } = await import(BARCODE_MODULE);
        this.detector = new BarcodeDetector({ formats: ['code_128'] });
        this.state = 'ready';
      } catch (error) {
        console.error('Barcode support could not be loaded:', error);
        this.state = 'failed';
      }
    }

    reset(videoWidth, videoHeight) {
      this.scale = Math.min(1, BARCODE_WIDTH / videoWidth);
      this.canvas.width = Math.round(videoWidth * this.scale);
      this.canvas.height = Math.round(videoHeight * this.scale);
      const diagonal = Math.ceil(Math.hypot(this.canvas.width, this.canvas.height));
      this.turned.width = diagonal;
      this.turned.height = diagonal;
      this.found = [];
    }

    update(source, now) {
      if (this.state !== 'ready' || this.busy || !this.canvas.width) return;
      this.busy = true;
      this.run(source)
        .then((found) => {
          this.found = found;
          this.foundAt = now;
        })
        .catch((error) => console.error('Barcode scan failed:', error))
        .finally(() => { this.busy = false; });
    }

    current(now) {
      return now - this.foundAt < BARCODE_KEEP_MS ? this.found : [];
    }

    async run(source) {
      this.ctx.drawImage(source, 0, 0, this.canvas.width, this.canvas.height);
      const cx = this.canvas.width / 2;
      const cy = this.canvas.height / 2;
      const half = this.turned.width / 2;
      const hits = [];
      for (const step of BARCODE_STEPS) {
        const angle = (step * Math.PI) / 180;
        this.turnedCtx.setTransform(1, 0, 0, 1, 0, 0);
        this.turnedCtx.fillStyle = '#ffffff';
        this.turnedCtx.fillRect(0, 0, this.turned.width, this.turned.height);
        this.turnedCtx.translate(half, half);
        this.turnedCtx.rotate(-angle);
        this.turnedCtx.drawImage(this.canvas, -cx, -cy);
        for (const code of await this.detector.detect(this.turned)) {
          const points = code.cornerPoints.map((p) => {
            const dx = p.x - half;
            const dy = p.y - half;
            return {
              x: (cx + dx * Math.cos(angle) - dy * Math.sin(angle)) / this.scale,
              y: (cy + dx * Math.sin(angle) + dy * Math.cos(angle)) / this.scale,
            };
          });
          hits.push({ data: code.rawValue, points });
        }
      }
      return this.merge(hits);
    }

    merge(hits) {
      const groups = [];
      for (const hit of hits) {
        const center = centerOf({ topLeftCorner: hit.points[0], topRightCorner: hit.points[1], bottomRightCorner: hit.points[2], bottomLeftCorner: hit.points[3] });
        const side = Math.hypot(hit.points[1].x - hit.points[0].x, hit.points[1].y - hit.points[0].y) || 1;
        const group = groups.find((g) => g.data === hit.data && Math.hypot(g.center.x - center.x, g.center.y - center.y) < side);
        if (group) group.hits.push({ ...hit, center });
        else groups.push({ data: hit.data, center, hits: [{ ...hit, center }] });
      }
      return groups.map((g) => {
        const sx = g.hits.reduce((sum, h) => sum + Math.cos(2 * topEdgeAngle(h.points)), 0);
        const sy = g.hits.reduce((sum, h) => sum + Math.sin(2 * topEdgeAngle(h.points)), 0);
        const best = g.hits[0].points;
        return {
          data: g.data,
          axis: Math.atan2(sy, sx) / 2,
          location: { topLeftCorner: best[0], topRightCorner: best[1], bottomRightCorner: best[2], bottomLeftCorner: best[3] },
        };
      });
    }
  }

  global.QRScanner = QRScanner;
  global.QRDetector = QRDetector;
  global.BarcodeScanner = BarcodeScanner;
  global.qrFacingOf = facingOf;
  global.qrCenterOf = centerOf;
  global.qrSideOf = sideOf;
})(typeof window !== 'undefined' ? window : globalThis);
