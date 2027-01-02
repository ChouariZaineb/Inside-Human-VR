// lungTissue.mjs – matière TSL appliquée au VRAI maillage des poumons (lungs.glb).
//
// On garde la géométrie et les textures du modèle importé, et on ajoute en TSL (compilé en WGSL) :
//   - le tissu : petits lobules polygonaux (bruit de Worley) qui assombrissent légèrement leurs bords ;
//   - une légère translucidité de type Fresnel (bords plus transparents), compatible avec les fondus
//     (l'opacité du matériau reste multipliée : RealBody.focus et la visite guidée continuent de marcher) ;
//   - la respiration : à l'inspiration, la surface s'écarte le long de ses normales et la base
//     descend (le diaphragme se contracte), au rythme de `breath` (breathing.mjs, breathRate).
//
// Le maillage doit être exprimé dans le repère du poumon (y vers le haut) : RealBody le « cuit » au
// chargement (option `bake` de PARTS).
import { MeshPhysicalNodeMaterial } from 'three/webgpu';
import { float, mix, uniform, normalLocal, normalView, positionLocal, positionViewDirection, smoothstep, texture, vec3, materialColor, materialOpacity, mx_worley_noise_float } from 'three/tsl';
import { breath } from './breathing.mjs';

/** Amplitudes de la respiration (m, à l'échelle du corps de 1,8 m). */
const SWELL = 0.005;   // gonflement le long des normales
const DESCENT = 0.02;  // descente de la base des poumons
const WIDEN = 0.035;   // élargissement latéral relatif (côtes qui s'écartent)

/** Plan de coupe (repère du poumon) : tout ce qui est devant z > lungCut est masqué. Grand = pas de coupe. */
export const lungCut = uniform( 10 );

/**
 * Déformation de respiration commune au tissu et à l'intérieur (bronches, alvéoles) : élargissement
 * et descente de la base. Sans normale : utilisable sur n'importe quel maillage du poumon.
 * @param {{ minY: number, maxY: number }} bounds
 */
export function breathDeform( { minY, maxY }, position = positionLocal ) {

	const down = position.y.sub( maxY ).div( minY - maxY ).clamp( 0, 1 ); // 0 au sommet, 1 à la base
	return position.add( vec3( position.x.mul( breath.mul( WIDEN ) ), breath.mul( - DESCENT ).mul( down ), 0 ) );

}

/**
 * @param {import('three').MeshStandardMaterial} source - Matériau d'origine (textures conservées).
 * @param {{ minY: number, maxY: number }} bounds - Hauteur du poumon dans son repère (bas → haut).
 * @returns {MeshPhysicalNodeMaterial}
 */
export function lungTissueMaterial( source, { minY, maxY } ) {

	const material = new MeshPhysicalNodeMaterial();
	material.name = `${source.name || 'poumon'} (tissu)`;
	for ( const key of [ 'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap' ] ) material[ key ] = source[ key ] ?? null;
	if ( source.normalScale ) material.normalScale.copy( source.normalScale );
	material.color.copy( source.color );
	material.roughness = source.roughness ?? 0.7;
	material.metalness = 0;
	if ( source.emissive ) material.emissive.copy( source.emissive );

	// Tissu : lobules d'environ 1 cm, bords plus sombres.
	const cells = mx_worley_noise_float( positionLocal.mul( 95 ) );
	const lobules = mix( float( 0.78 ), float( 1.04 ), smoothstep( 0.04, 0.3, cells ) );
	const base = source.map ? texture( source.map ).rgb.mul( materialColor ) : materialColor;
	// Rose clair : la texture d'origine est éclaircie vers un rose de tissu sain (poumon aéré).
	material.colorNode = mix( base, vec3( 1.0, 0.78, 0.78 ), 0.26 ).mul( lobules );
	// Plèvre humide : léger vernis et reflet velouté (visibles grâce à l'éclairage d'environnement).
	material.clearcoat = 0.35;
	material.clearcoatRoughness = 0.3;
	material.sheen = 0.55;
	material.sheenColor.setHex( 0xffd4d4 );
	material.sheenRoughness = 0.6;

	// Translucidité Fresnel : bords plus transparents, centre presque opaque.
	const fresnel = float( 1 ).sub( normalView.dot( positionViewDirection ).abs() ).pow( 2.5 );
	const kept = positionLocal.z.lessThan( lungCut ).select( float( 1 ), float( 0 ) );
	material.opacityNode = mix( float( 0.96 ), float( 0.62 ), fresnel ).mul( materialOpacity ).mul( kept );
	material.alphaTest = 0.01; // la partie coupée est éliminée (pas seulement transparente)
	material.transparent = true;
	material.userData.alwaysTransparent = true; // translucidité Fresnel : ne jamais repasser en opaque

	// Respiration : gonflement, élargissement, et la base qui descend plus que le sommet.
	material.positionNode = breathDeform( { minY, maxY } ).add( normalLocal.mul( breath.mul( SWELL ) ) );

	return material;

}
