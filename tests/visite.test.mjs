import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventBus, EVENTS } from '../src/systems/EventBus.mjs';
import { GameState, PHASE } from '../src/data/GameState.mjs';

test('La visite guidée suspend la mission puis la rend intacte', () => {
  let now = 0;
  const bus = new EventBus();
  const state = new GameState(bus, () => now);
  const changes = [];
  bus.on(EVENTS.STATE_CHANGED, ({ to }) => changes.push(to));

  state.startLevel('lungs');
  state.setPhase(PHASE.EXPLORATION);
  state.setPhase(PHASE.MISSION);
  now = 10_000;
  state.recordCorrect();

  assert.equal(state.enterTour(), true);
  assert.equal(state.phase, PHASE.TOUR);
  assert.throws(() => state.recordCorrect(), /seulement pendant la mission/);
  assert.equal(state.enterTour(), false, 'pas de visite dans la visite');

  now = 190_000; // trois minutes de visite
  state.exitTour();
  assert.equal(state.phase, PHASE.MISSION);
  assert.equal(state.correct, 1);
  assert.equal(state.elapsedSeconds, 10, 'le chrono de mission ne compte pas la visite');
  assert.deepEqual(changes.slice(-2), [PHASE.TOUR, PHASE.MISSION]);
});

test('La visite ne démarre pas hors niveau', () => {
  const state = new GameState(new EventBus());
  assert.equal(state.enterTour(), false);
  state.exitTour();
  assert.equal(state.phase, PHASE.IDLE);
});

test('levels.json décrit les 9 chapitres de la visite des poumons', () => {
  const data = JSON.parse(readFileSync(new URL('../public/assets/content/levels.json', import.meta.url), 'utf-8'));
  const chapters = data.levels.find((level) => level.id === 'lungs').apercu.chapitres;
  assert.equal(chapters.length, 9);
  for (const chapter of chapters) {
    assert.ok(chapter.id && chapter.titre && chapter.texte, `chapitre incomplet : ${chapter.id}`);
    assert.ok(chapter.duree >= 15 && chapter.duree <= 25, `durée hors limites : ${chapter.id}`);
  }
  const total = chapters.reduce((sum, chapter) => sum + chapter.duree, 0);
  assert.ok(total >= 150 && total <= 210, `durée totale ${total} s`);
});
