import { test, expect } from '@playwright/test';
import { openApp } from './helpers.mjs';

const currentLevel = (page, id) => expect.poll(() => page.evaluate(() => window.app?.levels?.currentId)).toBe(id);
const action = (page) => page.evaluate(() => {
  const level = window.app.levels.current;
  level.onSelect(level.button.mesh);
});

test('les trois missions se débloquent dans l’ordre et les résultats survivent au rechargement', async ({ page }) => {
  await openApp(page);
  expect(await page.evaluate(() => window.app.gameState.isUnlocked('lungs'))).toBe(false);
  await page.evaluate(async () => { await window.app.levels.load('heart'); });
  await action(page);
  await action(page);
  await page.evaluate(() => {
    const level = window.app.levels.current;
    for (const id of ['vena_cava', 'right_atrium', 'right_ventricle', 'pulmonary_artery']) level.onSelect(level.elements.get(id));
  });
  await action(page);
  await currentLevel(page, 'lungs');
  expect(await page.evaluate(() => window.app.gameState.isUnlocked('brain'))).toBe(false);

  await action(page);
  await action(page);
  for (let i = 0; i < 6; i++) {
    await page.evaluate((index) => {
      const level = window.app.levels.current;
      const molecule = level.molecules[index];
      level.onSelect(molecule.group);
      level.onSelect(level.elements.get(molecule.kind.vers));
    }, i);
    await expect.poll(() => page.evaluate((index) => window.app.levels.current.molecules[index].done, i)).toBe(true);
  }
  await action(page);
  await currentLevel(page, 'brain');

  await action(page);
  await action(page);
  await page.evaluate(() => {
    const level = window.app.levels.current;
    for (const id of ['sensory_neuron', 'relay_neuron', 'motor_neuron']) level.onSelect(level.elements.get(id));
  });
  await action(page);
  await currentLevel(page, 'home');
  await page.reload();
  await currentLevel(page, 'home');
  const results = await page.evaluate(() => window.app.gameState.results);
  expect(results).toMatchObject({
    heart: { score: 100, correct: 4, errors: 0 },
    lungs: { score: 100, correct: 6, errors: 0 },
    brain: { score: 100, correct: 3, errors: 0 },
  });
});

test('les changements de niveau libèrent les ressources et les chargements concurrents restent sérialisés', async ({ page }, testInfo) => {
  await openApp(page);
  const samples = await page.evaluate(async () => {
    const { engine, gameState, interaction, levels, teleport } = window.app;
    gameState.unlock('lungs');
    gameState.unlock('brain');
    const results = [];
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const { renderer } = engine;
    const unloaded = [];
    const changeLevel = async (id) => {
      const previous = levels.current;
      const geometries = new Set();
      const textures = new Set();
      previous?.group?.traverse((object) => {
        if (object.geometry && renderer._geometries.has(object.geometry)) geometries.add(object.geometry);
        for (const material of [].concat(object.material ?? [])) {
          for (const value of Object.values(material)) {
            if (value?.isTexture && renderer._textures.has(value)) textures.add(value);
          }
        }
      });
      const next = await levels.load(id);
      unloaded.push({
        id: previous?.id ?? 'home',
        geometries: geometries.size,
        textures: textures.size,
        geometriesRetained: [...geometries].filter((geometry) => renderer._geometries.has(geometry)).length,
        texturesRetained: [...textures].filter((texture) => renderer._textures.has(texture)).length,
      });
      return next;
    };
    for (let cycle = 0; cycle < 3; cycle++) {
      const heart = await changeLevel('heart');
      heart._showView('vessels');
      await frame();
      heart._showView('circuit');
      await frame();
      const lungs = await changeLevel('lungs');
      lungs._showRespiratoryView('interior');
      await frame();
      const brain = await changeLevel('brain');
      brain._showView('neuron');
      await frame();
      results.push({
        active: engine.scene.children.filter((object) => object.name.startsWith('level-')).map((object) => object.name),
        outside: [...interaction._selectables.keys()].filter((object) => {
          for (let parent = object; parent; parent = parent.parent) {
            if (parent === levels.current.group || parent === teleport.group) return false;
          }
          return true;
        }).length,
        // Compteurs WebGPU de ressources vivantes, distincts de la mémoire totale du GPU.
        geometries: engine.renderer.info.memory.geometries,
        textures: engine.renderer.info.memory.textures,
      });
    }
    await Promise.all(['heart', 'lungs', 'brain'].map((id) => levels.load(id)));
    const concurrent = engine.scene.children.filter((object) => object.name.startsWith('level-')).map((object) => object.name);
    return { results, concurrent, unloaded };
  });
  await testInfo.attach('ressources-WebGPU', { contentType: 'application/json', body: JSON.stringify(samples, null, 2) });
  for (const sample of samples.results) {
    expect(sample.active).toEqual(['level-brain']);
    expect(sample.outside).toBe(0);
  }
  expect(samples.concurrent).toEqual(['level-brain']);
  for (const id of ['heart', 'lungs', 'brain']) {
    expect(samples.unloaded.some((sample) => sample.id === id && sample.geometries > 0 && sample.textures > 0)).toBe(true);
  }
  for (const sample of samples.unloaded) {
    expect(sample.geometriesRetained, sample.id).toBe(0);
    expect(sample.texturesRetained, sample.id).toBe(0);
  }
});

test('les attributions des modèles sont accessibles depuis l’accueil', async ({ page }) => {
  await openApp(page);
  await page.getByText('Crédits et licences des modèles 3D', { exact: true }).click();
  await expect(page.getByRole('link', { name: /Alain Sorazu/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Z-Anatomy/ })).toBeVisible();
});
