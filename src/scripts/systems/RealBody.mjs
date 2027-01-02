/**
 * RealBody.mjs — corps humain réaliste : squelette + poumons + cerveau + cœur (modèles .glb libres).
 *
 *   const body = await createRealBody();       // charge les .glb de src/assets/models/
 *   scene.add(body.group);
 *   body.setView('assembled' | 'exploded');    // organes dans le corps, ou écartés comme sur un atlas
 *   body.focus('lungs');                       // met un organe en évidence (les autres s'estompent)
 *   boucle : body.update(dt);
 *
 * Repère : pieds à y = 0, hauteur du squelette = `height` (1,8 par défaut), face à +z.
 * Les modèles sont normalisés (taille et centre) au chargement : seules les valeurs de PARTS à régler.
 * Si un fichier manque, la partie est simplement ignorée (le reste s'affiche).
 */
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { lungTissueMaterial } from '../shaders/lungTissue.mjs';
import { upgradeOrgan } from '../shaders/organMaterials.mjs';
import { updateBreath } from '../shaders/breathing.mjs';
import { createLungInterior } from './LungInterior.mjs';
import { disposeSceneResources } from '../core/disposeSceneResources.mjs';

/**
 * Réglages de chaque partie (en mètres, repère du corps de 1,8 m).
 *  size   : dimension cible de la plus grande dimension choisie par `fit` ('y' | 'x' | 'z' | 'max')
 *  rot    : rotation [x, y, z] en radians appliquée avant la mise à l'échelle
 *  inBody : position dans le corps · exploded : position en vue éclatée
 *  bake   : géométries exprimées dans le repère de la partie (nécessaire aux matières TSL qui déforment)
 *  adjust : déformations d'un maillage précis { match, scale: [x, y, z], offset: [x, y, z] } autour de son centre
 *  tissue : maillages (regex) qui reçoivent la matière TSL du poumon (lungTissue.mjs)
 *  look   : tissu pour le rendu réaliste (organMaterials.mjs : vernis humide, reflet velouté, rugosité)
 */
export const PARTS = {
  skeleton: { url: 'assets/models/skeleton.glb', fit: 'y', size: 1.8, rot: [0, 0, 0], inBody: [0, 0.9, 0], exploded: [0, 0.9, 0], look: 'bone' },
  // lungs.glb : trachée + larynx (part01) et poumons (part02). Les poumons sont agrandis pour remplir la cage
  // thoracique (des clavicules au diaphragme) sans allonger la trachée, puis reçoivent la matière « tissu » qui respire.
  lungs:    { url: 'assets/models/lungs.glb',    fit: 'y', size: 0.42, rot: [0, 0, 0], inBody: [0, 1.41, -0.035], exploded: [0.75, 1.25, 0.1],
              bake: true, adjust: [{ match: /part02/, scale: [1.1, 1.27, 1.05], offset: [0, 0, 0.011] }], tissue: /part02/, look: 'airway' },
  brain:    { url: 'assets/models/brain.glb',    fit: 'z', size: 0.165, rot: [0, 0, 0], inBody: [0, 1.675, -0.025], exploded: [0, 2.15, 0], look: 'brain' },
  // Vaisseaux sanguins (artères rouges + veines bleues) : Angiology (Z-Anatomy, CC BY-SA 4.0), réduit à 196 000 triangles. Absent = ignoré.
  vessels:  { url: 'assets/models/vessels.glb',  fit: 'y', size: 1.8, rot: [0, 0, 0], inBody: [0, 0.9, 0], exploded: [0, 0.9, 0], look: 'vessel' },
  heart:    { url: 'assets/models/heart.glb',    fit: 'y', size: 0.15, rot: [0, Math.PI, 0], inBody: [0.05, 1.32, 0.045], exploded: [-0.75, 1.25, 0.1], look: 'heart' },
};

const draco = new DRACOLoader().setDecoderPath(`${import.meta.env?.BASE_URL ?? './'}assets/models/tools/draco/`);
const loader = new GLTFLoader().setDRACOLoader(draco);
const ease = (t) => t * t * (3 - 2 * t);

async function loadPart(name, cfg, base) {
  const gltf = await loader.loadAsync(`${base}${cfg.url}`);
  const model = gltf.scene, wrap = new THREE.Group();
  model.rotation.set(...cfg.rot); wrap.add(model);
  const box = new THREE.Box3().setFromObject(wrap), s = box.getSize(new THREE.Vector3());
  const ref = cfg.fit === 'x' ? s.x : cfg.fit === 'z' ? s.z : cfg.fit === 'max' ? Math.max(s.x, s.y, s.z) : s.y;
  model.scale.setScalar(cfg.size / Math.max(ref, 1e-6));
  box.setFromObject(wrap); model.position.sub(box.getCenter(new THREE.Vector3()));
  const root = new THREE.Group(); root.name = name; root.add(wrap);
  if (cfg.bake) bakeMeshes(root);
  for (const a of cfg.adjust ?? []) adjustMesh(root, a);
  if (cfg.tissue) applyTissue(root, cfg.tissue);
  if (cfg.look) upgradeOrgan(root, cfg.look);
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    const mats = [].concat(o.material);
    mats.forEach((m) => { m.userData.baseOpacity = m.opacity; });
  });
  return { root, animations: gltf.animations, model };
}

/** Ramène chaque maillage dans le repère de la partie (transformations « cuites » dans la géométrie). */
function bakeMeshes(root) {
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const meshes = [];
  root.traverse((o) => { if (o.isMesh) meshes.push(o); });
  for (const mesh of meshes) {
    mesh.geometry = mesh.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(toRoot, mesh.matrixWorld));
    mesh.removeFromParent();
    mesh.position.set(0, 0, 0); mesh.quaternion.identity(); mesh.scale.set(1, 1, 1);
    root.add(mesh);
  }
  root.children.filter((c) => !c.isMesh).forEach((c) => c.removeFromParent());
}

/** Étire un maillage autour du centre de sa boîte (repère de la partie). */
function adjustMesh(root, { match, scale = [1, 1, 1], offset = [0, 0, 0] }) {
  root.traverse((o) => {
    if (!o.isMesh || !match.test(o.name)) return;
    o.geometry.computeBoundingBox();
    const c = o.geometry.boundingBox.getCenter(new THREE.Vector3());
    o.geometry.translate(-c.x, -c.y, -c.z).scale(...scale).translate(c.x + offset[0], c.y + offset[1], c.z + offset[2]);
    o.geometry.computeBoundingSphere();
  });
}

/** Matière TSL du poumon (tissu, translucidité, respiration) sur les maillages choisis. */
function applyTissue(root, match) {
  root.traverse((o) => {
    if (!o.isMesh || !match.test(o.name)) return;
    o.geometry.computeBoundingBox();
    const { min, max } = o.geometry.boundingBox;
    o.material = lungTissueMaterial(o.material, { minY: min.y, maxY: max.y });
    o.userData.tissue = true;
  });
}

/**
 * @param {{ base?: string, parts?: string[], skeletonOpacity?: number, interior?: boolean }} opts
 *   interior : ajoute l'intérieur des poumons (bronches, alvéoles) avec niveaux de détail (LungInterior.mjs)
 */
export async function createRealBody({ base = import.meta.env?.BASE_URL ?? './', parts = Object.keys(PARTS), skeletonOpacity = 0.55, interior = false } = {}) {
  // Le décodeur Draco est cherché depuis la même racine que les modèles : les pages d'essai
  // (assets/models/sandbox/) passent la racine du site ; l'application garde BASE_URL (valeur par défaut).
  draco.setDecoderPath(`${base}assets/models/tools/draco/`);
  const group = new THREE.Group(); group.name = 'corps-reel';
  const items = {};
  await Promise.all(parts.map(async (name) => {
    try {
      const p = await loadPart(name, PARTS[name], base);
      p.cfg = PARTS[name]; p.root.position.set(...p.cfg.inBody); group.add(p.root); items[name] = p;
    } catch (e) { console.info(`RealBody : ${name} indisponible (${e.message ?? e})`); }
  }));

  const lungInterior = interior && items.lungs ? createLungInterior(items.lungs.root) : null;

  let view = 'assembled', k = 0, kTarget = 0, focus = null, t = 0;
  const setOpacity = (name, a) => {
    items[name]?.root.traverse((o) => {
      if (!o.isMesh) return;
      [].concat(o.material).forEach((m) => { m.transparent = a < 0.999 || m.userData.alwaysTransparent === true; m.opacity = a * (m.userData.baseOpacity ?? 1); m.depthWrite = a > 0.6; });
    });
  };
  const refresh = () => {
    const exploded = kTarget > 0.5;
    for (const n of Object.keys(items)) {
      let a = 1;
      if (n === 'skeleton') a = exploded ? 1 : skeletonOpacity;           // squelette translucide : on voit les organes
      if (focus && n !== focus) a *= n === 'skeleton' ? 0.4 : 0.25;
      setOpacity(n, a);
    }
  };
  refresh();

  return {
    group, parts: items, interior: lungInterior,
    setView(v) { view = v; kTarget = v === 'exploded' ? 1 : 0; refresh(); },
    get view() { return view; },
    focus(name) { focus = items[name] ? name : null; refresh(); },
    /** @param {number} dt @param {THREE.Camera} [camera] - Permet de choisir le niveau de détail des poumons. */
    update(dt, camera = null) {
      t += dt;
      if (camera && lungInterior) lungInterior.update(camera);
      updateBreath(t); // respiration des poumons (matière TSL)
      k += (kTarget - k) * Math.min(1, dt * 3);
      const e = ease(Math.min(1, Math.max(0, k)));
      for (const [n, p] of Object.entries(items)) {
        if (n === 'skeleton') continue;
        p.root.position.set(...p.cfg.inBody.map((v, i) => v + (p.cfg.exploded[i] - v) * e));
        p.root.rotation.y = e * Math.sin(t * 0.6) * 0.4;               // en vue éclatée, les organes tournent doucement
      }
    },
    dispose() {
      lungInterior?.dispose();
      disposeSceneResources(group);
      group.removeFromParent();
      group.clear();
    },
  };
}
