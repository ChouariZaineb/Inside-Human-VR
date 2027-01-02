import * as THREE from 'three/webgpu';
import { WebcamHandTracking } from './WebcamHandTracking.mjs';
import { centerWebcamCalibration, WebcamHandGestures } from './WebcamHandGestures.mjs';
import { WebcamHandView } from './WebcamHandView.mjs';

const FRAME_TIMEOUT = 450;
const MIN_GRAB_DEPTH = 0.18;
const MAX_GRAB_DEPTH = 12;
const POINTER_ID = 'webcam';

function objectLabel( object ) {

	if ( ! object ) return null;
	const { moleculeId, panel, elementId } = object.userData;
	if ( moleculeId === 'o2' ) return 'O₂';
	if ( moleculeId === 'co2' ) return 'CO₂';
	return object.name || elementId || ( panel ? 'Commande du niveau' : 'Structure anatomique' );

}

/** Raccorde le pointage MediaPipe au raycast et aux règles de l’application en bureau. */
export class WebcamDesktop {

	constructor( { engine, interaction, onModeChange, onMouse } ) {

		this.engine = engine;
		this.interaction = interaction;
		this.onModeChange = onModeChange;
		this.active = false;
		this.isOpen = false;
		this.attempt = 0;
		this.graspOrgan = false;
		/** Sans image de la webcam pendant ce délai (ms), la main est considérée perdue et tout est lâché. */
		this.frameTimeout = FRAME_TIMEOUT;
		this.gestures = new WebcamHandGestures();
		this.screenPoint = new THREE.Vector2();
		this.holder = new THREE.Group();
		this.holder.name = 'webcam-grip';
		this.projected = new THREE.Vector3();
		this.view = new WebcamHandView( {
			onCamera: ( deviceId ) => void this.startCamera( deviceId ),
			onStop: () => this.close(),
			onMouse: () => { this.close(); onMouse(); },
			onCalibrate: () => this.calibrate(),
			onManipulate: ( enabled ) => { this.graspOrgan = enabled; }
		} );
		document.body.append( this.view.root );
		this.capture = new WebcamHandTracking( {
			video: this.view.video,
			onFrame: ( frame ) => this.onFrame( frame ),
			onState: ( state ) => this.onCameraState( state )
		} );
		this.engine.onUpdate( () => {

			if ( this.lastFrame && performance.now() - this.lastFrameAt > this.frameTimeout ) this.clearInput( 'tracking' );

		} );
		document.addEventListener( 'visibilitychange', () => {

			if ( document.hidden ) this.close();

		} );
		window.addEventListener( 'pagehide', () => this.close() );

	}

	open() {

		if ( this.isOpen ) return;
		this.isOpen = true;
		this.view.show();
		void this.startCamera( this.deviceId );

	}

	async startCamera( deviceId = '' ) {

		if ( ! this.isOpen || this.engine.isVR() ) return;
		this.action = null;
		this.clearInput( 'camera-change' );
		const attempt = ++ this.attempt;
		this.deviceId = deviceId;
		await this.capture.start( deviceId );
		if ( ! this.isOpen || attempt !== this.attempt ) return;
		const cameras = await this.capture.listCameras().catch( () => [] );
		if ( ! this.isOpen || attempt !== this.attempt ) return;
		const track = this.view.video.srcObject?.getVideoTracks()[ 0 ];
		this.deviceId = track?.getSettings().deviceId || deviceId;
		this.view.setCameras( cameras, this.deviceId );

	}

	onCameraState( state ) {

		if ( ! this.isOpen ) return;
		this.view.setState( state );
		if ( state.state === 'active' && ! this.active ) {

			this.active = true;
			this.zoomAtEntry = this.engine.camera.zoom;
			this.engine.camera.add( this.holder );
			this.onModeChange( true );

		} else if ( state.state === 'idle' || state.state === 'error' ) {

			this.clearInput( 'camera-stopped' );
			this.endMode();

		}

	}

	endMode() {

		if ( ! this.active ) return;
		const { camera } = this.engine;
		this.active = false;
		camera.remove( this.holder );
		camera.zoom = this.zoomAtEntry;
		camera.updateProjectionMatrix();
		this.onModeChange( false );

	}

	close() {

		if ( ! this.isOpen ) return;
		this.isOpen = false;
		this.attempt ++;
		this.capture.stop();
		this.clearInput( 'camera-stopped' );
		this.endMode();
		this.action = null;
		this.view.hide();

	}

	calibrate() {

		if ( ! this.pointer?.rawPoint ) return;
		this.gestures.setCalibration( centerWebcamCalibration( this.pointer.rawPoint, this.gestures.calibration ) );
		this.calibrated = true;
		this.clearInput( 'calibration' );

	}

	clearInput( reason ) {

		this.gestures.reset( reason );
		this.lastFrame = null;
		this.stopPointer( reason );
		this.draw( [], false );

	}

	stopPointer( reason ) {

		if ( this.interaction.cancelWebcamPinch( reason ) ) this.action = 'cancel';
		this.pointer = null;
		this.grip = null;

	}

	onFrame( frame ) {

		if ( ! this.active || this.engine.isVR() ) return;
		this.lastFrame = frame;
		this.lastFrameAt = performance.now();
		const { hands, events, zoom } = this.gestures.update( frame );
		const previousId = this.pointer?.id;
		if ( previousId && events.some( ( event ) => event.hand === previousId && event.type === 'handlost' ) ) {

			this.stopPointer( 'tracking' );

		}
		if ( zoom.active && ! this.interaction.getHeld( POINTER_ID ) ) {

			this.stopPointer( 'zoom' );
			const { camera } = this.engine;
			camera.zoom = THREE.MathUtils.clamp( camera.zoom * zoom.scale, this.zoomAtEntry * 0.8, this.zoomAtEntry * 1.7 );
			camera.updateProjectionMatrix();
			this.draw( hands, true );
			return;

		}
		const usable = hands.filter( ( hand ) => hand.tracked && hand.point );
		const prior = usable.find( ( hand ) => hand.id === previousId );
		const edgeFor = ( hand ) => events.find( ( event ) => event.hand === hand?.id && event.type !== 'handlost' );
		const current = prior && ( prior.pointing || prior.pinching || edgeFor( prior ) )
			? prior : usable.find( ( hand ) => hand.pointing || edgeFor( hand ) );
		if ( ! current ) {

			this.stopPointer( 'tracking' );
			this.draw( hands, false );
			return;

		}
		if ( this.pointer && this.pointer.id !== current.id ) this.stopPointer( 'hand-changed' );
		this.pointer = current;
		this.screenPoint.set( current.point.x * 2 - 1, 1 - current.point.y * 2 );
		this.interaction.setWebcamPointer( this.screenPoint );
		this.updateGrip( current );

		const edge = edgeFor( current );
		let action = null;
		if ( edge?.type === 'pinchstart' ) {

			action = this.interaction.beginWebcamPinch( this.holder, this.graspOrgan, ( point ) => this.placeGrip( point, current ) );
			if ( ! action ) this.grip = null;

		} else if ( edge?.type === 'pinchend' ) {

			action = this.interaction.endWebcamPinch();
			this.grip = null;

		}
		if ( action ) this.action = action;
		this.draw( hands, false );

	}

	placeGrip( point, hand ) {

		const local = this.engine.camera.worldToLocal( this.projected.copy( point ) );
		this.grip = { depth: - local.z, size: hand.palmSize, roll: hand.roll };
		this.updateGrip( hand );

	}

	updateGrip( hand ) {

		if ( ! this.grip ) return;
		const { depth, size, roll } = this.grip;
		const relativeDepth = size > 0 && hand.palmSize > 0 ? THREE.MathUtils.clamp( size / hand.palmSize, 0.6, 1.6 ) : 1;
		const projectedDepth = THREE.MathUtils.clamp( depth * relativeDepth, MIN_GRAB_DEPTH, MAX_GRAB_DEPTH );
		this.projected.set( this.screenPoint.x, this.screenPoint.y, 0.5 ).applyMatrix4( this.engine.camera.projectionMatrixInverse );
		this.holder.position.copy( this.projected ).multiplyScalar( projectedDepth / - this.projected.z );
		this.holder.rotation.z = Number.isFinite( hand.roll ) && Number.isFinite( roll ) ? hand.roll - roll : 0;
		this.holder.updateWorldMatrix( true, true );

	}

	draw( hands, zoom ) {

		const target = this.pointer ? this.interaction.getPointed( POINTER_ID ) : null;
		this.view.update( {
			frame: this.lastFrame, hands, pointer: this.pointer, target: objectLabel( target ),
			held: objectLabel( this.interaction.getHeld( POINTER_ID ) ),
			action: this.action ?? null, zoom, calibrated: Boolean( this.calibrated )
		} );

	}

}
