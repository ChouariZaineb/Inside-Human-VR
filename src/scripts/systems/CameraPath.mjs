/**
 * CameraPath.mjs — Trajectoires de caméra « virtuelles » pour les visites guidées.
 *
 * La caméra réelle n'est jamais déplacée : on calcule où serait une caméra virtuelle
 * (position + point visé), puis on place la SCÈNE de la visite pour que ce point de vue
 * tombe exactement sur les yeux de l'utilisateur. Le même code sert donc :
 *   - en mode bureau : trajectoire continue et douce ;
 *   - en VR : la tête reste libre, et la trajectoire est jouée en « coupes » avec un fondu
 *     court (jamais de déplacement continu, pour éviter le mal des transports).
 *
 * Exemple :
 *   const path = new CameraPath( {
 *     eyes: [ [ 0, 1.1, 3.2 ], [ 0.4, 1.35, 1.2 ] ],
 *     targets: [ [ 0, 1, 0 ], [ 0, 1.32, 0 ] ]
 *   } );
 *   path.sample( 0.5, eye, target );          // point de vue à mi-parcours (0..1)
 *   placeStage( stage, anchor, eye, target );  // la scène se place autour de l'utilisateur
 */
import * as THREE from 'three/webgpu';

/** Départ et arrivée en douceur (0..1 → 0..1). */
export const easeInOut = ( t ) => t * t * ( 3 - 2 * t );

const UP = new THREE.Vector3( 0, 1, 0 );
const _view = new THREE.Matrix4();
const _scale = new THREE.Matrix4();

export class CameraPath {

	/**
	 * @param {Object} options
	 * @param {number[][]} options.eyes - Positions successives de la caméra virtuelle (au moins 1).
	 * @param {number[][]} options.targets - Points visés (autant que de positions, ou un seul).
	 */
	constructor( { eyes, targets } ) {

		this.eyes = eyes.map( ( p ) => new THREE.Vector3( ...p ) );
		this.targets = targets.map( ( p ) => new THREE.Vector3( ...p ) );
		this._eyeCurve = this.eyes.length > 1 ? new THREE.CatmullRomCurve3( this.eyes, false, 'centripetal' ) : null;
		this._targetCurve = this.targets.length > 1 ? new THREE.CatmullRomCurve3( this.targets, false, 'centripetal' ) : null;

	}

	/**
	 * Point de vue continu à l'instant t (0..1), avec départ et arrivée en douceur.
	 * @param {number} t
	 * @param {THREE.Vector3} eye - Reçoit la position.
	 * @param {THREE.Vector3} target - Reçoit le point visé.
	 */
	sample( t, eye, target ) {

		const k = easeInOut( THREE.MathUtils.clamp( t, 0, 1 ) );
		if ( this._eyeCurve ) this._eyeCurve.getPoint( k, eye ); else eye.copy( this.eyes[ 0 ] );
		if ( this._targetCurve ) this._targetCurve.getPoint( k, target ); else target.copy( this.targets[ 0 ] );

	}

	/**
	 * Point de vue « en coupes » : on reste sur une position clé, puis on saute à la suivante.
	 * @param {number} t - 0..1
	 * @returns {number} Index de la position clé affichée (permet de détecter une coupe).
	 */
	sampleCut( t, eye, target ) {

		const count = this.eyes.length;
		const index = Math.min( count - 1, Math.floor( THREE.MathUtils.clamp( t, 0, 0.999 ) * count ) );
		eye.copy( this.eyes[ index ] );
		target.copy( this.targets[ Math.min( index, this.targets.length - 1 ) ] );
		return index;

	}

}

/**
 * Place la scène de la visite pour que la caméra virtuelle (eye → target) coïncide avec
 * le point de vue de l'utilisateur (anchor : repère au niveau des yeux, regard vers -Z).
 * Aucune allocation : appelable à chaque image.
 * @param {THREE.Object3D} stage - Groupe de la visite (matrixAutoUpdate = false).
 * @param {THREE.Matrix4} anchor - Repère monde des yeux de l'utilisateur.
 * @param {THREE.Vector3} eye
 * @param {THREE.Vector3} target
 * @param {number} [scale=1] - Agrandissement de la scène (une unité de la visite = scale mètres).
 */
export function placeStage( stage, anchor, eye, target, scale = 1 ) {

	// Repère de la caméra virtuelle, puis son inverse : la caméra virtuelle devient l'origine.
	_view.lookAt( eye, target, UP ).setPosition( eye ).invert();
	_scale.makeScale( scale, scale, scale );
	stage.matrix.copy( anchor ).multiply( _scale ).multiply( _view );
	stage.matrixWorldNeedsUpdate = true;

}
