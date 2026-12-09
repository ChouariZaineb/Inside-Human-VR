/** Acquisition locale et inférence MediaPipe. Aucun flux vidéo n'est envoyé au CDN. */
const VERSION = '0.10.21';
const CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}`;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export async function createHandLandmarker() {
  // Import volontairement tardif : le bureau classique et la VR ne chargent pas MediaPipe.
  const url = `${CDN}/vision_bundle.mjs`;
  const { FilesetResolver, HandLandmarker } = await import(/* @vite-ignore */ url);
  const files = await FilesetResolver.forVisionTasks(`${CDN}/wasm`);
  // CPU par défaut pour éviter de concurrencer le moteur WebGPU avec un contexte GPU supplémentaire.
  return HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' }, runningMode: 'VIDEO',
    numHands: 2, minHandDetectionConfidence: 0.55, minHandPresenceConfidence: 0.55,
    minTrackingConfidence: 0.55
  });
}

function stopStream(stream) { for (const track of stream?.getTracks() ?? []) track.stop(); }
function closeDetector(detector) { try { detector?.close(); } catch { /* déjà fermé */ } }
function describeError(error) {
  const known = { NotAllowedError: 'Accès caméra refusé. Autorisez la caméra dans Chrome puis réessayez.',
    NotFoundError: 'Aucune caméra détectée.', NotReadableError: 'Caméra indisponible ou utilisée par une autre application.',
    OverconstrainedError: 'Caméra sélectionnée indisponible.' };
  return known[error?.name] ?? `Impossible de démarrer ou de maintenir le suivi : ${error?.message ?? 'erreur inconnue'}`;
}

export class WebcamHandTracking {
  constructor({ video, onFrame, onState, mediaDevices = globalThis.navigator?.mediaDevices,
    createDetector = createHandLandmarker, now = () => performance.now(),
    schedule = callback => requestAnimationFrame(callback), cancel = id => cancelAnimationFrame(id),
    minInterval = 50 } = {}) {
    Object.assign(this, { video, onFrame, onState, mediaDevices, createDetector, now, schedule, cancel, minInterval });
    this.generation = 0;
    this.current = null;
  }
  async listCameras() {
    return (await this.mediaDevices?.enumerateDevices?.() ?? []).filter(device => device.kind === 'videoinput');
  }
  async start(deviceId = '') {
    this.stop(false);
    const attempt = { generation: ++this.generation, stream: null, detector: null, frameId: null,
      lastVideoTime: -1, lastTime: -Infinity, rate: null, ended: [] };
    this.current = attempt;
    const valid = () => this.current === attempt;
    this.onState({ state: 'loading', message: 'Autorisation de la webcam…' });
    try {
      if (!this.mediaDevices?.getUserMedia) throw new Error('Caméra inaccessible : utilisez localhost ou HTTPS dans un navigateur compatible.');
      const stream = await this.mediaDevices.getUserMedia({ audio: false, video: {
        width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 },
        ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' })
      }});
      if (!valid()) { stopStream(stream); return false; }
      attempt.stream = stream;
      for (const track of stream.getVideoTracks()) {
        const ended = () => { if (valid()) this.fail(attempt, new Error('La caméra a été déconnectée.')); };
        track.addEventListener?.('ended', ended);
        attempt.ended.push([track, ended]);
      }
      this.video.srcObject = stream;
      await this.video.play();
      if (!valid()) return false;
      this.onState({ state: 'loading', message: 'Chargement du modèle MediaPipe…' });
      const detector = await this.createDetector();
      if (!valid()) { closeDetector(detector); return false; }
      attempt.detector = detector;
      this.onState({ state: 'active', message: 'Webcam active — traitement local' });
      if (valid()) this.queue(attempt);
      return valid();
    } catch (error) {
      if (valid()) this.fail(attempt, error);
      return false;
    }
  }
  queue(attempt) {
    attempt.frameId = this.schedule(() => {
      attempt.frameId = null;
      if (this.current !== attempt) return;
      try {
        const timestamp = this.now();
        const videoTime = this.video.currentTime;
        if (this.video.readyState >= 2 && this.video.videoWidth > 0 && this.video.videoHeight > 0 &&
            videoTime !== attempt.lastVideoTime && timestamp - attempt.lastTime >= this.minInterval) {
          const elapsed = timestamp - attempt.lastTime;
          const result = attempt.detector.detectForVideo(this.video, timestamp);
          const inferenceMs = Math.max(0, this.now() - timestamp);
          if (Number.isFinite(elapsed) && elapsed > 0) {
            const rate = 1000 / elapsed;
            attempt.rate = attempt.rate === null ? rate : 0.8 * attempt.rate + 0.2 * rate;
          }
          attempt.lastTime = timestamp;
          attempt.lastVideoTime = videoTime;
          this.onFrame({ landmarks: result.landmarks ?? [], handedness: result.handedness ?? result.handednesses ?? [],
            timestamp, width: this.video.videoWidth, height: this.video.videoHeight,
            inferenceMs, inferenceHz: attempt.rate });
        }
        if (this.current === attempt) this.queue(attempt);
      } catch (error) { if (this.current === attempt) this.fail(attempt, error); }
    });
  }
  fail(attempt, error) {
    if (this.current !== attempt) return;
    this.stop(false);
    this.onState({ state: 'error', message: describeError(error) });
  }
  stop(notify = true) {
    const attempt = this.current;
    this.current = null;
    this.generation++;
    if (attempt) {
      if (attempt.frameId !== null) this.cancel(attempt.frameId);
      for (const [track, listener] of attempt.ended) track.removeEventListener?.('ended', listener);
      stopStream(attempt.stream);
      closeDetector(attempt.detector);
      if (this.video.srcObject === attempt.stream) {
        this.video.pause();
        this.video.srcObject = null;
      }
    }
    if (notify) this.onState({ state: 'idle', message: 'Caméra arrêtée.' });
  }
}
