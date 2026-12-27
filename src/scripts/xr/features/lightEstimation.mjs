/**
 * lightEstimation.mjs — Fonctionnalité « light-estimation » : la lumière de la pièce éclaire les organes.
 *
 * Usage : le casque ou le téléphone estime la lumière ambiante (harmoniques sphériques) et la lumière
 * principale ; on les applique à une LightProbe et une DirectionalLight de Three.js.
 * Repli : éclairage du thème du projet (ui/theme.mjs), utilisé aussi tant qu'aucune estimation n'arrive.
 */
import * as THREE from 'three/webgpu';
import { createLighting } from '../../ui/theme.mjs';

export class LightEstimation {

	constructor( { parent } ) {

		this.active = false;
		/** Vrai dès qu'une estimation réelle a été appliquée. */
		this.estimating = false;
		this.fallback = createLighting();
		this.probe = new THREE.LightProbe();
		this.sun = new THREE.DirectionalLight( 0xffffff, 0 );
		this.probe.visible = this.sun.visible = this.fallback.visible = false;
		parent.add( this.fallback, this.probe, this.sun, this.sun.target );

	}

	async init( session ) {

		this.fallback.visible = true;
		this.estimating = this.active = false;
		if ( ! session.enabledFeatures?.includes( 'light-estimation' ) || ! session.requestLightProbe ) return;
		try {

			this._lightProbe = await session.requestLightProbe();
			this.active = true;

		} catch ( error ) {

			console.info( '[AR] estimation de lumière indisponible :', error.message );

		}

	}

	update( frame ) {

		if ( ! this.active ) return;
		const estimate = frame.getLightEstimate( this._lightProbe );
		if ( ! estimate ) return;
		this.probe.sh.fromArray( estimate.sphericalHarmonicsCoefficients );
		const { x, y, z } = estimate.primaryLightIntensity;
		const strength = Math.max( 1, x, y, z );
		this.sun.color.setRGB( x / strength, y / strength, z / strength );
		this.sun.intensity = strength;
		this.sun.position.copy( estimate.primaryLightDirection );
		this.probe.visible = this.sun.visible = true;
		this.fallback.visible = false;
		this.estimating = true;

	}

	dispose() {

		this.probe.visible = this.sun.visible = this.fallback.visible = false;
		this.active = this.estimating = false;
		this._lightProbe = null;

	}

}
