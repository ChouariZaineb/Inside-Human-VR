/**
 * generer-video.mjs — Vidéo de démonstration générée à partir du vrai jeu (WebGPU), voix off, sans musique.
 *
 * Usage (à la racine du projet, après « npm run build ») :
 *   npx vite preview --port 4173            (dans un autre terminal)
 *   node src/assets/models/tools/video/generer-video.mjs
 *   options : --url=https://localhost:4173  --voix=dossier  --seulement=02-coeur,05-cerveau
 *
 * Étapes : 1) voix off par scène (voix Windows « Microsoft Hortense », ou fichiers WAV/MP3 enregistrés
 * par l'équipe dans le dossier --voix, nommés comme les scènes : 02-coeur.wav…) ;
 * 2) diapositives HTML capturées ; 3) scènes filmées avec Playwright dans Chrome (WebGPU) ;
 * 4) montage ffmpeg : chaque scène dure le temps de sa voix (+ 0,7 s), puis concaténation.
 * Résultat : docs/marketing/video/inside-human-vr-demo.mp4 (1280 × 720, 30 i/s).
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import { SCENES } from './scenes.mjs';

const ROOT = path.resolve( import.meta.dirname, '../../../../..' );
const args = Object.fromEntries( process.argv.slice( 2 ).map( ( a ) => a.replace( /^--/, '' ).split( '=' ) ) );
const URL = args.url ?? 'https://localhost:4173';
const OUT = path.join( ROOT, 'docs', 'marketing', 'video' );
const WORK = fs.mkdtempSync( path.join( os.tmpdir(), 'ihvr-video-' ) );
const ONLY = args.seulement ? args.seulement.split( ',' ) : null;
const PAD = 0.7;
const W = 1280, H = 720;
fs.mkdirSync( OUT, { recursive: true } );

const { chromium } = await import( pathToFileURL( path.join( ROOT, 'node_modules/playwright-core/index.mjs' ) ).href );
const IWER = fs.readFileSync( path.join( ROOT, 'node_modules/iwer/build/iwer.js' ), 'utf8' );
const ROOM = fs.readFileSync( path.join( ROOT, 'src/scripts/tests/e2e/room.mjs' ), 'utf8' ).match( /const ROOM = `([\s\S]*?)`;/ )[ 1 ];

const duration = ( file ) => Number( execFileSync( 'ffprobe', [ '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file ] ).toString() );
const ffmpeg = ( ...a ) => execFileSync( 'ffmpeg', [ '-loglevel', 'error', '-y', ...a ] );
const sleep = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );

// ---------- 1. Voix off ----------
function voice( scene ) {

	for ( const ext of [ 'wav', 'mp3' ] ) {

		const own = args.voix && path.join( args.voix, `${scene.id}.${ext}` );
		if ( own && fs.existsSync( own ) ) return own;

	}
	const wav = path.join( WORK, `${scene.id}.wav` );
	const text = scene.voix.replace( /'/g, "''" );
	execFileSync( 'powershell', [ '-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SelectVoice('Microsoft Hortense Desktop'); $s.Rate = 0; $s.SetOutputToWaveFile('${wav}'); $s.Speak('${text}'); $s.Dispose()` ] );
	return wav;

}

// ---------- 2. Diapositives ----------
const SLIDE_CSS = `body{margin:0;width:${W}px;height:${H}px;display:grid;place-items:center;font-family:system-ui,"Segoe UI",sans-serif;
	background:radial-gradient(circle at 50% 42%,#18305a,#050b1a 70%);color:#e3f2fd;text-align:center}
	h1{margin:0;font-size:64px;letter-spacing:.01em} h1 span{color:#4fc3f7} p{margin:14px 0 0;font-size:24px;color:#b6cadb}
	.kicker{font-size:16px;letter-spacing:.2em;text-transform:uppercase;color:#4fc3f7}
	ul{list-style:none;padding:0;margin:26px 0 0;font-size:24px;line-height:1.75;color:#d5e7f5} b{color:#fff}`;
const SLIDES = {
	title: `<div><div class="kicker">Une aventure au cœur du vivant</div><h1>Inside Human <span>VR</span></h1>
		<p>Explorer le corps humain en réalité virtuelle et augmentée</p><p>Zaineb Chouari · Yessmine Hentati · Melek Malouli — Sup'Com</p></div>`,
	tech: `<div><div class="kicker">Technique</div><h1>Sous le capot</h1><ul>
		<li><b>Three.js r187</b> · rendu <b>WebGPU</b></li><li>Shaders <b>TSL</b> : respiration, flux sanguin, influx nerveux</li>
		<li><b>WebXR Device API</b> : VR, AR, hit-test, ancres, plans, maillage, profondeur, mains, couches</li>
		<li><b>PWA</b> : installable, hors ligne (Service Worker)</li></ul></div>`,
	end: `<div><h1>Merci !</h1><p>Inside Human VR</p><p>github.com/ChouariZaineb/Inside-Human-VR</p>
		<p style="font-size:18px;margin-top:30px">Contenu pédagogique à faire relire par un enseignant de biologie.</p></div>`
};

// ---------- 3. Scènes de l'application ----------
const SETUP = {
	async home( page ) { await page.waitForTimeout( 2500 ); },
	async heart( page ) { await openLevel( page, 'heart' ); },
	async lungs( page ) { await openLevel( page, 'lungs' ); },
	async brain( page ) { await openLevel( page, 'brain' ); },
	async tour( page ) {

		await page.locator( '.organ-preview' ).click();
		await page.waitForFunction( () => window.app.lungsTour()?._body, null, { timeout: 30000 } );
		await page.evaluate( () => { window.app.voice?.setEnabled( false ); window.app.lungsTour().goTo( 0 ); } );
		await page.waitForTimeout( 1200 );

	},
	async ar( page ) {

		await page.locator( '#btn-ar' ).waitFor( { state: 'visible', timeout: 30000 } );
		await page.evaluate( () => window.__xrDevice.quaternion.set( Math.sin( - 0.305 ), 0, 0, Math.cos( - 0.305 ) ) );
		await page.locator( '#btn-ar' ).click();
		await page.waitForFunction( () => window.__ar?.active && window.__ar.body && window.__ar.hitTest.valid, null, { timeout: 40000 } );

	}
};

async function openLevel( page, id ) {

	await page.evaluate( async ( level ) => {

		for ( const l of [ 'lungs', 'brain' ] ) window.app.gameState.unlock( l );
		await window.app.levels.load( level );
		document.getElementById( 'home' ).hidden = true;

	}, id );
	await page.waitForTimeout( 3000 );

}

const ACTIONS = {
	revealGallery: ( page ) => page.evaluate( () => { document.getElementById( 'home' ).hidden = true; } ),
	heartCircuit: ( page ) => page.evaluate( () => window.app.levels.current._showView( 'circuit' ) ),
	lungsInside: ( page ) => page.evaluate( () => window.app.levels.current._setAtlasZoom?.( true ) ),
	tourChapter3: ( page ) => page.evaluate( () => window.app.lungsTour().goTo( 2 ) ),
	brainNeuron: ( page ) => page.evaluate( () => window.app.levels.current._showView( 'neuron' ) ),
	brainReflex: ( page ) => page.evaluate( () => window.app.levels.current._showView( 'reflex' ) ),
	async arPlace( page ) {

		await page.evaluate( () => window.__xrDevice.controllers.right.updateButtonValue( 'trigger', 1 ) );
		await sleep( 200 );
		await page.evaluate( () => window.__xrDevice.controllers.right.updateButtonValue( 'trigger', 0 ) );

	},
	arScan: ( page ) => page.evaluate( () => { window.__ar.action( 'molecules' ); window.__ar.action( 'scan' ); } ),
	arOcclusion: ( page ) => page.evaluate( () => { window.__roomDepth = { near: 0.2, share: 0.5 }; } )
};

/**
 * Filme une scène avec l'enregistrement d'écran de Chrome (DevTools : Page.startScreencast).
 * L'enregistrement commence une fois la scène prête : pas de temps de chargement dans la vidéo.
 * @returns {string} Fichier vidéo (images horodatées assemblées par ffmpeg).
 */
async function filmScene( browser, scene, seconds ) {

	const context = await browser.newContext( { viewport: { width: W, height: H }, ignoreHTTPSErrors: true, serviceWorkers: 'block' } );
	if ( scene.setup === 'ar' ) {

		await context.addInitScript( `${IWER}\nwindow.__xrDevice = new IWER.XRDevice( IWER.metaQuest3 );\nwindow.__xrDevice.installRuntime( { forceInstall: true } );` );
		await context.addInitScript( ROOM );

	}
	const page = await context.newPage();
	await page.goto( URL );
	await page.waitForFunction( () => window.app?.levels?.currentId === 'home', null, { timeout: 60000 } );
	await SETUP[ scene.setup ]( page );

	const dir = fs.mkdtempSync( path.join( WORK, `${scene.id}-` ) );
	const frames = [];
	const cdp = await context.newCDPSession( page );
	cdp.on( 'Page.screencastFrame', ( { data, metadata, sessionId } ) => {

		const file = path.join( dir, `${String( frames.length ).padStart( 5, '0' )}.jpg` );
		fs.writeFileSync( file, Buffer.from( data, 'base64' ) );
		frames.push( { file, time: metadata.timestamp } );
		cdp.send( 'Page.screencastFrameAck', { sessionId } ).catch( () => {} );

	} );
	await cdp.send( 'Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: W, maxHeight: H, everyNthFrame: 1 } );

	const actions = [ ...( scene.actions ?? [] ) ].sort( ( a, b ) => a[ 0 ] - b[ 0 ] );
	let elapsed = 0;
	for ( const [ at, name ] of actions ) {

		await sleep( ( at * seconds - elapsed ) * 1000 );
		elapsed = at * seconds;
		await ACTIONS[ name ]( page );

	}
	await sleep( ( seconds - elapsed + 0.3 ) * 1000 );
	await cdp.send( 'Page.stopScreencast' );
	await context.close();
	if ( frames.length < 2 ) throw new Error( `${scene.id} : aucune image enregistrée` );

	// Images à durée variable (l'écran n'est envoyé que lorsqu'il change) ;
	// les horodatages peuvent arriver dans le désordre : on les trie.
	frames.sort( ( a, b ) => a.time - b.time );
	const list = path.join( dir, 'images.txt' );
	const lines = frames.map( ( f, i ) => `file '${f.file.replaceAll( '\\', '/' )}'\nduration ${Math.max( 0.001, ( frames[ i + 1 ]?.time ?? f.time + 1 / 30 ) - f.time ).toFixed( 4 )}` );
	lines.push( `file '${frames.at( - 1 ).file.replaceAll( '\\', '/' )}'` );
	fs.writeFileSync( list, lines.join( '\n' ) );
	return list;

}

// ---------- 4. Montage ----------
const browser = await chromium.launch( { channel: 'chrome', headless: true, args: [ '--enable-unsafe-webgpu', '--ignore-certificate-errors' ] } );
const parts = [];
for ( const scene of SCENES ) {

	if ( ONLY && ! ONLY.includes( scene.id ) ) continue;
	const audio = voice( scene );
	const seconds = duration( audio ) + PAD;
	const part = path.join( WORK, `${scene.id}.mp4` );
	const audioIn = [ '-i', audio, '-af', `apad=pad_dur=${PAD}` ];
	const encode = [ '-t', seconds.toFixed( 2 ), '-r', '30', '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', part ];
	if ( scene.type === 'slide' ) {

		const png = path.join( WORK, `${scene.id}.png` );
		const shoot = async () => {

			const page = await browser.newPage( { viewport: { width: W, height: H } } );
			try {

				await page.setContent( `<style>${SLIDE_CSS}</style>${SLIDES[ scene.slide ]}` );
				await page.screenshot( { path: png, timeout: 60000 } );

			} finally {

				await page.close();

			}

		};
		await shoot().catch( shoot );
		ffmpeg( '-loop', '1', '-i', png, ...audioIn, ...encode );

	} else {

		// Une seconde tentative si le navigateur met trop de temps à charger (PC très occupé).
		const images = await filmScene( browser, scene, seconds ).catch( ( error ) => {

			console.warn( `${scene.id} : nouvel essai (${error.message.split( '\n' )[ 0 ]})` );
			return filmScene( browser, scene, seconds );

		} );
		ffmpeg( '-f', 'concat', '-safe', '0', '-i', images, ...audioIn, '-vf', `scale=${W}:${H},fps=30`, ...encode );

	}
	parts.push( part );
	console.log( `${scene.id} : ${seconds.toFixed( 1 )} s` );

}
await browser.close();

const list = path.join( WORK, 'liste.txt' );
fs.writeFileSync( list, parts.map( ( p ) => `file '${p.replaceAll( '\\', '/' )}'` ).join( '\n' ) );
const output = path.join( OUT, ONLY ? `extrait-${ONLY.join( '-' )}.mp4` : 'inside-human-vr-demo.mp4' );
ffmpeg( '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', output );
console.log( `Vidéo : ${output} (${duration( output ).toFixed( 1 )} s)` );
