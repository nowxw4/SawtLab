/** Shows the finished folder on this computer the way Cloudflare Pages does: without .html in the address, and with 404.html. */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { extname, join, resolve, sep } from 'node:path';

import { FakeBucket } from '../server/fake-bucket.mjs';
import worker from '../server/worker.js';

// Online storage in memory, with the invite code try-it: it is gone when this stops.
const storage = { BUCKET: new FakeBucket(), INVITE: 'try-it' };
const site = resolve(import.meta.dirname, '..', process.argv[2] ?? '../SawtLab-website');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.zip': 'application/zip', '.json': 'application/json' };
createServer(async (request, response) => {
  const { pathname, search } = new URL(request.url, 'http://localhost');
  if (pathname.startsWith('/api/')) {
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : Readable.toWeb(request);
    const got = await worker.fetch(new Request(`http://localhost${request.url}`, { method: request.method, headers: request.headers, body, duplex: 'half' }), storage);
    response.writeHead(got.status, Object.fromEntries(got.headers)).end(Buffer.from(await got.arrayBuffer()));
    return;
  }
  if (/^\/_(worker|routes|headers)/.test(pathname)) { response.writeHead(404).end(); return; }
  const short = pathname.replace(/(^|\/)index\.html$|\.html$/, '$1');
  if (short !== pathname) { response.writeHead(308, { location: short + search }).end(); return; }
  const path = join(site, decodeURIComponent(pathname));
  const tries = pathname.endsWith('/') ? [join(path, 'index.html')] : [path, `${path}.html`];
  for (const file of tries) {
    if (!file.startsWith(site + sep)) break;
    const body = await readFile(file).catch(() => null);
    if (body) { response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' }).end(body); return; }
  }
  response.writeHead(404, { 'content-type': TYPES['.html'] }).end(await readFile(join(site, '404.html')));
}).listen(Number(process.env.PORT ?? 5180), '127.0.0.1');
