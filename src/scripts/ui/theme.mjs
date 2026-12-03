/**
 * theme.mjs — Direction artistique unique des scènes du corps (visite guidée, pages de test).
 *
 * Tout ce qui définit l'apparence est ici, et nulle part ailleurs :
 *   PALETTE            couleurs (hexadécimal), reprises aussi par la légende et le CSS
 *   createLighting()   éclairage commun : lumière clé chaude + contour froid + remplissage doux
 *   backdropNode()     fond bleu nuit en dégradé radial, avec un halo derrière le thorax (TSL)
 *   boneMaterial()     os ivoire, désaturés et translucides, bords lumineux (Fresnel)
 *   vesselThemeMaterial()  artères rouge vif / veines bleu-violet, translucides
 *   themeBody(body)    applique le thème à un corps chargé par RealBody (squelette, poumons, cœur, vaisseaux)
 *
 * Hiérarchie visuelle : poumons (point focal, légère émission) > cœur > vaisseaux > squelette.
 */
import * as THREE from 'three/webgpu';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { color, dot, float, materialOpacity, mix, normalView, positionViewDirection, screenUV, smoothstep, texture, vec2, vec3 } from 'three/tsl';

/** Palette de toute la scène (et de la légende). */
export const PALETTE = Object.freeze( {
	night: 0x050b1a,      // fond, bords de l'écran
	nightGlow: 0x18305a,  // halo derrière le thorax
	bone: 0xefe6d2,       // ivoire doux
	lung: 0xff8a80,       // rose corail : point focal
	lungGlow: 0xff5a6e,
	heart: 0xd8434e,
	artery: 0xe8283c,     // couleur des artères sur la carte anatomique
	vein: 0x5b4fd6,       // couleur des veines sur la carte anatomique
	oxygen: 0xff8a80,     // O₂ : rouge clair
	carbon: 0xf0a640,     // CO₂ : ambre (jamais la teinte des veines)
	air: 0xbfe8ff,
	accent: 0x4fc3f7      // interface (même accent que l'accueil du site)
} );

/** Teinte CSS d'une couleur de la palette (légende HTML). */
export const css = ( hex ) => `#${hex.toString( 16 ).padStart( 6, '0' )}`;

/** Rugosité commune : tous les matériaux du corps ont le même « grain » de lumière. */
export const ROUGHNESS = 0.62;

const fresnel = ( power ) => float( 1 ).sub( normalView.dot( positionViewDirection ).abs() ).pow( power );

/**
 * Éclairage commun, à placer dans le groupe de la scène (il suit alors le corps, en VR comme en bureau).
 * @returns {THREE.Group}
 */
export function createLighting() {

	const rig = new THREE.Group();
	rig.name = 'eclairage-theme';
	const sky = new THREE.HemisphereLight( 0xcfe3ff, 0x1a1030, 0.9 );
	const key = new THREE.DirectionalLight( 0xfff1e0, 2.3 );   // clé chaude, devant à droite, en hauteur
	key.position.set( 1.6, 3.2, 2.6 );
	const rim = new THREE.DirectionalLight( 0x7fb4ff, 1.8 );   // contour froid, derrière à gauche
	rim.position.set( - 2.4, 2.2, - 3 );
	const fill = new THREE.DirectionalLight( 0xffd9d0, 0.55 ); // remplissage doux, côté opposé à la clé
	fill.position.set( - 2.2, 0.8, 2.4 );
	for ( const light of [ key, rim, fill ] ) light.target.position.set( 0, 1.2, 0 );
	rig.add( sky, key, key.target, rim, rim.target, fill, fill.target );
	return rig;

}

/** Fond : dégradé radial bleu nuit, halo plus clair un peu au-dessus du centre (le thorax). */
export function backdropNode() {

	const distance = screenUV.sub( vec2( 0.5, 0.42 ) ).length();
	return mix( color( PALETTE.nightGlow ), color( PALETTE.night ), smoothstep( 0.05, 0.75, distance ) );

}

/** Brouillard léger, de la couleur du fond. */
export function createFog() {

	return new THREE.FogExp2( PALETTE.night, 0.018 );

}

/**
 * Os : ivoire désaturé (la texture d'origine ne donne plus que le relief clair/sombre),
 * presque transparents au centre, bords lumineux. Ne masque jamais les organes (pas d'écriture de profondeur).
 * @param {THREE.Material} source
 */
export function boneMaterial( source ) {

	const material = new MeshStandardNodeMaterial( { roughness: ROUGHNESS, transparent: true, depthWrite: false } );
	material.name = 'os (thème)';
	const ivory = color( PALETTE.bone );
	const shade = source.map ? mix( float( 0.82 ), float( 1.06 ), dot( texture( source.map ).rgb, vec3( 0.299, 0.587, 0.114 ) ) ) : float( 1 );
	material.colorNode = ivory.mul( shade );
	const rim = fresnel( 1.6 );
	material.opacityNode = mix( float( 0.2 ), float( 0.8 ), rim ).mul( materialOpacity );
	material.emissiveNode = ivory.mul( rim.mul( 0.3 ).add( 0.06 ) );
	material.userData.alwaysTransparent = true;
	return material;

}

/**
 * Vaisseau : rouge vif (artère) ou bleu-violet (veine), translucide sur les bords pour ne pas cacher les organes.
 * @param {'artery'|'vein'} kind
 */
export function vesselThemeMaterial( kind ) {

	const tint = color( kind === 'artery' ? PALETTE.artery : PALETTE.vein );
	const material = new MeshStandardNodeMaterial( { roughness: 0.45, transparent: true, depthWrite: false } );
	material.name = kind === 'artery' ? 'artère (thème)' : 'veine (thème)';
	material.colorNode = tint;
	material.emissiveNode = tint.mul( 0.18 );
	material.opacityNode = mix( float( 0.85 ), float( 0.35 ), fresnel( 2 ) ).mul( materialOpacity );
	material.userData.alwaysTransparent = true;
	return material;

}

/**
 * Applique le thème à un corps RealBody : squelette ivoire translucide, poumons corail et lumineux,
 * cœur au même grain, vaisseaux aux couleurs de la palette. Les opacités restent pilotables
 * (material.opacity) pour les fondus et la mise en évidence.
 * @param {{ parts: Object<string, { root: THREE.Object3D }> }} body
 */
export function themeBody( body ) {

	const { skeleton, lungs, heart, vessels } = body.parts;
	skeleton?.root.traverse( ( mesh ) => {

		if ( mesh.isMesh ) mesh.material = keepOpacity( boneMaterial( mesh.material ), mesh.material );

	} );
	lungs?.root.traverse( ( mesh ) => {

		if ( ! mesh.isMesh ) return;
		const material = mesh.material;
		material.roughness = ROUGHNESS;
		if ( mesh.userData.tissue ) {

			material.color.setHex( PALETTE.lung );          // multiplie la texture : rose corail
			material.emissive.setHex( PALETTE.lungGlow );
			material.emissiveIntensity = 0.12;              // légère émission : le regard va aux poumons
			material.userData.baseEmissive = PALETTE.lungGlow;

		}

	} );
	heart?.root.traverse( ( mesh ) => {

		if ( ! mesh.isMesh ) return;
		for ( const material of [].concat( mesh.material ) ) if ( 'roughness' in material ) material.roughness = ROUGHNESS;

	} );
	vessels?.root.traverse( ( mesh ) => {

		if ( ! mesh.isMesh ) return;
		const name = [].concat( mesh.material )[ 0 ]?.name ?? '';
		mesh.material = keepOpacity( vesselThemeMaterial( /vein/i.test( name ) ? 'vein' : 'artery' ), mesh.material );

	} );

}

/** Le nouveau matériau garde l'opacité de référence utilisée par RealBody (focus, vues). */
function keepOpacity( material, previous ) {

	material.userData.baseOpacity = previous.userData?.baseOpacity ?? 1;
	return material;

}
