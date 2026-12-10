/**
 * Interaction.mjs — Pointage et sélection d'objets (raycasting).
 *
 * Un seul code de raycasting, deux stratégies d'entrée (patron Strategy) :
 *   - VR     : rayons des manettes et des mains, gestes de pincement articulaires ;
 *   - bureau : un rayon depuis le centre de l'écran (réticule), sélection au clic gauche,
 *              saisie en maintenant le clic droit.
 *
 * Saisir (grab) : l'objet visé est accroché à la manette (ou à la caméra en bureau),
 * suit la main, puis est rendu à la scène quand on relâche, à l'endroit où on l'a lâché.
 *
 * Retour haptique en VR : la manette vibre quand son rayon arrive sur un objet,
 * à la sélection, à la saisie et au lâcher.
 *
 * @example
 * interaction.addSelectable( mesh, {
 *   onHover: ( { hovered } ) => console.log( hovered ? 'survol' : 'fin du survol' ),
 *   onSelect: ( { object, point } ) => console.log( 'sélection de', object.name, point )
 * } );
 * interaction.addSelectable( molecule, {
 *   grabbable: true,
 *   onRelease: ( { object, position } ) => console.log( 'lâché en', position )
 * } );
 * interaction.removeSelectable( mesh );
 */
import * as THREE from 'three/webgpu';
import { RAY_LENGTH } from '../core/XRManager.mjs';

/**
 * @typedef {Object} HoverEvent
 * @property {THREE.Object3D} object - L'objet enregistré.
 * @property {boolean} hovered - Vrai au début du survol, faux à la fin.
 */

/**
 * @typedef {Object} SelectEvent
 * @property {THREE.Object3D} object - L'objet enregistré.
 * @property {THREE.Vector3} point - Point touché (coordonnées monde).
 * @property {'vr'|'hand'|'desktop'|'webcam'} source - Stratégie d'entrée utilisée.
 */

/**
 * @typedef {Object} SelectableOptions
 * @property {(event: HoverEvent) => void} [onHover] - Début / fin du survol.
 * @property {(event: SelectEvent) => void} [onSelect] - Gâchette ou clic sur l'objet.
 * @property {boolean} [highlight=true] - Surbrillance automatique (émissive) au survol.
 * @property {number} [highlightColor=0x444444] - Couleur émissive de surbrillance.
 * @property {boolean} [grabbable=false] - L'objet peut être saisi (grip en VR, clic droit en bureau).
 * @property {number} [handGrabNear] - Distance main-cible en mètres au-delà de laquelle un pincement sélectionne le même objet.
 * @property {() => boolean} [canGrab] - Indique si l'objet peut être saisi dans son état actuel.
 * @property {(event: { object, source }) => void} [onGrab] - L'objet vient d'être saisi.
 * @property {(event: { object, position: THREE.Vector3, source }) => void} [onRelease] - L'objet est lâché (position monde).
 * @property {(event: { object, source, reason }) => void} [onCancel] - La saisie a été annulée et la pose initiale restaurée.
 */

const SCREEN_CENTER = new THREE.Vector2( 0, 0 );
const WEBCAM_POINTER = 'webcam';

export class Interaction {

	/**
	 * @param {import('../core/Engine.mjs').Engine} engine
	 * @param {import('../core/XRManager.mjs').XRManager} xr
	 * @param {import('../core/DesktopControls.mjs').DesktopControls} desktop
	 */
	constructor( engine, xr, desktop ) {

		this.engine = engine;
		this.xr = xr;
		this.desktop = desktop;

		/** @private @type {Map<THREE.Object3D, SelectableOptions>} */
		this._selectables = new Map();

		/** Dernier objet visé par chaque pointeur (id → résultat). @private */
		this._hits = new Map();

		/** Objets survolés à l'image précédente. @private @type {Set<THREE.Object3D>} */
		this._hovered = new Set();

		/** @private */
		this._raycaster = new THREE.Raycaster();

		/** Objets tenus et leur pose avant la saisie, indexés par pointeur. @private */
		this._held = new Map();

		/** Sélections à confirmer au relâchement du pincement sur la même cible. @private */
		this._pendingSelections = new Map();
		this._webcamPointer = null;

		/** Objet visé à l'image précédente, par pointeur (pour vibrer à l'arrivée sur un objet). @private */
		this._previousHit = new Map();

		this._listeners = [
			[ xr, 'select', ( { controller, rayMatrix } ) =>
				this._select( pointerIdFor( controller ), 'vr', this._xrEventHit( rayMatrix ) ) ],
			[ xr, 'squeezestart', ( { controller, rayMatrix } ) =>
				this._grab( pointerIdFor( controller ), controller, 'vr', this._xrEventHit( rayMatrix ), rayMatrix ) ],
			[ xr, 'squeeze', ( { controller, rayMatrix } ) => {

				if ( rayMatrix ) this._release( pointerIdFor( controller ), rayMatrix );

			} ],
			[ xr, 'squeezeend', ( { controller } ) => this._cancel( pointerIdFor( controller ), 'squeeze-cancelled' ) ],
			[ xr, 'inputlost', ( { controller, reason } ) => this._invalidatePointer( pointerIdFor( controller ), reason ) ],
			[ desktop, 'select', () => this._select( 'desktop', 'desktop', this._hits.get( 'desktop' ) ) ],
			[ desktop, 'grabstart', () => this._grab( 'desktop', engine.camera, 'desktop', this._hits.get( 'desktop' ) ) ],
			[ desktop, 'grabend', () => this._release( 'desktop' ) ],
			[ desktop, 'unlock', () => this._invalidatePointer( 'desktop', 'pointer-unlocked' ) ]
		];
		if ( xr.handTracking ) this._listeners.push(
			[ xr.handTracking, 'pinchstart', ( { pointer } ) => this._startHandPinch( pointer ) ],
			[ xr.handTracking, 'pinchend', ( { pointer } ) => this._endHandPinch( pointer ) ],
			[ xr.handTracking, 'handlost', ( { pointer, reason } ) => this._invalidatePointer( pointer.id, reason ) ]
		);
		for ( const [ dispatcher, type, handler ] of this._listeners ) dispatcher.addEventListener( type, handler );

		this._unsubscribe = engine.onUpdate( () => this.update() );

	}

	/**
	 * Rend un objet pointable et sélectionnable (lui et tous ses enfants).
	 * @param {THREE.Object3D} object
	 * @param {SelectableOptions} [options]
	 */
	addSelectable( object, options = {} ) {

		this._selectables.set( object, { highlight: true, highlightColor: 0x444444, ...options } );

	}

	/**
	 * Retire un objet de la liste des objets sélectionnables.
	 * @param {THREE.Object3D} object
	 */
	removeSelectable( object ) {

		for ( const [ id, held ] of this._held ) if ( held.object === object ) this._cancel( id, 'selectable-removed' );
		if ( this._hovered.has( object ) ) this._setHovered( object, false );
		this._hovered.delete( object );
		this._selectables.delete( object );

		for ( const [ id, hit ] of this._hits ) if ( hit.object === object ) this._hits.delete( id );
		for ( const [ id, previous ] of this._previousHit ) if ( previous === object ) this._previousHit.delete( id );
		for ( const [ id, target ] of this._pendingSelections ) if ( target === object ) this._pendingSelections.delete( id );

	}

	/** Retire tous les objets sélectionnables (changement de niveau). */
	clear() {

		for ( const object of [ ...this._selectables.keys() ] ) this.removeSelectable( object );

	}

	/** Position courante de l’index dans le plan image de la caméra bureau, en NDC. */
	setWebcamPointer( point ) {

		this._webcamPointer = point;

	}

	beginWebcamPinch( holder, graspOrgan, placeHolder ) {

		const hit = this._webcamHit();
		if ( ! hit ) return null;
		const options = this._selectables.get( hit.object );
		if ( options.grabbable && ( options.handGrabNear === undefined || graspOrgan ) ) {

			placeHolder( hit.point );
			return this._grab( WEBCAM_POINTER, holder, 'webcam', hit ) ? 'grab' : null;

		}
		if ( options.onSelect ) this._pendingSelections.set( WEBCAM_POINTER, hit.object );
		return null;

	}

	endWebcamPinch() {

		if ( this._release( WEBCAM_POINTER ) ) return 'release';
		return this._confirmPointerSelection( WEBCAM_POINTER, 'webcam', this._webcamHit() ) ? 'select' : null;

	}

	cancelWebcamPinch( reason ) {

		const held = this.getHeld( WEBCAM_POINTER );
		this.setWebcamPointer( null );
		this._invalidatePointer( WEBCAM_POINTER, reason );
		return Boolean( held );

	}

	_webcamHit() {

		if ( this.engine.isVR() || this.desktop.isLocked || ! this._webcamPointer ) return null;
		return this._raycast( { setRay: ( raycaster ) => this._setScreenRay( raycaster, this._webcamPointer ) } );

	}

	_setScreenRay( raycaster, point ) {

		this.engine.camera.updateWorldMatrix( true, false );
		raycaster.setFromCamera( point, this.engine.camera );

	}

	/**
	 * Met à jour le survol (appelée automatiquement à chaque image).
	 */
	update() {

		this._hits.clear();
		const hoveredNow = new Set();

		for ( const pointer of this._getPointers() ) {

			const hit = this._raycast( pointer );
			if ( hit ) {

				this._hits.set( pointer.id, hit );
				hoveredNow.add( hit.object );

			}

			// En VR, le rayon visible s'arrête sur l'objet touché.
			if ( pointer.line ) pointer.line.scale.z = hit ? hit.distance : RAY_LENGTH;

			// Petite vibration quand le rayon arrive sur un nouvel objet.
			const object = hit ? hit.object : null;
			if ( object && object !== this._previousHit.get( pointer.id ) ) this._vibrate( pointer.id, 0.15, 15 );
			this._previousHit.set( pointer.id, object );

		}

		for ( const object of this._hovered ) if ( ! hoveredNow.has( object ) ) this._setHovered( object, false );
		for ( const object of hoveredNow ) if ( ! this._hovered.has( object ) ) this._setHovered( object, true );
		this._hovered = hoveredNow;

	}

	/** Libère le système. */
	dispose() {

		this.clear();
		for ( const [ dispatcher, type, handler ] of this._listeners ) dispatcher.removeEventListener( type, handler );
		this._unsubscribe();

	}

	/**
	 * Stratégie d'entrée active → liste de pointeurs { id, ray(raycaster), line }.
	 * @private
	 */
	_getPointers() {

		const pointers = [];

		if ( this.engine.isVR() ) {

			for ( const controller of this.xr.controllers ) {

				const source = controller.userData.inputSource;
				if ( ! controller.userData.connected || ! controller.visible || source?.targetRayMode !== 'tracked-pointer' ) continue;

				pointers.push( {
					id: pointerIdFor( controller ),
					setRay: ( raycaster ) => setTrackedRay( raycaster, controller ),
					line: controller.userData.line
				} );

			}
			for ( const { id, ray, line } of this.xr.handTracking?.getPointers() ?? [] ) {

				pointers.push( { id, line, setRay: ( raycaster ) => setTrackedRay( raycaster, ray ) } );

			}

		} else if ( this.desktop.isLocked ) {

			pointers.push( {
				id: 'desktop',
				setRay: ( raycaster ) => this._setScreenRay( raycaster, SCREEN_CENTER ),
				line: null
			} );

		} else if ( this._webcamPointer ) {

			pointers.push( { id: WEBCAM_POINTER, setRay: ( raycaster ) => this._setScreenRay( raycaster, this._webcamPointer ) } );

		}

		return pointers;

	}

	/** Vise à partir de la pose fournie par la frame de l'événement XR. @private */
	_xrEventHit( rayMatrix ) {

		if ( ! rayMatrix ) return null;
		const player = this.engine.player;
		player.updateWorldMatrix( true, false );
		const matrixWorld = new THREE.Matrix4().fromArray( rayMatrix ).premultiply( player.matrixWorld );
		return this._raycast( {
			setRay: ( { ray } ) => {

				ray.origin.setFromMatrixPosition( matrixWorld );
				ray.direction.set( 0, 0, -1 ).transformDirection( matrixWorld );

			}
		} );

	}

	/** Un pincement prend une cible saisissable ou arme une sélection relâchée sur la même cible. */
	_startHandPinch( pointer ) {

		const { id, ray, holder } = pointer;
		const hit = this._raycast( { setRay: ( raycaster ) => setTrackedRay( raycaster, ray ) } );
		if ( ! hit ) return;
		const options = this._selectables.get( hit.object );
		const nearEnough = options.handGrabNear === undefined ||
			holder.getWorldPosition( new THREE.Vector3() ).distanceTo( hit.point ) <= options.handGrabNear;
		if ( options.grabbable && nearEnough ) {

			if ( this._grab( id, holder, 'hand', hit ) ) this.xr.recordHandInteraction( pointer, 'grab' );

		} else if ( options.onSelect ) {

			this._pendingSelections.set( id, hit.object );

		}

	}

	/** La pose du holder est déjà celle de l’image fraîche qui a ouvert le pincement. */
	_endHandPinch( pointer ) {

		const { id, ray } = pointer;
		if ( this._release( id ) ) {

			this.xr.recordHandInteraction( pointer, 'release' );
			return;

		}
		const hit = this._raycast( { setRay: ( raycaster ) => setTrackedRay( raycaster, ray ) } );
		if ( this._confirmPointerSelection( id, 'hand', hit ) ) this.xr.recordHandInteraction( pointer, 'select' );

	}

	_confirmPointerSelection( id, source, hit ) {

		const target = this._pendingSelections.get( id );
		this._pendingSelections.delete( id );
		return Boolean( target && hit?.object === target && this._select( id, source, hit ) );

	}

	/**
	 * Lance un rayon et renvoie l'objet enregistré le plus proche.
	 * @private
	 */
	_raycast( pointer ) {

		if ( this._selectables.size === 0 ) return null;

		pointer.setRay( this._raycaster );
		const intersections = this._raycaster.intersectObjects( [ ...this._selectables.keys() ], true );

		for ( const intersection of intersections ) {

			const object = this._findSelectable( intersection.object );
			if ( object && isVisible( object ) ) {

				return { object, point: intersection.point.clone(), distance: intersection.distance };

			}

		}

		return null;

	}

	/**
	 * Remonte la hiérarchie jusqu'à l'objet enregistré.
	 * @private
	 */
	_findSelectable( object ) {

		while ( object ) {

			if ( this._selectables.has( object ) ) return object;
			object = object.parent;

		}

		return null;

	}

	/** @private */
	_select( pointerId, source, hit ) {

		if ( ! hit ) return;

		this._vibrate( pointerId, 0.6, 50 );

		const options = this._selectables.get( hit.object );
		if ( ! options?.onSelect ) return false;
		options.onSelect( { object: hit.object, point: hit.point, source } );
		return true;

	}

	/**
	 * Saisit l'objet visé par ce pointeur : il est accroché à la main (manette) ou à la caméra.
	 * `attach` conserve sa position dans le monde au moment de la saisie.
	 * @private
	 */
	_grab( pointerId, holder, source, hit, rayMatrix ) {

		if ( ! hit || this._held.has( pointerId ) || this.isHeld( hit.object ) ) return;

		const object = hit.object;
		const options = this._selectables.get( object );
		if ( ! options?.grabbable || ( options.canGrab && ! options.canGrab() ) ) return;

		this._held.set( pointerId, {
			object, holder, source, parent: object.parent,
			position: object.position.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone(),
			matrix: object.matrixAutoUpdate ? null : object.matrix.clone()
		} );
		if ( rayMatrix ) holder.matrix.fromArray( rayMatrix );
		holder.attach( object );
		this._vibrate( pointerId, 0.8, 70 );

		if ( options.onGrab ) options.onGrab( { object, source } );
		return true;

	}

	/**
	 * Lâche l'objet tenu : il revient dans sa scène d'origine, à l'endroit où on l'a lâché.
	 * @private
	 */
	_release( pointerId, rayMatrix ) {

		const held = this._held.get( pointerId );
		if ( ! held ) return;
		this._held.delete( pointerId );

		const { object, parent, holder, source } = held;
		if ( rayMatrix ) {

			holder.matrix.fromArray( rayMatrix );
			holder.updateWorldMatrix( true, true );

		}
		if ( parent ) parent.attach( object );
		else {

			object.updateWorldMatrix( true, false );
			object.matrix.copy( object.matrixWorld ).decompose( object.position, object.quaternion, object.scale );
			object.removeFromParent();

		}
		this._vibrate( pointerId, 0.3, 30 );

		const options = this._selectables.get( object );
		options?.onRelease?.( { object, position: object.getWorldPosition( new THREE.Vector3() ), source } );
		return true;

	}

	/** Restaure la pose d'avant la prise. Seul onRelease peut valider un dépôt. @private */
	_cancel( pointerId, reason ) {

		const held = this._held.get( pointerId );
		if ( ! held ) return;
		this._held.delete( pointerId );

		const { object, parent, position, quaternion, scale, matrix, source } = held;
		if ( parent ) parent.add( object );
		else object.removeFromParent();
		object.position.copy( position );
		object.quaternion.copy( quaternion );
		object.scale.copy( scale );
		if ( matrix ) object.matrix.copy( matrix );
		object.updateWorldMatrix( true, true );
		this._selectables.get( object )?.onCancel?.( { object, source, reason } );
		if ( source === 'hand' ) this.xr.recordHandInteraction( { handedness: pointerId.slice( 'hand-'.length ) }, 'cancel', reason );

	}

	/** Annule la prise et le survol de ce pointeur. @private */
	_invalidatePointer( pointerId, reason ) {

		const object = this._hits.get( pointerId )?.object;
		this._pendingSelections.delete( pointerId );
		this._hits.delete( pointerId );
		this._previousHit.delete( pointerId );
		if ( object && ! [ ...this._hits.values() ].some( ( hit ) => hit.object === object ) && this._hovered.delete( object ) ) {

			this._setHovered( object, false );

		}
		this._cancel( pointerId, reason );

	}

	/**
	 * Objet visé par un pointeur à la dernière mise à jour, ou null.
	 * @param {string} pointerId
	 * @returns {?THREE.Object3D}
	 */
	getPointed( pointerId ) {

		return this._hits.get( pointerId )?.object ?? null;

	}

	/**
	 * Objet tenu par un pointeur ('vr-0', 'vr-1' ou 'desktop'), ou null.
	 * @param {string} pointerId
	 * @returns {?THREE.Object3D}
	 */
	getHeld( pointerId ) {

		const held = this._held.get( pointerId );
		return held ? held.object : null;

	}

	/**
	 * Fait vibrer la manette d'un pointeur VR (sans effet en mode bureau).
	 * @private
	 */
	_vibrate( pointerId, intensity, duration ) {

		if ( ! pointerId.startsWith( 'vr-' ) ) return;
		this.xr.pulse( this.xr.controllers[ Number( pointerId.slice( 3 ) ) ], intensity, duration );

	}

	/**
	 * Vrai si l'objet est actuellement tenu.
	 * @param {THREE.Object3D} object
	 * @returns {boolean}
	 */
	isHeld( object ) {

		for ( const held of this._held.values() ) if ( held.object === object ) return true;
		return false;

	}

	/** @private */
	_setHovered( object, hovered ) {

		const options = this._selectables.get( object );
		if ( ! options ) return;

		if ( options.highlight ) setHighlight( object, hovered ? options.highlightColor : null );
		if ( options.onHover ) options.onHover( { object, hovered } );

	}

}

function setTrackedRay( raycaster, target ) {

	target.updateWorldMatrix( true, false );
	raycaster.setFromXRController( target );

}

function pointerIdFor( controller ) {

	return 'vr-' + controller.userData.index;

}

/**
 * Applique (ou retire si color === null) une couleur émissive de surbrillance.
 * Remarque : un matériau partagé entre plusieurs objets s'allume pour tous.
 * @param {THREE.Object3D} root
 * @param {?number} color
 */
function setHighlight( root, color ) {

	root.traverse( ( child ) => {

		const material = child.material;
		if ( ! material || ! material.emissive ) return;

		if ( color !== null ) {

			if ( child.userData.baseEmissive === undefined ) child.userData.baseEmissive = material.emissive.getHex();
			material.emissive.setHex( color );

		} else if ( child.userData.baseEmissive !== undefined ) {

			material.emissive.setHex( child.userData.baseEmissive );
			delete child.userData.baseEmissive;

		}

	} );

}

/** Vrai si l'objet et tous ses parents sont visibles. */
function isVisible( object ) {

	while ( object ) {

		if ( ! object.visible ) return false;
		object = object.parent;

	}

	return true;

}
