/**
 * anchors.mjs — Fonctionnalité « anchors » : le modèle reste fixé au monde réel.
 *
 * Usage : à la pose du corps, une ancre est créée ; sa position est relue à chaque image, pour que le
 * modèle ne dérive pas quand le suivi de l'appareil se corrige. « Replacer » et « Retirer » la suppriment.
 * Repli : sans ancres, la position choisie est simplement conservée dans l'espace de référence.
 */
export class Anchors {

	constructor() {

		this.active = false;
		/** @type {?XRAnchor} */
		this.anchor = null;
		this._token = 0;

	}

	init( session, referenceSpace ) {

		this.referenceSpace = referenceSpace;
		this.active = Boolean( session.enabledFeatures?.includes( 'anchors' ) );
		this.anchor = null;

	}

	/**
	 * Crée l'ancre (à appeler pendant une image XR).
	 * @param {XRFrame} frame
	 * @param {{ result?: ?XRHitTestResult, position: {x:number,y:number,z:number} }} place
	 */
	create( frame, { result = null, position } ) {

		this.remove();
		if ( ! this.active ) return;
		const token = this._token;
		const fail = ( error ) => console.info( '[AR] ancre refusée :', error.message );
		try {

			const promise = result?.createAnchor ? result.createAnchor() : frame.createAnchor( new XRRigidTransform( position ), this.referenceSpace );
			promise?.then( ( anchor ) => {

				if ( token !== this._token ) return anchor.delete(); // retirée entre-temps
				this.anchor = anchor;

			} ).catch( fail );

		} catch ( error ) {

			fail( error );

		}

	}

	/** Recale la position de l'objet sur l'ancre. */
	update( frame, object ) {

		if ( ! this.anchor || ( frame.trackedAnchors && ! frame.trackedAnchors.has( this.anchor ) ) ) return;
		const pose = frame.getPose( this.anchor.anchorSpace, this.referenceSpace );
		if ( pose ) object.position.copy( pose.transform.position );

	}

	remove() {

		this._token ++;
		try { this.anchor?.delete(); } catch { /* session terminée */ }
		this.anchor = null;

	}

	dispose() {

		this.remove();
		this.active = false;

	}

}
