/**
 * LungsLevel.mjs — Niveau 2 : les poumons (les échanges gazeux).
 *
 * Décor : une bronche qui amène l'air, une alvéole pulmonaire (poche d'air) et un capillaire
 * sanguin qui l'entoure. Le sang du capillaire passe du bleu (pauvre en oxygène) au rouge
 * (riche en oxygène) au fur et à mesure de la mission.
 *
 * Mission (type « transfer » dans missions.json) : déplacer chaque molécule au bon endroit.
 *   - O₂ (dioxygène) : de l'alvéole vers le capillaire (le sang) ;
 *   - CO₂ (dioxyde de carbone) : du capillaire vers l'alvéole (l'air).
 * Deux façons de jouer, en VR comme en mode bureau :
 *   - saisir la molécule (bouton grip en VR, clic droit maintenu en bureau), la porter et
 *     la LÂCHER dans l'alvéole ou dans le capillaire ;
 *   - ou en deux sélections : pointer la molécule (gâchette / clic), puis pointer sa destination.
 *
 * Déroulé (GameState de Melek) : ARRIVAL → EXPLORATION → MISSION → RESULT → DONE.
 * Les textes viennent de missions.json (niveau « lungs ») : ici il n'y a que la logique et le décor.
 *
 * Visite guidée (Yessmine) : une maquette des poumons (lungs.glb) et le bouton « Découvrir le système
 * respiratoire » émettent EVENTS.LUNGS_TOUR_REQUESTED. Pendant la visite (LungsTour.mjs), le niveau est
 * masqué et ses objets ne sont plus pointables ; il réapparaît intact à la fin.
 */
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BaseLevel } from './BaseLevel.mjs';
import { PHASE } from '../data/GameState.mjs';
import { BloodParticles, preloadBloodModels } from '../systems/Particles.mjs';
import { EVENTS } from '../systems/EventBus.mjs';
import { createRealBody } from '../systems/RealBody.mjs';
import { createRespiratoryAtlas } from '../systems/RespiratoryAtlas.mjs';
import { breathRate, updateBreath } from '../shaders/breathing.mjs';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { float, normalView, positionViewDirection, uniform, vec3 } from 'three/tsl';

/** Nombre de molécules de chaque sorte à déplacer. */
const MOLECULES_PER_KIND = 3;

/** Centre de l'alvéole (m). */
const ALVEOLUS = new THREE.Vector3( - 0.4, 1.5, - 3.4 );
const ALVEOLUS_RADIUS = 0.9;

/** Centre de l'arc du capillaire autour de l'alvéole. */
const CAPILLARY_RADIUS = 1.35;

const PANEL_POS = { x: - 1.76, y: 1.7, z: - 2.7 };
const BUTTON_POS = { x: - 1.76, y: 0.85, z: - 2.7 };

const RESPIRATORY_VIEWS = {
	global: { title: 'Poumons · vue anatomique', body: 'Sélectionne les repères des deux poumons, de la trachée et du diaphragme. Le muscle est représenté par un dôme simplifié qui descend à l’inspiration.' },
	interior: { title: 'Voies aériennes · schéma', body: 'Suis le flux clair depuis la trachée vers les alvéoles à l’inspiration, puis en sens inverse à l’expiration. L’arbre, les grappes et les capillaires sont schématiques.' },
	exchange: { title: 'Échanges gazeux · schéma agrandi', body: 'À travers la membrane, l’O₂ va de l’air alvéolaire vers le sang. Le CO₂ passe du sang vers l’alvéole et ressort à l’expiration. Le modèle agrandit les molécules pour les rendre manipulables.' },
};

/** Maquette cliquable des poumons et bouton de la visite guidée (à droite de la scène). */
const MODEL_POS = { x: 1.95, y: 1.45, z: - 2.6 };
const MODEL_SCALE = 1.5; // lungs.glb mesure 0,42 m : environ 63 cm
const TOUR_BUTTON_POS = { x: 1.95, y: 0.8, z: - 2.5 };

const BLUE_BLOOD = new THREE.Color( 0x2f5fd0 );
const RED_BLOOD = new THREE.Color( 0xd02a2a );
const FLASH = { success: 0x2e7d32, error: 0xc62828, info: 0x1565c0, held: 0xffd54f };

/** Durée du déplacement d'une molécule vers sa destination (s). */
const MOVE_TIME = 0.8;

export class LungsLevel extends BaseLevel {

	constructor( options ) {

		super( { ...options, id: 'lungs' } );

		/** Éléments du décor : id (bronchus, alveolus, capillary) → objet 3D. @type {Map<string, THREE.Object3D>} */
		this.elements = new Map();

		/** Molécules : { group, kind, done, from, to, home, target, t }. */
		this.molecules = [];

		/** Molécule prise par le joueur (en attente d'une destination). */
		this.held = null;

		this.mainPanel = null;
		this.button = null;
		this._flash = new Map();
        this.capillaryCells = null;

		/** Maquette des poumons (clic : visite guidée) et son halo de survol. */
		this.lungsModel = null;
		this._halo = null;
		this._haloStrength = uniform( 0 );
		this.tourButton = null;
		/** Vrai pendant la visite guidée : niveau masqué, objets non pointables. */
		this.touring = false;
		this._tourOffs = [];

	}

	// ---------- Construction ----------

	async onLoad() {

		this._buildBronchus();
		this._buildAlveolus();
		this._buildCapillary();
		// Les cellules du niveau utilisent les GLB Blender dès leur création.
		await preloadBloodModels();
		this._buildCapillaryCells();
		await this._buildMolecules();

		this.workshop = new THREE.Group();
		this.workshop.name = 'atelier-échanges-hors-échelle';
		this.workshop.add( ...[ ...this.group.children ] );
		this.group.add( this.workshop );
		this.workshopTargets = new Set( super.getInteractables() );
		this.demonstration = this.content.mission.molecules.map( ( kind ) => ( {
			molecule: this.molecules.filter( ( molecule ) => molecule.kind.id === kind.id )[ 1 ],
			destination: this._slot( kind.vers, 1, true )
		} ) );
		await this._buildTourEntry();

		this.mainPanel = this.addPanel( { width: 1.6, height: 1.0 }, PANEL_POS );
		this.button = this.addPanel( { width: 1.0, height: 0.3, variant: 'button' }, BUTTON_POS );
		this.addInteractable( this.button.mesh );
		await this._buildAtlas();

	}

	async _buildAtlas() {

		try {
			this.atlas = await createRespiratoryAtlas();
		} catch ( error ) {
			console.warn( '[Poumons] Vue anatomique indisponible :', error.message );
		}
		if ( ! this.atlas ) return;
		this.atlas.group.position.set( 0.55, 1.7, - 3.35 );
		this.group.add( this.atlas.group );
		for ( const marker of this.atlas.markers ) this.addInteractable( marker );
		this.atlasTools = {};
		for ( const [ action, x ] of [ [ 'view', - 0.58 ], [ 'zoom', 0.57 ], [ 'rotate', 1.72 ] ] ) {
			const panel = this.addPanel( { width: 1.06, height: 0.25, variant: 'button' }, { x, y: 0.25, z: - 3.12 } );
			this.atlasTools[ action ] = panel;
			panel.mesh.userData.atlasAction = action;
			this.addInteractable( panel.mesh );
		}
		this.atlasTools.rotate.setContent( { title: 'Pivoter de 45°' } );
		this.breathPanel = this.addPanel( { width: 1.45, height: 0.22, variant: 'button' }, { x: 0.55, y: 3.18, z: - 3.2 } );
		this._showRespiratoryView( 'global' );

	}

	_showRespiratoryView( view ) {

		if ( this.respiratoryView && view !== 'exchange' && this.respiratoryView !== view ) {
			this.revealView( this.atlas.group.getObjectByName( 'lungs' ) );
		}
		this.respiratoryView = view;
		this.workshop.visible = view === 'exchange';
		if ( this.lungsModel ) this.lungsModel.visible = view === 'exchange';
		const tourPosition = view === 'exchange' ? TOUR_BUTTON_POS : { x: 2.05, y: 1.02, z: - 3.1 };
		this.tourButton.setPosition( tourPosition.x, tourPosition.y, tourPosition.z );
		this.atlas.group.visible = view !== 'exchange';
		if ( this.atlas.group.visible ) this.atlas.setMode( view );
		this.atlas.group.rotation.y = 0;
		this._setAtlasZoom( false );
		this.atlasTools.rotate.mesh.visible = this.atlas.group.visible;
		this.atlasTools.zoom.mesh.visible = this.atlas.group.visible;
		this.breathPhase = null;
		if ( view === 'exchange' ) this.breathPanel.setContent( { title: 'Schéma · hors échelle' } );
		this.atlasTools.view.setContent( { title: { global: 'Voir l’intérieur', interior: 'Voir les échanges', exchange: 'Voir les poumons' }[ view ] } );
		this.mainPanel.setContent( RESPIRATORY_VIEWS[ view ] );

	}

	_setAtlasZoom( enabled ) {

		this.atlasZoom = enabled;
		this.atlas.group.scale.setScalar( enabled ? 5 : 3.8 );
		this.atlas.group.position.y = enabled ? 1.93 : 1.7;
		this.atlasTools.zoom.setContent( { title: enabled ? 'Taille initiale' : 'Agrandir' } );

	}

	/**
	 * Entrée de la visite guidée : maquette des poumons (modèle importé) et bouton accessible.
	 * Le halo de survol est un shader TSL (effet Fresnel : lumineux sur les bords).
	 */
	async _buildTourEntry() {

		const label = this.content.apercu?.bouton ?? 'Découvrir le système respiratoire';
		this.tourButton = this.addPanel( { width: 1.25, height: 0.26, variant: 'button' }, TOUR_BUTTON_POS );
		this.tourButton.setContent( { title: label, variant: 'button' } );
		this.tourButton.mesh.userData.tour = true;
		this.addInteractable( this.tourButton.mesh );

		try {

			const body = await createRealBody( { parts: [ 'lungs' ] } );
			const part = body.parts.lungs;
			if ( ! part ) return;
			const model = new THREE.Group();
			model.name = 'maquette-poumons';
			model.position.set( MODEL_POS.x, MODEL_POS.y, MODEL_POS.z );
			model.scale.setScalar( MODEL_SCALE );
			part.root.position.set( 0, 0, 0 );
			model.add( part.root );

			const fresnel = float( 1 ).sub( normalView.dot( positionViewDirection ).abs() ).pow( 2.2 );
			const haloMaterial = new MeshBasicNodeMaterial( { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } );
			haloMaterial.colorNode = vec3( 1.0, 0.78, 0.35 );
			haloMaterial.opacityNode = fresnel.mul( this._haloStrength );
			// Une coque par maillage, à la même place (décalage de profondeur : pas de scintillement).
			haloMaterial.polygonOffset = true;
			haloMaterial.polygonOffsetFactor = - 2;
			haloMaterial.polygonOffsetUnits = - 2;
			const meshes = [];
			part.root.traverse( ( object ) => { if ( object.isMesh ) meshes.push( object ); } );
			for ( const mesh of meshes ) {

				const shell = new THREE.Mesh( mesh.geometry, haloMaterial );
				shell.name = 'halo-survol';
				shell.renderOrder = 5;
				mesh.add( shell );

			}
			this._halo = haloMaterial;

			model.userData.customHover = true; // le niveau gère le survol (halo + curseur main)
			model.userData.tour = true;
			this.group.add( model );
			this.addInteractable( model );
			this.lungsModel = model;

		} catch ( error ) {

			console.warn( '[Poumons] Maquette des poumons indisponible :', error.message ?? error );

		}

	}

	/** Pendant la visite, aucun objet du niveau n'est pointable (LevelManager les retire). */
	getInteractables() {

		if ( this.touring ) return [];
		const objects = super.getInteractables();
		if ( ! this.atlas ) return objects;
		return objects.filter( ( object ) => {
			if ( this.workshopTargets.has( object ) ) return this.workshop.visible;
			if ( object.userData.respiratory ) return this.atlas.group.visible && object.visible;
			return object.visible;
		} );

	}

	/** Points de téléportation du niveau (utilisés par LevelManager). */
	getTeleportPoints() {

		return [
			{ position: new THREE.Vector3( 0, 0, 0 ), rotationY: 0 },          // vue d'ensemble
			{ position: new THREE.Vector3( 0.3, 0, - 1.4 ), rotationY: 0 }     // près de l'alvéole
		];

	}

	_buildBronchus() {

		const bronchus = new THREE.Mesh(
			new THREE.CylinderGeometry( 0.28, 0.34, 2.2, 32, 1, true ),
			new THREE.MeshStandardMaterial( { color: 0xe8b4b8, roughness: 0.6, side: THREE.DoubleSide, emissive: 0x000000 } )
		);
		bronchus.position.set( ALVEOLUS.x, ALVEOLUS.y + ALVEOLUS_RADIUS + 1.0, ALVEOLUS.z );
		bronchus.name = 'bronche';
		this.group.add( bronchus );
		this._registerElement( 'bronchus', bronchus );

	}

	_buildAlveolus() {

		const alveolus = new THREE.Mesh(
			new THREE.SphereGeometry( ALVEOLUS_RADIUS, 48, 32 ),
			new THREE.MeshStandardMaterial( {
				color: 0xf4a6b6, roughness: 0.4, transparent: true, opacity: 0.55,
				side: THREE.DoubleSide, depthWrite: false, emissive: 0x000000
			} )
		);
		alveolus.position.copy( ALVEOLUS );
		alveolus.name = 'alvéole';
		this.group.add( alveolus );
		this._registerElement( 'alveolus', alveolus );

	}

	_buildCapillary() {

		// Demi-anneau autour de l'alvéole, côté droit.
		const capillary = new THREE.Mesh(
			new THREE.TorusGeometry( CAPILLARY_RADIUS, 0.2, 20, 64, Math.PI ),
			new THREE.MeshStandardMaterial( { color: BLUE_BLOOD.clone(), roughness: 0.5, emissive: 0x000000 } )
		);
		capillary.position.copy( ALVEOLUS );
		capillary.rotation.z = - Math.PI / 2; // l'arc passe à droite de l'alvéole, de bas en haut
		capillary.name = 'capillaire';
		this.group.add( capillary );
		this._registerElement( 'capillary', capillary );

	}

    _buildCapillaryCells() {
        // L'arc du capillaire est visible à droite de l'alvéole ; les cellules sont
        // légèrement décalées vers la caméra pour être distinguables de la paroi.
        const points = [];
        for (let i = 0; i <= 28; i++) {
            const t = Math.PI * i / 28;
            points.push(new THREE.Vector3(
                ALVEOLUS.x + CAPILLARY_RADIUS * Math.sin(t),
                ALVEOLUS.y - CAPILLARY_RADIUS * Math.cos(t),
                ALVEOLUS.z + 0.22,
            ));
        }
        const curve = new THREE.CatmullRomCurve3(points);
        this.capillaryCells = new BloodParticles(curve, {
            count: 36, radius: 0.10, worldSpeed: 0.22, cellSize: 0.07,
            plateletRatio: 0.11,
        });
        this.group.add(this.capillaryCells.mesh, this.capillaryCells.plateletMesh);
    }

	async _buildMolecules() {

		const kinds = this.content.mission.molecules; // [ { id: 'o2', depuis, vers, ... }, { id: 'co2', ... } ]
		const loader = new GLTFLoader();
		const models = new Map();

		// Une seule requête par type de molécule ; les trois exemplaires utilisent des copies.
		// Le niveau attend le chargement avant de devenir jouable (contrat BaseLevel.load).
		await Promise.all( kinds.map( async ( kind ) => {

			const filename = kind.id === 'co2' ? 'carbon_dioxide_co2.glb' : 'oxygen_o2.glb';
			try {

				const gltf = await loader.loadAsync( `${import.meta.env.BASE_URL}assets/models/${filename}` );
				models.set( kind.id, gltf.scene );

			} catch ( error ) {

				// Fonctionnement dégradé : le joueur peut encore finir la mission sans fichier GLB.
				console.warn( `[Poumons] Modèle Blender indisponible : ${filename}`, error );

			}

		} ) );

		for ( const kind of kinds ) {

			for ( let i = 0; i < MOLECULES_PER_KIND; i ++ ) {

				const template = models.get( kind.id );
				const group = template
					? createBlenderMolecule( kind.id, template )
					: ( kind.id === 'co2' ? createCO2() : createO2() );
				const home = this._slot( kind.depuis, i );
				group.position.copy( home );
				group.userData.moleculeId = kind.id;
				this.group.add( group );
				this.addInteractable( group );

				const molecule = { group, kind, done: false, home, from: null, target: null, t: 0, onArrive: null, grabbed: false };
				this.molecules.push( molecule );

				// Saisie : LevelManager transmet ces fonctions à Interaction.
				group.userData.grab = {
					canGrab: () => ! molecule.done && ! molecule.arriving,
					onGrab: () => this._onMoleculeGrabbed( molecule ),
					onRelease: ( { position } ) => this._onMoleculeDropped( molecule, position ),
					onCancel: ( { reason } ) => this._onMoleculeGrabCancelled( molecule, reason )
				};

			}

		}

	}

	/**
	 * Position de la i-ème place devant une zone (l'alvéole ou le capillaire),
	 * devant la paroi pour rester facile à pointer.
	 * @param {'alveolus'|'capillary'} zone
	 * @param {number} i
	 * @param {boolean} [arrival=false] - Places d'arrivée, un peu décalées des places de départ.
	 */
	_slot( zone, i, arrival = false ) {

		const y = ALVEOLUS.y - 0.45 + i * 0.45;

		if ( zone === 'alveolus' ) {

			// À 15 cm devant la paroi : toutes les places restent dans la zone de dépôt de l'alvéole
			// (distance au centre < ALVEOLUS_RADIUS + 0,35 m, voir _zoneAt), même en haut et en bas.
			return new THREE.Vector3( ALVEOLUS.x + ( arrival ? 0.35 : - 0.35 ), y, ALVEOLUS.z + ALVEOLUS_RADIUS + 0.15 );

		}

		return new THREE.Vector3( ALVEOLUS.x + CAPILLARY_RADIUS + ( arrival ? - 0.05 : 0.35 ), y, ALVEOLUS.z + 0.6 );

	}

	_registerElement( id, object ) {

		object.userData.elementId = id;
		this.elements.set( id, object );
		this._flash.set( object, 0 );
		this.addInteractable( object );

	}

	// ---------- Déroulé ----------

	onStart() {

		this._tourOffs.push(
			this.eventBus.on( EVENTS.LUNGS_TOUR_STARTED, () => this._setTouring( true ) ),
			this.eventBus.on( EVENTS.LUNGS_TOUR_ENDED, () => this._setTouring( false ) )
		);

		if ( ! this.atlas ) this.mainPanel.setContent( { title: this.content.intro.titre, body: this.content.intro.texte, variant: 'info' } );
		this._setButton( 'startExploration', 'Explorer' );

	}

	beginExploration() {

		if ( this.gameState.phase !== PHASE.ARRIVAL ) return;
		this.gameState.setPhase( PHASE.EXPLORATION );
		this.mainPanel.setContent( this.atlas ? RESPIRATORY_VIEWS[ this.respiratoryView ] : {
			title: this.content.exploration.titre, body: this.content.exploration.texte, variant: 'info'
		} );
		this._setButton( 'startMission', 'Lancer la mission' );

	}

	beginMission() {

		if ( this.gameState.phase !== PHASE.EXPLORATION ) return;
		if ( this.atlas ) {
			this._showRespiratoryView( 'exchange' );
			this.atlasTools.view.mesh.visible = false;
		}
		for ( const { molecule } of this.demonstration ) {
			molecule.group.position.copy( molecule.home );
			molecule.group.scale.setScalar( 1 );
		}
		this.gameState.setPhase( PHASE.MISSION );
		this._setButton( null );
		this._showProgress( this.content.mission.titre, `${this.content.mission.consigne}\nSaisis une molécule (pincement, grip ou clic droit) et lâche-la au bon endroit.`, 'info' );

	}

	/**
	 * Appelé par BaseLevel quand un objet est sélectionné (EVENTS.OBJECT_SELECTED).
	 * @param {THREE.Object3D} object
	 */
	onSelect( object ) {

		if ( this.touring ) return;
		const action = object.userData.atlasAction;
		if ( action === 'view' ) return this._showRespiratoryView( { global: 'interior', interior: 'exchange', exchange: 'global' }[ this.respiratoryView ] );
		if ( action === 'zoom' ) return this._setAtlasZoom( ! this.atlasZoom );
		if ( action === 'rotate' ) {
			this.atlas.group.rotation.y = ( this.atlas.group.rotation.y + Math.PI / 4 ) % ( 2 * Math.PI );
			return;
		}
		if ( object.userData.respiratory ) {
			const [ title, body ] = object.userData.respiratory.content;
			this.mainPanel.setContent( { title, body, variant: 'info' } );
			return;
		}
		if ( object.userData.tour ) {

			this.eventBus.emit( EVENTS.LUNGS_TOUR_REQUESTED, { source: object === this.lungsModel ? 'poumons' : 'bouton' } );
			return;

		}

		if ( object === this.button.mesh ) return this._onButton( this.button.mesh.userData.action );

		const molecule = this.molecules.find( ( m ) => m.group === object );
		if ( molecule ) return this._onMolecule( molecule );

		const id = object.userData.elementId;
		if ( id ) this._onElement( id );

	}

	_onButton( action ) {

		if ( action === 'startExploration' ) this.beginExploration();
		else if ( action === 'startMission' ) this.beginMission();
		else if ( action === 'complete' ) this.gameState.completeLevel();

	}

	_onMolecule( molecule ) {

		if ( this.gameState.phase !== PHASE.MISSION ) {

			// Hors mission : simple information sur la molécule.
			const k = molecule.kind;
			this.mainPanel.setContent( { title: `${k.symbole} : ${k.nom}`, body: k.explication, variant: 'info' } );
			return;

		}

		if ( molecule.done || molecule.arriving || molecule.grabbed ) return;

		this.held = molecule;
		this._flashObject( molecule.group, 'held' );
		this.mainPanel.setContent( {
			title: `${molecule.kind.symbole} sélectionné`,
			body: 'Pointe maintenant sa destination : l\'alvéole (l\'air) ou le capillaire (le sang).',
			footer: this._footer(),
			variant: 'info'
		} );

	}

	_onElement( id ) {

		// Une molécule est prise : l'élément visé est sa destination.
		if ( this.held && ! this.held.grabbed && ( id === 'alveolus' || id === 'capillary' ) ) return this._tryTransfer( this.held, id );

		const element = this.content.elements.find( ( e ) => e.id === id );
		if ( ! element ) return;
		this._flashObject( this.elements.get( id ), 'info' );

		if ( this.gameState.phase === PHASE.MISSION ) {

			this._showProgress( element.nom, `${element.fonction}\nCommence par pointer une molécule.`, 'info' );

		} else {

			this.mainPanel.setContent( { title: element.nom, body: element.fonction, variant: 'info' } );

		}

	}

	_tryTransfer( molecule, destination ) {

		this.held = null;

		if ( destination === molecule.kind.depuis ) {

			// Même endroit : la molécule est relâchée, ce n'est pas une erreur.
			this._returnHome( molecule );
			this._showProgress( 'Molécule relâchée', 'Choisis une destination différente de son point de départ.', 'info' );
			return;

		}

		if ( destination !== molecule.kind.vers ) {

			this._returnHome( molecule );
			this.gameState.recordError( molecule.kind.id );
			this._flashObject( this.elements.get( destination ), 'error' );
			this._showProgress( 'Oups !', this.content.mission.erreurGenerique, 'error' );
			return;

		}

		// Bonne destination : la molécule traverse la paroi.
		const index = this.molecules.filter( ( m ) => m !== molecule && m.kind.id === molecule.kind.id && ( m.done || m.arriving ) ).length;
		molecule.arriving = true;
		this._moveTo( molecule, this._slot( destination, index, true ), () => {

			molecule.home = molecule.group.position.clone();
			this._onArrived( molecule );

		} );
		this.gameState.recordCorrect();
		this._flashObject( this.elements.get( destination ), 'success' );
		this._showProgress( 'Bien joué !', molecule.kind.explication, 'success' );

	}

	// ---------- Saisie (grip en VR, clic droit en bureau) ----------

	_onMoleculeGrabbed( molecule ) {

		molecule.grabbed = true;
		if ( this.gameState.phase === PHASE.MISSION && ! molecule.done ) {

			this.held = molecule;
			this._flashObject( molecule.group, 'held' );
			this._showProgress( `${molecule.kind.symbole} en main`, 'Porte-la et lâche-la dans l\'alvéole (l\'air) ou dans le capillaire (le sang).', 'info' );

		}

	}

	/** Le système d'interaction a déjà restauré la pose de la molécule. */
	_onMoleculeGrabCancelled( molecule, reason ) {

		molecule.grabbed = false;
		if ( this.held !== molecule ) return;
		this.held = null;
		if ( reason !== 'selectable-removed' && this.gameState.phase === PHASE.MISSION ) {

			this._showProgress( 'Saisie annulée', 'Reprends une molécule pour poursuivre.', 'info' );

		}

	}

	/**
	 * La molécule est lâchée : on regarde dans quelle zone elle se trouve.
	 * @param {Object} molecule
	 * @param {THREE.Vector3} worldPosition - Endroit du lâcher (coordonnées monde).
	 */
	_onMoleculeDropped( molecule, worldPosition ) {

		molecule.grabbed = false;
		if ( this.held === molecule ) this.held = null;

		// Elle était déjà en route vers sa destination : elle reprend son trajet depuis ici.
		if ( molecule.target ) {

			this._moveTo( molecule, molecule.target, molecule.onArrive );
			return;

		}

		if ( this.gameState.phase !== PHASE.MISSION || molecule.done ) return this._returnHome( molecule );

		const zone = this._zoneAt( this.group.worldToLocal( worldPosition.clone() ) );
		if ( ! zone ) {

			this._returnHome( molecule );
			this._showProgress( 'Pas ici !', 'Lâche la molécule dans l\'alvéole (la sphère rose) ou dans le capillaire (l\'anneau).', 'info' );
			return;

		}

		this._tryTransfer( molecule, zone );

	}

	/**
	 * Zone où se trouve un point : l'alvéole, le capillaire, ou aucune.
	 * @param {THREE.Vector3} point - Coordonnées locales du niveau.
	 * @returns {?('alveolus'|'capillary')}
	 */
	_zoneAt( point ) {

		const distance = point.distanceTo( ALVEOLUS );
		if ( distance < ALVEOLUS_RADIUS + 0.35 ) return 'alveolus';
		if ( point.x > ALVEOLUS.x + 0.3 && Math.abs( distance - CAPILLARY_RADIUS ) < 0.55 ) return 'capillary';
		return null;

	}

	/** Déplacement animé d'une molécule vers une position, puis appel de onArrive. */
	_moveTo( molecule, target, onArrive = null ) {

		molecule.from = molecule.group.position.clone();
		molecule.target = target.clone();
		molecule.onArrive = onArrive;
		molecule.t = 0;

	}

	/** La molécule retourne à sa place de départ (sauf si elle y est déjà). */
	_returnHome( molecule ) {

		if ( molecule.group.position.distanceTo( molecule.home ) < 0.01 ) return;
		this._moveTo( molecule, molecule.home );

	}

	/** Appelé quand une molécule a atteint sa destination. */
	_onArrived( molecule ) {

		molecule.done = true;
		molecule.arriving = false;

		// La molécule arrivée n'est plus pointable.
		const index = this._interactables.indexOf( molecule.group );
		if ( index !== - 1 ) this._interactables.splice( index, 1 );

		if ( this.molecules.every( ( m ) => m.done ) && this.gameState.phase === PHASE.MISSION ) this._finishMission();

	}

	_finishMission() {

		const result = this.gameState.finishLevel( { nextLevelId: this.content.unlocks } );
		this.mainPanel.setContent( {
			title: this.content.reussite.titre,
			body: this.content.reussite.texte,
			footer: `Score : ${result.score}/100  ·  Erreurs : ${result.errors}  ·  Temps : ${result.timeSeconds} s`,
			variant: 'success'
		} );
		this._setButton( 'complete', 'Continuer' );

	}

	// ---------- Affichage ----------

	_footer() {

		const done = this.molecules.filter( ( m ) => m.done || m.arriving ).length;
		return `Molécules déplacées : ${done} sur ${this.molecules.length}`;

	}

	_showProgress( title, body, variant ) {

		this.mainPanel.setContent( { title, body, footer: this._footer(), variant } );

	}

	_setButton( action, label = '' ) {

		this.button.mesh.userData.action = action;
		this.button.mesh.visible = action !== null;
		if ( action ) this.button.setContent( { title: label, variant: 'button' } );

	}

	/** Allume brièvement un objet (couleur émissive qui s'estompe). */
	_flashObject( object, kind ) {

		object.traverse( ( child ) => {

			if ( ! child.material || ! child.material.emissive ) return;
			child.material.emissive.setHex( FLASH[ kind ] );
			child.material.emissiveIntensity = 1;

		} );
		this._flash.set( object, 1 );

	}

	_setTouring( touring ) {

		this.touring = touring;
		this.group.visible = ! touring;
		if ( touring && this.lungsModel ) this.lungsModel.userData.hovered = false;
		setHandCursor( false );

	}

	onUpdate( delta, elapsed ) {

		if ( this.touring ) return;
		if ( this.atlas?.group.visible ) {
			this.atlas.update( delta, elapsed );
			const phase = ( elapsed * breathRate.value / 60 ) % 1 < 0.4 ? 'Inspiration' : 'Expiration';
			if ( phase !== this.breathPhase ) {
				this.breathPhase = phase;
				this.breathPanel.setContent( { title: this.respiratoryView === 'interior' ? `${phase} · schéma` : phase } );
			}
			for ( const marker of this.atlas.markers ) marker.scale.setScalar( marker.userData.hovered ? 1.35 : 1 );
			return;
		}
		// Maquette : respiration, et halo + curseur « main » au survol.
		if ( this.lungsModel ) {

			const hovered = Boolean( this.lungsModel.userData.hovered ) && ! this.touring;
			this._haloStrength.value += ( ( hovered ? 1 : 0 ) - this._haloStrength.value ) * Math.min( 1, delta * 10 );
			updateBreath( elapsed ); // la maquette respire par sa matière TSL
			this.lungsModel.scale.setScalar( MODEL_SCALE * ( hovered ? 1.06 : 1 ) );
			if ( hovered !== this._handCursor ) setHandCursor( ( this._handCursor = hovered ) );

		}

        this.capillaryCells?.update(delta);

		// L'alvéole « respire » doucement.
		const breath = 1 + 0.04 * Math.sin( elapsed * 1.6 );
		this.elements.get( 'alveolus' ).scale.setScalar( breath );

		// Couleur du sang : du bleu au rouge selon l'oxygène déjà passé dans le capillaire.
		const o2 = this.molecules.filter( ( m ) => m.kind.id === 'o2' );
		const oxygen = o2.filter( ( m ) => m.done ).length / Math.max( 1, o2.length );
		this.elements.get( 'capillary' ).material.color.copy( BLUE_BLOOD ).lerp( RED_BLOOD, oxygen );

		// Molécules : flottement, déplacement vers la destination.
		this.molecules.forEach( ( m, i ) => {

			if ( m.grabbed ) return; // tenue en main : c'est la manette qui la déplace

			if ( m.target ) {

				m.t = Math.min( 1, m.t + delta / MOVE_TIME );
				const s = m.t * m.t * ( 3 - 2 * m.t ); // départ et arrivée en douceur
				m.group.position.lerpVectors( m.from, m.target, s );
				if ( m.t >= 1 ) {

					const onArrive = m.onArrive;
					m.target = null;
					m.onArrive = null;
					if ( onArrive ) onArrive();

				}
				return;

			}

			m.group.position.y = m.home.y + Math.sin( elapsed * 2 + i ) * 0.04;
			m.group.rotation.y += delta * 0.8;
			m.group.scale.setScalar( m === this.held ? 1.25 + Math.sin( elapsed * 8 ) * 0.05 : 1 );

		} );

		const phase = this.gameState.phase;
		if ( this.respiratoryView === 'exchange' && ( phase === PHASE.ARRIVAL || phase === PHASE.EXPLORATION ) ) {
			this.demonstration.forEach( ( { molecule, destination }, i ) => {
				if ( molecule.grabbed ) return;
				const phase = ( elapsed * 0.38 + i * 0.35 ) % 1;
				const progress = phase * phase * ( 3 - 2 * phase );
				molecule.group.position.lerpVectors( molecule.home, destination, progress );
				molecule.group.scale.setScalar( Math.min( 1, 7 * Math.min( phase, 1 - phase ) ) );
			} );
		}

		// Les flashs s'estompent (sauf la molécule tenue, qui reste allumée).
		for ( const [ object, value ] of this._flash ) {

			if ( value <= 0 ) continue;
			if ( this.held && object === this.held.group ) continue;
			const next = Math.max( 0, value - delta * 1.2 );
			this._flash.set( object, next );
			object.traverse( ( child ) => {

				if ( child.material && child.material.emissive ) child.material.emissiveIntensity = next;

			} );

		}

	}

	onDispose() {

		this.atlas?.dispose();
		for ( const off of this._tourOffs ) off();
		this._tourOffs = [];
		setHandCursor( false );
		this.lungsModel = null;
		this._halo = null;
		this.tourButton = null;

        if (this.capillaryCells) {
            this.capillaryCells.mesh.removeFromParent();
            this.capillaryCells.plateletMesh.removeFromParent();
            this.capillaryCells.dispose();
            this.capillaryCells = null;
        }

		this.elements.clear();
		this.molecules = [];
		this.held = null;
		this._flash.clear();

	}

}

/** Curseur « main » sur l'objet pointé : le réticule du mode bureau change d'aspect. */
function setHandCursor( on ) {

	if ( typeof document === 'undefined' ) return;
	document.getElementById( 'reticle' )?.classList.toggle( 'is-hand', on );

}

// ---------- Modèles 3D pédagogiques des molécules ----------
// Les couleurs suivent la convention CPK : oxygène rouge, carbone gris foncé.
// O₂ : deux oxygènes avec une double liaison ; CO₂ : O=C=O, angle de 180°.
// Les proportions sont agrandies pour être facilement manipulables en VR.

function atom(color, x, element, radius = 0.08) {
    const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(radius, 24, 18),
        new THREE.MeshStandardMaterial({ color, roughness: 0.36, metalness: 0.02 })
    );
    mesh.name = `atome-${element}`;
    mesh.userData.element = element;
    mesh.position.x = x;
    return mesh;
}

function doubleBond(group, fromX, toX) {
    // Deux bâtonnets parallèles pour la double liaison covalente.
    const length = Math.abs(toX - fromX);
    for (const offset of [-0.022, 0.022]) {
        const bond = new THREE.Mesh(
            new THREE.CylinderGeometry(0.009, 0.009, length, 10),
            new THREE.MeshStandardMaterial({ color: 0xc6ced8, roughness: 0.4 })
        );
        bond.name = 'double-liaison';
        bond.rotation.z = Math.PI / 2;
        bond.position.set((fromX + toX) / 2, offset, 0);
        group.add(bond);
    }
}

/** Deux atomes d'oxygène (O=O) ; géométrie simplifiée, pas une simulation quantique. */
function createO2() {
    const group = new THREE.Group();
    group.name = 'O2';
    group.userData.formula = 'O₂';
    group.userData.composition = { O: 2, C: 0 };
    doubleBond(group, -0.1, 0.1);
    group.add(atom(0xe53935, -0.1, 'O'), atom(0xe53935, 0.1, 'O'));
    return group;
}

/** Molécule linéaire : O=C=O, angle O-C-O de 180°. */
function createCO2() {
    const group = new THREE.Group();
    group.name = 'CO2';
    group.userData.formula = 'CO₂';
    group.userData.composition = { O: 2, C: 1 };
    doubleBond(group, -0.18, 0);
    doubleBond(group, 0, 0.18);
    group.add(atom(0x424242, 0, 'C', 0.07));
    group.add(atom(0xe53935, -0.18, 'O'), atom(0xe53935, 0.18, 'O'));
    return group;
}


/**
 * Import Blender -> Three.js : modèle visible au format GLB, conservé dans le groupe
 * manipulable existant. Une petite sphère transparente facilite la saisie au centre,
 * même lorsque le rayon VR passe entre deux atomes (O=O, O=C=O).
 * Les géométries/matériaux sont indépendants pour préserver les flashs par molécule.
 */
function createBlenderMolecule( kind, template ) {

    const co2 = kind === 'co2';
    const group = new THREE.Group();
    group.name = co2 ? 'CO2' : 'O2';
    group.userData.formula = co2 ? 'CO₂' : 'O₂';
    group.userData.composition = co2 ? { O: 2, C: 1 } : { O: 2, C: 0 };
    group.userData.modelSource = 'blender-glb';

    const visual = template.clone( true );
    visual.name = 'modele-blender-glb';
    const bounds = new THREE.Box3().setFromObject( visual );
    const dimensions = bounds.getSize( new THREE.Vector3() );
    const center = bounds.getCenter( new THREE.Vector3() );
    // Taille comparable aux anciennes molécules générées en JS : 36 cm / 52 cm
    // dans la scène pédagogique, pour conserver les emplacements et le gameplay.
    const scale = ( co2 ? 0.52 : 0.36 ) / Math.max( dimensions.x, 0.001 );
    visual.scale.setScalar( scale );
    visual.position.copy( center ).multiplyScalar( -scale );

    visual.traverse( ( object ) => {

        if ( ! object.isMesh ) return;
        object.geometry = object.geometry.clone();
        object.material = Array.isArray( object.material )
            ? object.material.map( ( material ) => material.clone() )
            : object.material.clone();
        if ( /^Oxygen(?:_|\.|$)/i.test( object.name ) ) object.userData.element = 'O';
        if ( /^Carbon(?:_|\.|$)/i.test( object.name ) ) object.userData.element = 'C';

    } );

    group.add( visual );
    const pickZone = new THREE.Mesh(
        new THREE.SphereGeometry( 0.11, 12, 8 ),
        new THREE.MeshBasicMaterial( { color: 0xffffff, transparent: true, opacity: 0, depthWrite: false } )
    );
    pickZone.name = 'zone-de-saisie-invisible';
    group.add( pickZone );
    return group;

}
