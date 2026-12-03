import { test, expect } from '@playwright/test';
import { aim, enterDesktop, enterVR, installQuest3, openApp, press, selectAtReticle, worldPosition } from './helpers.mjs';

async function openBrain(page) {
  await openApp(page);
  await page.evaluate(async () => {
    window.app.gameState.unlock('brain');
    await window.app.levels.load('brain');
  });
}

test('nerveux : atlas, neurone et réflexe en WebGPU au réticule', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openBrain(page);
  await enterDesktop(page);
  const target = (name) => `window.app.levels.current.controls['${name}']?.mesh ?? window.app.levels.current.atlas[window.app.levels.current.view].targets.find(o => o.name === 'nerveux-${name}')`;
  const select = (name) => selectAtReticle(page, target(name));
  const measures = [];
  const capture = async (name) => {
    measures.push(await page.evaluate(async (label) => {
      const { engine } = window.app;
      engine.camera.rotation.set(0, 0, 0);
      const frames = [];
      await new Promise((resolve) => {
        function tick(time) {
          frames.push(time);
          if (frames.length < 18) requestAnimationFrame(tick);
          else resolve();
        }
        requestAnimationFrame(tick);
      });
      return { label, triangles: engine.renderer.info.render.triangles, intervalMs: (frames.at(-1) - frames[5]) / 12 };
    }, name));
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
  };
  expect(await page.evaluate(() => window.app.levels.current.atlas.hasBrain)).toBe(true);
  await capture('encephale-anterieur');
  await select('frontal');
  await select('zoom');
  await expect.poll(() => page.evaluate(() => window.app.levels.current.display.scale.x)).toBeGreaterThan(1);
  for (let i = 0; i < 4; i++) await select('rotate');
  await expect.poll(() => page.evaluate(() => window.app.levels.current.display.rotation.y)).toBeCloseTo(Math.PI);
  await capture('encephale-posterieur');
  await select('occipital');
  await select('view');
  await expect.poll(() => page.evaluate(() => Boolean(window.app.levels.current.atlas.neuron.group.getObjectByName('neurone-glb-detail')))).toBe(true);
  await select('myeline');
  await select('fire');
  await expect.poll(() => page.evaluate(() => window.app.levels.current.atlas.neuron.group
    .getObjectByName('neurotransmetteurs-schéma').visible), { intervals: [60, 100] }).toBe(true);
  await capture('neurone-et-synapse');
  await select('view');
  // Les étapes du réflexe ne durent que quelques images (l'étape 2 dure 0,72 s) : interroger la page de
  // temps en temps peut en sauter une sur une machine lente (CI). On les enregistre donc à CHAQUE image,
  // dans la page, avant de déclencher le stimulus, puis on vérifie l'ordre complet 0 → 1 → 2.
  await page.evaluate(() => {
    const reflex = window.app.levels.current.atlas.reflex;
    const stages = window.__reflexStages = [];
    (function record() {
      if (stages.at(-1) !== reflex.stage) stages.push(reflex.stage);
      if (!stages.includes(2)) requestAnimationFrame(record);
    })();
  });
  await select('stimulus');
  await expect.poll(() => page.evaluate(() => window.__reflexStages.includes(2)), { timeout: 60_000 }).toBe(true);
  expect((await page.evaluate(() => window.__reflexStages)).filter((stage) => stage >= 0)).toEqual([0, 1, 2]);
  await capture('arc-reflexe');
  expect(await page.evaluate(() => window.app.gameState.results.brain)).toBeUndefined();
  expect(errors).toEqual([]);
  await testInfo.attach('mesures', { body: JSON.stringify(measures, null, 2), contentType: 'application/json' });
});

test('nerveux : la gâchette Quest explore le réflexe puis termine la mission intacte', async ({ page }) => {
  await installQuest3(page);
  await openBrain(page);
  await enterVR(page);
  const level = 'window.app.levels.current';
  const select = async (expression) => {
    await aim(page, 'right', await worldPosition(page, expression));
    await press(page, 'right', 'trigger');
  };
  await select(`${level}.controls.view.mesh`);
  await select(`${level}.controls.view.mesh`);
  await select(`${level}.controls.fire.mesh`);
  await expect.poll(() => page.evaluate(() => window.app.levels.current.atlas.reflex.stage)).toBeGreaterThanOrEqual(0);
  await select(`${level}.button.mesh`);
  await select(`${level}.button.mesh`);
  await expect.poll(() => page.evaluate(() => window.app.levels.current.view)).toBe('mission');
  for (const id of ['sensory_neuron', 'relay_neuron', 'motor_neuron']) {
    await select(`${level}.elements.get('${id}')`);
  }
  await expect.poll(() => page.evaluate(() => window.app.gameState.results.brain)).toMatchObject({ score: 100, errors: 0, correct: 3 });
  await page.reload();
  await expect.poll(() => page.evaluate(() => window.app?.gameState?.results.brain?.score)).toBe(100);
});