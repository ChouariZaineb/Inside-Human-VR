import { test, expect } from '@playwright/test';
import { aim, enterVR, installQuest3, openApp, press, worldPosition } from './helpers.mjs';

test('respiration : le GLB, les voies schématiques et les échanges sont explorables au réticule', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openApp(page);
  await page.evaluate(async () => {
    window.app.gameState.unlock('lungs');
    await window.app.levels.load('lungs');
  });
  await page.getByRole('button', { name: /Mode bureau/ }).click();
  await expect.poll(() => page.evaluate(() => window.app.desktop.isLocked)).toBe(true);

  const select = async (name) => {
    await page.evaluate((target) => {
      const { engine, levels } = window.app;
      const level = levels.current;
      const mesh = level.atlasTools[target]?.mesh ?? level.atlas.markers.find((marker) => marker.name.endsWith(`-${target}`));
      engine.camera.lookAt(mesh.getWorldPosition(engine.camera.position.clone()));
    }, name);
    await expect.poll(() => page.evaluate((target) => {
      const { levels, interaction } = window.app;
      const level = levels.current;
      const hit = interaction._hits.get('desktop')?.object;
      return Boolean(hit && (hit === level.atlasTools[target]?.mesh || hit.name.endsWith(`-${target}`)));
    }, name)).toBe(true);
    await page.mouse.down();
    await page.mouse.up();
  };

  const capture = async (name) => {
    await page.evaluate(() => window.app.engine.camera.rotation.set(0, 0, 0));
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
  };

  await capture('vue-anatomique');
  await select('right');
  await select('zoom');
  await expect.poll(() => page.evaluate(() => window.app.levels.current.atlasZoom)).toBe(true);
  await select('rotate');
  await expect.poll(() => page.evaluate(() => window.app.levels.current.atlas.group.rotation.y)).toBeCloseTo(Math.PI / 4);
  await select('view');
  await expect.poll(() => page.evaluate(() => window.app.levels.current.respiratoryView)).toBe('interior');
  await capture('voies-aeriennes');
  await select('terminal');
  await select('alveoli');
  await select('capillaries');

  const measurements = await page.evaluate(() => {
    const { levels, engine } = window.app;
    const atlas = levels.current.atlas;
    const model = atlas.group.getObjectByName('lungs');
    const diaphragm = model.getObjectByName('diaphragme-schéma');
    atlas.update(0, 0);
    const relaxed = diaphragm.position.y;
    atlas.update(0, 1.6);
    return {
      lobes: Boolean(model.children.find((object) => object.userData.tissue)),
      sacs: atlas.interior.group.getObjectByName('alveoles-sacs').count,
      capillaries: atlas.interior.group.getObjectByName('capillaires-pulmonaires').count,
      routes: atlas.interior.airflow.length,
      descent: relaxed - diaphragm.position.y,
      triangles: engine.renderer.info.render.triangles,
    };
  });
  expect(measurements.lobes).toBe(true);
  expect(measurements.sacs).toBeGreaterThan(0);
  expect(measurements.capillaries).toBeGreaterThan(0);
  expect(measurements.routes).toBeGreaterThan(0);
  expect(measurements.descent).toBeGreaterThan(0);
  await testInfo.attach('mesures', { body: JSON.stringify(measurements), contentType: 'application/json' });

  await select('view');
  await expect.poll(() => page.evaluate(() => window.app.levels.current.respiratoryView)).toBe('exchange');
  const demonstration = await page.evaluate(() => {
    const level = window.app.levels.current;
    level.onUpdate(0, 0.9);
    return level.demonstration.map(({ molecule, destination }) => {
      return !molecule.done && molecule.group.position.distanceTo(destination) < molecule.home.distanceTo(destination);
    });
  });
  expect(demonstration).toEqual([true, true]);
  await capture('echanges-gazeux');
  expect(errors).toEqual([]);
});

test('respiration : la gâchette VR ouvre la vue intérieure et sélectionne un repère', async ({ page }) => {
  await installQuest3(page);
  await openApp(page);
  await page.evaluate(async () => {
    window.app.gameState.unlock('lungs');
    await window.app.levels.load('lungs');
  });
  await enterVR(page);
  const level = 'window.app.levels.current';
  const select = async (expression) => {
    await aim(page, 'right', await worldPosition(page, expression));
    await press(page, 'right', 'trigger');
  };
  await select(`${level}.atlasTools.view.mesh`);
  await expect.poll(() => page.evaluate(() => window.app.levels.current.atlas.interior.lod)).toBe(3);
  const marker = `${level}.atlas.markers.find(marker => marker.name.endsWith('-alveoli'))`;
  await aim(page, 'right', await worldPosition(page, marker));
  await expect.poll(() => page.evaluate(() => window.app.levels.current.atlas.markers
    .find((mesh) => mesh.name.endsWith('-alveoli')).userData.hovered)).toBe(true);
  await press(page, 'right', 'trigger');
  await select(`${level}.atlasTools.view.mesh`);
  await expect.poll(() => page.evaluate(() => window.app.levels.current.respiratoryView)).toBe('exchange');
});
