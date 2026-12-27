/**
 * legend.mjs — Légende commune (VR, AR) : un symbole ET une couleur par élément
 * (on ne s'appuie jamais sur la couleur seule).
 */
import * as THREE from 'three/webgpu';
import { PALETTE, css } from './theme.mjs';

export const LEGEND = Object.freeze( [
	{ symbol: '●', label: 'Artères', color: PALETTE.artery },
	{ symbol: '▲', label: 'Veines', color: PALETTE.vein },
	{ symbol: '■', label: 'Poumons', color: PALETTE.lung },
	{ symbol: '♥', label: 'Cœur', color: PALETTE.heart },
	{ symbol: '○', label: 'O₂', color: PALETTE.oxygen },
	{ symbol: '◆', label: 'CO₂', color: PALETTE.carbon }
] );

/** Version HTML (dom-overlay). */
export function legendHTML() {

	return LEGEND.map( ( item ) => `<li><span style="color:${css( item.color )}" aria-hidden="true">${item.symbol}</span> ${item.label}</li>` ).join( '' );

}

/** Version 3D : même forme qu'un UIPanel (canvas, texture, mesh), donc utilisable en couche WebXR. */
export function createLegendPanel( { width = 1.2, height = 0.11 } = {} ) {

	const canvas = document.createElement( 'canvas' );
	canvas.width = Math.round( width * 640 );
	canvas.height = Math.round( height * 640 );
	const ctx = canvas.getContext( '2d' );
	ctx.fillStyle = 'rgba(6, 18, 36, 0.92)';
	ctx.beginPath();
	ctx.roundRect( 0, 0, canvas.width, canvas.height, 16 );
	ctx.fill();
	ctx.font = `600 ${Math.round( Math.min( canvas.height * 0.42, canvas.width * 0.036 ) )}px system-ui, "Segoe UI", sans-serif`;
	ctx.textBaseline = 'middle';
	// Éléments répartis selon la largeur réelle de leur texte (pas de chevauchement).
	const gap = canvas.height * 0.18;
	const widths = LEGEND.map( ( item ) => ctx.measureText( item.symbol ).width + gap + ctx.measureText( item.label ).width );
	const space = Math.max( 0, canvas.width - widths.reduce( ( sum, w ) => sum + w, 0 ) ) / ( LEGEND.length + 1 );
	let x = space;
	LEGEND.forEach( ( item, i ) => {

		ctx.fillStyle = css( item.color );
		ctx.fillText( item.symbol, x, canvas.height / 2 );
		ctx.fillStyle = '#e3f2fd';
		ctx.fillText( item.label, x + ctx.measureText( item.symbol ).width + gap, canvas.height / 2 );
		x += widths[ i ] + space;

	} );

	const texture = new THREE.CanvasTexture( canvas );
	texture.colorSpace = THREE.SRGBColorSpace;
	const mesh = new THREE.Mesh(
		new THREE.PlaneGeometry( width, height ),
		new THREE.MeshBasicMaterial( { map: texture, transparent: true, toneMapped: false, fog: false } )
	);
	mesh.name = 'legende';

	return {
		canvas, texture, mesh, width, height,
		dispose() {

			texture.dispose();
			mesh.geometry.dispose();
			mesh.material.dispose();
			mesh.removeFromParent();

		}
	};

}
