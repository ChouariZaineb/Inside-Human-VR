/**
 * pwa.spec.mjs — Progressive Web App : manifeste, Service Worker et démarrage hors ligne.
 *
 * @author Chouari Zaineb
 * @date   2026-11-12
 * @role   Qualité : vérifie l'exigence ENF-04 (l'application complète fonctionne sans connexion
 *         après la première visite), sur la version de production (npm run build + preview).
 */
import { test, expect } from '@playwright/test';
import { PREVIEW_URL } from '../../../../playwright.config.mjs';

test.describe( 'PWA et ressources publiées', () => {

	test.use( { baseURL: PREVIEW_URL } );

	test( 'le manifeste décrit une application installable', async ( { page } ) => {

		await page.goto( PREVIEW_URL );
		const manifest = await page.evaluate( async () => {

			const link = document.querySelector( 'link[rel="manifest"]' );
			return ( await fetch( link.href ) ).json();

		} );

		expect( manifest.short_name ).toBe( 'Inside Human VR' );
		expect( manifest.display ).toBe( 'standalone' );
		expect( manifest.start_url ).toBe( './' );
		const sizes = manifest.icons.map( ( icon ) => icon.sizes );
		expect( sizes ).toContain( '192x192' );
		expect( sizes ).toContain( '512x512' );

		for ( const icon of manifest.icons ) {

			const response = await page.request.get( new URL( icon.src, page.url() ).href );
			expect( response.ok() ).toBe( true );

		}

	} );

	test( 'les dix modèles GLB et le CDN sont accessibles depuis la page publiée', async ( { page } ) => {
		const modules = [];
		page.on( 'response', ( response ) => {
			if ( response.ok() && response.url().startsWith( 'https://cdn.jsdelivr.net/npm/three@0.187.0/' ) ) modules.push( response.url() );
		} );
		await page.goto( PREVIEW_URL );
		await expect( page.locator( '#app canvas' ) ).toBeVisible();
		expect( modules.some( ( url ) => url.endsWith( '/build/three.webgpu.js' ) ) ).toBe( true );
		const names = [ 'brain', 'carbon_dioxide_co2', 'erythrocyte', 'heart', 'lungs', 'neuron', 'oxygen_o2', 'platelet', 'skeleton', 'vessels' ];
		for ( const name of names ) {
			const result = await page.request.get( new URL( `assets/models/${name}.glb`, page.url() ).href );
			expect( result.ok(), name ).toBe( true );
			expect( ( await result.body() ).subarray( 0, 4 ).toString(), name ).toBe( 'glTF' );
		}
	} );

	test( 'après une première visite, l\'application démarre hors ligne', async ( { page, context } ) => {

		await page.goto( PREVIEW_URL );

		// Le Service Worker est actif et a rangé les fichiers dans le cache.
		await page.waitForFunction( async () => {

			const registration = await navigator.serviceWorker.getRegistration();
			return Boolean( registration && registration.active );

		} );
		// On attend que TOUS les fichiers chargés par la page (scripts, modèles, textures…) soient
		// dans le cache, et pas seulement la coquille : sinon, sur un serveur lent, on coupe le réseau
		// avant que le Service Worker ait fini de ranger le code JavaScript.
		await expect.poll( () => page.evaluate( async () => {

			const urls = [ location.href, ...performance.getEntriesByType( 'resource' ).map( ( entry ) => entry.name ) ]
				.filter( ( raw ) => {

					const url = new URL( raw );
					return url.origin === location.origin || ( url.origin === 'https://cdn.jsdelivr.net' && url.pathname.startsWith( '/npm/three@0.187.0/' ) );

				} );
			let missing = 0;
			for ( const url of urls ) if ( ! await caches.match( url, { ignoreVary: true, ignoreSearch: true } ) ) missing ++;
			return missing;

		} ), { timeout: 30_000 } ).toBe( 0 );

		// Coupure du réseau, puis rechargement.
		await context.setOffline( true );
		await page.reload();

		await expect( page.locator( '#home' ) ).toBeVisible();
		await expect( page.locator( '#app canvas' ) ).toBeVisible( { timeout: 30_000 } );
		expect( await page.evaluate( () => navigator.onLine ) ).toBe( false );

		// Le badge de connexion l'indique à l'utilisateur.
		await expect( page.locator( '#net-badge' ) ).toHaveAttribute( 'data-state', 'offline' );
		await expect( page.locator( '#net-label' ) ).toHaveText( 'Hors ligne · mode cache' );

		await context.setOffline( false );
		await expect( page.locator( '#net-badge' ) ).toHaveAttribute( 'data-state', 'online' );

	} );

} );
