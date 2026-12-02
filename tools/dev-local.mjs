import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = await realpath(fileURLToPath(new URL('..', import.meta.url)));
const port = Number(process.argv[2] ?? 5180);
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.png': 'image/png',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const name = pathname === '/' ? 'index.html' : pathname.slice(1);
    const source = name.startsWith('src/') || name.startsWith('sandbox/');
    const entry = name === 'index.html' || name === 'styles.css';
    const base = source || entry ? root : resolve(root, 'public');
    const file = await realpath(resolve(base, name));
    const path = relative(base, file).split(sep).join('/');
    const allowed = source ? /^(src|sandbox)\//.test(path) : entry ? path === name : !path.startsWith('..');
    if (!allowed || path.split('/').some((part) => part.startsWith('.'))) {
      res.writeHead(404).end();
      return;
    }
    const extension = extname(file);
    const content = await readFile(file);
    const body = source && extension === '.mjs'
      ? Buffer.concat([Buffer.from('import.meta.env = { BASE_URL: "/", DEV: true, PROD: false, MODE: "development", SSR: false };\n'), content])
      : content;
    res.writeHead(200, {
      'Content-Type': types[extension] ?? 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
    }).end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`));
