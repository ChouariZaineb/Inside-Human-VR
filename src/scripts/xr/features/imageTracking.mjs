/**
 * imageTracking.mjs — Fonctionnalité « image-tracking » : reconnaît l'affiche du projet.
 *
 * Usage : quand l'appareil voit l'affiche (assets/markers/affiche.png), les poumons apparaissent dessus.
 * Peu de navigateurs la proposent (Chrome Android : derrière un drapeau expérimental).
 * Repli : bouton « Poumons (manuel) », qui les pose au réticule (voir ARExperience.mjs).
 */
export class ImageTracking {

	constructor() {

		this.active = false;
		/** Vrai tant que l'affiche est vue. */
		this.visible = false;

	}

	init( session, referenceSpace ) {

		this.referenceSpace = referenceSpace;
		this.visible = false;
		this.active = Boolean( session.enabledFeatures?.includes( 'image-tracking' ) );

	}

	/**
	 * Place l'objet sur l'affiche quand elle est suivie.
	 * @param {XRFrame} frame
	 * @param {import('three').Object3D} object
	 * @returns {boolean} Vrai si l'affiche est vue.
	 */
	update( frame, object ) {

		if ( ! this.active || ! object || ! frame.getImageTrackingResults ) return false;
		this.visible = false;
		for ( const result of frame.getImageTrackingResults() ) {

			if ( result.trackingState !== 'tracked' ) continue;
			const pose = frame.getPose( result.imageSpace, this.referenceSpace );
			if ( ! pose ) continue;
			object.position.copy( pose.transform.position );
			this.visible = true;

		}
		return this.visible;

	}

	dispose() {

		this.active = this.visible = false;

	}

}
