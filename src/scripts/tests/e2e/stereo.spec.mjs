import { expect, test } from '@playwright/test';
import { enterVR, installQuest3 } from './helpers.mjs';

test( 'le pont XR soumet les pixels de chaque œil avant et après un déplacement', async ( { page }, testInfo ) => {

	await installQuest3( page );
	await page.setViewportSize( { width: 1279, height: 721 } );
	await page.goto( './?test' );
	await page.waitForFunction( () => window.app?.engine?.isReady );
	await page.evaluate( async () => {

		const THREE = await import( 'three/webgpu' );
		const { engine, xr, teleport, manipulation } = window.app;
		const { presenter } = xr;
		const { near, far } = engine.camera;
		const head = new XRRigidTransform( { x: 0, y: 1.6, z: 0 } );
		const makeView = ( x, left, right, color ) => ( {
			transform: new XRRigidTransform( { x, y: 1.6, z: 0 } ),
			projection: new Float32Array( new THREE.Matrix4().makePerspective(
				left * near, right * near, near, - near, near, far, THREE.WebGLCoordinateSystem
			).elements ),
			color
		} );
		const views = {
			left: makeView( - 3, - 0.6, 1.4, 0xff0000 ),
			right: makeView( 3, - 1.6, 0.4, 0x00ff00 )
		};
		const probe = window.__stereoProbe = { mode: 2, captureUntil: 2, frames: [], events: [], move: false };

		engine.scene.getObjectByName( 'test-scene' ).visible = false;
		engine.scene.getObjectByName( 'teleport-points' ).visible = false;
		engine.scene.background.set( 0x000000 );
		// Ce test suit des pixels de couleur pure : on coupe le rendu réaliste, c'est-à-dire le fond dégradé
		// (backgroundNode, prioritaire sur background) et le mappage tonal (255,0,0 → 242,39,39).
		engine.scene.backgroundNode = null;
		engine.renderer.toneMapping = THREE.NoToneMapping;
		engine.player.position.set( 0, 0, 0 );
		const markers = new THREE.Group();
		const markerGeometry = new THREE.PlaneGeometry( 0.24, 0.24 );
		engine.scene.add( markers );
		for ( const { transform, projection, color } of Object.values( views ) ) {

			const marker = new THREE.Mesh( markerGeometry, new THREE.MeshBasicMaterial( { color, toneMapped: false } ) );
			// À z = -1, placer le repère à x NDC = 0 et à y NDC = 0,32 pour détecter un retournement de l'image.
			marker.position.set(
				transform.position.x + projection[ 8 ] / projection[ 0 ],
				transform.position.y + ( projection[ 9 ] + 0.32 ) / projection[ 5 ],
				- 1
			);
			markers.add( marker );

		}

		// IWER émet les mêmes projections pour les deux yeux. Fournir des vues asymétriques
		// ici garde ses XRView et sa couche réelles, tout en reproduisant un cas de casque.
		const readViewerPose = XRFrame.prototype.getViewerPose;
		XRFrame.prototype.getViewerPose = function ( referenceSpace ) {

			const pose = readViewerPose.call( this, referenceSpace );
			const activeViews = pose.views.slice( 0, probe.mode );
			for ( const view of activeViews ) {

				const { transform, projection } = views[ view.eye ];
				view.projectionMatrix.set( projection );
				Object.defineProperty( view, 'transform', { value: transform } );

			}
			return { transform: head, views: activeViews };

		};

		const readViewport = XRWebGLLayer.prototype.getViewport;
		const viewportFor = ( layer, view ) => {

			const original = readViewport.call( layer, view );
			return {
				x: original.x,
				y: Math.floor( layer.framebufferHeight * ( view.eye === 'left' ? 1 / 8 : 5 / 8 ) ),
				width: original.width,
				height: Math.floor( layer.framebufferHeight / 4 )
			};

		};
		const targets = new Map();
		XRWebGLLayer.prototype.getViewport = function ( view ) {

			const viewport = viewportFor( this, view );
			targets.set( view.eye, viewport );
			return viewport;

		};

		engine.onUpdate( () => {

			if ( ! engine.isVR() || ! probe.move ) return;
			probe.move = false;
			teleport.teleportTo( { position: new THREE.Vector3( 2, 0, - 3 ), rotationY: 0.2 }, { instant: true } );
			manipulation.snapTurn( Math.PI / 6 );
			markers.position.copy( engine.player.position );
			markers.quaternion.copy( engine.player.quaternion );

		} );
		xr.addEventListener( 'sessionstart', () => probe.events.push( [ 'sessionstart', presenter.hasSubmittedFrame ] ) );
		presenter.addEventListener( 'firstframe', () => probe.events.push( [ 'firstframe', presenter.hasSubmittedFrame ] ) );

		const present = presenter._present.bind( presenter );
		presenter._present = () => {

			const result = present();
			if ( probe.frames.length >= probe.captureUntil ) return result;

			const { _gl: gl, _layer: layer, stereoCamera } = presenter;
			const storage = new Uint8Array( 4 );
			const readPixel = ( x, y ) => {

				gl.readPixels( x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, storage );
				return Array.from( storage );

			};

			// Lire le framebuffer de destination immédiatement après le vrai blit, dans l'XR RAF.
			gl.bindFramebuffer( gl.READ_FRAMEBUFFER, layer.framebuffer );
			const complete = gl.checkFramebufferStatus( gl.READ_FRAMEBUFFER ) === gl.FRAMEBUFFER_COMPLETE;
			const cameras = stereoCamera.cameras.map( ( camera, index ) => {

				const eye = index === 0 ? 'left' : 'right';
				const xrViewport = targets.get( eye );
				const x = xrViewport.x + Math.floor( xrViewport.width / 2 );
				const y = xrViewport.y + Math.floor( xrViewport.height * 0.66 );
				const expectedWorld = new THREE.Matrix4().multiplyMatrices(
					engine.player.matrixWorld, new THREE.Matrix4().fromArray( views[ eye ].transform.matrix )
				);
				return {
					eye,
					xrViewport,
					viewport: camera.viewport.toArray(),
					rawProjection: Array.from( views[ eye ].projection ),
					projection: camera.projectionMatrix.toArray(),
					world: camera.matrixWorld.toArray(),
					expectedWorld: expectedWorld.toArray(),
					marker: readPixel( x, y ),
					belowCenter: readPixel( x, xrViewport.y + Math.floor( xrViewport.height * 0.34 ) ),
					mirroredViewport: readPixel( x, layer.framebufferHeight - 1 - y )
				};

			} );

			// Capturer une seule image pour joindre au rapport le framebuffer réellement lu.
			if ( probe.frames.length === 0 ) {

				const { framebufferWidth: width, framebufferHeight: height } = layer;
				const rgba = new Uint8Array( width * height * 4 );
				gl.readPixels( 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba );
				const capture = document.createElement( 'canvas' );
				capture.width = width;
				capture.height = height;
				const ctx = capture.getContext( '2d' );
				const image = ctx.createImageData( width, height );
				const stride = width * 4;
				for ( let row = 0; row < height; row ++ ) {

					const offset = ( height - row - 1 ) * stride;
					image.data.set( rgba.subarray( offset, offset + stride ), row * stride );

				}
				ctx.putImageData( image, 0, 0 );
				probe.png = capture.toDataURL( 'image/png' );

			}

			gl.bindFramebuffer( gl.READ_FRAMEBUFFER, null );
			probe.frames.push( {
				cameras,
				complete,
				error: gl.getError(),
				submitted: presenter.hasSubmittedFrame,
				size: [ layer.framebufferWidth, layer.framebufferHeight ],
				simulatedDefaultFramebuffer: layer.framebuffer === null,
				rig: engine.player.position.toArray(),
				yaw: engine.player.rotation.y,
				near,
				far
			} );
			return result;

		};

	} );

	await enterVR( page );
	await expect.poll( () => page.evaluate( () => window.__stereoProbe.frames.length ) ).toBe( 2 );
	await page.evaluate( () => Object.assign( window.__stereoProbe, { mode: 1, captureUntil: 3 } ) );
	await expect.poll( () => page.evaluate( () => window.__stereoProbe.frames.length ) ).toBe( 3 );
	await page.evaluate( () => Object.assign( window.__stereoProbe, { mode: 2, captureUntil: 4, move: true } ) );
	await expect.poll( () => page.evaluate( () => window.__stereoProbe.frames.length ) ).toBe( 4 );

	const { frames, events, png } = await page.evaluate( () => ( {
		frames: window.__stereoProbe.frames,
		events: window.__stereoProbe.events,
		png: window.__stereoProbe.png
	} ) );
	await testInfo.attach( 'Framebuffer XR simulé', {
		body: Buffer.from( png.split( ',' )[ 1 ], 'base64' ),
		contentType: 'image/png'
	} );
	await testInfo.attach( 'Pixels et matrices des quatre images', { body: JSON.stringify( { frames, events }, null, 2 ), contentType: 'application/json' } );

	expect( events ).toEqual( [ [ 'sessionstart', false ], [ 'firstframe', true ] ] );
	expect( frames.map( ( frame ) => frame.cameras.length ) ).toEqual( [ 2, 2, 1, 2 ] );
	for ( const frame of frames ) {

		expect( frame.complete && frame.submitted && frame.simulatedDefaultFramebuffer ).toBe( true );
		expect( frame.error ).toBe( 0 );
		for ( const camera of frame.cameras ) {

			const { x, y, width, height } = camera.xrViewport;
			expect( Math.min( width, height, y ) ).toBeGreaterThan( 0 );
			expect( camera.viewport ).toEqual( [
				Math.floor( x ), frame.size[ 1 ] - Math.floor( y + height ),
				Math.floor( x + width ) - Math.floor( x ), Math.floor( y + height ) - Math.floor( y )
			] );
			expect( camera.projection[ 8 ] ).toBeCloseTo( camera.eye === 'left' ? 0.4 : - 0.6, 6 );
			expect( camera.projection[ 10 ] ).toBeCloseTo( ( camera.rawProjection[ 10 ] + camera.rawProjection[ 11 ] ) / 2, 7 );
			expect( camera.projection[ 14 ] ).toBeCloseTo( ( camera.rawProjection[ 14 ] + camera.rawProjection[ 15 ] ) / 2, 7 );
			for ( const [ distance, expected ] of [ [ frame.near, 0 ], [ frame.far, 1 ] ] ) {

				const depth = ( camera.projection[ 14 ] - distance * camera.projection[ 10 ] ) / distance;
				expect( depth ).toBeCloseTo( expected, 6 );

			}
			camera.world.forEach( ( value, index ) => expect( value ).toBeCloseTo( camera.expectedWorld[ index ], 6 ) );
			expect( camera.marker ).toEqual( camera.eye === 'left' ? [ 255, 0, 0, 255 ] : [ 0, 255, 0, 255 ] );
			expect( camera.belowCenter.slice( 0, 3 ) ).toEqual( [ 0, 0, 0 ] );
			expect( camera.mirroredViewport.slice( 0, 3 ) ).toEqual( [ 0, 0, 0 ] );

		}

	}
	expect( frames[ 0 ].rig ).toEqual( [ 0, 0, 0 ] );
	expect( frames[ 3 ].rig ).toEqual( [ 2, 0, - 3 ] );
	expect( frames[ 3 ].yaw ).toBeCloseTo( 0.2 + Math.PI / 6, 6 );
	await page.evaluate( () => window.app.xr.exit() );
	expect( await page.evaluate( () => window.app.xr.presenter.hasSubmittedFrame ) ).toBe( false );

} );
