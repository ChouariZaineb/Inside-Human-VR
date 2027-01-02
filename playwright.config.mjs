/**
 * playwright.config.mjs — Tests d'intégration automatisés (de bout en bout) d'Inside Human VR.
 *
 * @author Chouari Zaineb
 * @date   2026-11-12
 * @role   Qualité : un vrai navigateur Chrome ouvre l'application, simule un casque Meta Quest 3
 *         (moteur d'émulation « iwer » de Meta, celui d'Immersive Web Emulator) et vérifie le
 *         rendu WebGPU, la session WebXR, les interactions VR et la PWA hors ligne.
 *
 * Lancement : npm run test:e2e          (fenêtre visible : on voit le test jouer)
 *             npm run test:e2e:report   (ouvre le rapport HTML du dernier passage)
 *
 * Deux serveurs sont démarrés automatiquement :
 *   - Vite en développement (port 5173), ou un build de production dédié aux tests
 *     (port 4174) avec INSIDE_HUMAN_E2E_PRODUCTION=1, pour les tests fonctionnels ;
 *   - la version de production (npm run build, puis port 4173) pour le test PWA hors ligne.
 */
import { defineConfig } from '@playwright/test';
import fs from 'fs';
import path from 'path';

// Le projet passe en HTTPS si un certificat mkcert existe (voir vite.config.mjs).
const hasCertificate = [ 'certs', 'certificates' ].some( ( dir ) =>
	fs.existsSync( path.resolve( import.meta.dirname, dir ) ) && fs.readdirSync( path.resolve( import.meta.dirname, dir ) ).some( ( file ) => file.endsWith( '-key.pem' ) ) );
const protocol = hasCertificate ? 'https' : 'http';

const localDev = process.env.INSIDE_HUMAN_LOCAL === '1';
const prebuilt = process.env.INSIDE_HUMAN_PREBUILT === '1';
const productionE2E = ! localDev && process.env.INSIDE_HUMAN_E2E_PRODUCTION === '1';
const pagesBase = '/Inside-Human-VR/';
export const DEV_URL = localDev ? 'http://127.0.0.1:5180' : `${protocol}://localhost:5173`;
export const PREVIEW_URL = localDev ? DEV_URL : `${protocol}://localhost:4173${pagesBase}`;
const e2eURL = `${protocol}://localhost:4174${pagesBase}`;
// Vite résout outDir par rapport à sa racine src/.
const e2eOutDir = '../node_modules/.cache/inside-human-e2e';

// WebGPU est obligatoire : sous Windows et macOS, on utilise le Chrome installé (vraie carte graphique) ;
// sous Linux (machine d'intégration continue), WebGPU passe par SwiftShader (rendu logiciel).
const linux = process.platform === 'linux';
const args = [ '--enable-unsafe-webgpu' ];
if ( linux ) args.push( '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-angle=swiftshader', '--disable-vulkan-surface' );

export default defineConfig( {
	// Les tests sont rangés avec les scripts de l'application ; les serveurs sont lancés depuis la racine
	// (vite.config.mjs fixe root: 'src').
	testDir: './src/scripts/tests/e2e',
	// Plus de temps sur les serveurs d'intégration continue (2 processeurs, WebGPU en rendu logiciel).
	timeout: process.env.CI ? 900_000 : 90_000,
	expect: { timeout: process.env.CI ? 45_000 : 15_000 },
	// Les tests sont indépendants : en CI, --shard les répartit un par un entre les machines
	// (et non fichier par fichier). Un seul test à la fois par machine (workers: 1).
	fullyParallel: Boolean( process.env.CI ),
	workers: 1,
	// En CI, un test qui échoue est relancé une fois ; Playwright le signale alors comme « flaky » (instable) dans le rapport.
	retries: process.env.CI ? 1 : 0,
	reporter: [ [ 'list' ], [ 'html', { open: 'never' } ] ],

	use: {
		baseURL: productionE2E ? e2eURL : DEV_URL,
		channel: linux ? undefined : 'chrome',
		headless: process.env.HEADLESS === '1',
		viewport: { width: 1280, height: 720 },
		ignoreHTTPSErrors: true,
		launchOptions: { args },
		screenshot: 'only-on-failure',
		// Enregistrer une trace ralentit beaucoup le rendu logiciel : en CI, seulement quand un test est relancé.
		trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure'
	},

	// --bypass-lock : Vite 8.4 refuse par défaut deux serveurs « preview » pour un même projet, or les tests
	// en lancent deux (build de test sur 4174, build publié sur 4173).
	webServer: localDev ? {
		command: 'node src/assets/models/tools/dev-local.mjs',
		url: DEV_URL,
		reuseExistingServer: ! process.env.CI,
	} : [
		productionE2E ? {
			command: `npx vite build --mode e2e --outDir ${e2eOutDir} && npx vite preview --outDir ${e2eOutDir} --base ${pagesBase} --port 4174 --strictPort --bypass-lock`,
			url: e2eURL,
			ignoreHTTPSErrors: true,
			reuseExistingServer: false,
			timeout: 120_000
		} : {
			command: 'npx vite --port 5173 --strictPort',
			url: DEV_URL,
			ignoreHTTPSErrors: true,
			reuseExistingServer: ! process.env.CI,
			timeout: 60_000
		},
		{
			command: `${prebuilt ? '' : 'npx vite build && '}npx vite preview --base ${pagesBase} --port 4173 --strictPort --bypass-lock`,
			url: PREVIEW_URL,
			ignoreHTTPSErrors: true,
			reuseExistingServer: ! process.env.CI,
			timeout: 120_000
		}
	]
} );