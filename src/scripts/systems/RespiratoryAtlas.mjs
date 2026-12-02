import * as THREE from 'three/webgpu';
import { AirFlow } from './AirFlow.mjs';
import { createLungInterior } from './LungInterior.mjs';
import { createRealBody } from './RealBody.mjs';
import { breathRate, updateBreath } from '../shaders/breathing.mjs';

// Physiologie et latéralité : NHLBI, How the Lungs Work.
const STRUCTURES = {
  right: ['Poumon droit', 'Il comprend trois lobes. De face, le côté droit du corps apparaît à gauche.'],
  left: ['Poumon gauche', 'Il comprend deux lobes et laisse davantage de place au cœur dans le thorax.'],
  trachea: ['Trachée', 'Ce conduit soutenu par du cartilage achemine l’air du larynx vers les deux bronches principales.'],
  primary: ['Bronches principales', 'À la bifurcation de la trachée, une bronche principale entre dans chaque poumon.'],
  secondary: ['Bronches lobaires', 'Les bronches secondaires distribuent l’air aux lobes : trois à droite et deux à gauche.'],
  terminal: ['Bronchioles', 'Les plus petites ramifications des bronches conduisent l’air vers les régions alvéolaires.'],
  alveoli: ['Alvéoles', 'Ces petits sacs offrent une grande surface d’échange. L’O₂ diffuse de l’air alvéolaire vers le sang et le CO₂ suit le trajet inverse.'],
  capillaries: ['Capillaires pulmonaires', 'Ces très petits vaisseaux entourent les alvéoles. Le sang s’enrichit en oxygène avant de repartir vers le cœur.'],
  diaphragm: ['Diaphragme · représentation simplifiée', 'À l’inspiration, le diaphragme se contracte et s’abaisse. La cage thoracique s’élargit et les poumons se dilatent. À l’expiration calme, le diaphragme remonte et les poumons se rétractent.'],
};

export async function createRespiratoryAtlas() {
  const body = await createRealBody({ parts: ['lungs'] });
  const lungs = body.parts.lungs?.root;
  if (!lungs) return null;
  lungs.position.set(0, 0, 0);
  // Le modèle fournit les surfaces pulmonaires. L’intérieur est un schéma construit dans son repère.
  const interior = createLungInterior(lungs, { generations: 6, maxClusters: 40 });
  const { minY, maxY, sides, centerZ } = interior.volume;
  const right = sides[-1];
  const left = sides[1];
  const diaphragm = new THREE.Mesh(
    new THREE.SphereGeometry(1, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0xaa514c, roughness: 0.78, side: THREE.DoubleSide }),
  );
  diaphragm.name = 'diaphragme-schéma';
  const width = (left.max.x - right.min.x) / 2;
  const depth = Math.max(right.max.z - right.min.z, left.max.z - left.min.z) / 2;
  diaphragm.scale.set(width * 1.06, 0.032, depth * 1.08);
  diaphragm.position.set((left.max.x + right.min.x) / 2, minY - 0.033, centerZ);
  lungs.add(diaphragm);

  const surfaces = lungs.children.filter((object) => object.isMesh && object.userData.tissue);
  const markers = [];
  const geometry = new THREE.SphereGeometry(0.011, 12, 8);
  const marker = (id, x, y, z, internal = false) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: internal ? 0xffd8a9 : 0x83e7ff }));
    mesh.name = `repère-respiratoire-${id}`;
    mesh.position.set(x, y, z);
    mesh.userData.customHover = true;
    mesh.userData.respiratory = { mode: internal ? 'interior' : 'global', content: STRUCTURES[id] };
    lungs.add(mesh);
    markers.push(mesh);
    return mesh;
  };
  // Repères pédagogiques de surface, placés à partir des limites mesurées du GLB.
  const middle = (minY + maxY) * 0.5;
  marker('right', (right.min.x + right.max.x) / 2, middle, right.max.z + 0.022);
  marker('left', (left.min.x + left.max.x) / 2, middle, left.max.z + 0.022);
  marker('trachea', 0, maxY + 0.06, centerZ + 0.075);
  const diaphragmMarker = marker('diaphragm', diaphragm.position.x, minY - 0.025, centerZ + depth + 0.023);
  marker('primary', 0, maxY - 0.05, centerZ + 0.09, true);
  marker('secondary', (right.min.x + right.max.x) / 2, middle + 0.03, right.max.z + 0.02, true);
  const leftCenter = (left.min.x + left.max.x) / 2;
  const rightCenter = (right.min.x + right.max.x) / 2;
  marker('terminal', leftCenter, middle, left.max.z + 0.02, true);
  marker('alveoli', leftCenter, middle - 0.084, left.max.z + 0.02, true);
  marker('capillaries', rightCenter, middle - 0.079, right.max.z + 0.02, true);

  let airflow;
  return {
    group: body.group,
    markers,
    interior,
    mode: 'global',
    setMode(mode) {
      this.mode = mode;
      const inside = mode === 'interior';
      interior.setLod(inside ? 3 : 1);
      diaphragm.visible = !inside;
      for (const surface of surfaces) surface.material.depthWrite = !inside;
      for (const mesh of markers) mesh.visible = mesh.userData.respiratory.mode === mode;
      if (inside && !airflow && interior.airflow.length) {
        airflow = new AirFlow(interior.airflow, { count: 96, size: 0.0022, speed: 0.85, spread: 0.0014 });
        lungs.add(airflow.mesh);
      }
      if (airflow) airflow.mesh.visible = inside;
    },
    update(delta, elapsed) {
      const breath = updateBreath(elapsed);
      diaphragm.position.y = minY - 0.033 - 0.019 * breath;
      diaphragm.scale.y = 0.032 - 0.009 * breath;
      diaphragmMarker.position.y = diaphragm.position.y + 0.008;
      if (this.mode === 'interior' && airflow) {
        const phase = (elapsed * breathRate.value / 60) % 1;
        airflow.direction = phase < 0.4 ? 1 : -1;
        const segment = phase < 0.4 ? phase / 0.4 : (phase - 0.4) / 0.6;
        airflow.strength = Math.sin(Math.PI * segment);
        airflow.update(delta);
      }
    },
    dispose() {
      airflow?.dispose();
      interior.dispose();
    },
  };
}
