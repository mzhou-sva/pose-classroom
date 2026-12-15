(function (global) {
  const BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
  const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
  const MAX_PEOPLE = 4;
  const LINKS = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [0, 11], [0, 12]];

  class PoseScanner {
    constructor() {
      this.state = 'idle';
      this.model = null;
      this.lastTime = -1;
      this.last = [];
    }

    async start() {
      if (this.state !== 'idle') return;
      this.state = 'loading';
      try {
        const vision = await import(`${BASE}/vision_bundle.mjs`);
        const files = await vision.FilesetResolver.forVisionTasks(`${BASE}/wasm`);
        const options = { baseOptions: { modelAssetPath: MODEL }, runningMode: 'VIDEO', numPoses: MAX_PEOPLE };
        try {
          this.model = await vision.PoseLandmarker.createFromOptions(files, { ...options, baseOptions: { ...options.baseOptions, delegate: 'GPU' } });
        } catch (error) {
          this.model = await vision.PoseLandmarker.createFromOptions(files, options);
        }
        this.state = 'ready';
      } catch (error) {
        console.error('Pose model unavailable:', error);
        this.state = 'failed';
      }
    }

    detect(video, now) {
      if (this.state !== 'ready' || video.currentTime === this.lastTime) return this.last;
      this.lastTime = video.currentTime;
      try {
        this.last = this.model.detectForVideo(video, now).landmarks || [];
      } catch (error) {
        this.last = [];
      }
      return this.last;
    }
  }

  global.PoseScanner = PoseScanner;
  global.POSE_LINKS = LINKS;
})(typeof window !== 'undefined' ? window : globalThis);
