/**
 * LungsTour.mjs — Visite guidée 3D du système respiratoire, rendue en temps réel.
 *
 * Inspirée, pour l'ordre du scénario seulement, de « Au cœur des organes : la respiration »
 * (Universcience) : aucune image, aucun son ni aucun texte de la vidéo n'est utilisé.
 * Tout est dessiné par Three.js à partir des modèles .glb du projet (corps, poumons, cœur)
 * et de petits éléments de démonstration (particules d'air…).
 *
 *   const tour = new LungsTour( { scene, camera, anchor, isVR, eventBus, gameState, voice, audio, effects } );
 *   eventBus.on( EVENTS.LUNGS_TOUR_REQUESTED, () => tour.start() );
 *   boucle : tour.update( dt );
 *
 * Commandes : start(chapitre), stop(), pause(), resume(), toggle(), goTo(i), next(), previous().
 * Événements émis : LUNGS_TOUR_STARTED, LUNGS_TOUR_STEP, LUNGS_TOUR_ENDED.
 *
 * VR : la caméra de l'utilisateur ne bouge jamais. C'est la scène de la visite qui est placée
 * autour de lui (CameraPath.placeStage) ; en VR et en « mouvement réduit », les trajectoires sont
 * jouées en coupes avec un fondu court au lieu d'un déplacement continu.
 */
import * as THREE from 'three/webgpu';
import { eventBus as defaultBus, EVENTS } from './EventBus.mjs';
import { CameraPath, placeStage } from './CameraPath.mjs';
import { AirFlow } from './AirFlow.mjs';
import { createRealBody } from './RealBody.mjs';
import { TourPanel } from '../ui/TourPanel.mjs';
import { Narration } from '../core/Narration.mjs';
import { backdropNode, createFog, createLighting, themeBody } from '../ui/theme.mjs';
import { updateBreath } from '../shaders/breathing.mjs';
import { beatJS } from '../shaders/tissuePulse.mjs';

/** Une unité de la visite = STAGE_SCALE mètres : les gros plans restent loin du plan « near ». */
const STAGE_SCALE = 3;

/** Durée d'un fondu (s). */
const FADE_TIME = 0.35;

/** Pause après la fin de la voix avant de passer au chapitre suivant (s). */
const AFTER_VOICE = 1.2;

/** Hauteur des yeux utilisée comme repère (m), comme le moteur (Renderer.mjs). */
const EYE_HEIGHT = 1.6;

/** Repères anatomiques dans le corps réel (RealBody : 1,8 m, pieds à y = 0, face vers +z). */
const CARINA = [ 0, 1.355, - 0.01 ];

// ---------- Chapitres ----------
// Chaque chapitre : parties du corps visibles, opacités, trajectoire de caméra et animations.
// Les textes (titre, texte, durée) viennent de missions.json (lungs.apercu.chapitres).

const CHAPTERS = {

	ensemble: {
		ambiance: 'tour',
		parts: { skeleton: 0.22, lungs: 1, heart: 1 },
		highlight: 'lungs',
		path: new CameraPath( {
			eyes: [ [ 0.35, 1.05, 2.6 ], [ 0.25, 1.3, 1.5 ], [ 0.12, 1.36, 0.95 ] ],
			targets: [ [ 0, 0.68, 0 ], [ 0, 1.16, 0 ], [ 0, 1.27, 0 ] ]
		} )
	},

	voies: {
		ambiance: 'tour',
		parts: { skeleton: 0.16, lungs: 0.35, trachea: 1 },
		air: 'airways',
		path: new CameraPath( {
			eyes: [ [ 0.05, 1.66, 0.5 ], [ 0.2, 1.6, 0.3 ], [ 0.17, 1.45, 0.2 ], [ 0.09, 1.38, 0.14 ] ],
			targets: [ [ 0, 1.58, 0.06 ], [ 0, 1.53, 0.01 ], [ 0, 1.42, - 0.01 ], [ 0, 1.32, - 0.01 ] ]
		} )
	},

	bronches: {
		ambiance: 'tour',
		parts: { skeleton: 0.1, lungs: 0.28, trachea: 0.8 },
		air: 'bronchi',
		path: new CameraPath( {
			eyes: [ [ 0, 1.4, 0.55 ], [ - 0.12, 1.36, 0.36 ], [ - 0.14, 1.3, 0.2 ] ],
			targets: [ [ 0, 1.28, 0 ], [ - 0.07, 1.27, - 0.02 ], [ - 0.11, 1.23, - 0.03 ] ]
		} )
	}

};

/** Aperçu avant la visite : corps entier de face, légèrement en plongée, qui tourne doucement. */
const PREVIEW = {
	ambiance: 'tour',
	parts: { skeleton: 0.45, lungs: 1, heart: 1 },
	highlight: 'lungs',
	orbit: { target: [ 0, 0.86, 0 ], radius: 1.8, height: 1.3, speed: 0.12 }
};

/** Intensité laissée aux lumières de la scène du jeu pendant la visite (l'éclairage du thème domine). */
const HOST_LIGHTS = 0.2;

/** Chapitres pas encore construits (étapes suivantes) : vue d'ensemble douce pendant la lecture du texte. */
const PLACEHOLDER = {
	ambiance: 'tour',
	parts: { skeleton: 0.2, lungs: 0.8, heart: 1 },
	path: new CameraPath( { eyes: [ [ - 0.6, 1.3, 1.4 ], [ 0.6, 1.3, 1.4 ] ], targets: [ [ 0, 1.3, 0 ] ] } )
};

// ---------- Trajets de l'air ----------

const V = ( x, y, z ) => new THREE.Vector3( x, y, z );

/** Nez/bouche → pharynx → larynx → trachée → carène (bifurcation). */
function airwayCurves() {

	const nose = new THREE.CatmullRomCurve3( [ V( 0, 1.69, 0.13 ), V( 0, 1.675, 0.07 ), V( 0, 1.63, 0.02 ), V( 0, 1.56, 0 ), V( 0, 1.46, - 0.008 ), V( ...CARINA ) ] );
	const mouth = new THREE.CatmullRomCurve3( [ V( 0, 1.62, 0.13 ), V( 0, 1.625, 0.06 ), V( 0, 1.6, 0.015 ), V( 0, 1.55, 0 ), V( 0, 1.46, - 0.008 ), V( ...CARINA ) ] );
	return [ nose, mouth, nose ];

}

/**
 * Trajets de l'air dans les bronches : deux bronches souches, puis des ramifications de plus en plus fines.
 * Ce sont des chemins pour les particules d'air (pas de géométrie d'organe).
 */
function bronchiCurves() {

	let seed = 11;
	const random = () => {

		seed = ( seed * 16807 ) % 2147483647;
		return seed / 2147483647;

	};
	const curves = [];
	for ( const side of [ - 1, 1 ] ) {

		const hilum = V( side * 0.055, 1.31, - 0.03 );
		for ( let lobe = 0; lobe < 3; lobe ++ ) {

			const lobeEnd = V( side * ( 0.08 + random() * 0.03 ), 1.36 - lobe * 0.08 + ( random() - 0.5 ) * 0.03, - 0.03 + ( random() - 0.5 ) * 0.05 );
			for ( let twig = 0; twig < 3; twig ++ ) {

				const end = V( side * ( 0.1 + random() * 0.04 ), lobeEnd.y + ( random() - 0.5 ) * 0.08, lobeEnd.z + ( random() - 0.5 ) * 0.06 );
				curves.push( new THREE.CatmullRomCurve3( [ V( 0, 1.42, - 0.01 ), V( ...CARINA ), hilum, lobeEnd, end ] ) );

			}

		}

	}
	return curves;

}

// ---------- Visite ----------

export class LungsTour {

	/**
	 * @param {Object} options
	 * @param {THREE.Scene} options.scene
	 * @param {THREE.Camera} options.camera
	 * @param {THREE.Object3D} options.anchor - Repère de l'utilisateur (groupe « joueur ») ; les yeux sont à EYE_HEIGHT au-dessus.
	 * @param {{ titre: string, texte: string, duree: number, id: string }[]} options.chapters - missions.json (lungs.apercu.chapitres).
	 * @param {() => boolean} [options.isVR]
	 * @param {import('./EventBus.mjs').EventBus} [options.eventBus]
	 * @param {import('../data/GameState.mjs').GameState} [options.gameState] - Suspend score et mission pendant la visite.
	 * @param {import('../core/Voice.mjs').Voice} [options.voice]
	 * @param {import('../core/AudioManager.mjs').AudioManager} [options.audio]
	 * @param {import('./Effects.mjs').Effects} [options.effects]
	 * @param {HTMLElement} [options.domRoot]
	 * @param {string} [options.base] - Racine du site pour les modèles et la narration (par défaut : BASE_URL de Vite).
	 *   La page d'essai lungs-tour.html la fournit, car BASE_URL vaut './' au build et partirait de son dossier.
	 */
	constructor( { scene, camera, anchor, chapters, isVR = () => false, eventBus = defaultBus, gameState = null, voice = null, audio = null, effects = null, domRoot, base } ) {

		this.scene = scene;
		this.camera = camera;
		this.anchor = anchor;
		this.chapters = chapters;
		this.isVR = isVR;
		this.eventBus = eventBus;
		this.gameState = gameState;
		this.voice = voice;
		this.audio = audio;
		this.effects = effects;
		this.base = base;

		this.active = false;
		this.paused = false;
		this.index = 0;
		/** Temps passé dans le chapitre (s, hors pause). */
		this.time = 0;
		/** Mouvement réduit : coupes avec fondu même en mode bureau. */
		this.reducedMotion = false;

		this.stage = new THREE.Group();
		this.stage.name = 'visite-poumons';
		this.stage.matrixAutoUpdate = false;
		this.stage.visible = false;

		/** Explication parlée : narration enregistrée, voix du navigateur ou sous-titres seuls. */
		this.narration = new Narration( { voice, audio, prefix: 'lungs', base } );
		this._audioState = '';

		this.panel = new TourPanel( { chapters, onAction: ( action, index ) => this._onAction( action, index ), root: domRoot } );
		this._fader = this._createFader();

		this._body = null;
		this._loading = null;
		this._air = {};
		this._lungMaterials = []; // matières des poumons (lueur du chapitre 1), sans allocation par image
		this._speechDone = true;
		this._speechToken = 0;
		this._fade = 0;          // opacité actuelle du fondu (0..1)
		this._fadeTarget = 0;
		this._pending = null;    // action à exécuter quand l'écran est noir
		this._cut = - 1;         // index de la coupe affichée (VR / mouvement réduit)
		this._clock = 0;

		this._eye = new THREE.Vector3();
		this._target = new THREE.Vector3();
		this._anchorMatrix = new THREE.Matrix4();
		this._eyeOffset = new THREE.Matrix4().makeTranslation( 0, EYE_HEIGHT, 0 );
		this._restore = null;
		/** Aperçu affiché avant la visite (page de test) ; la rotation s'arrête à la première interaction. */
		this.previewing = false;
		this.autoRotate = true;
		this._orbit = 0;
		this._lights = createLighting();
		this.stage.add( this._lights );
		this._attached = false;

		this._onKey = ( event ) => this._onKeyDown( event );

	}

	// ---------- Commandes ----------

	/**
	 * Lance la visite (le chargement des modèles se fait en arrière-plan : réponse immédiate).
	 * @param {number} [chapter=0]
	 * @param {{ source?: string }} [options]
	 */
	start( chapter = 0, { source = 'bouton' } = {} ) {

		if ( this.active ) return this.goTo( chapter );
		this.active = true;
		this.paused = false;
		this.previewing = false;

		this._attach();
		this.gameState?.enterTour();
		this.panel.show( this.isVR() ? 'vr' : 'desktop' );
		this.scene.add( this.panel.vrGroup );
		window.addEventListener( 'keydown', this._onKey );

		this._fade = 1;
		this._fadeTarget = 0;
		this._enter( THREE.MathUtils.clamp( chapter, 0, this.chapters.length - 1 ) );
		this._ensureAssets();
		this.eventBus.emit( EVENTS.LUNGS_TOUR_STARTED, { chapter: this.index, count: this.chapters.length, source } );

	}

	/**
	 * Arrête la visite et rend l'état d'avant.
	 * @param {'end'|'quit'} [reason='quit']
	 * @param {{ gesture?: boolean }} [options] - gesture : appelée depuis un clic (permet de recapturer la souris).
	 */
	stop( reason = 'quit', { gesture = false } = {} ) {

		if ( ! this.active ) return;
		this.active = false;
		this._speechToken ++;
		this.narration.stop();
		window.removeEventListener( 'keydown', this._onKey );

		this.panel.hide();
		this.panel.vrGroup.removeFromParent();
		this._detach();
		this.gameState?.exitTour();

		this.eventBus.emit( EVENTS.LUNGS_TOUR_ENDED, { reason, gesture } );

	}

	/**
	 * Aperçu avant la visite : le corps complet, cadré, qui tourne doucement (sans texte ni voix).
	 * start() enchaîne ensuite directement sur le premier chapitre.
	 */
	preview() {

		if ( this.active || this.previewing ) return;
		this.previewing = true;
		this._attach();
		this._look = PREVIEW;
		this.effects?.setOrgan( 'tour' );
		this._applyParts();
		this._ensureAssets();

	}

	/** Met la scène de la visite en place et mémorise l'état à rendre ensuite. */
	_attach() {

		if ( this._attached ) return;
		this._attached = true;
		this._restore = {
			cameraPosition: this.camera.position.clone(),
			cameraQuaternion: this.camera.quaternion.clone(),
			organ: this.audio?.organ ?? null,
			ambiance: this.effects?.organ ?? null,
			background: this.scene.background,
			backgroundNode: this.scene.backgroundNode ?? null,
			fog: this.scene.fog,
			lights: [],
			hidden: []
		};

		// En mode bureau, on regarde droit devant : c'est la scène qui vient vers nous.
		if ( ! this.isVR() ) {

			this.camera.position.set( 0, EYE_HEIGHT, 0 );
			this.camera.quaternion.identity();

		}

		// Même éclairage et même fond partout : les lumières du jeu s'effacent devant celles du thème.
		this.scene.traverse( ( object ) => {

			if ( ! object.isLight || this._lights.getObjectById( object.id ) ) return;
			this._restore.lights.push( [ object, object.intensity ] );
			object.intensity *= HOST_LIGHTS;

		} );
		// Le décor en cours (accueil, niveau) est masqué pendant la visite, puis rendu tel quel.
		for ( const object of this.scene.children ) {

			if ( object === this.anchor || object.isLight || ! object.visible ) continue;
			this._restore.hidden.push( object );
			object.visible = false;

		}
		this.scene.backgroundNode = backdropNode();
		if ( ! this.effects ) this.scene.fog = createFog();

		this.scene.add( this.stage );
		this.camera.add( this._fader );
		this.stage.visible = true;

	}

	/** Retire la scène de la visite et rend exactement l'état d'avant. */
	_detach() {

		if ( ! this._attached ) return;
		this._attached = false;
		this.stage.visible = false;
		this.stage.removeFromParent();
		this._fader.removeFromParent();

		const restore = this._restore;
		if ( ! this.isVR() ) {

			this.camera.position.copy( restore.cameraPosition );
			this.camera.quaternion.copy( restore.cameraQuaternion );

		}
		for ( const [ light, intensity ] of restore.lights ) light.intensity = intensity;
		for ( const object of restore.hidden ) object.visible = true;
		this.scene.backgroundNode = restore.backgroundNode;
		this.scene.background = restore.background;
		this.scene.fog = restore.fog;
		if ( restore.ambiance ) this.effects?.setOrgan( restore.ambiance );
		if ( this.audio ) this.audio.setOrgan( restore.organ );
		this._restore = null;

	}

	pause() {

		if ( ! this.active || this.paused ) return;
		this.paused = true;
		this.narration.pause();
		this.panel.setPaused( true );

	}

	resume() {

		if ( ! this.active || ! this.paused ) return;
		this.paused = false;
		this.narration.resume();
		this.panel.setPaused( false );

	}

	toggle() {

		if ( this.paused ) this.resume(); else this.pause();

	}

	next() {

		if ( this.index >= this.chapters.length - 1 ) this._fadeThen( () => this.stop( 'end' ) );
		else this.goTo( this.index + 1 );

	}

	previous() {

		this.goTo( Math.max( 0, this.index - 1 ) );

	}

	/** Recommence le chapitre en cours (animation et voix). */
	replay() {

		if ( this.active ) this._fadeThen( () => this._enter( this.index ) );

	}

	/** Vitesse de lecture suivante : ×0,8 → ×1 → ×1,25 → ×1,5. */
	cycleRate() {

		const rates = [ 0.8, 1, 1.25, 1.5 ];
		this.narration.setRate( rates[ ( rates.indexOf( this.narration.rate ) + 1 ) % rates.length ] );
		this._syncAudio( true );

	}

	/** Passe au chapitre i (fondu court). */
	goTo( i ) {

		if ( ! this.active ) return this.start( i );
		const index = THREE.MathUtils.clamp( i, 0, this.chapters.length - 1 );
		this._fadeThen( () => this._enter( index ) );

	}

	/** Objets pointables (boutons du panneau VR). */
	getInteractables() {

		return this.active ? this.panel.getInteractables() : [];

	}

	/** @returns {boolean} Vrai si la sélection concernait la visite. */
	handleSelect( object ) {

		return this.active && this.panel.handleSelect( object );

	}

	// ---------- Boucle ----------

	/** @param {number} delta - Secondes depuis l'image précédente. */
	update( delta ) {

		if ( this.previewing ) return this._updatePreview( delta );
		if ( ! this.active ) return;
		this._clock += delta;

		// Fondu : l'action en attente s'exécute quand l'écran est complètement noir.
		const step = delta / FADE_TIME;
		if ( this._fade < this._fadeTarget ) this._fade = Math.min( this._fadeTarget, this._fade + step );
		else if ( this._fade > this._fadeTarget ) this._fade = Math.max( this._fadeTarget, this._fade - step );
		if ( this._pending && this._fade >= 1 ) {

			const action = this._pending;
			this._pending = null;
			action();
			this._fadeTarget = 0;

		}
		this._fader.material.opacity = this._fade;
		this._fader.visible = this._fade > 0.001;
		if ( ! this.active ) return; // l'action en attente a pu arrêter la visite

		if ( ! this.paused && ! this._pending ) this.time += delta;

		const chapter = this.chapters[ this.index ];
		const look = this._look;
		const progress = Math.min( 1, this.time * this.narration.rate / chapter.duree );

		// Point de vue : continu en bureau, en coupes en VR ou en mouvement réduit.
		this._anchorMatrix.multiplyMatrices( this.anchor.matrixWorld, this._eyeOffset );
		if ( this.isVR() || this.reducedMotion ) {

			const cut = look.path.sampleCut( progress, this._eye, this._target );
			if ( cut !== this._cut && this._cut !== - 1 && ! this._pending ) {

				this._fade = 1; // coupe franche masquée par un fondu au noir très court
				this._fadeTarget = 0;

			}
			this._cut = cut;

		} else {

			look.path.sample( progress, this._eye, this._target );

		}
		placeStage( this.stage, this._anchorMatrix, this._eye, this._target, STAGE_SCALE );
		this.panel.updateVr( this._anchorMatrix );

		this._animate( look, delta );

		this._syncAudio();

		// Fin du chapitre : quand la voix a fini (ou au bout de la durée si elle est coupée).
		// La durée est divisée par la vitesse de lecture choisie.
		const done = this.time * this.narration.rate >= chapter.duree && this._speechDone;
		if ( done && ! this.paused && ! this._pending ) this.next();

	}

	_updatePreview( delta ) {

		this._clock += delta;
		const orbit = PREVIEW.orbit;
		if ( this.autoRotate ) this._orbit += delta * orbit.speed;
		this._target.set( ...orbit.target );
		this._eye.set( this._target.x + Math.sin( this._orbit ) * orbit.radius, orbit.height, this._target.z + Math.cos( this._orbit ) * orbit.radius );
		this._anchorMatrix.multiplyMatrices( this.anchor.matrixWorld, this._eyeOffset );
		placeStage( this.stage, this._anchorMatrix, this._eye, this._target, STAGE_SCALE );
		this._animate( PREVIEW, delta );

	}

	// ---------- Interne ----------

	_enter( index ) {

		this.index = index;
		this.time = 0;
		this._cut = - 1;
		const chapter = this.chapters[ index ];
		this._look = CHAPTERS[ chapter.id ] ?? PLACEHOLDER;
		this.panel.setChapter( index );
		this.effects?.setOrgan( this._look.ambiance ?? 'lungs' );
		this.audio?.setOrgan( 'lungs' );
		this._applyParts();
		this._speak( chapter );
		this.eventBus.emit( EVENTS.LUNGS_TOUR_STEP, { chapter: index, id: chapter.id, titre: chapter.titre } );

	}

	_speak( chapter ) {

		const token = ++ this._speechToken;
		this._speechDone = false;
		this.narration.play( this.index, chapter.texte ).then( () => {

			if ( token !== this._speechToken ) return;
			// Petite respiration après la voix, avant d'enchaîner.
			setTimeout( () => { if ( token === this._speechToken ) this._speechDone = true; }, AFTER_VOICE * 1000 );

		} );

	}

	/**
	 * Suit la voix (V) et le son (M), qui peuvent changer au clavier pendant la visite.
	 * @param {boolean} [force] - Met à jour le panneau même sans changement.
	 */
	_syncAudio( force = false ) {

		const voice = ! this.voice || this.voice.enabled;
		const sound = ! this.audio?.muted;
		const state = `${voice}${sound}${this.narration.rate}${this.narration.mode}`;
		if ( state === this._audioState && ! force ) return;
		const voiceChanged = this._audioState && this._audioState[ 0 ] !== String( voice )[ 0 ];
		this._audioState = state;
		this.narration.syncMute();
		if ( voiceChanged && ! voice ) {

			// Voix coupée : on se tait tout de suite et la visite continue au rythme des durées.
			this._speechToken ++;
			this.narration.stop();
			this._speechDone = true;

		}
		this.panel.setAudioState( { voice, sound, rate: this.narration.rate, mode: voice ? this.narration.mode : 'sous-titres' } );

	}

	_fadeThen( action ) {

		this._speechToken ++;
		this.narration.stop();
		if ( this.paused ) this.resume();
		this._pending = action;
		this._fadeTarget = 1;

	}

	_onAction( action, index ) {

		if ( action === 'previous' ) this.previous();
		else if ( action === 'next' ) this.next();
		else if ( action === 'toggle' ) this.toggle();
		else if ( action === 'quit' ) this.stop( 'quit', { gesture: true } );
		else if ( action === 'chapter' ) this.goTo( index );
		else if ( action === 'motion' ) this.reducedMotion = this.panel.reducedMotion;
		else if ( action === 'replay' ) this.replay();
		else if ( action === 'rate' ) this.cycleRate();
		else if ( action === 'voice' && this.voice ) this.voice.toggle();
		else if ( action === 'sound' && this.audio ) { this.audio.unlock(); this.audio.toggleMute(); }

	}

	_onKeyDown( event ) {

		if ( event.repeat ) return;
		if ( event.key === 'Escape' ) this.stop( 'quit' );
		else if ( event.key === ' ' ) { event.preventDefault(); this.toggle(); }
		else if ( event.key === 'ArrowRight' ) this.next();
		else if ( event.key === 'ArrowLeft' ) this.previous();
		else if ( event.key === 'r' || event.key === 'R' ) this.replay();

	}

	/** Écran noir attaché à la caméra (fondus et coupes), visible aussi dans le casque. */
	_createFader() {

		const fader = new THREE.Mesh(
			new THREE.SphereGeometry( 0.2, 16, 12 ),
			new THREE.MeshBasicMaterial( { color: 0x000000, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false } )
		);
		fader.name = 'fondu-visite';
		fader.renderOrder = 1000;
		fader.frustumCulled = false;
		fader.visible = false;
		return fader;

	}

	// ---------- Modèles et animations ----------

	/** Charge les modèles du corps une seule fois, en arrière-plan. */
	_ensureAssets() {

		if ( this._loading ) return this._loading;
		this._loading = createRealBody( { base: this.base, parts: [ 'skeleton', 'lungs', 'heart' ] } ).then( ( body ) => {

			this._body = body;
			themeBody( body );
			this.stage.add( body.group );
			// lungs.glb contient deux pièces : la trachée avec le larynx (part01) et les poumons (part02).
			body.parts.lungs?.root.traverse( ( object ) => {

				if ( ! object.isMesh ) return;
				object.userData.tourPart = /part01/i.test( object.name ) ? 'trachea' : 'lungs';
				if ( object.userData.tourPart !== 'lungs' ) return;
				for ( const material of [].concat( object.material ) ) {

					if ( ! material.emissive ) continue;
					material.userData.baseEmissive = material.emissive.getHex();
					material.userData.baseEmissiveIntensity = material.emissiveIntensity;
					this._lungMaterials.push( material );

				}

			} );
			this._applyParts();

		} ).catch( ( error ) => console.warn( '[Visite] Modèles indisponibles :', error.message ?? error ) );
		return this._loading;

	}

	/** Visibilité et transparence des parties selon le chapitre. */
	_applyParts() {

		const body = this._body;
		if ( ! body ) return;
		const parts = this._look.parts;
		this._setOpacity( body.parts.skeleton?.root, parts.skeleton ?? 0 );
		this._setOpacity( body.parts.heart?.root, parts.heart ?? 0 );
		body.parts.lungs?.root.traverse( ( object ) => {

			if ( object.isMesh ) this._setMeshOpacity( object, parts[ object.userData.tourPart ] ?? ( object.userData.tourPart === 'trachea' ? parts.lungs ?? 0 : 0 ) );

		} );

		// Flux d'air du chapitre (créés à la demande, puis réutilisés).
		for ( const [ name, flow ] of Object.entries( this._air ) ) flow.mesh.visible = name === this._look.air;
		if ( this._look.air && ! this._air[ this._look.air ] ) {

			const flow = this._look.air === 'airways'
				? new AirFlow( airwayCurves(), { count: 260, size: 0.0026, speed: 0.16, spread: 0.005 } )
				: new AirFlow( bronchiCurves(), { count: 540, size: 0.0024, speed: 0.13, spread: 0.0035 } );
			this._air[ this._look.air ] = flow;
			this.stage.add( flow.mesh );

		}

	}

	_setOpacity( root, opacity ) {

		root?.traverse( ( object ) => { if ( object.isMesh ) this._setMeshOpacity( object, opacity ); } );

	}

	_setMeshOpacity( mesh, opacity ) {

		mesh.visible = opacity > 0.01;
		for ( const material of [].concat( mesh.material ) ) {

			material.transparent = opacity < 0.999 || material.userData.alwaysTransparent === true;
			material.opacity = opacity * ( material.userData.baseOpacity ?? 1 );
			material.depthWrite = opacity > 0.6;

		}

	}

	_animate( look, delta ) {

		const body = this._body;
		const time = this._clock;
		if ( body ) {

			updateBreath( time ); // les poumons respirent par leur matière TSL (lungTissue.mjs)
			const heart = body.parts.heart?.root;
			if ( heart ) heart.scale.setScalar( 1 + 0.04 * beatJS( time ) );

			// Poumons en évidence : lueur rose qui pulse doucement.
			const glow = look.highlight === 'lungs' ? 0.25 + 0.2 * Math.sin( time * 2.4 ) : 0;
			for ( const material of this._lungMaterials ) {

				material.emissive.setHex( glow > 0 ? 0xff6f8f : material.userData.baseEmissive );
				material.emissiveIntensity = glow > 0 ? glow : material.userData.baseEmissiveIntensity;

			}

		}

		const flow = this._air[ look.air ];
		if ( flow ) flow.update( delta );

	}

	/** Libère tout (appelé quand l'application n'a plus besoin de la visite). */
	dispose() {

		this.stop( 'quit' );
		for ( const flow of Object.values( this._air ) ) flow.dispose();
		this._air = {};
		this._body?.dispose();
		this._body = null;
		this._loading = null;
		this.narration.dispose();
		this.panel.dispose();
		this._fader.geometry.dispose();
		this._fader.material.dispose();

	}

}
