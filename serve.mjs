#!/usr/bin/env node
/** Static file server for local use: node serve.mjs [port]. Binds to localhost only. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const port = Number(process.argv[2] ?? process.env.PORT ?? 8080);

createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://localhost');
    const file = join(ROOT, decodeURIComponent(pathname.endsWith('/') ? `${pathname}index.html` : pathname));
    const hidden = file.slice(ROOT.length).split(sep).some((part) => part.startsWith('.'));
    if (!file.startsWith(ROOT) || hidden) throw new Error('outside root');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found\n');
  }
}).listen(port, '127.0.0.1', () => console.log(`caustic-forge on http://localhost:${port}/`));
