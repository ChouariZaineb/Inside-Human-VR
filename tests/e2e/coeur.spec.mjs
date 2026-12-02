import { test, expect } from '@playwright/test';
import { aim, enterVR, installQuest3, openApp, press, worldPosition } from './helpers.mjs';

test('cœur : le rendu, les vues anatomiques et le zoom préservent la mission et le score', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.app?.levels?.currentId), { timeout: 30_000 }).toBe('home');
  await page.evaluate(async () => {
    await window.app.levels.load('heart');
    document.getElementById('home').hidden = true;
  });
  const renderSamples = [];
  for (const view of ['heart', 'vessels', 'circuit']) {
    const metrics = await page.evaluate(async (id) => {
      const { engine, levels } = window.app;
      levels.current._showView(id);
      const frames = [];
      await new Promise((resolve) => {
        const sample = (time) => {
          frames.push(time);
          if (frames.length < 25) requestAnimationFrame(sample);
          else resolve();
        };
        requestAnimationFrame(sample);
      });
      return { view: id, avgFrameMs: (frames.at(-1) - frames[4]) / 20, triangles: engine.renderer.info.render.triangles };
    }, view);
    renderSamples.push(metrics);
    const path = testInfo.outputPath(`${view}.png`);
    await page.screenshot({ path });
    await testInfo.attach(view, { path, contentType: 'image/png' });
  }
  await testInfo.attach('mesures', { body: JSON.stringify(renderSamples, null, 2), contentType: 'application/json' });
  const setup = await page.evaluate(async () => {
    const { levels } = window.app;
    const level = levels.current;
    level._showView('heart');
    const views = [...level.views.keys()];
    level.onSelect(level.rotateButton.mesh);
    const angle = level.display.rotation.y;
    level.onSelect(level.viewButton.mesh);
    const switchedTo = level.view;
    const overviewHasHeart = level.overviewHeart.parent === level.views.get('vessels');
    level.onSelect(level.filterButton.mesh);
    const visibleVessels = level.vesselMeshes.filter((mesh) => mesh.visible).map((mesh) => mesh.material.name);
    level.onSelect(level.zoomButton.mesh);
    const zoom = level.display.scale.x;
    level.onSelect(level.button.mesh);
    const exploration = level.view;
    level.onSelect(level.elements.get('mitral_valve'));
    level.onSelect(level.button.mesh);
    return { views, angle, switchedTo, overviewHasHeart, visibleVessels, zoom, exploration, viewDuringMission: level.view };
  });
  expect(setup.views).toEqual(['heart', 'vessels', 'circuit']);
  expect(setup.switchedTo).toBe('vessels');
  expect(setup.overviewHasHeart).toBe(true);
  expect(setup.visibleVessels).toEqual(['Artery']);
  expect(setup.angle).toBeCloseTo(Math.PI / 4);
  expect(setup.zoom).toBeGreaterThan(1);
  expect(setup.exploration).toBe('circuit');
  expect(setup.viewDuringMission).toBe('circuit');
  await expect.poll(() => page.evaluate(() => window.app.levels.current.circuit.group
    .getObjectByName('globules-rouges').userData.modelSource)).toBe('blender-glb');

  const result = await page.evaluate(() => {
    const { levels, gameState } = window.app;
    const level = levels.current;
    level.onSelect(level.elements.get('tricuspid_valve'));
    const progressAfterValve = level.progress;
    for (const id of ['vena_cava', 'right_atrium', 'right_ventricle', 'pulmonary_artery']) {
      level.onSelect(level.elements.get(id));
    }
    return { progressAfterValve, result: gameState.results.heart, lungsUnlocked: gameState.isUnlocked('lungs') };
  });
  expect(result.progressAfterValve).toBe(0);
  expect(result.result).toMatchObject({ score: 100, correct: 4, errors: 0 });
  expect(result.lungsUnlocked).toBe(true);
  expect(errors).toEqual([]);
});

test('cœur : le réticule et le clic en mode bureau activent le zoom', async ({ page }) => {
  await openApp(page, '/?level=heart');
  await page.getByRole('button', { name: /Mode bureau/ }).click();
  await expect.poll(() => page.evaluate(() => window.app.desktop.isLocked)).toBe(true);
  await page.evaluate(() => {
    const { engine, levels } = window.app;
    const camera = engine.camera;
    const button = levels.current.zoomButton.mesh;
    camera.lookAt(button.getWorldPosition(camera.position.clone()));
  });
  await expect.poll(() => page.evaluate(() => window.app.interaction._hits.get('desktop')?.object
    === window.app.levels.current.zoomButton.mesh)).toBe(true);
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.app.levels.current.zoomed)).toBe(true);
});

test('cœur : la manette XR sélectionne les commandes et valide la circulation', async ({ page }) => {
  await installQuest3(page);
  await openApp(page, '/?level=heart');
  await enterVR(page);
  const select = async (expression) => {
    await aim(page, 'right', await worldPosition(page, expression));
    await press(page, 'right', 'trigger');
  };
  const level = 'window.app.levels.current';
  await select(`${level}.zoomButton.mesh`);
  await expect.poll(() => page.evaluate(() => window.app.levels.current.zoomed)).toBe(true);
  await select(`${level}.button.mesh`);
  await select(`${level}.button.mesh`);
  for (const id of ['vena_cava', 'right_atrium', 'right_ventricle', 'pulmonary_artery']) {
    await select(`${level}.elements.get('${id}')`);
  }
  await expect.poll(() => page.evaluate(() => window.app.gameState.results.heart?.score)).toBe(100);
});
