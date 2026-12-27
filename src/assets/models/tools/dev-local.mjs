import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = await realpath(fileURLToPath(new URL('../../../', import.meta.url)));
const port = Number(process.argv[2] ?? 5180);
const iwerPath = '/_local/iwer.mjs';
const iwerFile = new URL('../../../../node_modules/iwer/build/iwer.module.min.js', import.meta.url);
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.png': 'image/png',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

function send(req, res, type, body) {
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  }).end(req.method === 'HEAD' ? undefined : body);
}

createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname === iwerPath) {
      send(req, res, types['.mjs'], await readFile(iwerFile));
      return;
    }
    const name = pathname === '/' ? 'index.html' : pathname.slice(1);
    const file = await realpath(resolve(root, name));
    const path = relative(root, file).split(sep).join('/');
    const allowed = /^(assets|pages|scripts|styles)\//.test(path)
      || ['index.html', 'sw.mjs', 'manifest.webmanifest'].includes(path);
    if (!allowed || path.split('/').some((part) => part.startsWith('.'))) {
      res.writeHead(404).end();
      return;
    }
    const extension = extname(file);
    let body = await readFile(file);
    if (path === 'index.html') {
      // Le serveur sans Vite résout l’import dynamique d’IWER depuis son bundle ESM local.
      body = Buffer.from(body.toString('utf8').replace('"imports": {', `"imports": {\n    "iwer": "${iwerPath}",`));
    } else if (path.startsWith('scripts/') && extension === '.mjs') {
      body = Buffer.concat([Buffer.from('import.meta.env = { BASE_URL: "/", DEV: true, PROD: false, MODE: "development", SSR: false };\n'), body]);
    }
    send(req, res, types[extension] ?? 'application/octet-stream', body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`));
