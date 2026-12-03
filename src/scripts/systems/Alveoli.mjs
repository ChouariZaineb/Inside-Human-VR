/**
 * Alveoli.mjs — Grappes d'alvéoles et réseau capillaire, à l'extrémité des bronchioles.
 *
 * Schéma à l'échelle microscopique (aucun modèle libre n'existe pour ces structures) :
 *   - chaque grappe compte 12 à 20 alvéoles : sphères translucides, taille et orientation aléatoires,
 *     toutes dans UN InstancedMesh (un seul appel de dessin pour toutes les grappes) ;
 *   - deux capillaires entourent chaque grappe : arcs instanciés avec le shader de flux sanguin
 *     (bloodFlow.mjs) qui passe du bleu (sang qui arrive, pauvre en O₂) au rouge (sang qui repart).
 * Les dimensions sont exagérées pour être visibles (une vraie alvéole mesure environ 0,2 mm).
 *
 *   const alveoli = createAlveoli( tips, { bounds } );   // tips : [{ position, direction }]
 *   root.add( alveoli.group );   alveoli.dispose() à la fin.
 */
import * as THREE from 'three/webgpu';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { float, mix, normalView, positionViewDirection, vec3 } from 'three/tsl';
import { vesselMaterial, makeProfile } from '../shaders/bloodFlow.mjs';
import { breathDeform } from '../shaders/lungTissue.mjs';

/** Taille d'une grappe et d'une alvéole (m, repère du poumon). */
const CLUSTER_RADIUS = 0.0042;
const ALVEOLUS_RADIUS = [ 0.0013, 0.0021 ];

/**
 * @param {{ position: THREE.Vector3, direction: THREE.Vector3 }[]} tips - Extrémités des bronchioles.
 * @param {Object} options
 * @param {{ minY: number, maxY: number }} options.bounds - Hauteur du poumon (respiration commune).
 * @param {number} [options.perCluster=[12, 20]]
 * @param {number} [options.seed=7]
 */
export function createAlveoli( tips, { bounds, perCluster = [ 12, 20 ], seed = 7 } ) {

	let state = seed;
	const random = () => {

		state = ( state * 16807 ) % 2147483647;
		return state / 2147483647;

	};

	const group = new THREE.Group();
	group.name = 'alveoles';

	// --- Alvéoles : sphères translucides, plus claires sur les bords (Fresnel), qui respirent.
	const counts = tips.map( () => perCluster[ 0 ] + Math.floor( random() * ( perCluster[ 1 ] - perCluster[ 0 ] + 1 ) ) );
	const total = counts.reduce( ( a, b ) => a + b, 0 );
	const sacMaterial = new MeshStandardNodeMaterial( { transparent: true, depthWrite: false, roughness: 0.5 } );
	const rim = float( 1 ).sub( normalView.dot( positionViewDirection ).abs() ).pow( 1.6 );
	sacMaterial.colorNode = vec3( 0.98, 0.62, 0.68 );
	sacMaterial.opacityNode = mix( float( 0.22 ), float( 0.8 ), rim );
	sacMaterial.emissiveNode = vec3( 0.35, 0.08, 0.12 ).mul( rim );
	// Icosaèdre subdivisé à sommets partagés : ombrage lisse pour 80 triangles seulement.
	const sphere = mergeVertices( new THREE.IcosahedronGeometry( 1, 1 ).deleteAttribute( 'uv' ).deleteAttribute( 'normal' ) );
	sphere.computeVertexNormals();
	const sacs = new THREE.InstancedMesh( sphere, sacMaterial, total );
	sacs.name = 'alveoles-sacs';
	sacs.frustumCulled = false;

	// --- Capillaires : arcs autour de chaque grappe, sang bleu → rouge.
	// Arc de cercle de rayon 1 (presque fermé) : le sang entre d'un côté et ressort de l'autre.
	const ring = new THREE.EllipseCurve( 0, 0, 1, 1, 0.15 * Math.PI, 1.85 * Math.PI ).getPoints( 12 ).map( ( p ) => new THREE.Vector3( p.x, p.y, 0 ) );
	const arc = new THREE.TubeGeometry( new THREE.CatmullRomCurve3( ring ), 14, 0.045, 4, false );
	const capillaryMaterial = vesselMaterial( { speed: 0.6, repeat: 6, outside: true, profile: makeProfile( [ [ 0, 0 ], [ 0.35, 0 ], [ 0.7, 1 ], [ 1, 1 ] ] ) } );
	const capillaries = new THREE.InstancedMesh( arc, capillaryMaterial, tips.length * 2 );
	capillaries.name = 'capillaires-pulmonaires';
	capillaries.frustumCulled = false;

	const matrix = new THREE.Matrix4();
	const quaternion = new THREE.Quaternion();
	const scale = new THREE.Vector3();
	const offset = new THREE.Vector3();
	const axis = new THREE.Vector3();
	const turn = new THREE.Quaternion();
	let index = 0;
	tips.forEach( ( tip, t ) => {

		const center = tip.position.clone().addScaledVector( tip.direction, CLUSTER_RADIUS * 0.8 );
		for ( let i = 0; i < counts[ t ]; i ++ ) {

			// Répartition sur une boule, plus dense vers l'avant de la bronchiole.
			offset.set( random() - 0.5, random() - 0.5, random() - 0.5 ).normalize().multiplyScalar( CLUSTER_RADIUS * ( 0.35 + 0.65 * Math.cbrt( random() ) ) );
			offset.addScaledVector( tip.direction, CLUSTER_RADIUS * 0.3 );
			const r = ALVEOLUS_RADIUS[ 0 ] + random() * ( ALVEOLUS_RADIUS[ 1 ] - ALVEOLUS_RADIUS[ 0 ] );
			quaternion.setFromAxisAngle( axis.set( random(), random(), random() ).normalize(), random() * Math.PI );
			scale.set( r, r * ( 0.85 + random() * 0.3 ), r );
			matrix.compose( offset.add( center ), quaternion, scale );
			sacs.setMatrixAt( index ++, matrix );

		}
		for ( let k = 0; k < 2; k ++ ) {

			quaternion.setFromUnitVectors( axis.set( 0, 0, 1 ), tip.direction ).multiply( turn.setFromAxisAngle( axis.set( 1, 0, 0 ), Math.PI / 2 + k * 1.2 + random() * 0.5 ) );
			scale.setScalar( CLUSTER_RADIUS * ( 0.95 + 0.15 * k ) );
			matrix.compose( center, quaternion, scale );
			capillaries.setMatrixAt( t * 2 + k, matrix );

		}

	} );
	sacs.instanceMatrix.needsUpdate = true;
	capillaries.instanceMatrix.needsUpdate = true;

	// Même respiration que le tissu : les grappes suivent la déformation du poumon.
	sacMaterial.positionNode = breathDeform( bounds );
	capillaryMaterial.positionNode = breathDeform( bounds );

	group.add( sacs, capillaries );

	return {
		group, sacs, capillaries,
		/** Nombre de triangles dessinés (budget du niveau 3). */
		get triangles() {

			return ( sacs.geometry.index ? sacs.geometry.index.count : sacs.geometry.attributes.position.count ) / 3 * sacs.count
				+ ( arc.index ? arc.index.count : arc.attributes.position.count ) / 3 * capillaries.count;

		},
		dispose() {

			sacs.geometry.dispose(); sacMaterial.dispose(); sacs.dispose?.();
			arc.dispose(); capillaryMaterial.dispose(); capillaries.dispose?.();
			group.removeFromParent();

		}
	};

}
