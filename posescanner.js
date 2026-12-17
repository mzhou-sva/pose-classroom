(function (global) {
  const HERE = typeof document !== 'undefined' && document.currentScript ? new URL('.', document.currentScript.src).href : '';
  const SOURCES = [
    { name: 'local', base: `${HERE}vendor/mediapipe`, model: (kind) => `${HERE}vendor/mediapipe/pose_landmarker_${kind}.task` },
    {
      name: 'online',
      base: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14',
      model: (kind) => `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${kind}/float16/1/pose_landmarker_${kind}.task`,
    },
  ];
  const KINDS = ['full', 'lite'];
  const MAX_PEOPLE = 4;
  const CONFIDENCE = 0.3;
  const LINKS = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [0, 11], [0, 12]];

  class PoseScanner {
    constructor() {
      this.state = 'idle';
      this.model = null;
      this.kind = '';
      this.source = '';
      this.error = '';
      this.lastTime = -1;
      this.lastStamp = 0;
      this.last = [];
      this.misses = 0;
    }

    async load(source, kind) {
      const vision = await import(`${source.base}/vision_bundle.mjs`);
      const files = await vision.FilesetResolver.forVisionTasks(`${source.base}/wasm`);
      const options = {
        baseOptions: { modelAssetPath: source.model(kind) },
        runningMode: 'VIDEO',
        numPoses: MAX_PEOPLE,
        minPoseDetectionConfidence: CONFIDENCE,
        minPosePresenceConfidence: CONFIDENCE,
        minTrackingConfidence: CONFIDENCE,
      };
      try {
        return await vision.PoseLandmarker.createFromOptions(files, { ...options, baseOptions: { ...options.baseOptions, delegate: 'GPU' } });
      } catch (error) {
        return vision.PoseLandmarker.createFromOptions(files, options);
      }
    }

    async start() {
      if (this.state === 'loading' || this.state === 'ready') return;
      this.state = 'loading';
      this.error = '';
      for (const source of SOURCES) {
        for (const kind of KINDS) {
          try {
            this.model = await this.load(source, kind);
            this.kind = kind;
            this.source = source.name;
            this.state = 'ready';
            return;
          } catch (error) {
            console.error(`Pose model unavailable (${source.name}, ${kind}):`, error);
            this.error = String((error && error.message) || error).slice(0, 120);
          }
        }
      }
      this.state = 'failed';
    }

    detect(video, now) {
      if (this.state !== 'ready' || video.currentTime === this.lastTime) return this.last;
      this.lastTime = video.currentTime;
      const stamp = Math.max(now, this.lastStamp + 1);
      this.lastStamp = stamp;
      try {
        this.last = this.model.detectForVideo(video, stamp).landmarks || [];
        this.misses = 0;
      } catch (error) {
        this.misses += 1;
        this.error = String((error && error.message) || error).slice(0, 120);
        if (this.misses > 15) this.last = [];
      }
      return this.last;
    }
  }

  global.PoseScanner = PoseScanner;
  global.POSE_LINKS = LINKS;
})(typeof window !== 'undefined' ? window : globalThis);
