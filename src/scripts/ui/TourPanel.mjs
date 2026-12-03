/**
 * TourPanel.mjs — Sous-titres et commandes d'une visite guidée.
 *
 * Deux affichages, mêmes actions :
 *   - bureau : panneau HTML/CSS en bas de l'écran (souris, tactile, clavier) ;
 *   - VR : panneau 3D (texture canvas, UIPanel) à 1,7 m devant l'utilisateur, et quatre boutons
 *     utilisables au rayon des manettes.
 * Les sous-titres restent toujours affichés (accessibilité), même si la voix est coupée.
 *
 * Actions transmises à onAction(action, index) :
 *   'previous' | 'toggle' | 'next' | 'quit' | 'chapter' (index) | 'motion' (mouvement réduit)
 *   'replay' (rejouer le chapitre) | 'rate' (vitesse de lecture) | 'voice' (voix) | 'sound' (son).
 */
import * as THREE from 'three/webgpu';
import { UIPanel } from '../systems/UIPanel.mjs';

/** Placement du panneau VR dans le repère des yeux (m) : lisible à 1,7 m, un peu sous le regard. */
const VR_TEXT = { position: [ 0, - 0.32, - 1.7 ], width: 1.5, height: 0.62 };
const VR_BUTTONS = [
	{ action: 'previous', label: '◀  Précédent', x: - 0.57 },
	{ action: 'toggle', label: 'Pause', x: - 0.19 },
	{ action: 'next', label: 'Suivant  ▶', x: 0.19 },
	{ action: 'quit', label: 'Quitter', x: 0.57 }
];
const VR_BUTTON_Y = - 0.76;

export class TourPanel {

	/**
	 * @param {Object} options
	 * @param {{ titre: string }[]} options.chapters
	 * @param {(action: string, index?: number) => void} options.onAction
	 * @param {HTMLElement} [options.root=document.body] - Où insérer le panneau HTML.
	 */
	constructor( { chapters, onAction, root = document.body } ) {

		this.chapters = chapters;
		this.onAction = onAction;
		this.index = 0;
		this.paused = false;
		this.reducedMotion = false;
		this.mode = null;

		this._buildDom( root );
		this._buildVr();

	}

	// ---------- Construction ----------

	_buildDom( root ) {

		const panel = document.createElement( 'section' );
		panel.className = 'tour';
		panel.hidden = true;
		panel.setAttribute( 'aria-label', 'Visite guidée du système respiratoire' );
		panel.innerHTML = `
			<ol class="tour__chapters" aria-label="Chapitres"></ol>
			<p class="tour__step"></p>
			<h2 class="tour__title"></h2>
			<p class="tour__text" aria-live="polite"></p>
			<div class="tour__controls">
				<button type="button" data-action="previous" aria-label="Chapitre précédent (flèche gauche)">◀ Précédent</button>
				<button type="button" data-action="toggle" aria-label="Pause ou lecture (espace)">Pause</button>
				<button type="button" data-action="next" aria-label="Chapitre suivant (flèche droite)">Suivant ▶</button>
				<button type="button" data-action="replay" aria-label="Rejouer le chapitre (R)">↺ Rejouer</button>
				<button type="button" data-action="rate" aria-label="Vitesse de lecture">Vitesse ×1</button>
				<button type="button" data-action="voice" aria-pressed="true" aria-label="Voix (V)">Voix : oui</button>
				<button type="button" data-action="sound" aria-pressed="true" aria-label="Son (M)">Son : oui</button>
				<label class="tour__motion"><input type="checkbox" data-action="motion"> Mouvement réduit</label>
				<button type="button" data-action="quit" class="tour__quit" aria-label="Quitter la visite (Échap)">Quitter ✕</button>
			</div>
			<p class="tour__keys">Espace : pause · ← → : chapitres · R : rejouer · Échap : quitter · V : voix · M : son</p>
			<p class="tour__mode" aria-live="polite"></p>`;

		const list = panel.querySelector( '.tour__chapters' );
		this.chapters.forEach( ( chapter, i ) => {

			const item = document.createElement( 'li' );
			const button = document.createElement( 'button' );
			button.type = 'button';
			button.dataset.action = 'chapter';
			button.dataset.index = String( i );
			button.title = `${i + 1}. ${chapter.titre}`;
			button.setAttribute( 'aria-label', `Chapitre ${i + 1} : ${chapter.titre}` );
			item.append( button );
			list.append( item );

		} );

		panel.addEventListener( 'click', ( event ) => {

			const button = event.target.closest( 'button[data-action]' );
			if ( ! button ) return;
			event.stopPropagation();
			this.onAction( button.dataset.action, Number( button.dataset.index ) );

		} );
		panel.querySelector( 'input[data-action="motion"]' ).addEventListener( 'change', ( event ) => {

			this.reducedMotion = event.target.checked;
			this.onAction( 'motion' );

		} );

		root.append( panel );
		this.dom = panel;
		this._dom = {
			step: panel.querySelector( '.tour__step' ),
			title: panel.querySelector( '.tour__title' ),
			text: panel.querySelector( '.tour__text' ),
			toggle: panel.querySelector( 'button[data-action="toggle"]' ),
			rate: panel.querySelector( 'button[data-action="rate"]' ),
			voice: panel.querySelector( 'button[data-action="voice"]' ),
			sound: panel.querySelector( 'button[data-action="sound"]' ),
			mode: panel.querySelector( '.tour__mode' ),
			motion: panel.querySelector( 'input[data-action="motion"]' ),
			chapters: [ ...list.querySelectorAll( 'button' ) ]
		};

	}

	_buildVr() {

		this.vrGroup = new THREE.Group();
		this.vrGroup.name = 'visite-panneau-vr';
		this.vrGroup.matrixAutoUpdate = false;
		this.vrGroup.visible = false;

		this.vrText = new UIPanel( { width: VR_TEXT.width, height: VR_TEXT.height, billboard: false } );
		this.vrText.mesh.position.set( ...VR_TEXT.position );
		this.vrGroup.add( this.vrText.mesh );

		this.vrButtons = VR_BUTTONS.map( ( spec ) => {

			const button = new UIPanel( { width: 0.34, height: 0.14, variant: 'button', billboard: false } );
			button.setContent( { title: spec.label, variant: 'button' } );
			button.mesh.position.set( spec.x, VR_BUTTON_Y, VR_TEXT.position[ 2 ] );
			button.mesh.userData.tourAction = spec.action;
			this.vrGroup.add( button.mesh );
			return button;

		} );

	}

	// ---------- Affichage ----------

	/** @param {'desktop'|'vr'} mode */
	show( mode ) {

		this.mode = mode;
		this.dom.hidden = mode !== 'desktop';
		this.vrGroup.visible = mode === 'vr';
		this._render();

	}

	hide() {

		this.mode = null;
		this.dom.hidden = true;
		this.vrGroup.visible = false;

	}

	setChapter( index ) {

		this.index = index;
		this._render();

	}

	setPaused( paused ) {

		this.paused = paused;
		this._render();

	}

	/**
	 * État de l'audio affiché dans le panneau.
	 * @param {{ voice: boolean, sound: boolean, rate: number, mode: ?string }} state
	 */
	setAudioState( { voice, sound, rate, mode } ) {

		this._dom.voice.textContent = `Voix : ${voice ? 'oui' : 'non'}`;
		this._dom.voice.setAttribute( 'aria-pressed', String( voice ) );
		this._dom.sound.textContent = `Son : ${sound ? 'oui' : 'non'}`;
		this._dom.sound.setAttribute( 'aria-pressed', String( sound ) );
		this._dom.rate.textContent = `Vitesse ×${String( rate ).replace( '.', ',' )}`;
		const labels = { fichiers: 'Narration enregistrée', synthese: 'Voix de synthèse du navigateur', 'sous-titres': 'Sous-titres seuls (aucune voix disponible)' };
		this._dom.mode.textContent = mode ? labels[ mode ] ?? '' : '';

	}

	setReducedMotion( on ) {

		this.reducedMotion = on;
		this._dom.motion.checked = on;

	}

	_render() {

		const chapter = this.chapters[ this.index ];
		if ( ! chapter ) return;
		const step = `Chapitre ${this.index + 1} sur ${this.chapters.length}`;
		const pauseLabel = this.paused ? 'Lecture' : 'Pause';

		this._dom.step.textContent = step;
		this._dom.title.textContent = chapter.titre;
		this._dom.text.textContent = chapter.texte;
		this._dom.toggle.textContent = this.paused ? '▶ Lecture' : '❚❚ Pause';
		this._dom.chapters.forEach( ( button, i ) => {

			button.classList.toggle( 'is-done', i < this.index );
			button.classList.toggle( 'is-current', i === this.index );
			if ( i === this.index ) button.setAttribute( 'aria-current', 'step' ); else button.removeAttribute( 'aria-current' );

		} );

		if ( this.mode === 'vr' ) {

			this.vrText.setContent( { title: chapter.titre, body: chapter.texte, footer: `${step}${this.paused ? ' · en pause' : ''}`, variant: 'info' } );
			this.vrButtons[ 1 ].setContent( { title: pauseLabel, variant: 'button' } );

		}

	}

	/**
	 * Place le panneau VR devant l'utilisateur (repère des yeux).
	 * @param {THREE.Matrix4} anchor
	 */
	updateVr( anchor ) {

		if ( this.mode !== 'vr' ) return;
		this.vrGroup.matrix.copy( anchor );
		this.vrGroup.matrixWorldNeedsUpdate = true;

	}

	/** Objets pointables en VR (les quatre boutons). */
	getInteractables() {

		return this.mode === 'vr' ? this.vrButtons.map( ( b ) => b.mesh ) : [];

	}

	/** @returns {boolean} Vrai si l'objet sélectionné est un bouton de la visite. */
	handleSelect( object ) {

		const action = object?.userData?.tourAction;
		if ( ! action ) return false;
		this.onAction( action );
		return true;

	}

	dispose() {

		this.dom.remove();
		this.vrText.dispose();
		for ( const button of this.vrButtons ) button.dispose();
		this.vrGroup.removeFromParent();

	}

}
