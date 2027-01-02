/**
 * organMaterials.mjs — Rendu réaliste des organes, commun aux trois missions (cœur, poumons, cerveau).
 *
 * Les modèles importés (.glb) gardent leur géométrie et leurs textures ; on remplace seulement leur
 * matière par une matière physique (MeshPhysicalMaterial, rendue en WebGPU) réglée par type de tissu :
 *   - tissu humide : vernis (clearcoat) qui donne les reflets mouillés des organes vivants ;
 *   - reflet velouté (sheen) des tissus fibreux (plèvre, méninges, myocarde) ;
 *   - rugosité propre à chaque tissu, os mats.
 * Ces reflets n'existent que si la scène a un éclairage d'environnement : installAnatomyLighting()
 * le crée une fois (RoomEnvironment filtré par PMREMGenerator) et règle le mappage tonal.
 */
import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/** Réglages par tissu. tint : teinte multipliée avec la texture (1 = inchangée). */
export const TISSUES = Object.freeze( {
	heart: { roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.28, sheen: 0.35, sheenColor: 0xff9a8a, sheenRoughness: 0.5 },
	vessel: { roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.22, sheen: 0.2, sheenColor: 0xffffff, sheenRoughness: 0.4 },
	airway: { roughness: 0.5, clearcoat: 0.4, clearcoatRoughness: 0.3, sheen: 0.3, sheenColor: 0xffd0c8, sheenRoughness: 0.6 },
	brain: { roughness: 0.48, clearcoat: 0.45, clearcoatRoughness: 0.32, sheen: 0.45, sheenColor: 0xffd6d0, sheenRoughness: 0.55, tint: 0xfff0ec },
	bone: { roughness: 0.72, clearcoat: 0.05, clearcoatRoughness: 0.6, sheen: 0, sheenColor: 0xffffff, sheenRoughness: 1 }
} );

/**
 * Convertit la matière d'un maillage importé en matière physique réglée pour un tissu.
 * Les maillages déjà traités (poumons : lungTissue.mjs) sont seulement ajustés.
 * @param {THREE.Object3D} root
 * @param {keyof TISSUES} kind
 */
export function upgradeOrgan( root, kind ) {

	const look = TISSUES[ kind ];
	if ( ! look ) return;
	root.traverse( ( mesh ) => {

		if ( ! mesh.isMesh ) return;
		mesh.material = Array.isArray( mesh.material ) ? mesh.material.map( ( m ) => toPhysical( m, look ) ) : toPhysical( mesh.material, look );

	} );

}

function toPhysical( source, look ) {

	let material = source;
	if ( ! source.isMeshPhysicalMaterial && ! source.isNodeMaterial ) {

		material = new THREE.MeshPhysicalMaterial();
		// Copie des propriétés communes (textures, couleur, transparence…) depuis la matière standard.
		THREE.MeshStandardMaterial.prototype.copy.call( material, source );
		material.userData = { ...source.userData };
		source.dispose();

	}
	material.metalness = 0;
	material.roughness = look.roughness;
	if ( 'clearcoat' in material ) {

		material.clearcoat = look.clearcoat;
		material.clearcoatRoughness = look.clearcoatRoughness;
		material.sheen = look.sheen;
		material.sheenColor?.setHex( look.sheenColor );
		material.sheenRoughness = look.sheenRoughness;

	}
	if ( look.tint ) material.color.multiply( new THREE.Color( look.tint ) );
	material.needsUpdate = true;
	return material;

}

let installed = null;

/**
 * Éclairage d'environnement (reflets réalistes) et mappage tonal, une seule fois pour toute l'application.
 * Les panneaux d'interface (UIPanel) ne sont pas concernés : leurs matières ignorent le mappage tonal.
 * @param {THREE.WebGPURenderer} renderer - Déjà initialisé (await renderer.init()).
 * @param {THREE.Scene} scene
 * @param {{ intensity?: number }} [options]
 */
export function installAnatomyLighting( renderer, scene, { intensity = 0.55 } = {} ) {

	if ( installed ) return installed;
	const pmrem = new THREE.PMREMGenerator( renderer );
	const room = new RoomEnvironment();
	const target = pmrem.fromScene( room, 0.04 );
	room.traverse( ( object ) => { object.geometry?.dispose(); object.material?.dispose?.(); } );
	pmrem.dispose();
	scene.environment = target.texture;
	scene.environmentIntensity = intensity;
	renderer.toneMapping = THREE.NeutralToneMapping;
	renderer.toneMappingExposure = 1.05;
	installed = target;
	return target;

}
