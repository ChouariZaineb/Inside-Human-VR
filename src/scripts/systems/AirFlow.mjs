/**
 * AirFlow.mjs — Particules d'air qui suivent des trajets (nez → trachée → bronches…).
 *
 * Un seul InstancedMesh (un appel de dessin) ; chaque particule est attribuée à un trajet
 * et avance le long de sa courbe, avec un léger décalage pour former un flux. Aucune
 * allocation dans update().
 *
 *   const air = new AirFlow( [ courbe1, courbe2 ], { count: 240 } );
 *   stage.add( air.mesh );
 *   boucle : air.update( dt );   air.dispose() à la fin.
 */
import * as THREE from 'three/webgpu';

const _position = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _scale = new THREE.Vector3();
const _rotation = new THREE.Quaternion();

export class AirFlow {

	/**
	 * @param {THREE.Curve<THREE.Vector3>[]} curves - Trajets (parcourus de 0 à 1).
	 * @param {Object} [options]
	 * @param {number} [options.count=200] - Nombre de particules (budget de la visite : 3 000 au total).
	 * @param {number} [options.size=0.006] - Rayon d'une particule (unités de la scène).
	 * @param {number} [options.speed=0.12] - Vitesse (fraction du trajet par seconde).
	 * @param {number} [options.spread=0.004] - Écart latéral autour de la courbe.
	 * @param {number} [options.color=0xbfe8ff] - Couleur de l'air.
	 * @param {number} [options.seed=3] - Placement reproductible (captures identiques).
	 */
	constructor( curves, { count = 200, size = 0.006, speed = 0.12, spread = 0.004, color = 0xbfe8ff, seed = 3 } = {} ) {

		this.curves = curves;
		this.count = count;
		this.speed = speed;
		this.size = size;
		/** Intensité 0..1 : 0 = flux arrêté et invisible (montée et descente douces). */
		this.strength = 1;
		this.direction = 1;

		let state = seed;
		const random = () => {

			state = ( state * 16807 ) % 2147483647;
			return state / 2147483647;

		};

		this._curve = new Uint16Array( count );
		this._phase = new Float32Array( count );
		this._offset = new Float32Array( count * 3 );
		for ( let i = 0; i < count; i ++ ) {

			this._curve[ i ] = i % curves.length;
			this._phase[ i ] = random();
			this._offset[ i * 3 ] = ( random() - 0.5 ) * 2 * spread;
			this._offset[ i * 3 + 1 ] = ( random() - 0.5 ) * 2 * spread;
			this._offset[ i * 3 + 2 ] = ( random() - 0.5 ) * 2 * spread;

		}

		this.mesh = new THREE.InstancedMesh(
			new THREE.SphereGeometry( 1, 8, 6 ),
			new THREE.MeshBasicMaterial( { color, transparent: true, opacity: 0.85, depthWrite: false, fog: false } ),
			count
		);
		this.mesh.name = 'flux-air';
		this.mesh.frustumCulled = false;
		this.update( 0 );

	}

	update( delta ) {

		for ( let i = 0; i < this.count; i ++ ) {

			const step = this._phase[ i ] + delta * this.speed * this.strength * this.direction;
			const phase = step - Math.floor( step );
			this._phase[ i ] = phase;
			this.curves[ this._curve[ i ] ].getPointAt( phase, _position );
			_position.x += this._offset[ i * 3 ];
			_position.y += this._offset[ i * 3 + 1 ];
			_position.z += this._offset[ i * 3 + 2 ];
			// Apparition et disparition aux extrémités du trajet.
			const edge = Math.min( phase, 1 - phase ) * 8;
			_scale.setScalar( this.size * Math.min( 1, edge ) * this.strength );
			_matrix.compose( _position, _rotation, _scale );
			this.mesh.setMatrixAt( i, _matrix );

		}

		this.mesh.instanceMatrix.needsUpdate = true;

	}

	dispose() {

		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
		this.mesh.dispose?.();
		this.mesh.removeFromParent();

	}

}
