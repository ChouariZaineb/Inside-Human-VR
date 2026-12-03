/**
 * LungInterior.mjs — Intérieur des poumons réels (lungs.glb), avec niveaux de détail (LOD).
 *
 *   niveau 1 (loin)  : rien de plus que le modèle importé (lobes, trachée, bronches principales) ;
 *   niveau 2 (moyen) : arbre bronchique jusqu'aux bronchioles terminales (9 générations, graine fixe,
 *                      tubes fusionnés en un seul maillage), visible par transparence ou par coupe ;
 *   niveau 3 (près)  : grappes d'alvéoles et capillaires au bout des bronchioles (Alveoli.mjs).
 * L'intérieur n'est construit qu'au premier besoin (niveau 2), puis réutilisé.
 *
 * L'arbre est un SCHÉMA généré par code (aucun modèle libre de ces structures) : il pousse
 * à l'intérieur du volume mesuré sur le vrai maillage des poumons, depuis la base réelle de la trachée.
 *
 *   const interior = createLungInterior( body.parts.lungs.root );
 *   boucle : interior.update( camera );        // choisit le niveau selon la distance
 *   interior.setLod( 3 ) / setLod( null );     // forcer un niveau / revenir à l'automatique
 *   interior.setCut( true )                    // coupe : on retire l'avant des poumons
 */
import * as THREE from 'three/webgpu';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { vec3, float, mix, normalView, positionViewDirection } from 'three/tsl';
import { breathDeform, lungCut } from '../shaders/lungTissue.mjs';
import { createAlveoli } from './Alveoli.mjs';

/** Générations de l'arbre (bronche lobaire = 1 … bronchiole terminale = GENERATIONS). */
const GENERATIONS = 9;
/** Nombre maximal de grappes d'alvéoles (budget du niveau 3 : < 400 000 triangles). */
const MAX_CLUSTERS = 260;
/** Distances (en hauteurs de poumon) des changements de niveau, avec une petite hystérésis. */
const LOD_NEAR = 0.9;
const LOD_MID = 2.6;
const HYSTERESIS = 0.15;
/** Opacité du tissu quand on regarde l'intérieur (niveaux 2 et 3). */
const TISSUE_SEE_THROUGH = 0.32;

const _world = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _camera = new THREE.Vector3();

/**
 * @param {THREE.Object3D} lungsRoot - Racine de la partie « lungs » de RealBody (géométries cuites, y vers le haut).
 * @param {{ seed?: number, maxClusters?: number, generations?: number }} [options]
 */
export function createLungInterior( lungsRoot, { seed = 5, maxClusters = MAX_CLUSTERS, generations = GENERATIONS } = {} ) {

	const tissue = [];
	let trachea = null;
	lungsRoot.traverse( ( object ) => {

		if ( ! object.isMesh ) return;
		if ( object.userData.tissue ) tissue.push( object ); else trachea ??= object;

	} );
	if ( ! tissue.length ) throw new Error( 'LungInterior : maillage des poumons introuvable (option tissue de PARTS).' );

	const group = new THREE.Group();
	group.name = 'interieur-poumons';
	group.visible = false;
	lungsRoot.add( group );

	const volume = measureLungs( tissue );
	let built = null;
	let lod = 1;
	let forced = null;
	let cut = false;

	function build() {

		// Repères mesurés sur part01 de lungs.glb après normalisation par RealBody.
		// Le fichier contient déjà les deux bronches principales.
		const importedAirway = trachea?.name.includes( 'part01' ) ? {
			carina: new THREE.Vector3( 0, - 0.017, 0.012 ),
			hila: {
				[ - 1 ]: new THREE.Vector3( - 0.061, - 0.027, 0.012 ),
				[ 1 ]: new THREE.Vector3( 0.058, - 0.026, 0.012 ),
			},
		} : null;
		const start = importedAirway?.carina ?? ( trachea ? tracheaBase( trachea ) : new THREE.Vector3( 0, volume.maxY - 0.08, volume.centerZ ) );
		const { geometry, tips, junctions, paths } = growTree( start, volume, seed, generations, importedAirway?.hila );
		const treeMaterial = new MeshStandardNodeMaterial( { roughness: 0.55 } );
		const rim = float( 1 ).sub( normalView.dot( positionViewDirection ).abs() ).pow( 2 );
		treeMaterial.colorNode = mix( vec3( 0.93, 0.78, 0.74 ), vec3( 1, 0.95, 0.92 ), rim );
		treeMaterial.positionNode = breathDeform( volume );
		const tree = new THREE.Mesh( geometry, treeMaterial );
		tree.name = 'arbre-bronchique';
		tree.frustumCulled = false;
		// Articulations arrondies aux divisions (une sphère instanciée par jonction, même matière).
		const joints = new THREE.InstancedMesh( new THREE.IcosahedronGeometry( 1, 1 ), treeMaterial, junctions.length );
		joints.name = 'arbre-bronchique-jonctions';
		joints.frustumCulled = false;
		const matrix = new THREE.Matrix4();
		junctions.forEach( ( { position, radius }, i ) => joints.setMatrixAt( i, matrix.makeScale( radius, radius, radius ).setPosition( position ) ) );
		tree.add( joints );

		// Grappes réparties régulièrement parmi les bronchioles terminales.
		const step = Math.max( 1, tips.length / maxClusters );
		const chosen = paths.slice( 0, maxClusters ).map( ( path ) => path.tip );
		for ( let i = 0; i < tips.length && chosen.length < maxClusters; i += step ) {
			const tip = tips[ Math.floor( i ) ];
			if ( ! chosen.includes( tip ) ) chosen.push( tip );
		}
		const alveoli = createAlveoli( chosen, { bounds: volume } );

		group.add( tree, alveoli.group );
		// Grappe la plus en avant du poumon gauche : point de vue des gros plans (page de test, visite).
		const front = chosen.reduce( ( best, tip ) => ( tip.position.x > 0 && tip.position.z > ( best?.position.z ?? - Infinity ) ? tip : best ), null ) ?? chosen[ 0 ];
		trachea?.geometry.computeBoundingBox();
		const inlet = trachea?.geometry.boundingBox.getCenter( new THREE.Vector3() ) ?? start.clone();
		inlet.y = trachea?.geometry.boundingBox.max.y ?? volume.maxY;
		const entry = importedAirway ? [ inlet, new THREE.Vector3( - 0.001, 0.07, 0.015 ) ] : [ inlet ];
		const airflow = paths.map( ( { points } ) => new THREE.CatmullRomCurve3( [ ...entry, ...points ] ) );
		built = { tree, alveoli, treeMaterial, tips: tips.length, triangles: geometry.index.count / 3, front, airflow };

	}

	function apply() {

		const level = forced ?? lod;
		if ( level >= 2 && ! built ) build();
		group.visible = level >= 2;
		if ( built ) built.alveoli.group.visible = level >= 3;
		for ( const mesh of tissue ) {

			const material = mesh.material;
			material.userData.interiorOpacity = level >= 2 && ! cut ? TISSUE_SEE_THROUGH : 1;
			material.opacity = ( material.userData.baseOpacity ?? 1 ) * material.userData.interiorOpacity;

		}
		lungCut.value = cut ? volume.centerZ : 10;

	}

	return {
		group,
		volume,
		get lod() { return forced ?? lod; },
		get airflow() { return built?.airflow ?? []; },
		/** Statistiques (pour la documentation et les tests de performance). */
		get stats() {

			return built ? { bronchioles: built.tips, treeTriangles: built.triangles, alveoliTriangles: built.alveoli.triangles } : null;

		},
		/**
		 * Une grappe d'alvéoles bien visible (repère du poumon), pour placer une caméra de gros plan.
		 * @returns {?{ position: THREE.Vector3, direction: THREE.Vector3 }}
		 */
		get frontCluster() {

			if ( ! built ) build();
			return built.front;

		},
		/** Force un niveau (1, 2 ou 3), ou null pour revenir au choix automatique par distance. */
		setLod( level ) { forced = level; apply(); },
		/** Coupe : la moitié avant des poumons est retirée pour voir l'intérieur. */
		setCut( on ) { cut = on; apply(); },
		/** À appeler à chaque image (aucune allocation). */
		update( camera ) {

			if ( forced !== null ) return;
			lungsRoot.matrixWorld.decompose( _world, _quaternion, _scale );
			const height = ( volume.maxY - volume.minY ) * _scale.y;
			const distance = camera.getWorldPosition( _camera ).distanceTo( _world ) / height;
			let next = lod;
			if ( distance < LOD_NEAR - HYSTERESIS ) next = 3;
			else if ( distance > LOD_NEAR + HYSTERESIS && distance < LOD_MID - HYSTERESIS ) next = 2;
			else if ( distance > LOD_MID + HYSTERESIS ) next = 1;
			if ( next !== lod ) { lod = next; apply(); }

		},
		dispose() {

			if ( built ) {

				built.tree.geometry.dispose();
				built.tree.children[ 0 ]?.geometry.dispose();
				built.tree.children[ 0 ]?.dispose();
				built.treeMaterial.dispose();
				built.alveoli.dispose();

			}
			lungCut.value = 10;
			group.removeFromParent();

		}
	};

}

/** Volume des deux poumons (repère du poumon), mesuré sur le vrai maillage : une boîte par côté. */
function measureLungs( meshes ) {

	const sides = { [ - 1 ]: new THREE.Box3(), [ 1 ]: new THREE.Box3() };
	const all = new THREE.Box3();
	const point = new THREE.Vector3();
	for ( const mesh of meshes ) {

		const position = mesh.geometry.attributes.position;
		for ( let i = 0; i < position.count; i ++ ) {

			point.fromBufferAttribute( position, i );
			sides[ point.x < 0 ? - 1 : 1 ].expandByPoint( point );
			all.expandByPoint( point );

		}

	}
	return { sides, minY: all.min.y, maxY: all.max.y, centerZ: ( all.min.z + all.max.z ) / 2 };

}

/** Base de la trachée : point le plus bas du maillage de la trachée (moyenne des sommets du bas). */
function tracheaBase( mesh ) {

	const position = mesh.geometry.attributes.position;
	let minY = Infinity;
	for ( let i = 0; i < position.count; i ++ ) minY = Math.min( minY, position.getY( i ) );
	const sum = new THREE.Vector3();
	let count = 0;
	for ( let i = 0; i < position.count; i ++ ) {

		if ( position.getY( i ) > minY + 0.012 || Math.abs( position.getX( i ) ) > 0.02 ) continue;
		sum.x += position.getX( i ); sum.y += position.getY( i ); sum.z += position.getZ( i );
		count ++;

	}
	return count ? sum.divideScalar( count ) : new THREE.Vector3( 0, minY, 0 );

}

/** Vrai si le point est dans le poumon de ce côté (ellipsoïde rétréci vers le sommet). */
function inside( point, side, volume ) {

	const box = volume.sides[ side ];
	const h = THREE.MathUtils.clamp( ( point.y - box.min.y ) / ( box.max.y - box.min.y ), 0, 1 );
	const cx = ( box.min.x + box.max.x ) / 2, cy = ( box.min.y + box.max.y ) / 2, cz = ( box.min.z + box.max.z ) / 2;
	const taper = 0.55 + 0.45 * Math.sqrt( 1 - h * 0.85 ); // plus étroit au sommet
	const rx = ( box.max.x - box.min.x ) / 2 * 0.86 * taper;
	const ry = ( box.max.y - box.min.y ) / 2 * 0.9;
	const rz = ( box.max.z - box.min.z ) / 2 * 0.82 * taper;
	const x = ( point.x - cx ) / rx, y = ( point.y - cy ) / ry, z = ( point.z - cz ) / rz;
	return x * x + y * y + z * z < 1;

}

/**
 * Arbre bronchique : deux bronches souches depuis la base de la trachée, des bronches lobaires
 * (3 à droite, 2 à gauche), puis des divisions en deux jusqu'aux bronchioles terminales.
 * @returns {{ geometry: THREE.BufferGeometry, tips: { position: THREE.Vector3, direction: THREE.Vector3 }[] }}
 */
function growTree( carina, volume, seed, generations, importedHila ) {

	let state = seed;
	const random = () => {

		state = ( state * 16807 ) % 2147483647;
		return state / 2147483647;

	};
	const parts = [];
	const tips = [];
	const paths = [];
	const junctions = [];
	const tube = ( from, to, radius ) => {

		const middle = from.clone().lerp( to, 0.5 ).add( new THREE.Vector3( random() - 0.5, random() - 0.5, random() - 0.5 ).multiplyScalar( from.distanceTo( to ) * 0.12 ) );
		const geometry = new THREE.TubeGeometry( new THREE.QuadraticBezierCurve3( from, middle, to ), 3, Math.max( radius, 0.0005 ), 5, false );
		parts.push( geometry.index ? geometry : geometry.toNonIndexed() );

	};
	const centerOf = ( side ) => volume.sides[ side ].getCenter( new THREE.Vector3() );
	const perpendicular = ( direction ) => new THREE.Vector3( random() - 0.5, random() - 0.5, random() - 0.5 ).cross( direction ).normalize();

	const grow = ( from, direction, length, radius, generation, side, path ) => {

		// Une branche qui sortirait du poumon est raccourcie, puis ramenée vers le centre du lobe.
		let to = from.clone().addScaledVector( direction, length );
		for ( let attempt = 0; attempt < 4 && ! inside( to, side, volume ); attempt ++ ) {

			direction.lerp( centerOf( side ).sub( from ).normalize(), 0.45 ).normalize();
			to = from.clone().addScaledVector( direction, length * ( attempt < 2 ? 0.8 : 0.5 ) );

		}
		if ( ! inside( to, side, volume ) ) {

			if ( generation > 3 ) {
				const tip = { position: from.clone(), direction: direction.clone() };
				tips.push( tip );
				if ( path ) paths.push( { points: path, tip } );
			}
			return;

		}
		tube( from, to, radius );
		const nextPath = path && [ ...path, to ];
		junctions.push( { position: to.clone(), radius: Math.max( radius, 0.0005 ) * 1.08 } );
		if ( generation >= generations ) {

			const tip = { position: to, direction: direction.clone() };
			tips.push( tip );
			if ( nextPath ) paths.push( { points: nextPath, tip } );
			return;

		}
		const axis = perpendicular( direction );
		for ( const sign of [ - 1, 1 ] ) {

			const angle = sign * ( 0.42 + random() * 0.3 );
			const child = direction.clone().applyAxisAngle( axis, angle );
			child.y -= 0.12; // légère tendance vers le bas (la plus grande partie du poumon est en bas)
			child.normalize();
			grow( to, child, length * ( 0.72 + random() * 0.08 ), radius * 0.74, generation + 1, side, sign === - 1 ? nextPath : null );

		}

	};

	for ( const side of [ - 1, 1 ] ) {

		const box = volume.sides[ side ];
		const hilum = importedHila?.[ side ] ?? new THREE.Vector3( ( box.min.x + box.max.x ) / 2 * 0.55, carina.y - 0.025, ( box.min.z + box.max.z ) / 2 );
		if ( ! importedHila ) tube( carina, hilum, 0.0065 );
		const lobes = side < 0 ? [ 0.75, 0, - 0.85 ] : [ 0.55, - 0.7 ];        // droite : 3 lobes, gauche : 2
		for ( const tilt of lobes ) {

			const direction = new THREE.Vector3( side * 0.8, tilt, ( random() - 0.5 ) * 0.5 ).normalize();
			grow( hilum, direction, 0.032, 0.0048, 1, side, [ carina, hilum ] );

		}

	}

	const geometry = mergeGeometries( parts, false );
	parts.forEach( ( part ) => part.dispose() );
	return { geometry, tips, junctions, paths };

}
