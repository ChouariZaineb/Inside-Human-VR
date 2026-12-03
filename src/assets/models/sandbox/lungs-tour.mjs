// Banc d'essai de la visite guidée du système respiratoire : /assets/models/sandbox/lungs-tour.html
// Paramètres : ?chapter=N (1 à 9) · ?t=S (commence S secondes après le début du chapitre)
//              ?step (temps figé, voix coupée : captures reproductibles) · ?auto (démarre sans le bouton)
// WebGPU obligatoire (pas de repli WebGL), comme l'application.
import * as THREE from 'three/webgpu';
import { LungsTour } from '../../../scripts/systems/LungsTour.mjs';
import { Effects } from '../../../scripts/systems/Effects.mjs';
import { Voice } from '../../../scripts/core/Voice.mjs';
import { AudioManager } from '../../../scripts/core/AudioManager.mjs';
import { EventBus, EVENTS } from '../../../scripts/systems/EventBus.mjs';

// Racine du site, calculée depuis l'adresse de la page (qui est dans assets/models/sandbox/).
// Au build, import.meta.env.BASE_URL vaut './' (base relative de vite.config.mjs) : les chemins partiraient
// du dossier de la page (assets/models/sandbox/assets/…) et ne trouveraient ni missions.json ni les modèles.
// Fonctionne aussi en dev et sous un sous-dossier (GitHub Pages : /Inside-Human-VR/).
const SITE_ROOT = new URL('../../../', location.href).href;

const q = new URLSearchParams(location.search);
const frozen = q.has('step');
const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.getElementById('app').appendChild(renderer.domElement);
await renderer.init();
if (!renderer.backend.isWebGPUBackend) throw new Error('WebGPU est obligatoire : ce navigateur ou cette carte graphique ne le fournit pas (pas de repli WebGL).');

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.01, 200);
const player = new THREE.Group(); // repère de l'utilisateur, comme engine.player
player.add(camera);
scene.add(player);

const bus = new EventBus();
const effects = new Effects({ scene, camera, eventBus: bus });
const voice = new Voice({ eventBus: bus });
const audio = new AudioManager({ eventBus: bus });
audio._camera = camera;

const data = await (await fetch(`${SITE_ROOT}assets/missions/missions.json`)).json();
const chapters = data.levels.find((level) => level.id === 'lungs').apercu.chapitres;
const tour = new LungsTour({ scene, camera, anchor: player, chapters, eventBus: bus, voice: frozen ? null : voice, audio, effects, base: SITE_ROOT });
window.__tour = tour;

// À l'ouverture : le corps complet, cadré, qui tourne doucement ; la première interaction arrête la rotation.
tour.preview();
const stopRotation = () => { tour.autoRotate = false; };
addEventListener('pointerdown', stopRotation, { once: true });
addEventListener('keydown', stopRotation, { once: true });

const first = Math.max(0, Number(q.get('chapter') ?? 1) - 1);
const startTime = Number(q.get('t') ?? 0);
const begin = () => {
  document.getElementById('start')?.remove();
  audio.unlock();
  tour.start(first, { source: 'sandbox' });
  tour.time = startTime;
};
if (q.has('auto') || frozen) begin();
else document.querySelector('#start button').addEventListener('click', begin);
bus.on(EVENTS.LUNGS_TOUR_ENDED, () => { document.getElementById('hud').textContent = 'Visite terminée : rechargez la page pour la relancer.'; });
addEventListener('keydown', (e) => {
  if (e.key === 'v' || e.key === 'V') voice.toggle();
  if (e.key === 'm' || e.key === 'M') audio.toggleMute();
});
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

const hud = document.getElementById('hud');
const timer = new THREE.Timer();
let frames = 0, acc = 0;
window.__ready?.();
renderer.setAnimationLoop(() => {
  timer.update();
  const real = timer.getDelta();
  // Temps figé : la visite reste au même instant (la respiration et l'air bougent à pas fixe).
  if (frozen && tour.active) tour.time = startTime;
  tour.update(frozen ? 1 / 60 : Math.min(real, 0.1));
  effects.update(Math.min(real, 0.1));
  audio.update();
  renderer.render(scene, camera);
  frames++; acc += real;
  if (acc > 0.5) {
    if (tour.active) hud.textContent = `WebGPU · ${Math.round(frames / acc)} i/s · chapitre ${tour.index + 1}/9 · ${tour.time.toFixed(1)} s`;
    frames = 0; acc = 0;
  }
});
