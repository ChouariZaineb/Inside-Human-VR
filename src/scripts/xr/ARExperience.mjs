/**
 * ARExperience.mjs — « Voir sur ma table » : session immersive-ar qui assemble les fonctionnalités WebXR.
 *
 * Déroulé : un réticule suit les surfaces (hit-test, plans) ; un appui pose le corps humain réduit
 * (environ 50 cm) et l'ancre (anchors). La lumière de la pièce l'éclaire (light-estimation), les objets
 * réels le cachent (depth-sensing), la pièce peut être affichée (mesh-detection), des molécules
 * rebondissent sur la table, et la visite commentée des poumons se suit en HTML (dom-overlay) ou sur
 * des panneaux 3D (layers si disponibles). L'affiche du projet fait apparaître les poumons (image-tracking).
 *
 * Seul le modèle est déplacé, jamais l'utilisateur. Aucune donnée de caméra, de profondeur, de plans
 * ou de maillage n'est enregistrée ni envoyée.
 */
import * as THREE from 'three/webgpu';
import { createRealBody } from '../systems/RealBody.mjs';
import { themeBody, PALETTE } from '../ui/theme.mjs';
import { TourPanel } from '../ui/TourPanel.mjs';
import { UIPanel } from '../systems/UIPanel.mjs';
import { createLegendPanel, legendHTML } from '../ui/legend.mjs';
import { Narration } from '../core/Narration.mjs';
import { sessionInit, loadPoster, XR_FEATURES } from './XRCapabilities.mjs';
import { HitTest } from './features/hitTest.mjs';
import { Anchors } from './features/anchors.mjs';
import { PlaneDetection } from './features/planeDetection.mjs';
import { MeshDetection } from './features/meshDetection.mjs';
import { LightEstimation } from './features/lightEstimation.mjs';
import { DepthSensing } from './features/depthSensing.mjs';
import { DomOverlay } from './features/domOverlay.mjs';
import { ImageTracking } from './features/imageTracking.mjs';

/** Le corps de 1,8 m est réduit à 50 cm. */
const MODEL_SCALE = 0.5 / 1.8;
/** Repères du corps (m, repère du corps de 1,8 m). */
const MOUTH = new THREE.Vector3( 0, 1.655, 0.09 );
const MOLECULES = 40;

/** Parties visibles pendant chaque chapitre de la visite commentée. */
const FOCUS = {
	ensemble: [ 'skeleton', 'lungs', 'heart', 'vessels' ],
	voies: [ 'skeleton', 'lungs' ],
	bronches: [ 'lungs' ],
	alveoles: [ 'lungs' ],
	echanges: [ 'lungs', 'heart', 'vessels' ],
	hematie: [ 'heart', 'vessels' ],
	circulation: [ 'lungs', 'heart', 'vessels' ],
	cellules: [ 'skeleton', 'vessels' ],
	ventilation: [ 'skeleton', 'lungs' ]
};

const BUTTONS = [
	{ action: 'front', label: 'Poser devant moi' },
	{ action: 'replace', label: 'Replacer' },
	{ action: 'remove', label: 'Retirer' },
	{ action: 'vessels', label: 'Vaisseaux' },
	{ action: 'scan', label: 'Plans et pièce' },
	{ action: 'molecules', label: 'Molécules' },
	{ action: 'tour', label: 'Visite commentée' },
	{ action: 'poster', label: 'Poumons (manuel)' },
	{ action: 'quit', label: 'Quitter l\'AR' }
];

const PRIVACY = 'Caméra, profondeur, plans et pièce restent sur l\'appareil : rien n\'est enregistré ni envoyé.';

const _position = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _rotation = new THREE.Quaternion();
const _one = new THREE.Vector3( 1, 1, 1 );

export class ARExperience {

	/**
	 * @param {Object} options
	 * @param {import('../core/Engine.mjs').Engine} options.engine
	 * @param {import('../core/XRManager.mjs').XRManager} options.xr
	 * @param {import('../systems/Interaction.mjs').Interaction} options.interaction
	 * @param {{ titre: string, texte: string, duree: number, id: string }[]} options.chapters
	 * @param {HTMLElement} options.overlayRoot - Racine du dom-overlay.
	 * @param {import('../core/AudioManager.mjs').AudioManager} [options.audio]
	 * @param {import('../core/Voice.mjs').Voice} [options.voice]
	 */
	constructor( { engine, xr, interaction, chapters, overlayRoot, audio = null, voice = null } ) {

		this.engine = engine;
		this.xr = xr;
		this.interaction = interaction;
		this.chapters = chapters;
		this.overlayRoot = overlayRoot;
		this.audio = audio;

		this.active = false;
		this.placed = false;
		this.body = null;
		this.root = new THREE.Group();
		this.root.name = 'experience-ar';
		this.model = new THREE.Group();
		this.model.name = 'modele-ar';
		this.model.visible = false;
		this.root.add( this.model );

		const parent = this.root;
		this.hitTest = new HitTest( { parent } );
		this.anchors = new Anchors();
		this.planes = new PlaneDetection( { parent } );
		this.meshes = new MeshDetection( { parent } );
		this.light = new LightEstimation( { parent } );
		this.depth = new DepthSensing( { parent } );
		this.overlay = new DomOverlay( { root: overlayRoot } );
		this.images = new ImageTracking();
		this.narration = new Narration( { voice, audio, prefix: 'lungs' } );

		this.chapter = 0;
		this.touring = false;
		this.molecules = this._createMolecules();
		this._ui = [];          // panneaux 3D pointables
		this._raycaster = new THREE.Raycaster();
		this._status = '';
		this._request = null;   // action à faire pendant la prochaine image XR
		this._time = 0;

		this._buildOverlay();

		xr.addEventListener( 'sessionstart', ( { mode } ) => { if ( mode === 'immersive-ar' ) this._start(); } );
		xr.addEventListener( 'sessionend', ( { mode } ) => { if ( mode === 'immersive-ar' ) this._stop(); } );
		xr.addEventListener( 'select', ( { controller } ) => this._onSelect( controller ) );
		xr.presenter.addEventListener( 'frame', ( { frame } ) => this._onFrame( frame ) );
		engine.onUpdate( ( delta ) => this._onUpdate( delta ) );

	}

	/** Charge l'affiche (suivi d'image) : à faire avant le clic, la demande de session doit rester immédiate. */
	async prepare() {

		this._poster = await loadPoster();

	}

	/**
	 * Ouvre la session AR (depuis un clic).
	 * @param {{ preferGpuDepth?: boolean }} [options]
	 */
	enter( { preferGpuDepth = false } = {} ) {

		const features = XR_FEATURES.filter( ( f ) => f.modes.includes( 'immersive-ar' ) ).map( ( f ) => f.id );
		const init = sessionInit( features, { overlayRoot: this.overlayRoot, trackedImages: this._poster ? [ this._poster ] : null } );
		if ( preferGpuDepth ) init.depthSensing.usagePreference.reverse();
		this.audio?.unlock();
		return this.xr.enter( 'immersive-ar', init );

	}

	// ---------- Session ----------

	_start() {

		const { engine } = this;
		const session = this.xr.session;
		const referenceSpace = this.xr.presenter.referenceSpace;
		const scene = engine.scene;

		// La scène du jeu est masquée (et rendue à la sortie) ; le fond devient transparent.
		this._saved = {
			background: scene.background,
			backgroundNode: scene.backgroundNode ?? null,
			fog: scene.fog,
			hidden: scene.children.filter( ( child ) => child !== engine.player && child.visible ),
			position: engine.player.position.clone(),
			quaternion: engine.player.quaternion.clone()
		};
		for ( const child of this._saved.hidden ) child.visible = false;
		scene.background = null;
		scene.backgroundNode = null;
		scene.fog = null;
		engine.player.position.set( 0, 0, 0 );
		engine.player.quaternion.identity();
		scene.add( this.root );

		this.active = true;
		this.placed = false;
		this.model.visible = false;
		this.planes.setVisible( true );
		this.meshes.setVisible( false );
		this._scan = false;
		this._request = null;
		this._panelPlaced = false;

		const context = { binding: this.xr.presenter.binding, gl: this.xr.presenter._gl };
		this.hitTest.init( session, referenceSpace );
		this.anchors.init( session, referenceSpace );
		this.planes.init( session, referenceSpace );
		this.meshes.init( session, referenceSpace );
		this.light.init( session );
		this.depth.init( session, referenceSpace, context );
		this.overlay.init( session );
		this.images.init( session, referenceSpace );

		const enabled = session.enabledFeatures ? [ ...session.enabledFeatures ] : [];
		this._features = XR_FEATURES.filter( ( f ) => enabled.includes( f.id ) ).map( ( f ) => f.nom );
		if ( ! this.overlay.active ) this._buildPanels();
		this._setStatus( 'Chargement du corps…' );
		this._loadBody().then( () => {

			if ( this.active && ! this.placed ) this._setStatus( 'Vise une table ou le sol, puis appuie pour poser le corps.' );

		} );

	}

	_stop() {

		if ( ! this.active ) return;
		this.active = false;
		this._closeTour();
		const { engine } = this;
		const saved = this._saved;
		this.root.removeFromParent();
		for ( const child of saved.hidden ) child.visible = true;
		engine.scene.background = saved.background;
		engine.scene.backgroundNode = saved.backgroundNode;
		engine.scene.fog = saved.fog;
		engine.player.position.copy( saved.position );
		engine.player.quaternion.copy( saved.quaternion );

		for ( const feature of [ this.hitTest, this.anchors, this.planes, this.meshes, this.light, this.depth, this.overlay, this.images ] ) feature.dispose();
		this._disposePanels();
		this.molecules.mesh.visible = false;
		this.placed = false;

	}

	async _loadBody() {

		if ( this.body ) return;
		this._loading ??= createRealBody( { parts: [ 'skeleton', 'lungs', 'heart', 'vessels' ], skeletonOpacity: 0.45 } ).then( ( body ) => {

			themeBody( body );
			body.group.scale.setScalar( MODEL_SCALE );
			this.model.add( body.group );
			this.body = body;

		} ).catch( ( error ) => this._setStatus( `Modèle indisponible : ${error.message}` ) );
		await this._loading;

	}

	// ---------- Pose du modèle ----------

	_onSelect( controller ) {

		if ( ! this.active || this._hitsPanel( controller ) ) return;
		if ( ! this.placed ) this._request = 'place';

	}

	/** Vrai si le rayon de la manette touche un bouton 3D (on ne pose pas le modèle à travers). */
	_hitsPanel( controller ) {

		if ( ! this._ui.length ) return false;
		_position.setFromMatrixPosition( controller.matrixWorld );
		_direction.set( 0, 0, - 1 ).transformDirection( controller.matrixWorld );
		this._raycaster.set( _position, _direction );
		return this._raycaster.intersectObjects( this._ui.filter( ( m ) => m.visible ), false ).length > 0;

	}

	_place( frame, position, result = null ) {

		this.model.position.copy( position );
		const viewer = frame.getViewerPose( this.xr.presenter.referenceSpace );
		if ( viewer ) this.model.rotation.set( 0, Math.atan2( viewer.transform.position.x - position.x, viewer.transform.position.z - position.z ), 0 );
		this.model.visible = true;
		this.placed = true;
		this.planes.setVisible( this._scan );
		this.anchors.create( frame, { result, position: { x: position.x, y: position.y, z: position.z } } );
		this._setStatus( this.anchors.active ? 'Corps posé et ancré.' : 'Corps posé (sans ancre).' );

	}

	_onFrame( frame ) {

		if ( ! this.active ) return;
		this.hitTest.update( frame );
		this.planes.update( frame );
		this.meshes.update( frame );
		this.light.update( frame );
		this.depth.update( frame );
		this.hitTest.reticle.visible &&= ! this.placed || this._request === 'poster';

		const request = this._request;
		if ( request === 'place' && this.hitTest.valid && this.body ) {

			this._request = null;
			this._place( frame, this.hitTest.reticle.position, this.hitTest.result );

		} else if ( request === 'front' && this.body ) {

			this._request = null;
			const viewer = frame.getViewerPose( this.xr.presenter.referenceSpace );
			if ( viewer ) {

				_direction.set( 0, 0, - 1 ).applyQuaternion( _rotation.copy( viewer.transform.orientation ) ).setY( 0 ).normalize();
				_position.copy( viewer.transform.position ).addScaledVector( _direction, 0.9 ).setY( 0.75 );
				this._place( frame, _position );

			}

		} else if ( request === 'poster' && this._posterLungs ) {

			this._request = null;
			this._posterLungs.position.copy( this.hitTest.reticle.position );
			this._posterLungs.visible = true;
			this._setStatus( 'Poumons posés (placement manuel).' );

		}
		if ( this.placed ) this.anchors.update( frame, this.model );

		if ( this.images.active ) {

			if ( ! this._posterLungs ) this._loadPosterLungs();
			const seen = this.images.update( frame, this._posterLungs );
			if ( seen ) this._posterLungs.visible = true;

		}

		if ( ! this._panelPlaced && this._menu ) this._placePanels( frame );

	}

	async _loadPosterLungs() {

		if ( this._posterLoading ) return this._posterLoading;
		const holder = new THREE.Group();
		holder.name = 'poumons-affiche';
		holder.visible = false;
		this.root.add( holder );
		this._posterLoading = createRealBody( { parts: [ 'lungs' ] } ).then( ( body ) => {

			themeBody( body );
			const part = body.parts.lungs.root;
			part.position.set( 0, 0.14, 0 );
			part.scale.setScalar( 0.6 );
			holder.add( part );
			this._posterLungs = holder;

		} ).catch( ( error ) => console.warn( '[AR] poumons de l\'affiche indisponibles :', error.message ) );
		return this._posterLoading;

	}

	// ---------- Actions ----------

	action( action, index ) {

		if ( ! this.active ) return;
		if ( action === 'quit' ) return this.xr.exit();
		if ( action === 'front' ) this._request = 'front';
		else if ( action === 'replace' || action === 'remove' ) {

			this.anchors.remove();
			this.placed = false;
			this.model.visible = false;
			this.planes.setVisible( true );
			this._request = null;
			if ( action === 'remove' && this._posterLungs ) this._posterLungs.visible = false;
			this._setStatus( 'Vise une surface, puis appuie pour poser le corps.' );

		} else if ( action === 'vessels' ) {

			const vessels = this.body?.parts.vessels?.root;
			if ( vessels ) vessels.visible = ! vessels.visible;

		} else if ( action === 'scan' ) {

			this._scan = ! this._scan;
			this.planes.setVisible( this._scan || ! this.placed );
			this.meshes.setVisible( this._scan );
			this._setStatus( this._scan ? `${this.planes.count} plan(s), ${this.meshes.count} objet(s) détecté(s).` : 'Affichage de la pièce masqué.' );

		} else if ( action === 'molecules' ) this.molecules.mesh.visible = this.placed && ! this.molecules.mesh.visible;
		else if ( action === 'poster' ) this._loadPosterLungs().then( () => { this._request = 'poster'; } );
		else if ( action === 'tour' ) this.touring ? this._closeTour() : this._openTour();

	}

	// ---------- Visite commentée ----------

	_openTour() {

		if ( ! this.chapters?.length ) return;
		this.touring = true;
		this.tourPanel ??= new TourPanel( { chapters: this.chapters, root: this.overlayRoot, onAction: ( a, i ) => this._tourAction( a, i ) } );
		if ( this.overlay.active ) this.tourPanel.show( 'desktop' );
		else {

			this.tourPanel.show( 'vr' );
			this.root.add( this.tourPanel.vrGroup );
			for ( const mesh of this.tourPanel.getInteractables() ) this._addButton( mesh, () => this.tourPanel.handleSelect( mesh ) );
			// Panneau à hauteur des yeux, dans la direction du modèle.
			const yaw = Math.atan2( - this.model.position.x, - this.model.position.z );
			this.tourPanel.updateVr( _matrix.compose( _position.set( 0, 1.45, 0 ), _rotation.setFromAxisAngle( _direction.set( 0, 1, 0 ), yaw ), _one ) );
			this.xr.presenter.layers.attach( 'ar-visite', this.tourPanel.vrText );

		}
		this._setChapter( 0 );

	}

	_closeTour() {

		if ( ! this.touring ) return;
		this.touring = false;
		this.narration.stop();
		this.xr.presenter.layers.detach( 'ar-visite' );
		for ( const mesh of this.tourPanel.getInteractables() ) this._removeButton( mesh );
		this.tourPanel.hide();
		this.tourPanel.vrGroup.removeFromParent();
		this._focus( null );

	}

	_tourAction( action, index ) {

		if ( action === 'quit' ) this._closeTour();
		else if ( action === 'next' ) this._setChapter( this.chapter + 1 );
		else if ( action === 'previous' ) this._setChapter( this.chapter - 1 );
		else if ( action === 'chapter' ) this._setChapter( index );
		else if ( action === 'replay' ) this._setChapter( this.chapter );
		else if ( action === 'toggle' ) {

			this._paused = ! this._paused;
			if ( this._paused ) this.narration.pause(); else this.narration.resume();
			this.tourPanel.setPaused( this._paused );

		}

	}

	_setChapter( index ) {

		if ( index >= this.chapters.length ) return this._closeTour();
		this.chapter = Math.max( 0, index );
		const chapter = this.chapters[ this.chapter ];
		this._paused = false;
		this._time = 0;
		this._spoken = false;
		const token = ( this._token = {} );
		this.tourPanel.setPaused( false );
		this.tourPanel.setChapter( this.chapter );
		this._focus( chapter.id );
		this.narration.play( this.chapter, chapter.texte ).then( () => { if ( token === this._token ) this._spoken = true; } );

	}

	_focus( id ) {

		const visible = FOCUS[ id ] ?? FOCUS.ensemble;
		for ( const [ name, part ] of Object.entries( this.body?.parts ?? {} ) ) part.root.visible = visible.includes( name );

	}

	// ---------- Boucle ----------

	_onUpdate( delta ) {

		if ( ! this.active ) return;
		// L'utilisateur ne se déplace que physiquement : pas de rotation ni de téléportation en AR.
		this.engine.player.position.set( 0, 0, 0 );
		this.engine.player.quaternion.identity();
		this.body?.update( delta );
		this._updateMolecules( delta );
		if ( this.touring && ! this._paused ) {

			this._time += delta;
			const chapter = this.chapters[ this.chapter ];
			// Avance à la fin de la voix (durée minimale 6 s), ou au bout de la durée si elle est coupée.
			const done = this.narration.audible ? this._spoken && this._time > 6 : this._time > chapter.duree;
			if ( done ) this._setChapter( this.chapter + 1 );

		}
		if ( this._menu ) for ( const panel of this._billboards ) panel.update( this.engine.camera );

	}

	// ---------- Molécules qui rebondissent ----------

	_createMolecules() {

		const mesh = new THREE.InstancedMesh( new THREE.SphereGeometry( 0.006, 10, 8 ), new THREE.MeshStandardMaterial( { roughness: 0.4 } ), MOLECULES );
		mesh.name = 'molecules-ar';
		mesh.frustumCulled = false;
		mesh.visible = false;
		const color = new THREE.Color();
		for ( let i = 0; i < MOLECULES; i ++ ) {

			mesh.setColorAt( i, color.setHex( i % 2 ? PALETTE.carbon : PALETTE.oxygen ) );
			mesh.setMatrixAt( i, _matrix.makeScale( 0, 0, 0 ) );

		}
		this.root.add( mesh );
		const state = Array.from( { length: MOLECULES }, ( _, i ) => ( { position: new THREE.Vector3(), velocity: new THREE.Vector3(), life: - i * 0.12 } ) );
		return { mesh, state, bounces: 0 };

	}

	_updateMolecules( delta ) {

		const { mesh, state } = this.molecules;
		if ( ! mesh.visible || ! this.placed ) return;
		for ( let i = 0; i < MOLECULES; i ++ ) {

			const m = state[ i ];
			m.life -= delta;
			if ( m.life <= - 0.05 || m.position.lengthSq() === 0 ) {

				if ( m.life > 0 ) continue;
				// Sortie par la bouche, comme une expiration (ralentie pour être visible).
				this.model.updateMatrixWorld();
				m.position.copy( MOUTH ).multiplyScalar( MODEL_SCALE );
				this.model.localToWorld( m.position );
				_direction.set( ( Math.random() - 0.5 ) * 0.6, 0.2, 1 ).applyQuaternion( this.model.quaternion );
				m.velocity.copy( _direction ).multiplyScalar( 0.12 + Math.random() * 0.08 );
				m.life = 5;

			}
			m.velocity.y -= 0.45 * delta;
			m.position.addScaledVector( m.velocity, delta );
			const floor = Math.max( this.planes.heightUnder( m.position ), this.meshes.heightUnder( m.position ), this.model.position.y ) + 0.006;
			if ( m.position.y < floor && m.velocity.y < 0 ) {

				m.position.y = floor;
				m.velocity.y *= - 0.6;
				m.velocity.x *= 0.85;
				m.velocity.z *= 0.85;
				this.molecules.bounces ++;

			}
			mesh.setMatrixAt( i, _matrix.makeTranslation( m.position.x, m.position.y, m.position.z ) );

		}
		mesh.instanceMatrix.needsUpdate = true;

	}

	// ---------- Interface ----------

	/** Version HTML, visible avec dom-overlay (téléphone). */
	_buildOverlay() {

		const panel = document.createElement( 'div' );
		panel.className = 'ar-ui__panel';
		panel.innerHTML = `
			<p class="ar-ui__status" aria-live="polite"></p>
			<div class="ar-ui__buttons">${BUTTONS.map( ( b ) => `<button type="button" data-ar="${b.action}">${b.label}</button>` ).join( '' )}</div>
			<ul class="ar-ui__legend" aria-label="Légende">${legendHTML()}</ul>
			<p class="ar-ui__privacy">${PRIVACY}</p>`;
		panel.addEventListener( 'click', ( event ) => {

			const button = event.target.closest( 'button[data-ar]' );
			if ( button ) this.action( button.dataset.ar );

		} );
		this.overlayRoot.append( panel );
		this._dom = { status: panel.querySelector( '.ar-ui__status' ) };

	}

	/** Version 3D (casque sans dom-overlay) : boutons, état et légende à gauche de l'utilisateur. */
	_buildPanels() {

		this._menu = new THREE.Group();
		this._menu.name = 'menu-ar';
		this._info = new UIPanel( { width: 0.62, height: 0.3, billboard: false } );
		this._info.mesh.position.set( 0, 0.3, 0 );
		this._menu.add( this._info.mesh );
		this._legend = createLegendPanel( { width: 0.62, height: 0.055 } );
		this._legend.mesh.position.set( 0, 0.115, 0 );
		this._menu.add( this._legend.mesh );
		this._buttons = BUTTONS.map( ( spec, i ) => {

			const button = new UIPanel( { width: 0.3, height: 0.075, variant: 'button', billboard: false } );
			button.setContent( { title: spec.label, variant: 'button' } );
			button.mesh.position.set( ( i % 2 ? 0.16 : - 0.16 ), 0.04 - Math.floor( i / 2 ) * 0.085, 0 );
			this._menu.add( button.mesh );
			this._addButton( button.mesh, () => this.action( spec.action ) );
			return button;

		} );
		this.root.add( this._menu );
		this._billboards = [];
		this.xr.presenter.layers.attach( 'ar-info', this._info );
		this.xr.presenter.layers.attach( 'ar-legende', this._legend );
		this._setStatus( this._status );

	}

	_placePanels( frame ) {

		const viewer = frame.getViewerPose( this.xr.presenter.referenceSpace );
		if ( ! viewer ) return;
		const q = _rotation.copy( viewer.transform.orientation );
		_direction.set( - 0.6, 0, - 0.8 ).applyQuaternion( q ).setY( 0 ).normalize();
		this._menu.position.copy( viewer.transform.position ).addScaledVector( _direction, 1.15 ).setY( viewer.transform.position.y - 0.25 );
		this._menu.rotation.set( 0, Math.atan2( - _direction.x, - _direction.z ), 0 );
		this._panelPlaced = true;

	}

	_addButton( mesh, onSelect ) {

		this.interaction.addSelectable( mesh, { highlight: false, onSelect } );
		this._ui.push( mesh );

	}

	_removeButton( mesh ) {

		this.interaction.removeSelectable( mesh );
		const index = this._ui.indexOf( mesh );
		if ( index !== - 1 ) this._ui.splice( index, 1 );

	}

	_disposePanels() {

		if ( ! this._menu ) return;
		for ( const button of this._buttons ) {

			this._removeButton( button.mesh );
			button.dispose();

		}
		this._info.dispose();
		this._legend.dispose();
		this._menu.removeFromParent();
		this._menu = null;
		this._billboards = [];

	}

	_setStatus( text ) {

		this._status = text;
		if ( this._dom ) this._dom.status.textContent = text;
		this._info?.setContent( {
			title: 'Voir sur ma table',
			body: `${text}\n${PRIVACY}`,
			footer: this._features?.length ? `Actif : ${this._features.join( ', ' )}` : 'Aucune fonctionnalité AR facultative : replis utilisés.',
			variant: 'info'
		} );

	}

}
