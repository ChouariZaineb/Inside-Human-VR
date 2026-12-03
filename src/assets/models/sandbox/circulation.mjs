// Banc d'essai « poumons et circulation » : /assets/models/sandbox/circulation.html
// Paramètres : ?lod=1|2|3 (niveau de détail forcé, sinon automatique selon la distance)
//              ?cut=1 (coupe : moitié avant des poumons retirée) · ?cam=corps|thorax|bronches|alveoles
// WebGPU obligatoire (pas de repli WebGL), comme l'application.
import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createRealBody } from '../../../scripts/systems/RealBody.mjs';

// Racine du site, calculée depuis l'adresse de la page (qui est dans assets/models/sandbox/).
// Au build, import.meta.env.BASE_URL vaut './' (base relative de vite.config.mjs) : les chemins partiraient
// du dossier de la page (assets/models/sandbox/assets/…) et ne trouveraient ni missions.json ni les modèles.
// Fonctionne aussi en dev et sous un sous-dossier (GitHub Pages : /Inside-Human-VR/).
const SITE_ROOT = new URL('../../../', location.href).href;

const q = new URLSearchParams(location.search);
const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
await renderer.init();
if (!renderer.backend.isWebGPUBackend) throw new Error('WebGPU est obligatoire : ce navigateur ou cette carte graphique ne le fournit pas (pas de repli WebGL).');

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0d12);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.002, 100);
scene.add(new THREE.HemisphereLight(0xffffff, 0x332233, 2.0));
const key = new THREE.DirectionalLight(0xffffff, 2.0); key.position.set(2, 4, 5); scene.add(key);
const rim = new THREE.DirectionalLight(0x88aaff, 0.8); rim.position.set(-3, 2, -4); scene.add(rim);
const head = new THREE.PointLight(0xffffff, 0.02, 0.5); camera.add(head); scene.add(camera); // éclaire les gros plans

const body = await createRealBody({ base: SITE_ROOT, parts: ['skeleton', 'lungs', 'heart', 'vessels'], skeletonOpacity: 0.35, interior: true });
scene.add(body.group);
const interior = body.interior;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.minDistance = 0.01;

const VIEWS = {
  corps: () => [[0, 1.1, 3.4], [0, 0.95, 0]],
  thorax: () => [[0, 1.33, 1.05], [0, 1.33, 0]],
  bronches: () => [[0.02, 1.32, 0.42], [0, 1.3, 0]],
  alveoles: () => {
    const tip = interior.frontCluster;
    const target = body.parts.lungs.root.localToWorld(tip.position.clone());
    return [[target.x + 0.012, target.y + 0.008, target.z + 0.028], target.toArray()];
  },
};
function view(name) {
  // Gros plan des alvéoles : on retire ce qui se trouve entre la caméra et la grappe (côtes, vaisseaux, cœur).
  const close = name === 'alveoles';
  for (const part of ['skeleton', 'vessels', 'heart']) if (body.parts[part]) body.parts[part].root.visible = !close;
  if (close) setCut(true);
  const [eye, target] = VIEWS[name]();
  camera.position.set(...eye); controls.target.set(...target); controls.update();
  document.querySelectorAll('[data-cam]').forEach((b) => b.classList.toggle('on', b.dataset.cam === name));
}
function lod(level) {
  interior.setLod(level);
  document.querySelectorAll('[data-lod]').forEach((b) => b.classList.toggle('on', b.dataset.lod === String(level ?? '')));
}
let cut = q.get('cut') === '1';
const cutButton = document.getElementById('cut');
const setCut = (on) => { cut = on; interior.setCut(on); cutButton.classList.toggle('on', on); };

document.querySelectorAll('[data-cam]').forEach((b) => b.addEventListener('click', () => view(b.dataset.cam)));
document.querySelectorAll('[data-lod]').forEach((b) => b.addEventListener('click', () => lod(b.dataset.lod ? Number(b.dataset.lod) : null)));
cutButton.addEventListener('click', () => setCut(!cut));
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

lod(q.has('lod') ? Number(q.get('lod')) : null);
setCut(cut);
view(q.get('cam') ?? (q.get('lod') === '3' ? 'alveoles' : q.get('lod') === '2' ? 'bronches' : 'thorax'));
window.__body = body;
window.__ready?.();

const hud = document.getElementById('hud');
const timer = new THREE.Timer();
let frames = 0, acc = 0;
renderer.setAnimationLoop(() => {
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.1);
  body.update(dt, camera);
  controls.update();
  renderer.render(scene, camera);
  frames++; acc += dt;
  if (acc > 0.5) {
    const s = interior.stats;
    const info = s ? ` · ${s.bronchioles} bronchioles · arbre ${Math.round(s.treeTriangles / 1000)} k triangles · alvéoles et capillaires ${Math.round(s.alveoliTriangles / 1000)} k` : '';
    hud.textContent = `WebGPU · ${Math.round(frames / acc)} i/s · niveau de détail ${interior.lod}${cut ? ' · coupe' : ''}${info} · triangles dessinés ${Math.round(renderer.info.render.triangles / 1000)} k`;
    frames = 0; acc = 0;
  }
});
