/**
 * XRPresenter.mjs — La VR avec l'API WebXR Device, rendue par WebGPU.
 *
 * WebXR fournit les poses et les viewports des vues actives à chaque image.
 * Le WebGPURenderer dessine ces vues dans un canvas avec une ArrayCamera.
 * Le canvas est ensuite copié dans le framebuffer WebGL de la couche XRWebGLLayer.
 */
import * as THREE from 'three/webgpu';
import { QuadLayers } from '../xr/features/layers.mjs';

/*
 * Ajouts (Yessmine) :
 *   - AR : fond transparent (alpha) et prémultiplication à la copie ;
 *   - couches WebXR : si la fonctionnalité 'layers' est accordée, la sortie est une couche de projection
 *     (XRWebGLBinding.createProjectionLayer) à laquelle s'ajoutent des couches de texte nettes (QuadLayers) ;
 *     sans 'layers', ou en cas d'échec, XRWebGLLayer comme avant ;
 *   - calques 1 et 2 : occulteurs de profondeur propres à chaque œil (xr/features/depthSensing.mjs) ;
 *   - toutes les vues actives sont rendues, y compris les vues secondaires ('secondary-views').
 */

// La couche WebGL fournit z_clip dans [-w, w]. WebGPU attend z_clip dans [0, w].
const WEBGL_TO_WEBGPU_CLIP = new THREE.Matrix4().set(
	1, 0, 0, 0,
	0, 1, 0, 0,
	0, 0, 0.5, 0.5,
	0, 0, 0, 1
);

function configureXRCamera( camera ) {

	// Three.js régénère la projection si la caméra change de système de coordonnées.
	camera.coordinateSystem = THREE.WebGPUCoordinateSystem;
	camera.matrixAutoUpdate = false;
	camera.matrixWorldAutoUpdate = false;

}

function presentationError( stage, cause ) {

	const messages = {
		'reference-space': 'Espace de référence XR indisponible.',
		'context-lost': 'Le contexte WebGL du casque a été perdu.'
	};
	const message = messages[ stage ] ?? 'Présentation XR indisponible.';
	return Object.assign( new Error( message, { cause } ), { stage } );

}

function visibilityAllowsInput( session ) {

	return session.visibilityState !== 'hidden' && session.visibilityState !== 'visible-blurred';

}

function diagnosticCounters() {

	return {
		activeViewCount: null, views: [], headTracked: null, submittedFrames: 0, cpuTransferMs: null,
		lastCallback: null, windowStart: null, intervals: 0, callbackRateHz: null
	};

}

export class XRPresenter extends THREE.EventDispatcher {

	/**
	 * @param {import('./Engine.mjs').Engine} engine
	 * @param {?Object} [runtime] - Constructeurs WebXR propres au mode de démonstration.
	 */
	constructor( engine, runtime = null ) {

		super();

		this.engine = engine;
		this._runtime = runtime;

		/** Session en cours. @type {?XRSession} */
		this.session = null;

		/** Espace de référence 'local-floor' (origine au sol). @type {?XRReferenceSpace} */
		this.referenceSpace = null;
		this._nativeReferenceSpace = null;
		this._referenceOffset = new THREE.Matrix4();
		this._interruption = null;
		this._hasTracking = false;

		/** Caméra stéréo, avec une sous-caméra par vue active. */
		this.stereoCamera = new THREE.ArrayCamera();
		configureXRCamera( this.stereoCamera );
		this.stereoCamera.layers.enable( 1 );
		this.stereoCamera.layers.enable( 2 );

		/** XRWebGLBinding de la session (couches, profondeur GPU), sinon null. */
		this.binding = null;
		this._projection = null;
		this._alpha = false;
		this._subImages = [];
		/** Couches de texte WebXR (inactives sans 'layers'). */
		this.layers = new QuadLayers();
		/** Mettre à faux pour forcer XRWebGLLayer (paramètre d'URL ?nolayers). */
		this.allowLayers = true;
		/** Vues de la dernière image (2 yeux, plus les vues secondaires éventuelles). */
		this.viewCount = 0;
		/** Vrai si une vue secondaire (observateur) a été rendue. */
		this.secondaryViewRendered = false;

		/** @private Contexte WebGL compatible XR, utilisé uniquement pour la copie vers le casque. */
		this._gl = null;
		this._canvas = null;
		this._contextLost = false;
		this._layer = null;
		this._texture = null;
		this._readFramebuffer = null;
		this._frameRequestId = null;
		this._xrSized = false;
		this._validatedTarget = null;
		this._hasSubmittedFrame = false;
		this._diagnostics = null;

		this._onFrame = this._onFrame.bind( this );
		this._onVisibilityChange = this._onVisibilityChange.bind( this );
		this._onReferenceSpaceReset = this._onReferenceSpaceReset.bind( this );
		this._onContextLost = () => this._handleContextLoss();

	}

	/** Vrai après le premier transfert de couleur réussi vers la couche XR de cette session. */
	get hasSubmittedFrame() {

		return this._hasSubmittedFrame;

	}

	/** Les événements d'entrée exigent une pose récente et une session au premier plan. */
	get acceptsInput() {

		return this.session !== null && this._hasTracking && ! this._contextLost && visibilityAllowsInput( this.session );

	}

	/** Collecte facultative, active uniquement pendant une consultation du diagnostic. */
	enableDiagnostics() {

		this._diagnostics ??= diagnosticCounters();
		return () => { this._diagnostics = null; };

	}

	getDiagnostics() {

		const data = this._diagnostics;
		if ( ! data || ! this.session ) return null;
		return {
			layer: this._projection ? 'XRProjectionLayer' : ( this._layer ? 'XRWebGLLayer' : null ),
			textLayers: this.layers.count,
			referenceSpace: this.referenceSpace ? 'local-floor' : null,
			referenceSpaceOffset: this.referenceSpace ? this.referenceSpace !== this._nativeReferenceSpace : null,
			activeViewCount: data.activeViewCount,
			views: data.views.map( ( view ) => ( { ...view } ) ),
			headTracked: data.headTracked,
			firstFrameSubmitted: this.hasSubmittedFrame,
			submittedFrames: data.submittedFrames,
			callbackRateHz: data.lastCallback !== null && performance.now() - data.lastCallback <= 1000 ? data.callbackRateHz : null,
			cpuTransferMs: data.cpuTransferMs
		};

	}

	/** @private */
	_recordDiagnosticCallback( data, now ) {

		if ( data.lastCallback === null || now - data.lastCallback > 1000 ) {

			data.windowStart = now;
			data.intervals = 0;
			data.callbackRateHz = null;

		} else {

			data.intervals ++;
			const elapsed = now - data.windowStart;
			if ( elapsed >= 500 ) {

				data.callbackRateHz = 1000 * data.intervals / elapsed;
				data.windowStart = now;
				data.intervals = 0;

			}

		}
		data.lastCallback = now;

	}

	/** @private */
	_clearDiagnosticViews( headTracked ) {

		const data = this._diagnostics;
		if ( ! data ) return;
		data.headTracked = headTracked;
		data.activeViewCount = null;
		data.views.length = 0;

	}

	/**
	 * Démarre l'affichage dans le casque pour une session déjà ouverte.
	 * @param {XRSession} session - Session 'immersive-vr' obtenue avec navigator.xr.requestSession().
	 * @param {{ alpha?: boolean }} [options] - alpha : fond transparent (AR).
	 * @returns {Promise<boolean>} Faux si la session a été interrompue pendant l'initialisation.
	 */
	async start( session, { alpha = false } = {} ) {

		if ( this.session ) throw new Error( 'Un affichage XR est déjà en cours.' );
		this.session = session;
		if ( this._diagnostics ) this._diagnostics = diagnosticCounters();
		session.addEventListener( 'visibilitychange', this._onVisibilityChange );
		let stage = 'presentation';

		try {

			const canvas = document.createElement( 'canvas' );
			const gl = canvas.getContext( 'webgl2', { xrCompatible: ! this._runtime, alpha, antialias: false, depth: false } );
			this._alpha = alpha;
			if ( ! gl ) throw new Error( 'WebGL 2 indisponible.' );
			this._gl = gl;
			if ( ! this._runtime && gl.makeXRCompatible ) await gl.makeXRCompatible();
			if ( this.session !== session ) return false;
			// makeXRCompatible peut recréer le contexte. Surveiller la perte après cette étape.
			if ( gl.isContextLost() ) throw presentationError( 'context-lost' );
			this._canvas = canvas;
			canvas.addEventListener( 'webglcontextlost', this._onContextLost );

			// Le pont ne transfère que la couleur du canvas WebGPU.
			const range = { depthNear: this.engine.camera.near, depthFar: this.engine.camera.far };
			const Binding = this._runtime ? null : globalThis.XRWebGLBinding;
			this.binding = null;
			this._projection = null;
			if ( Binding ) {

				try { this.binding = new Binding( session, gl ); } catch ( error ) { console.info( '[XR] XRWebGLBinding indisponible :', error.message ); }

			}
			if ( this.allowLayers && this.binding && session.enabledFeatures?.includes( 'layers' ) ) {

				try {

					this._projection = this.binding.createProjectionLayer( { textureType: 'texture', depthFormat: 0 } );
					session.updateRenderState( { layers: [ this._projection ], ...range } );

				} catch ( error ) {

					this._projection = null;
					console.warn( '[XR] Couches indisponibles, retour à XRWebGLLayer :', error.message );

				}

			}
			if ( ! this._projection ) this._useBaseLayer( session, range );

			this._texture = gl.createTexture();
			if ( ! this._texture ) throw new Error( 'Impossible de créer la texture XR.' );
			gl.bindTexture( gl.TEXTURE_2D, this._texture );
			gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR );
			gl.texParameteri( gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR );
			this._readFramebuffer = gl.createFramebuffer();
			if ( ! this._readFramebuffer ) throw new Error( 'Impossible de créer le framebuffer XR.' );

			stage = 'reference-space';
			const referenceSpace = await session.requestReferenceSpace( 'local-floor' );
			if ( this.session !== session || this._contextLost ) return false;
			this._nativeReferenceSpace = referenceSpace;
			this.referenceSpace = referenceSpace;
			referenceSpace.addEventListener( 'reset', this._onReferenceSpaceReset );
			this.layers.init( session, referenceSpace, { binding: this.binding, gl, projection: this._projection } );

			stage = 'presentation';
			this._width = 0;
			this._height = 0;
			this._scheduleFrame( session );

			console.info( '[XR] Session WebXR initialisée, en attente de la première image.' );
			return true;

		} catch ( cause ) {

			if ( this.session !== session ) return false;
			throw cause?.stage ? cause : presentationError( stage, cause );

		}

	}

	/** Couche classique, disponible partout. @private */
	_useBaseLayer( session, range = {} ) {

		const Layer = this._runtime?.Layer ?? globalThis.XRWebGLLayer;
		this._layer = new Layer( session, this._gl, { alpha: this._alpha, antialias: false, depth: false, ignoreDepthValues: true } );
		session.updateRenderState( { baseLayer: this._layer, ...range } );

	}

	/**
	 * Taille de l'image et rectangle de chaque vue. Couche de projection : les vues sont rangées côte à côte
	 * dans le canvas WebGPU, puis chacune est copiée dans sa propre texture.
	 * @private
	 */
	_layout( views ) {

		if ( ! this._projection ) return { width: this._layer.framebufferWidth, height: this._layer.framebufferHeight, viewport: ( view ) => this._layer.getViewport( view ) };
		const subs = this._subImages;
		subs.length = 0;
		let width = 0, height = 0;
		for ( const view of views ) {

			const sub = this.binding.getViewSubImage( this._projection, view );
			const v = sub.viewport;
			subs.push( { sub, x: width, width: v.width, height: v.height } );
			width += v.width;
			height = Math.max( height, v.height );

		}
		const map = new Map( views.map( ( view, i ) => [ view, subs[ i ] ] ) );
		return { width, height, viewport: ( view ) => { const s = map.get( view ); return { x: s.x, y: height - s.height, width: s.width, height: s.height }; } };

	}

	/** @private */
	_interrupt( reason ) {

		if ( this._interruption === reason ) return;
		this._interruption = reason;
		this._hasTracking = false;
		this._clearDiagnosticViews( reason === 'tracking' ? false : null );
		this._clearViews();
		this.dispatchEvent( { type: 'interrupt', session: this.session, reason } );

	}

	/** @private */
	_onVisibilityChange() {

		if ( this.session && ! visibilityAllowsInput( this.session ) ) this._interrupt( 'visibility' );

	}

	/** @private */
	_onReferenceSpaceReset( { transform } ) {

		const session = this.session;
		if ( ! session ) return;
		this._interrupt( 'reference-space' );
		if ( this.session !== session || ! transform ) return;

		try {

			// Le transform donne la nouvelle origine dans l'ancien espace. Composer son
			// inverse avec l'offset existant maintient le repère virtuel après le recentrage.
			const correction = new THREE.Matrix4().fromArray( transform.inverse.matrix );
			this._referenceOffset.premultiply( correction );
			const position = new THREE.Vector3();
			const orientation = new THREE.Quaternion();
			this._referenceOffset.decompose( position, orientation, new THREE.Vector3() );
			const RigidTransform = this._runtime?.RigidTransform ?? globalThis.XRRigidTransform;
			this.referenceSpace = this._nativeReferenceSpace.getOffsetReferenceSpace( new RigidTransform( position, orientation ) );

		} catch ( cause ) {

			this.dispatchEvent( { type: 'error', session, error: presentationError( 'reference-space', cause ) } );

		}

	}

	/** @private */
	_handleContextLoss( error = presentationError( 'context-lost' ) ) {

		const session = this.session;
		if ( ! session || this._contextLost ) return;
		this._contextLost = true;
		this._hasTracking = false;
		this._clearDiagnosticViews( null );
		this._clearViews();
		if ( this._frameRequestId !== null ) session.cancelAnimationFrame( this._frameRequestId );
		this._frameRequestId = null;
		this.dispatchEvent( { type: 'error', session, error } );

	}

	/** @private */
	_scheduleFrame( session ) {

		const frameRequestId = session.requestAnimationFrame( this._onFrame );
		if ( frameRequestId === 0 ) throw new DOMException( 'La session XR est déjà terminée.', 'InvalidStateError' );
		this._frameRequestId = frameRequestId;

	}

	/**
	 * Une image du casque.
	 * @private
	 * @param {DOMHighResTimeStamp} time
	 * @param {XRFrame} frame
	 */
	_onFrame( time, frame ) {

		const session = frame.session;
		if ( this.session !== session || this._contextLost ) return;
		if ( this._diagnostics ) this._recordDiagnosticCallback( this._diagnostics, performance.now() );
		this._frameRequestId = null;

		try {

			if ( this._gl.isContextLost() ) {

				this._handleContextLoss();
				return;

			}

			this._renderFrame( time, frame );
			if ( this.session === session && ! this._contextLost ) this._scheduleFrame( session );

		} catch ( cause ) {

			if ( this.session === session ) {

				if ( cause?.stage === 'context-lost' ) this._handleContextLoss( cause );
				else if ( this._gl.isContextLost() ) this._handleContextLoss( presentationError( 'context-lost', cause ) );
				else this.dispatchEvent( { type: 'error', session, error: presentationError( 'frame', cause ) } );

			}

		}

	}

	/** @private */
	_renderFrame( time, frame ) {

		if ( ! visibilityAllowsInput( frame.session ) ) {

			this._interrupt( 'visibility' );
			return;

		}

		const pose = frame.getViewerPose( this.referenceSpace );
		if ( ! pose ) {

			this._interrupt( 'tracking' );
			return;

		}

		const engine = this.engine;

		// Le gameplay a besoin de la tête, des manettes et des mains avant de mettre à jour le joueur.
		const camera = engine.camera;
		camera.matrix.fromArray( pose.transform.matrix );
		camera.matrix.decompose( camera.position, camera.quaternion, camera.scale );
		engine.player.updateMatrixWorld( true );
		this._hasTracking = true;
		if ( this._diagnostics ) this._diagnostics.headTracked = true;
		if ( this._interruption ) {

			const reason = this._interruption;
			this._interruption = null;
			engine.resetFrameTimer();
			this.dispatchEvent( { type: 'resume', session: frame.session, reason } );
			if ( ! this.acceptsInput ) return;

		}
		this.dispatchEvent( { type: 'frame', frame, referenceSpace: this.referenceSpace } );
		if ( this.session !== frame.session || ! this.acceptsInput ) return;

		engine.step( time );
		if ( this.session !== frame.session || ! this.acceptsInput ) return;

		// Une téléportation ou un snap-turn peut avoir déplacé le joueur dans ce même step().
		engine.player.updateMatrixWorld( true );
		const layout = this._layout( pose.views );
		const { width, height } = layout;
		const primaryEye = this._updateViews( pose.views, width, height, layout.viewport );
		if ( ! primaryEye ) {

			this._clearViews();
			return;

		}

		if ( width !== this._width || height !== this._height ) {

			this._width = width;
			this._height = height;
			this._xrSized = true;
			engine.setXRSize( width, height );

		}

		// Le tri commun s'appuie sur la pose de la tête. Chaque vue garde sa propre projection.
		const stereo = this.stereoCamera;
		stereo.matrix.copy( camera.matrixWorld );
		stereo.matrixWorld.copy( camera.matrixWorld );
		stereo.matrixWorldInverse.copy( camera.matrixWorldInverse );
		stereo.projectionMatrix.copy( primaryEye.projectionMatrix );
		stereo.projectionMatrixInverse.copy( primaryEye.projectionMatrixInverse );
		engine.renderStereo( stereo );
		if ( this.session !== frame.session || ! this.acceptsInput ) return;
		try {

			this._present();
			this.layers.update( frame, engine.player );

		} catch ( error ) {

			if ( ! this._projection || error?.stage === 'context-lost' ) throw error;
			console.warn( '[XR] Erreur avec les couches, retour à XRWebGLLayer :', error.message );
			this.layers.dispose();
			this._projection = null;
			this._useBaseLayer( frame.session );

		}

	}

	/** @private */
	_updateViews( views, width, height, getViewport = ( view ) => this._layer.getViewport( view ) ) {

		const framebufferSizeValid = Number.isInteger( width ) && Number.isInteger( height ) && width > 0 && height > 0;
		const data = this._diagnostics;
		if ( data ) {

			data.activeViewCount = views.length;
			data.views.length = views.length;

		}
		if ( ! framebufferSizeValid && ! data ) return null;

		const eyes = this.stereoCamera.cameras;
		const playerMatrix = this.engine.player.matrixWorld;
		let count = 0;
		let primaryEye = null;
		let diagnosticIndex = 0;

		for ( const view of views ) {

			const viewport = framebufferSizeValid ? getViewport( view ) : null;
			const record = data ? ( data.views[ diagnosticIndex ++ ] ??= {} ) : null;
			if ( record ) {

				record.eye = view.eye;
				record.x = viewport?.x ?? null;
				record.y = viewport?.y ?? null;
				record.width = viewport?.width ?? null;
				record.height = viewport?.height ?? null;
				record.drawable = false;

			}
			if ( ! viewport || ! framebufferSizeValid ) continue;

			// Arrondir les bords communs au même pixel (IWER peut diviser une largeur impaire).
			const x = Math.floor( viewport.x );
			const y = Math.floor( viewport.y );
			const right = Math.floor( viewport.x + viewport.width );
			const top = Math.floor( viewport.y + viewport.height );
			if ( ! ( x >= 0 && y >= 0 && right > x && top > y && right <= width && top <= height ) ) continue;
			if ( record ) record.drawable = true;

			const eye = eyes[ count ] ?? this._createEye();
			// Calque de profondeur de l'œil (1 = gauche, 2 = droit) ; une vue secondaire voit les deux.
			eye.layers.disable( 1 );
			eye.layers.disable( 2 );
			if ( view.eye === 'left' ) eye.layers.enable( 1 );
			else if ( view.eye === 'right' ) eye.layers.enable( 2 );
			eyes[ count ++ ] = eye;
			eye.userData.xrEye = view.eye;
			// getViewport() utilise le coin inférieur gauche, le canvas WebGPU le coin supérieur gauche.
			eye.viewport.set( x, height - top, right - x, top - y );
			eye.projectionMatrix.fromArray( view.projectionMatrix ).premultiply( WEBGL_TO_WEBGPU_CLIP );
			eye.projectionMatrixInverse.copy( eye.projectionMatrix ).invert();

			eye.matrix.fromArray( view.transform.matrix );
			eye.matrixWorld.multiplyMatrices( playerMatrix, eye.matrix );
			eye.matrixWorldInverse.copy( eye.matrixWorld ).invert();
			if ( ! primaryEye && ! view.isFirstPersonObserver ) primaryEye = eye;

		}

		eyes.length = count;
		this.viewCount = count;
		this.secondaryViewRendered = views.some( ( view ) => view.isFirstPersonObserver || ( view.eye === 'none' && views.length > 2 ) ) && count > 2;
		return primaryEye ?? eyes[ 0 ];

	}

	/** @private */
	_clearViews() {

		const stereo = this.stereoCamera;
		stereo.cameras.length = 0;
		stereo.matrix.identity();
		stereo.matrixWorld.identity();
		stereo.matrixWorldInverse.identity();
		stereo.projectionMatrix.identity();
		stereo.projectionMatrixInverse.identity();

	}

	/**
	 * Copie le canvas WebGPU dans le framebuffer de la couche XR.
	 * Doit être appelé dans la même tâche que le rendu (l'image WebGPU n'est lisible que jusqu'à sa présentation).
	 * @private
	 */
	_present() {

		const session = this.session;
		const gl = this._gl;
		const source = this.engine.renderer.domElement;
		if ( gl.isContextLost() ) throw presentationError( 'context-lost' );
		if ( this._projection ) return this._presentProjection( gl, source );
		const { framebuffer, framebufferWidth: width, framebufferHeight: height } = this._layer;
		if ( width <= 0 || height <= 0 || source.width !== width || source.height !== height ) {

			throw new Error( `Dimensions de transfert XR incompatibles (${source.width} × ${source.height} vers ${width} × ${height}).` );

		}
		// Une couche émulée peut utiliser directement le framebuffer par défaut.
		if ( framebuffer === null && ( gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height ) ) {

			throw new Error( 'Les dimensions du framebuffer WebGL par défaut ne correspondent pas à la couche XR.' );

		}

		const data = this._diagnostics;
		const transferStart = data ? performance.now() : 0;
		try {

			// Le canvas a son origine en haut, WebGL en bas : on retourne l'image à la copie.
			gl.bindTexture( gl.TEXTURE_2D, this._texture );
			gl.pixelStorei( gl.UNPACK_FLIP_Y_WEBGL, true );
			gl.pixelStorei( gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, this._alpha );
			gl.texImage2D( gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source );

			gl.bindFramebuffer( gl.READ_FRAMEBUFFER, this._readFramebuffer );
			gl.framebufferTexture2D( gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this._texture, 0 );
			gl.bindFramebuffer( gl.DRAW_FRAMEBUFFER, framebuffer );

			const target = this._validatedTarget;
			if ( ! target || target.framebuffer !== framebuffer || target.width !== width || target.height !== height ) {

				// Le framebuffer XR natif ne peut être vérifié que dans son callback d'image.
				const readStatus = gl.checkFramebufferStatus( gl.READ_FRAMEBUFFER );
				const drawStatus = gl.checkFramebufferStatus( gl.DRAW_FRAMEBUFFER );
				if ( readStatus !== gl.FRAMEBUFFER_COMPLETE || drawStatus !== gl.FRAMEBUFFER_COMPLETE ) {

					throw new Error( `Framebuffer XR incomplet (lecture 0x${readStatus.toString( 16 )}, destination 0x${drawStatus.toString( 16 )}).` );

				}
				this._validatedTarget = { framebuffer, width, height };

			}

			gl.blitFramebuffer( 0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.LINEAR );
			const error = gl.getError();
			if ( error === gl.CONTEXT_LOST_WEBGL ) throw presentationError( 'context-lost' );
			if ( error !== gl.NO_ERROR ) throw new Error( `Le transfert de l'image XR a échoué (WebGL 0x${error.toString( 16 )}).` );

		} finally {

			gl.bindFramebuffer( gl.READ_FRAMEBUFFER, null );
			gl.bindFramebuffer( gl.DRAW_FRAMEBUFFER, null );
			gl.bindTexture( gl.TEXTURE_2D, null );

		}

		if ( data ) {

			data.cpuTransferMs = performance.now() - transferStart;
			data.submittedFrames ++;

		}
		if ( ! this._hasSubmittedFrame ) {

			this._hasSubmittedFrame = true;
			this.dispatchEvent( { type: 'firstframe', session } );

		}

		if ( this.session === session ) this.dispatchEvent( { type: 'framesubmitted', session } );

	}

	/**
	 * Couche de projection : chaque vue est copiée depuis sa bande du canvas WebGPU vers sa propre texture.
	 * @private
	 */
	_presentProjection( gl, source ) {

		try {

			gl.bindTexture( gl.TEXTURE_2D, this._texture );
			gl.pixelStorei( gl.UNPACK_FLIP_Y_WEBGL, true );
			gl.pixelStorei( gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, this._alpha );
			gl.texImage2D( gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source );
			gl.bindFramebuffer( gl.READ_FRAMEBUFFER, this._readFramebuffer );
			gl.framebufferTexture2D( gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this._texture, 0 );
			this._drawFramebuffer ??= gl.createFramebuffer();
			gl.bindFramebuffer( gl.DRAW_FRAMEBUFFER, this._drawFramebuffer );
			for ( const { sub, x, width, height } of this._subImages ) {

				const v = sub.viewport;
				gl.framebufferTexture2D( gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sub.colorTexture, 0 );
				gl.blitFramebuffer( x, 0, x + width, height, v.x, v.y, v.x + v.width, v.y + v.height, gl.COLOR_BUFFER_BIT, gl.LINEAR );

			}
			const error = gl.getError();
			if ( error === gl.CONTEXT_LOST_WEBGL ) throw presentationError( 'context-lost' );
			if ( error !== gl.NO_ERROR ) throw new Error( `Copie vers la couche de projection impossible (WebGL 0x${error.toString( 16 )}).` );

		} finally {

			gl.bindFramebuffer( gl.READ_FRAMEBUFFER, null );
			gl.bindFramebuffer( gl.DRAW_FRAMEBUFFER, null );
			gl.bindTexture( gl.TEXTURE_2D, null );

		}
		if ( this._diagnostics ) this._diagnostics.submittedFrames ++;
		if ( ! this._hasSubmittedFrame ) {

			this._hasSubmittedFrame = true;
			this.dispatchEvent( { type: 'firstframe', session: this.session } );

		}
		this.dispatchEvent( { type: 'framesubmitted', session: this.session } );

	}

	/**
	 * Arrête la présentation et libère les ressources acquises, même si le démarrage est incomplet.
	 * @param {XRSession} session
	 */
	stop( session ) {

		if ( this.session !== session ) return;
		this.session = null;
		session.removeEventListener( 'visibilitychange', this._onVisibilityChange );
		this._nativeReferenceSpace?.removeEventListener( 'reset', this._onReferenceSpaceReset );
		this._canvas?.removeEventListener( 'webglcontextlost', this._onContextLost );
		this._nativeReferenceSpace = null;
		this._canvas = null;
		this.referenceSpace = null;
		this._referenceOffset.identity();
		this._interruption = null;
		this._hasTracking = false;
		this._contextLost = false;
		this._clearViews();
		this._hasSubmittedFrame = false;
		this._validatedTarget = null;

		const frameRequestId = this._frameRequestId;
		this._frameRequestId = null;
		if ( frameRequestId !== null ) session.cancelAnimationFrame( frameRequestId );

		this.layers.dispose();
		const gl = this._gl;
		if ( gl ) {

			if ( this._texture ) gl.deleteTexture( this._texture );
			if ( this._readFramebuffer ) gl.deleteFramebuffer( this._readFramebuffer );
			if ( this._drawFramebuffer ) gl.deleteFramebuffer( this._drawFramebuffer );

		}

		this._gl = this._layer = this._texture = this._readFramebuffer = this._drawFramebuffer = null;
		this.binding = this._projection = null;
		this._subImages.length = 0;
		this.viewCount = 0;
		this.secondaryViewRendered = false;

		if ( this._xrSized ) {

			this._xrSized = false;
			this.engine.restoreSize();

		}

	}

	/** @private */
	_createEye() {

		const eye = new THREE.PerspectiveCamera();
		eye.viewport = new THREE.Vector4();
		configureXRCamera( eye );
		return eye;

	}

}
