/**
 * HeartLevel.mjs — Niveau 1 : le cœur.
 *
 * Mission : guider le globule rouge dans le bon ordre
 *   veine cave → oreillette droite → ventricule droit → artère pulmonaire.
 *
 * Déroulé (GameState) : ARRIVAL → EXPLORATION → MISSION → RESULT → DONE.
 * Les consignes et les réponses de la mission viennent de missions.json.
 *
 * Le modèle extérieur et le réseau vasculaire sont des GLB. La mission utilise
 * un schéma hors échelle pour rendre les structures internes identifiables.
 */
import * as THREE from 'three/webgpu';
import { BaseLevel } from './BaseLevel.mjs';
import { PHASE } from '../data/GameState.mjs';
import { createRealBody } from '../systems/RealBody.mjs';
import { createCardiacCircuit } from '../systems/CardiacCircuit.mjs';
import { beatJS } from '../shaders/tissuePulse.mjs';

const VIEWS = {
  heart: { title: 'Cœur extérieur', body: 'Observe la surface et le battement du cœur. Le schéma permet de suivre le sang à travers les cavités et les valves.' },
  vessels: { title: 'Réseau vasculaire', body: 'Observe le cœur dans le réseau vasculaire. Les modèles proviennent de deux sources et leur raccordement est indicatif.' },
  circuit: { title: 'Schéma de circulation · hors échelle', body: 'Pointe une structure pour lire son nom et sélectionne-la pour connaître son rôle. Le violet indique le sang moins oxygéné, le rouge le sang plus oxygéné.' },
};

const PANEL_POS = { x: -1.48, y: 1.7, z: -2.65 };
const BUTTON_POS = { x: -1.48, y: 0.85, z: -2.65 };
const FLASH = { success: 0x2e7d32, error: 0xc62828, info: 0x1565c0 };
const VESSEL_FILTERS = [
  { material: null, title: 'Toutes les voies', body: VIEWS.vessels.body },
  { material: 'Artery', title: 'Artères', body: 'Les artères conduisent le sang du cœur vers les tissus du corps ou les poumons.' },
  { material: 'Vein', title: 'Veines', body: 'Les veines ramènent au cœur le sang des tissus du corps ou des poumons.' },
];

export class HeartLevel extends BaseLevel {
  constructor(options) {
    super({ ...options, id: 'heart' });
    /** @type {Map<string, THREE.Object3D>} id d'élément → objet 3D */
    this.elements = new Map();
    this._flash = new Map(); // id → intensité (0 à 1)
    this.progress = 0; // nombre d'étapes réussies
    this.mainPanel = null;
    this.button = null;
    this._buttonAction = null;
    this.display = new THREE.Group();
    this.display.position.set(0.7, 1.72, -3.2);
    this.group.add(this.display);
    this.views = new Map();
    this.view = null;
    this.zoomed = false;
    this.hovered = null;
    this.vesselFilter = 0;
    this.vesselMeshes = [];
  }

  async onLoad() {
    const body = await createRealBody({ parts: ['heart', 'vessels'] });
    this.overviewHeart = body.parts.heart?.root;
    this.heartModel = this.overviewHeart?.clone();
    if (this.heartModel) {
      this.heartModel.position.set(0, 0, 0);
      this.heartModel.rotation.y = Math.PI / 2;
      const framing = new THREE.Group();
      framing.scale.setScalar(1.55 / body.parts.heart.cfg.size);
      framing.add(this.heartModel);
      this.views.set('heart', framing);
    }
    const vessels = body.parts.vessels?.root;
    if (vessels) {
      vessels.traverse((mesh) => {
        if (mesh.isMesh && VESSEL_FILTERS.some(({ material }) => mesh.material.name === material)) {
          this.vesselMeshes.push(mesh);
        }
      });
      body.group.position.y = -0.9 * 1.15;
      body.group.scale.setScalar(1.15);
      this.views.set('vessels', body.group);
    } else {
      this.overviewHeart?.removeFromParent();
    }
    // Une seule vue est rendue et le circuit reste utilisable si un GLB manque.
    this.circuit = createCardiacCircuit();
    this.views.set('circuit', this.circuit.group);
    for (const view of this.views.values()) this.display.add(view);
    for (const [id, marker] of this.circuit.markers) this.registerElement(id, marker);

    this.mainPanel = this.addPanel({ width: 1.6, height: 1.0 }, PANEL_POS);
    this.button = this.addPanel({ width: 1.0, height: 0.3, variant: 'button' }, BUTTON_POS);
    this.addInteractable(this.button.mesh);
    this.viewButton = this._addControl('view', -0.45, 0.29);
    this.zoomButton = this._addControl('zoom', 0.78, 0.29);
    this.rotateButton = this._addControl('rotate', -0.45, 0.59);
    this.rotateButton.setContent({ title: 'Pivoter de 45°', variant: 'button' });
    this.filterButton = this._addControl('vessels', 0.78, 0.59);
    this.structureLabel = this.addPanel({ width: 1.8, height: 0.25, variant: 'button' }, { x: 0.7, y: 3.02, z: -3.05 });
    this._showView(this.views.keys().next().value);
  }

  _addControl(action, x, y) {
    const panel = this.addPanel({ width: 1.16, height: 0.27, variant: 'button' }, { x, y, z: -3.05 });
    panel.mesh.userData.action = action;
    this.addInteractable(panel.mesh);
    return panel;
  }

  _nextView() {
    const ids = [...this.views.keys()];
    return ids[(ids.indexOf(this.view) + 1) % ids.length];
  }

  _showView(id) {
    if (this.view && this.view !== id) this.revealView(this.views.get(id));
    this.view = id;
    for (const [key, view] of this.views) view.visible = key === id;
    for (const marker of this.elements.values()) marker.userData.hovered = false;
    const next = this._nextView();
    this.viewButton.setContent({ title: next === 'circuit' ? 'Voir le schéma' : next === 'heart' ? 'Voir le cœur' : 'Voir les vaisseaux' });
    this.viewButton.mesh.visible = this.views.size > 1;
    this.rotateButton.mesh.visible = id !== 'circuit';
    this.filterButton.mesh.visible = id === 'vessels' && this.vesselMeshes.length === 2;
    this._setVesselFilter(0);
    this.display.rotation.y = 0;
    this._setZoom(false);
    this._showStructureLabel(null);
  }

  _setZoom(enabled) {
    this.zoomed = enabled;
    this.display.scale.setScalar(enabled ? 1.2 : 1);
    this.zoomButton.setContent({ title: enabled ? 'Taille initiale' : 'Agrandir' });
  }

  _setVesselFilter(index) {
    this.vesselFilter = index;
    const { material } = VESSEL_FILTERS[index];
    for (const mesh of this.vesselMeshes) mesh.visible = !material || mesh.material.name === material;
    const next = VESSEL_FILTERS[(index + 1) % VESSEL_FILTERS.length];
    this.filterButton.setContent({ title: next.title, variant: 'button' });
  }

  _showStructureLabel(id) {
    this.hovered = id;
    this.structureLabel.setContent({
      title: id ? this._getInformation(id)?.nom : this.view === 'circuit' ? 'Schéma · hors échelle' : VIEWS[this.view].title,
    });
  }

  /**
   * Associe un objet 3D (forme provisoire ou pièce du vrai modèle) à un élément du cœur.
   * @param {string} id Identifiant défini dans missions.json (ex. « right_atrium »).
   * @param {THREE.Object3D} object
   */
  registerElement(id, object) {
    object.userData.elementId = id;
    this.elements.set(id, object);
    this._flash.set(id, 0);
    this.addInteractable(object);
  }

  // ---------- Déroulé ----------

  onStart() {
    this.progress = 0;
    this._setButton(null);
    this.mainPanel.setContent({ title: this.content.intro.titre, body: this.content.intro.texte, variant: 'info' });
    this._setButton('startExploration', 'Explorer');
  }

  /** ARRIVAL → EXPLORATION */
  beginExploration() {
    if (this.gameState.phase !== PHASE.ARRIVAL) return;
    this.gameState.setPhase(PHASE.EXPLORATION);
    this.mainPanel.setContent({ title: this.content.exploration.titre, body: this.content.exploration.texte, variant: 'info' });
    this._showView('circuit');
    this._setButton('startMission', 'Lancer la mission');
  }

  /** EXPLORATION → MISSION */
  beginMission() {
    if (this.gameState.phase !== PHASE.EXPLORATION) return;
    this._showView('circuit');
    this.viewButton.mesh.visible = false;
    this.gameState.setPhase(PHASE.MISSION);
    this.progress = 0;
    this._setButton(null);
    this.mainPanel.setContent({
      title: this.content.mission.titre,
      body: this.content.mission.consigne,
      footer: `Étape 1 sur ${this.content.mission.sequence.length}`,
      variant: 'info',
    });
  }

  /**
   * Appelé quand un objet est pointé et sélectionné.
   * @param {THREE.Object3D} object
   */
  onSelect(object) {
    const action = this._findUserData(object, 'action');
    if (action && object === this.button?.mesh) return this._onButton(action);
    if (action === 'zoom') return this._setZoom(!this.zoomed);
    if (action === 'vessels' && this.view === 'vessels') {
      this._setVesselFilter((this.vesselFilter + 1) % VESSEL_FILTERS.length);
      this.mainPanel.setContent(VESSEL_FILTERS[this.vesselFilter]);
      return;
    }
    if (action === 'rotate' && this.view !== 'circuit') {
      this.display.rotation.y = (this.display.rotation.y + Math.PI / 4) % (Math.PI * 2);
      return;
    }
    if (action === 'view' && this.gameState.phase !== PHASE.MISSION) {
      this._showView(this._nextView());
      this.mainPanel.setContent(VIEWS[this.view]);
      return;
    }
    const id = this._findUserData(object, 'elementId');
    if (id && this.view === 'circuit') this.selectElement(id);
  }

  _onButton(action) {
    if (action === 'startExploration') this.beginExploration();
    else if (action === 'startMission') this.beginMission();
    else if (action === 'complete') this.gameState.completeLevel();
  }

  /**
   * Sélection d'un élément du cœur : informe (exploration) ou valide (mission).
   * @param {string} id
   */
  selectElement(id) {
    const phase = this.gameState.phase;
    if (phase === PHASE.EXPLORATION) return this._showInfo(id);
    if (phase !== PHASE.MISSION) return;
    if (this.circuit.information.has(id)) return this._showInfo(id);

    const sequence = this.content.mission.sequence;
    const done = sequence.slice(0, this.progress).some((s) => s.id === id);
    if (done) return this._showInfo(id); // déjà franchi : pas une erreur

    const expected = sequence[this.progress];
    if (id === expected.id) return this._onCorrect(expected);
    this._onWrong(id, expected);
  }

  _getInformation(id) {
    return this.circuit.information.get(id) ?? this.content.elements.find((e) => e.id === id);
  }

  _showInfo(id) {
    const el = this._getInformation(id);
    if (!el) return;
    this._flashElement(id, 'info');
    this.mainPanel.setContent({ title: el.nom, body: el.fonction, variant: 'info' });
  }

  _onCorrect(step) {
    this.gameState.recordCorrect();
    this.progress += 1;
    this._flashElement(step.id, 'success');
    const total = this.content.mission.sequence.length;
    if (this.progress < total) {
      this.mainPanel.setContent({ title: 'Bien joué !', body: step.explication, footer: `Étape ${this.progress} sur ${total}`, variant: 'success' });
    } else {
      this._finishMission(step);
    }
  }

  _onWrong(id, expected) {
    this.gameState.recordError(id);
    this._flashElement(id, 'error');
    const m = this.content.mission;
    const why = m.erreurs?.[id] ?? m.erreurGenerique;
    this.mainPanel.setContent({
      title: 'Oups !',
      body: `${why}\nIndice : ${expected.indice}`,
      footer: `Étape ${this.progress + 1} sur ${m.sequence.length}`,
      variant: 'error',
    });
  }

  _finishMission(lastStep) {
    const result = this.gameState.finishLevel({ nextLevelId: this.content.unlocks });
    const minutes = result.timeSeconds;
    this.mainPanel.setContent({
      title: this.content.reussite.titre,
      body: `${lastStep.explication}\n${this.content.reussite.texte}`,
      footer: `Score : ${result.score}/100  ·  Erreurs : ${result.errors}  ·  Temps : ${minutes} s`,
      variant: 'success',
    });
    this._setButton('complete', 'Continuer');
  }

  // ---------- Affichage ----------

  _setButton(action, label = '') {
    this._buttonAction = action;
    this.button.mesh.userData.action = action;
    this.button.mesh.visible = action !== null;
    if (action) this.button.setContent({ title: label, variant: 'button' });
  }

  _flashElement(id, kind) {
    const mesh = this.elements.get(id);
    if (!mesh?.material?.emissive) return;
    mesh.material.emissive.setHex(FLASH[kind]);
    this._flash.set(id, 1);
  }

  _findUserData(object, key) {
    for (let o = object; o; o = o.parent) {
      if (o.userData?.[key] !== undefined && o.userData[key] !== null) return o.userData[key];
    }
    return null;
  }

  onUpdate(delta, elapsed) {
    if (this.view === 'heart') this.heartModel.scale.setScalar(1 + 0.045 * beatJS(elapsed));
    if (this.view === 'vessels') this.overviewHeart?.scale.setScalar(1 + 0.045 * beatJS(elapsed));
    if (this.view !== 'circuit') return;

    this.circuit.update(delta);
    let hovered = null;
    for (const [id, mesh] of this.elements) {
      const current = this._flash.get(id);
      const next = Math.max(0, current - delta * 1.2);
      this._flash.set(id, next);
      if (mesh.userData.hovered) hovered = id;
      mesh.material.emissiveIntensity = Math.max(0.25, next, mesh.userData.hovered ? 0.65 : 0);
      if (current > 0 && next === 0) mesh.material.emissive.copy(mesh.material.color);
    }
    if (hovered !== this.hovered) this._showStructureLabel(hovered);
  }

  onDispose() {
    this.circuit?.dispose();
    this.elements.clear();
    this.views.clear();
    this._flash.clear();
  }
}
