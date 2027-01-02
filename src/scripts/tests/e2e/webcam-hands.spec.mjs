import { test, expect } from '@playwright/test';
import { openApp } from './helpers.mjs';
import { webcamHand } from '../fixtures/webcam-landmarks.mjs';

// Double MediaPipe et flux vidéo synthétique : ce scénario ne valide pas l'IA ni une webcam physique.
async function fakeCapture(page, denied = false) {
  await page.addInitScript(({denied}) => {
    window.__webcamTest = { requests: 0, landmarks: [], stream: null };
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable:true, value: async options => {
      window.__webcamTest.requests++;
      if (denied) throw new DOMException('permission de test refusée','NotAllowedError');
      const canvas = document.createElement('canvas'); canvas.width=640; canvas.height=480;
      const context=canvas.getContext('2d');
      const stream=canvas.captureStream(25); window.__webcamTest.stream=stream;
      let n=0; const timer=setInterval(()=>{
        if (stream.getTracks().every(track=>track.readyState==='ended')) {clearInterval(timer);return;}
        context.fillStyle = n++%2 ? '#224466' : '#335577'; context.fillRect(0,0,640,480);
      },40);
      return stream;
    }});
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', {configurable:true,value:async()=>[]});
  },{denied});
  await page.route('**/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs',route=>route.fulfill({
    contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:`
      export const FilesetResolver={forVisionTasks:async()=>({})};
      export const HandLandmarker={createFromOptions:async()=>({close(){},detectForVideo(){
        return {landmarks:window.__webcamTest.landmarks, handedness:[[{categoryName:'Left'}]]};
      }})};`
  }));
}

test('webcam : pointage et pincement dans le vrai niveau bureau, arrêt des pistes', async ({page})=>{
  await fakeCapture(page);
  await openApp(page,'./?level=heart');
  expect(await page.evaluate(()=>window.__webcamTest.requests)).toBe(0);
  await page.locator('#btn-webcam-hands').click();
  const panel=page.locator('.webcam-hands');
  await expect(panel).toHaveAttribute('data-state','active');
  await expect(page.locator('#home')).toBeHidden();
  const pose=(ratio)=>webcamHand({aspect:4/3,size:0.13,x:0.5+0.33*0.13/(4/3),y:0.5+1.69*0.13,pinchRatio:ratio});
  await page.evaluate(landmarks=>{
    const {engine,levels}=window.app, webcam=window.app.webcam();
    // Sécurité normale : main perdue après 300 à 450 ms sans image. La CI, sans carte graphique, dépasse ce délai à
    // chaque image ; on l'allonge ici, les tests unitaires de WebcamHandGestures vérifient la vraie valeur.
    webcam.frameTimeout=webcam.gestures.options.maxFrameGapMs=10_000;
    engine.camera.lookAt(levels.current.zoomButton.mesh.getWorldPosition(engine.camera.position.clone()));
    window.__webcamTest.landmarks=[landmarks];
  },pose(0.75));
  await expect(panel.locator('[data-points]')).toContainText('21/21');
  // Le pointeur lissé rejoint la cible en plusieurs images : long quand il y a peu d'images par seconde (CI).
  await expect.poll(()=>page.evaluate(()=>window.app.interaction.getPointed('webcam')===window.app.levels.current.zoomButton.mesh),{timeout:60_000}).toBe(true);
  await page.waitForTimeout(300); // ouverture préalable et stabilisation du filtre
  await page.evaluate(landmarks=>{window.__webcamTest.landmarks=[landmarks];},pose(0.05));
  await expect(panel.locator('[data-gesture]')).toHaveText('Pincement');
  await page.evaluate(landmarks=>{window.__webcamTest.landmarks=[landmarks];},pose(0.75));
  await expect.poll(()=>page.evaluate(()=>window.app.levels.current.zoomed),{timeout:60_000}).toBe(true);
  await panel.getByRole('button',{name:'Arrêter le suivi webcam'}).click();
  await expect(panel).toBeHidden();
  await expect(page.locator('#home')).toBeVisible();
  expect(await page.evaluate(()=>window.__webcamTest.stream.getTracks().every(track=>track.readyState==='ended'))).toBe(true);
});

test('webcam : permission refusée, le mode bureau reste accessible', async ({page})=>{
  await fakeCapture(page,true);
  await openApp(page);
  await page.locator('#btn-webcam-hands').click();
  const panel=page.locator('.webcam-hands');
  await expect(panel).toHaveAttribute('data-state','error');
  await expect(panel.locator('[data-state]')).toContainText('refusé');
  await panel.getByRole('button',{name:'Arrêter le suivi webcam'}).click();
  await expect(page.locator('#btn-desktop')).toBeEnabled();
});
