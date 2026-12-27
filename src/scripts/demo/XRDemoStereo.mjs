/** Affiche les pixels soumis à la couche XRWebGLLayer d’IWER dans les deux vues de la démonstration. */
export function mountStereoPreview( presenter, device, eyes ) {

	const outputs = Object.entries( eyes ).map( ( [ eye, canvas ] ) => ( {
		eye, canvas, context: canvas.getContext( '2d' )
	} ) );
	if ( outputs.some( ( output ) => ! output.context ) ) throw new Error( 'L’aperçu stéréoscopique est indisponible.' );

	// IWER garde la propriété de son canvas et le retire à la fin de la session.
	const { style } = device.canvasContainer;
	const { visibility, pointerEvents } = style;
	style.visibility = 'hidden';
	style.pointerEvents = 'none';
	let session = null;

	function clearEye( { canvas, context } ) {

		if ( ! canvas.hasAttribute( 'data-presented' ) ) return;
		context.clearRect( 0, 0, canvas.width, canvas.height );
		canvas.removeAttribute( 'data-presented' );

	}

	function clear() {

		outputs.forEach( clearEye );

	}

	function onEnd() {

		session?.removeEventListener( 'end', onEnd );
		session = null;
		clear();

	}

	function onSubmitted( { session: submittedSession } ) {

		const source = device.appCanvas;
		if ( ! source ) return;
		if ( session !== submittedSession ) {

			onEnd();
			session = submittedSession;
			session.addEventListener( 'end', onEnd );

		}
		const cameras = presenter.stereoCamera.cameras;
		for ( const output of outputs ) {

			const { eye, canvas, context } = output;
			const camera = cameras.find( ( camera ) => camera.userData.xrEye === eye );
			if ( ! camera ) {

				clearEye( output );
				continue;

			}
			const { x, y, z: width, w: height } = camera.viewport;
			if ( canvas.width !== width ) canvas.width = width;
			if ( canvas.height !== height ) canvas.height = height;
			// Le viewport de la caméra et drawImage() utilisent le coin supérieur gauche.
			// Le canvas WebGL contient encore le blit dans ce callback XR synchrone.
			context.drawImage( source, x, y, width, height, 0, 0, width, height );
			canvas.setAttribute( 'data-presented', '' );

		}

	}

	presenter.addEventListener( 'framesubmitted', onSubmitted );
	presenter.addEventListener( 'interrupt', clear );
	presenter.addEventListener( 'error', clear );
	return () => {

		presenter.removeEventListener( 'framesubmitted', onSubmitted );
		presenter.removeEventListener( 'interrupt', clear );
		presenter.removeEventListener( 'error', clear );
		onEnd();
		style.visibility = visibility;
		style.pointerEvents = pointerEvents;

	};

}
