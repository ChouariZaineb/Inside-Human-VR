import * as THREE from 'three/webgpu';
import { createRealBody } from './RealBody.mjs';
import { createBrain } from './BrainModel.mjs';
import { axonMaterial, somaMaterial } from '../shaders/neuronSignal.mjs';

const BRAIN_REGIONS = [
  ['right', 'Hémisphère droit', 'Il communique avec le gauche et participe notamment au traitement de l’espace. Les deux hémisphères travaillent ensemble.', [-0.21, 0.37, 0.22], [0, 0.65, 0.76]],
  ['left', 'Hémisphère gauche', 'Il communique avec le droit. Chez la plupart des personnes, il joue un rôle important dans le langage.', [0.21, 0.37, 0.22], [0, 0.65, 0.76]],
  ['frontal', 'Lobe frontal', 'Situé vers le front, il intervient dans la planification et la commande des mouvements volontaires.', [0.23, 0.20, 0.48], [0, 0, 1]],
  ['parietal', 'Lobe pariétal', 'Sur la partie supérieure du cortex, il intègre notamment le toucher et la position du corps.', [0.38, 0.33, -0.13], [1, 0, 0]],
  ['temporal', 'Lobe temporal', 'Sur le côté, près de la tempe, il participe notamment à l’audition et à la mémoire.', [0.37, -0.03, 0.13], [1, 0, 0]],
  ['occipital', 'Lobe occipital', 'À l’arrière du cerveau, il assure une grande partie du traitement visuel.', [0.15, 0.10, -0.52], [0, 0, -1]],
  ['cerebellum', 'Cervelet', 'Situé en arrière et sous les hémisphères, il contribue à l’équilibre, à la coordination et à l’apprentissage moteur.', [-0.13, -0.22, -0.45], [0, 0, -1]],
  ['brainstem', 'Tronc cérébral', 'À la base de l’encéphale, il relie le cerveau à la moelle épinière et participe au contrôle de la respiration et de l’éveil.', [-0.025, -0.48, 0.18], [0, 0, 1]],
];

export const NERVOUS_VIEWS = {
  brain: { title: 'Encéphale · repères indicatifs', body: 'Explore la surface texturée. Les repères indiquent des régions approximatives. Pivote vers l’arrière pour repérer le lobe occipital et le cervelet.' },
  neuron: { title: 'Neurone multipolaire', body: 'Explore le neurone 3D. En dessous, le schéma agrandit un axone myélinisé et une synapse chimique. Lance le signal pour suivre les deux étapes au ralenti.' },
  reflex: { title: 'Système nerveux · schéma hors échelle', body: 'Stimule la main. Suis la voie sensitive jusqu’à la moelle cervicale, puis la voie motrice jusqu’au muscle du même bras. Le retrait peut commencer avant la perception consciente.' },
};

const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);

function marker(group, id, title, body, position, color = 0x93e9ff) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.048, 12, 8), new THREE.MeshBasicMaterial({ color }));
  mesh.name = `nerveux-${id}`;
  mesh.position.set(...position);
  mesh.userData.customHover = true;
  mesh.userData.nervousInfo = { title, body };
  group.add(mesh);
  return mesh;
}

function tube(group, points, radius, material) {
  const curve = new THREE.CatmullRomCurve3(points.map((point) => V(...point)));
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, radius, 6, false), material);
  group.add(mesh);
  return mesh;
}

function signalTube(group, points, color, glow) {
  const material = axonMaterial({ color, glow });
  const mesh = tube(group, points, 0.019, material);
  return { mesh, progress: material.userData.progress };
}

function createNeuronView(template) {
  const group = new THREE.Group();
  group.name = 'neurone-detail';
  if (template) {
    const model = template.clone(true);
    model.name = 'neurone-glb-detail';
    model.position.set(0, 0.28, 0);
    model.scale.setScalar(2.25);
    model.traverse((mesh) => {
      if (!mesh.isMesh) return;
      // La coque de l’asset utilise une transmission coûteuse. La géométrie reste celle du GLB.
      mesh.material = new THREE.MeshStandardMaterial({
        color: mesh.material.name === 'Nucleus' ? 0xb479db : 0x65bcce,
        roughness: 0.54,
      });
    });
    group.add(model);
  }

  const y = -0.57;
  const axon = signalTube(group, [[-1.10, y, 0], [0, y, 0], [0.68, y, 0]], [0.24, 0.61, 0.80], [0.92, 0.96, 0.42]);
  const myelinMaterial = new THREE.MeshStandardMaterial({ color: 0xe7d9ae, roughness: 0.65 });
  const sleeves = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.050, 0.050, 0.17, 10, 1, true), myelinMaterial, 6);
  const transform = new THREE.Object3D();
  transform.rotation.z = Math.PI / 2;
  for (let i = 0; i < sleeves.count; i++) {
    transform.position.set(-0.84 + i * 0.23, y, 0);
    transform.updateMatrix();
    sleeves.setMatrixAt(i, transform.matrix);
  }
  sleeves.name = 'myéline-schéma';
  group.add(sleeves);

  const postsynaptic = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 10), somaMaterial());
  postsynaptic.position.set(1.02, y, 0);
  group.add(postsynaptic);
  const bouton = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 8), somaMaterial());
  bouton.position.set(0.68, y, 0);
  group.add(bouton);
  const transmitter = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.018, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffc481 }),
    5,
  );
  transmitter.name = 'neurotransmetteurs-schéma';
  transmitter.frustumCulled = false;
  transmitter.visible = false;
  group.add(transmitter);
  const matrix = new THREE.Matrix4();
  const targets = [
    marker(group, 'dendrites', 'Dendrites', 'Ces ramifications reçoivent une grande partie des signaux qui arrivent au neurone.', [-0.86, 0.64, 0.35]),
    marker(group, 'soma', 'Corps cellulaire', 'Le corps cellulaire contient le noyau et intègre les signaux entrants.', [-0.50, 0.27, 0.40]),
    marker(group, 'axone', 'Axone', 'Le potentiel d’action se propage le long de l’axone vers les terminaisons. La lumière représente sa progression.', [0.25, 0.31, 0.34]),
    marker(group, 'terminaisons', 'Terminaisons axonales', 'Les branches terminales établissent des contacts avec les cellules cibles.', [0.90, 0.16, 0.31]),
    marker(group, 'myeline', 'Myéline · schéma', 'Autour de certains axones, les gaines isolantes accélèrent la conduction. Le potentiel d’action est régénéré aux nœuds entre les gaines.', [-0.39, -0.73, 0.045], 0xffd3a0),
    marker(group, 'synapse', 'Synapse chimique · schéma', 'À l’arrivée du potentiel d’action, des neurotransmetteurs traversent la fente et se lient aux récepteurs de la cellule cible.', [0.80, -0.73, 0.045], 0xffd3a0),
  ];
  let elapsed = null;
  let stage = -1;
  const steps = [
    { title: '1 · Potentiel d’action', body: 'Le signal électrique se propage jusqu’au bouton terminal. La lumière et la durée sont des repères pédagogiques.' },
    { title: '2 · Transmission chimique', body: 'Le bouton libère des neurotransmetteurs. Ils traversent la fente synaptique et se lient aux récepteurs de la cellule cible.' },
    { title: '3 · Réponse postsynaptique', body: 'Les récepteurs modifient l’activité de la cellule cible. Un nouveau potentiel d’action dépend de l’ensemble des signaux qu’elle reçoit.' },
  ];
  return {
    group, targets,
    fire() { elapsed = 0; stage = -1; },
    reset() {
      elapsed = null;
      stage = -1;
      axon.progress.value = -1;
      transmitter.visible = false;
      postsynaptic.material.userData.activation.value = 0;
      bouton.material.userData.activation.value = 0;
    },
    update(delta) {
      if (elapsed === null) return null;
      elapsed += delta;
      axon.progress.value = Math.min(2.2, elapsed / 1.35);
      const transfer = (elapsed - 1.35) / 0.72;
      transmitter.visible = transfer >= 0 && transfer <= 1.28;
      if (transmitter.visible) for (let i = 0; i < transmitter.count; i++) {
        const t = THREE.MathUtils.clamp(transfer - i * 0.07, 0, 1);
        transmitter.setMatrixAt(i, matrix.makeTranslation(0.71 + t * 0.20, y + (i - 2) * 0.023, 0.028 * Math.sin(t * Math.PI)));
      }
      if (transmitter.visible) transmitter.instanceMatrix.needsUpdate = true;
      postsynaptic.material.userData.activation.value = Math.exp(-Math.pow((elapsed - 2.12) * 4.5, 2));
      bouton.material.userData.activation.value = Math.exp(-Math.pow((elapsed - 1.35) * 5, 2));
      if (elapsed >= 3.15) { this.reset(); return null; }
      const next = elapsed < 1.35 ? 0 : elapsed < 2.12 ? 1 : 2;
      if (next === stage) return null;
      stage = next;
      return steps[stage];
    },
  };
}

function createReflexView(organ) {
  const group = new THREE.Group();
  group.name = 'système-nerveux-schéma';
  const bone = new THREE.LineBasicMaterial({ color: 0x53617c });
  const outline = (points) => group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points.map((point) => V(...point, -0.03))), bone));
  // Silhouette volontairement schématique : les niveaux indiquent les rapports,
  // pas les vertèbres ni des trajets de dissection.
  outline([[-0.10,0.91],[-0.20,1.02],[-0.19,1.18],[0,1.27],[0.19,1.18],[0.20,1.02],[0.10,0.91]]);
  for (const s of [-1, 1]) outline([
    [s*0.10,0.91],[s*0.12,0.81],[s*0.39,0.70],[s*0.55,0.47],[s*0.87,0.24],
    [s*0.79,0.15],[s*0.47,0.35],[s*0.28,0.54],[s*0.23,0.32],[s*0.30,0.04],
    [s*0.34,-0.41],[s*0.42,-0.96],[s*0.26,-0.98],[s*0.14,-0.44],[s*0.07,-0.05],[0,-0.12],
  ]);
  const central = new THREE.MeshStandardMaterial({ color: 0xf3cd9c, roughness: 0.65, emissive: 0x3d220e });
  const peripheral = new THREE.MeshStandardMaterial({ color: 0x909cb8, roughness: 0.75 });
  if (organ) {
    const brain = organ.clone(true);
    brain.position.set(0, 1.085, 0);
    brain.scale.setScalar(1.49);
    group.add(brain);
  } else {
    const brain = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), central);
    brain.position.set(0, 1.09, 0);
    group.add(brain);
  }
  tube(group, [[0,0.99,0],[0,0.91,0],[0,0.78,0]], 0.020, central).name = 'jonction-tronc-moelle-schéma';
  tube(group, [[0,0.78,0],[0,0.57,0],[0,0.30,0],[0,0.14,0]], 0.017, central).name = 'moelle-schéma';
  for (const s of [-1, 1]) {
    tube(group, [[0,0.64,0],[s*0.27,0.59,0],[s*0.53,0.40,0],[s*0.79,0.20,0]], 0.012, peripheral);
    tube(group, [[0,0.45,0],[s*0.11,0.43,0],[s*0.21,0.36,0]], 0.009, peripheral);
    tube(group, [[0,0.34,0],[s*0.12,0.31,0],[s*0.22,0.25,0]], 0.009, peripheral);
    tube(group, [[0,0.15,0],[s*0.05,0.05,0],[s*0.20,-0.10,0],[s*0.24,-0.44,0],[s*0.32,-0.90,0]], 0.011, peripheral);
  }
  const autonomic = new THREE.MeshStandardMaterial({ color: 0xdda481, roughness: 0.75 });
  tube(group, [[0,0.53,0.03],[0.10,0.53,0.03],[0.11,0.56,0.04],[0.17,0.50,0.06],[0.16,0.43,0.08]], 0.008, autonomic);
  const organTarget = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 8), autonomic);
  organTarget.position.set(0.16, 0.43, 0.08);
  group.add(organTarget);
  const sensory = signalTube(group, [[-0.81,0.21,0.048],[-0.53,0.42,0.048],[-0.26,0.63,0.045],[0,0.69,0.040]], [0.15,0.48,0.85], [0.35,0.85,1]);
  const relay = signalTube(group, [[0,0.69,0.04],[0.032,0.66,0.045],[0,0.61,0.04]], [0.65,0.40,0.85], [0.92,0.60,1]);
  const motor = signalTube(group, [[0,0.61,0.053],[-0.26,0.56,0.055],[-0.45,0.44,0.055],[-0.57,0.35,0.055]], [0.75,0.24,0.43], [1,0.51,0.56]);
  const muscle = new THREE.Mesh(new THREE.CapsuleGeometry(0.043, 0.16, 6, 12), somaMaterial({ color: [0.69,0.22,0.35] }));
  muscle.rotation.z = -Math.PI / 3;
  muscle.position.set(-0.59,0.33,0.06);
  group.add(muscle);
  const targets = [
    marker(group,'moelle','Moelle épinière · schéma','Elle prolonge le tronc cérébral et relaie des messages entre le cerveau et le corps. Chez l’adulte, elle se termine généralement vers L1–L2. Des racines continuent plus bas.',[0.06,0.28,0.12]),
    marker(group,'nerfs','Nerfs spinaux · schéma','Les racines dorsales font entrer l’information sensitive et les racines ventrales font sortir la commande motrice. Des nerfs gagnent le tronc et les membres.',[0.41,0.51,0.12]),
    marker(group,'autonome','Voie sympathique cardiaque · schéma','Exemple de trajet vers un organe : des fibres issues de la moelle thoracique haute passent par des ganglions sympathiques, puis gagnent le cœur. Elles contribuent à moduler sa fréquence.',[0.21,0.41,0.12],0xffd3a0),
    marker(group,'stimulus','Stimuler la main','Le schéma ralentit le réflexe de retrait : récepteur cutané, voie sensitive, relais médullaire, voie motrice, contraction.',[-0.85,0.21,0.10],0xffca82),
  ];
  let elapsed = null;
  let stage = -1;
  const steps = [
    { title: '1 · Voie sensitive', body: 'Un stimulus nocif active un récepteur de la peau. Le message se dirige vers la moelle cervicale par une voie sensitive.' },
    { title: '2 · Relais dans la moelle', body: 'Des interneurones médullaires transmettent le message aux motoneurones. Le schéma résume plusieurs connexions.' },
    { title: '3 · Voie motrice', body: 'Le message moteur repart vers un muscle fléchisseur du même bras. Celui-ci se contracte et permet le retrait.' },
  ];
  return {
    group, targets,
    get stage() { return stage; },
    fire() { elapsed = 0; stage = -1; },
    reset() {
      elapsed = null;
      stage = -1;
      for (const path of [sensory, relay, motor]) path.progress.value = -1;
      muscle.material.userData.activation.value = 0;
      muscle.scale.setScalar(1);
    },
    update(delta) {
      if (elapsed === null) return null;
      elapsed += delta;
      sensory.progress.value = elapsed / 1.25;
      relay.progress.value = (elapsed - 1.25) / 0.72;
      motor.progress.value = (elapsed - 1.97) / 1.1;
      const contraction = Math.exp(-Math.pow((elapsed - 3.25) * 4, 2));
      muscle.material.userData.activation.value = contraction;
      muscle.scale.set(1 + contraction * 0.19, 1 - contraction * 0.18, 1 + contraction * 0.19);
      if (elapsed > 4.15) { this.reset(); return null; }
      const next = elapsed < 1.25 ? 0 : elapsed < 1.97 ? 1 : 2;
      if (next === stage) return null;
      stage = next;
      return steps[stage];
    },
  };
}

export async function createNervousAtlas(template) {
  const body = await createRealBody({ parts: ['brain'] });
  const root = body.parts.brain?.root;
  const reflex = createReflexView(root);
  const brain = createBrainView(root);
  return { brain, neuron: createNeuronView(template), reflex, hasBrain: Boolean(root) };
}

function createBrainView(root) {
  const group = new THREE.Group();
  const model = root ?? createBrain().group;
  model.position.set(0, 0, 0);
  model.scale.setScalar(root ? 9 : 0.62);
  group.add(model);
  group.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  const cameraPosition = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const normals = [];
  const targets = BRAIN_REGIONS.map(([id, title, text, guide, outward]) => {
    const normal = V(...outward).normalize();
    const location = V(...guide);
    ray.set(location.clone().addScaledVector(normal, 1.4), normal.clone().negate());
    const hit = ray.intersectObject(model, true)[0];
    if (hit) location.copy(hit.point).addScaledVector(normal, 0.052);
    normals.push(normal);
    return marker(group, id, title, text, location.toArray());
  });
  if (root) {
    const minY = new THREE.Box3().setFromObject(model, true).min.y;
    const tip = new THREE.Vector3();
    const vertex = new THREE.Vector3();
    let count = 0;
    model.traverse((mesh) => {
      const positions = mesh.geometry?.getAttribute('position');
      if (!positions) return;
      for (let i = 0; i < positions.count; i++) {
        vertex.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
        if (vertex.y < minY + 0.024) { tip.add(vertex); count++; }
      }
    });
    tip.divideScalar(Math.max(1, count));
    tube(group, [tip.toArray(), [tip.x, tip.y - 0.12, tip.z], [tip.x, tip.y - 0.24, tip.z]],
      0.026, new THREE.MeshStandardMaterial({ color: 0xe8bb7e, roughness: 0.62 })).name = 'prolongement-médullaire-schéma';
    normals.push(V(0, 0, 1));
    targets.push(marker(group, 'spinal', 'Prolongement médullaire · schéma', 'La moelle épinière se prolonge sous le bulbe rachidien. La vue du réflexe situe la moelle et ses connexions avec le corps.',
      [tip.x, tip.y - 0.18, tip.z + 0.14], 0xffd3a0));
  }
  return {
    group, targets,
    update(_delta, camera) {
      if (!camera) return;
      group.worldToLocal(camera.getWorldPosition(cameraPosition));
      targets.forEach((target, index) => {
        offset.subVectors(cameraPosition, target.position).normalize();
        target.visible = normals[index].dot(offset) > 0.24;
      });
    },
  };
}
