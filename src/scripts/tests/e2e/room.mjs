/**
 * room.mjs — Pièce virtuelle pour les tests AR : un « Synthetic Environment Module » minimal pour iwer.
 *
 * L'émulateur ne simule les plans, le maillage, le hit-test et la profondeur que si on lui fournit une
 * pièce. Celle-ci contient un sol (y = 0), une table (y = 0,75 m, devant l'utilisateur) et un mur.
 * Profondeur : window.__roomDepth = { near, share } place un « objet proche » (near mètres) sur la
 * partie gauche de la vue (share = fraction de la largeur), le reste étant à 10 m.
 */
const ROOM = `
window.__roomDepth = { near: 10, share: 0.5 };
window.__xrDevice.installSEM( class {
	constructor() {
		this.environmentCanvas = document.createElement( 'canvas' );
		this.environmentCanvas.width = innerWidth;
		this.environmentCanvas.height = innerHeight;
		Object.assign( this.environmentCanvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%' } );
		const transform = ( x, y, z, q ) => new XRRigidTransform( { x, y, z }, q );
		const rectangle = ( w, d ) => [ [ -w / 2, -d / 2 ], [ -w / 2, d / 2 ], [ w / 2, d / 2 ], [ w / 2, -d / 2 ] ].map( ( [ x, z ] ) => ( { x, y: 0, z } ) );
		const s = Math.SQRT1_2;
		this.trackedPlanes = new Set( [
			{ transform: transform( 0, 0, 0 ), polygon: rectangle( 4, 4 ), semanticLabel: 'floor' },
			{ transform: transform( 0, 0.75, -1.1 ), polygon: rectangle( 1.4, 1.2 ), semanticLabel: 'table' },
			{ transform: transform( 0, 1.2, -2, { x: s, y: 0, z: 0, w: s } ), polygon: rectangle( 3, 2 ), semanticLabel: 'wall' }
		] );
		// Maillage : le dessus de la table (deux triangles).
		this.trackedMeshes = new Set( [ {
			transform: transform( 0, 0.75, -1.1 ),
			vertices: new Float32Array( [ -0.7, 0, -0.6, -0.7, 0, 0.6, 0.7, 0, 0.6, 0.7, 0, -0.6 ] ),
			indices: new Uint32Array( [ 0, 1, 2, 0, 2, 3 ] ),
			semanticLabel: 'table'
		} ] );
	}
	render() {
		const ctx = this.environmentCanvas.getContext( '2d' );
		ctx.fillStyle = '#7d8a74';
		ctx.fillRect( 0, 0, this.environmentCanvas.width, this.environmentCanvas.height );
	}
	computeHitTestResults( ray ) {
		const o = [ ray[ 12 ], ray[ 13 ], ray[ 14 ] ];
		const d = [ -ray[ 8 ], -ray[ 9 ], -ray[ 10 ] ];
		for ( const [ height, x, z0, z1 ] of [ [ 0.75, 0.7, -1.7, -0.5 ], [ 0, 2, -2, 2 ] ] ) {
			const t = ( height - o[ 1 ] ) / d[ 1 ];
			if ( ! ( t > 0 ) ) continue;
			const p = [ o[ 0 ] + d[ 0 ] * t, height, o[ 2 ] + d[ 2 ] * t ];
			if ( Math.abs( p[ 0 ] ) > x || p[ 2 ] < z0 || p[ 2 ] > z1 ) continue;
			return [ new Float32Array( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, p[ 0 ], p[ 1 ], p[ 2 ], 1 ] ) ];
		}
		return [];
	}
	computeDepthBuffer( view, projection, width, height ) {
		const data = new Float32Array( width * height );
		const { near, share } = window.__roomDepth;
		for ( let y = 0; y < height; y ++ ) for ( let x = 0; x < width; x ++ ) data[ y * width + x ] = x < width * share ? near : 10;
		return { data: data.buffer, width, height, rawValueToMeters: 1 };
	}
} );
`;

/**
 * Ajoute la pièce virtuelle au casque simulé (après installQuest3).
 * @param {import('@playwright/test').Page} page
 */
export async function installRoom( page ) {

	await page.addInitScript( ROOM );

}

/**
 * Interfaces que l'émulateur ne fournit pas (layers, light-estimation, dom-overlay, image-tracking),
 * remplacées par des versions factices : on vérifie ainsi que NOTRE code s'exécute sans erreur.
 * Cela ne prouve pas que ces fonctions marchent sur un vrai appareil.
 */
const SIMULATED = `
window.__sim = { imageSpace: null, quads: [] };
window.__xrDevice = new IWER.XRDevice( { ...IWER.metaQuest3, supportedFeatures: [ ...IWER.metaQuest3.supportedFeatures, 'layers', 'light-estimation', 'dom-overlay', 'image-tracking' ] } );
window.__xrDevice.installRuntime( { forceInstall: true } );
const texture = ( gl, width, height ) => {
	const t = gl.createTexture();
	gl.bindTexture( gl.TEXTURE_2D, t );
	gl.texStorage2D( gl.TEXTURE_2D, 1, gl.RGBA8, width, height );
	gl.bindTexture( gl.TEXTURE_2D, null );
	return t;
};
const Binding = window.XRWebGLBinding;
window.XRWebGLBinding = class extends Binding {
	constructor( session, gl ) { super( session, gl ); this.simSession = session; this.simGl = gl; window.__sim.gl = gl; }
	createProjectionLayer() { return { textures: {} }; }
	getViewSubImage( layer, view ) {
		const base = this.simSession.renderState.baseLayer;
		const width = Math.floor( base.framebufferWidth / 2 ), height = base.framebufferHeight;
		layer.textures[ view.eye ] ??= texture( this.simGl, width, height );
		return { colorTexture: layer.textures[ view.eye ], viewport: { x: 0, y: 0, width, height } };
	}
	createQuadLayer( init ) {
		const layer = { init, transform: init.transform, needsRedraw: true, texture: texture( this.simGl, init.viewPixelWidth, init.viewPixelHeight ), destroy() {} };
		window.__sim.quads.push( layer );
		return layer;
	}
	getSubImage( layer ) { layer.needsRedraw = false; return { colorTexture: layer.texture }; }
};
const update = XRSession.prototype.updateRenderState;
XRSession.prototype.updateRenderState = function ( state ) {
	if ( ! state.layers ) return update.call( this, state );
	window.__sim.layers = state.layers;
	const { layers, ...rest } = state;
	// L'émulateur a besoin d'une couche classique pour faire tourner sa boucle d'images.
	if ( ! this.simBase ) rest.baseLayer = this.simBase = new XRWebGLLayer( this, window.__sim.gl );
	return update.call( this, rest );
};
XRSession.prototype.requestLightProbe = async () => ( {} );
XRFrame.prototype.getLightEstimate = () => ( {
	sphericalHarmonicsCoefficients: new Float32Array( 27 ).fill( 0.25 ),
	primaryLightDirection: { x: 0.3, y: 1, z: 0.2 },
	primaryLightIntensity: { x: 2, y: 1.6, z: 1.2 }
} );
Object.defineProperty( XRSession.prototype, 'domOverlayState', { configurable: true, get() { return this.enabledFeatures.includes( 'dom-overlay' ) ? { type: 'screen' } : null; } } );
XRFrame.prototype.getImageTrackingResults = () => ( window.__sim.imageSpace ? [ { trackingState: 'tracked', imageSpace: window.__sim.imageSpace, index: 0 } ] : [] );
`;

/** À appeler après installQuest3 et avant installRoom. */
export async function installSimulatedFeatures( page ) {

	await page.addInitScript( SIMULATED );

}
