/**
 * domOverlay.mjs — Fonctionnalité « dom-overlay » : interface HTML par-dessus la caméra.
 *
 * Usage : sur téléphone, les boutons, la légende et les sous-titres restent en HTML pendant la session AR.
 * Un appui sur cette interface ne doit pas poser le modèle : on annule l'événement XR (beforexrselect).
 * Repli : sur un casque sans dom-overlay, l'application affiche des panneaux 3D.
 */
export class DomOverlay {

	/** @param {{ root: HTMLElement }} options */
	constructor( { root } ) {

		this.root = root;
		this.active = false;
		/** 'screen' | 'floating' | 'head-locked' */
		this.type = null;
		this._block = ( event ) => {

			if ( event.target.closest?.( 'button, .tour, .ar-ui__panel' ) ) event.preventDefault();

		};

	}

	init( session ) {

		this.active = Boolean( session.enabledFeatures?.includes( 'dom-overlay' ) && session.domOverlayState );
		this.type = this.active ? session.domOverlayState.type : null;
		this.root.hidden = ! this.active;
		this.root.addEventListener( 'beforexrselect', this._block );

	}

	update() {}

	dispose() {

		this.root.removeEventListener( 'beforexrselect', this._block );
		this.root.hidden = true;
		this.active = false;

	}

}
