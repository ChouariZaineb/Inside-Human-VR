import assert from 'node:assert/strict';
import test from 'node:test';
import { disposeSceneResources } from '../src/core/disposeSceneResources.mjs';

test('géométries, matériaux et cartes partagés ne sont libérés qu’une fois', () => {
  const calls = [];
  const resource = (name, fields = {}) => ({ ...fields, dispose: () => calls.push(name) });
  const surface = resource('texture couleur', { isTexture: true });
  const relief = resource('texture normale', { isTexture: true });
  const geometry = resource('géométrie');
  const solid = resource('matériau', { map: surface, normalMap: relief });
  const second = resource('second matériau', { map: surface });
  const instanced = resource('instances', { isInstancedMesh: true, geometry, material: [solid, second] });
  const children = [instanced, { geometry, material: solid }];
  disposeSceneResources({ traverse: (visit) => children.forEach(visit) });
  assert.deepEqual(calls.sort(), ['géométrie', 'instances', 'matériau', 'second matériau', 'texture couleur', 'texture normale'].sort());
});
