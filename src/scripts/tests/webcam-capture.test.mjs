import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WebcamHandTracking } from '../webcam/WebcamHandTracking.mjs';
import { webcamHand } from './fixtures/webcam-landmarks.mjs';

function setup(overrides = {}) {
  let time = 100, next = 0, stopped = 0, closed = 0, detected = 0;
  const frames = [], states = [], requests = [], pending = new Map();
  const track = Object.assign(new EventTarget(), { stop() { stopped++; } });
  const stream = {getTracks: () => [track], getVideoTracks: () => [track]};
  const video = {srcObject: null, currentTime: 0, readyState: 4, videoWidth:640, videoHeight:480,
    async play() {}, pause() {}};
  const detector = {detectForVideo() { detected++; return {landmarks:[webcamHand()], handedness:[[{categoryName:'Left'}]]}; }, close() { closed++; }};
  const capture = new WebcamHandTracking({ video, onFrame: f => frames.push(f), onState: s => states.push(s),
    mediaDevices:{ async getUserMedia(options) { requests.push(options); return stream; }, async enumerateDevices() { return [{kind:'audioinput'},{kind:'videoinput',deviceId:'test'}]; } },
    createDetector: async () => detector, now: () => time,
    schedule: cb => { pending.set(++next, cb); return next; }, cancel: id => pending.delete(id), ...overrides });
  return {capture, video, track, stream, detector, frames, states, requests, pending,
    counts: () => ({stopped,closed,detected}), tick(ms, fresh = true) { time += ms; if (fresh) video.currentTime += ms/1000; const [id, cb] = pending.entries().next().value; pending.delete(id); cb(); }};
}

test('webcam : activation explicite, choix caméra, pas de micro, inférence limitée aux nouvelles images', async () => {
  const s = setup();
  assert.equal(s.requests.length, 0);
  assert.equal(await s.capture.start('test'), true);
  assert.equal(s.requests[0].audio, false);
  assert.deepEqual(s.requests[0].video.deviceId,{exact:'test'});
  assert.equal((await s.capture.listCameras()).length,1);
  s.tick(50); s.tick(10,false); s.tick(60,false); s.tick(60);
  assert.equal(s.frames.length,2);
  assert.equal(s.frames[0].landmarks[0].length,21);
  assert.ok(s.frames[1].inferenceHz > 0);
  assert.equal(s.frames[0].width,640);
  s.capture.stop();
  assert.deepEqual(s.counts(),{stopped:1,closed:1,detected:2});
  assert.equal(s.video.srcObject,null);
  assert.equal(s.pending.size,0);
  assert.equal(s.states.at(-1).state,'idle');
});

test('webcam : refus de permission sans démarrage de modèle', async () => {
  let load = 0;
  const s = setup({mediaDevices:{async getUserMedia(){throw Object.assign(new Error('refus'),{name:'NotAllowedError'});}},createDetector:async()=>{load++;}});
  assert.equal(await s.capture.start(),false);
  assert.equal(load,0);
  assert.equal(s.states.at(-1).state,'error');
  assert.match(s.states.at(-1).message,/refusé/);
  assert.equal(s.pending.size,0);
});

test('webcam : fermeture pendant la permission libère le flux tardif', async () => {
  let grant, loads = 0;
  const s = setup({mediaDevices:{getUserMedia:()=>new Promise(resolve=>{grant=resolve;})},createDetector:async()=>{loads++;}});
  const request = s.capture.start();
  s.capture.stop(); grant(s.stream);
  assert.equal(await request,false);
  assert.equal(s.counts().stopped,1);
  assert.equal(loads,0);
  assert.equal(s.video.srcObject,null);
});

test('webcam : fermeture pendant le chargement du modèle libère le détecteur tardif', async () => {
  let finish;
  const s = setup({createDetector:()=>new Promise(resolve=>{finish=resolve;})});
  const request = s.capture.start();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(typeof finish,'function');
  s.capture.stop(); finish(s.detector);
  assert.equal(await request,false);
  assert.deepEqual(s.counts(),{stopped:1,closed:1,detected:0});
  assert.equal(s.pending.size,0);
});

test('webcam : échec du modèle libère la caméra', async () => {
  const s = setup({createDetector:async()=>{throw new Error('modèle inaccessible');}});
  assert.equal(await s.capture.start(),false);
  assert.equal(s.counts().stopped,1);
  assert.equal(s.video.srcObject,null);
  assert.match(s.states.at(-1).message,/modèle inaccessible/);
});

test('webcam : interruption de la piste et échec d’inférence arrêtent les ressources', async () => {
  const s = setup(); await s.capture.start();
  s.track.dispatchEvent(new Event('ended'));
  assert.equal(s.states.at(-1).state,'error'); assert.equal(s.pending.size,0);
  assert.equal(s.counts().closed,1);
  const t = setup({createDetector:async()=>({detectForVideo(){throw new Error('inférence');},close(){}})});
  await t.capture.start(); t.tick(50);
  assert.equal(t.states.at(-1).state,'error'); assert.equal(t.pending.size,0); assert.equal(t.video.srcObject,null);
});
