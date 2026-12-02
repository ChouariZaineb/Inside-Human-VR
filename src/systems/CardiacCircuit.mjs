import * as THREE from 'three/webgpu';
import { BloodParticles } from './Particles.mjs';

// Schéma topologique, hors échelle. Relations fonctionnelles vérifiées auprès du NHLBI.
// https://www.nhlbi.nih.gov/health/heart/blood-flow
const NODES = [
  ['vena_cava', -0.88, 0.32, 'vessel'],
  ['right_atrium', -0.52, 0.32, 'chamber'],
  ['tricuspid_valve', -0.52, 0, 'valve', 'Valve tricuspide', 'Laisse passer le sang de l’oreillette droite vers le ventricule droit.'],
  ['right_ventricle', -0.52, -0.32, 'chamber'],
  ['pulmonary_valve', -0.52, -0.62, 'valve', 'Valve pulmonaire', 'Laisse passer le sang du ventricule droit vers les artères pulmonaires.'],
  ['pulmonary_artery', -0.52, -0.91, 'vessel'],
  ['lungs', 0, -0.91, 'exchange', 'Poumons', 'Le sang capte de l’oxygène et libère du dioxyde de carbone dans les capillaires pulmonaires.'],
  ['pulmonary_veins', 0.88, -0.91, 'vessel', 'Veines pulmonaires', 'Ramènent le sang riche en oxygène des poumons vers l’oreillette gauche.'],
  ['left_atrium', 0.88, -0.54, 'chamber'],
  ['mitral_valve', 0.88, -0.24, 'valve', 'Valve mitrale', 'Laisse passer le sang de l’oreillette gauche vers le ventricule gauche.'],
  ['left_ventricle', 0.88, 0.08, 'chamber'],
  ['aortic_valve', 0.88, 0.39, 'valve', 'Valve aortique', 'Laisse passer le sang du ventricule gauche vers l’aorte.'],
  ['aorta', 0.88, 0.72, 'vessel', 'Aorte', 'Distribue le sang riche en oxygène du ventricule gauche vers les artères du corps.'],
  ['body', -0.88, 0.72, 'exchange', 'Tissus du corps', 'Le sang apporte de l’oxygène aux tissus et récupère du dioxyde de carbone.'],
];

const LOW = 0x7867c7;
const HIGH = 0xe35b59;

export function createCardiacCircuit() {
  const group = new THREE.Group();
  group.name = 'schema-circulation-hors-echelle';
  const points = NODES.map(([, x, y]) => new THREE.Vector3(x, y, 0));
  const curve = new THREE.CatmullRomCurve3(points, true);
  const sample = new THREE.Vector3();
  const profile = {
    at(u) {
      const y = curve.getPointAt(u, sample).y;
      const x = sample.x;
      // Transitions aux deux zones d’échange. En dehors de celles-ci, les branches
      // droite et gauche conservent leur couleur sur tout le trajet.
      if (y < -0.76) return THREE.MathUtils.smoothstep(x, -0.2, 0.2);
      if (y > 0.58) return THREE.MathUtils.smoothstep(x, -0.88, -0.48);
      return x > 0 ? 1 : 0;
    },
  };
  const trackGeometry = new THREE.TubeGeometry(curve, 96, 0.025, 6, true);
  const uv = trackGeometry.getAttribute('uv');
  const colors = new Float32Array(uv.count * 3);
  const low = new THREE.Color(LOW);
  const high = new THREE.Color(HIGH);
  const tint = new THREE.Color();
  for (let i = 0; i < uv.count; i++) {
    tint.copy(low).lerp(high, profile.at(uv.getX(i))).toArray(colors, i * 3);
  }
  trackGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const track = new THREE.Mesh(
    trackGeometry,
    new THREE.MeshBasicMaterial({ vertexColors: true }),
  );
  track.position.z = -0.047;
  group.add(track);

  const markers = new Map();
  const information = new Map();
  NODES.forEach(([id, , , kind, title, body], index) => {
    const color = kind === 'exchange' ? 0xa0c9ad : index < 6 ? LOW : HIGH;
    const geometry = kind === 'valve'
      ? new THREE.TorusGeometry(0.076, 0.025, 8, 18)
      : new THREE.SphereGeometry(kind === 'chamber' ? 0.134 : 0.1, 16, 12);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color, emissive: color, emissiveIntensity: 0.25, roughness: 0.64,
    }));
    mesh.position.copy(points[index]);
    // Un anneau horizontal sur le trajet, avec une cible pleine et invisible au centre.
    if (kind === 'valve') {
      mesh.rotation.x = Math.PI / 4;
      const hit = new THREE.Mesh(
        new THREE.SphereGeometry(0.094, 8, 6),
        new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
      );
      mesh.add(hit);
    }
    mesh.name = id;
    mesh.userData.customHover = true;
    group.add(mesh);
    markers.set(id, mesh);
    if (title) information.set(id, { nom: title, fonction: body });
  });

  const blood = new BloodParticles(curve, {
    count: 52, radius: 0.012, worldSpeed: 0.65, cellSize: 0.037, plateletRatio: 0, profile,
  });
  blood.mesh.position.z = 0.09;
  group.add(blood.mesh);
  return {
    group, markers, information,
    update(delta) { blood.update(delta); },
    dispose() { blood.mesh.removeFromParent(); blood.dispose(); },
  };
}
