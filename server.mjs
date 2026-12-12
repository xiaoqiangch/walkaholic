/**
 * Walkaholic unified server entry point for AI Studio (Node.js 22+).
 *
 * Combines:
 *   - /            -> prototype/web/ (Static PWA)
 *   - /api/*       -> account/server/index.mjs (Account, surprises, wallet, photos)
 *   - /admin/api/* -> admin/server/index.mjs (with /admin prefix stripped -> /api/*)
 *   - /admin/*     -> admin/server/index.mjs (POI & moderation admin UI)
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createServer as createAccountServer } from './account/server/index.mjs';
import { createServer as createAdminServer } from './admin/server/index.mjs';

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.dirname(__filename);
const WEB_DIR = path.join(ROOT_DIR, 'prototype', 'web');
const ADMIN_DATA_DIR = path.join(ROOT_DIR, 'admin', 'data');
const ACCOUNT_DATA_DIR = path.join(ROOT_DIR, 'account', 'data');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

const NO_STORE_PATHS = new Set(['/', '/index.html', '/sw.js', '/mapkeys.json', '/pois.json']);

function loadDotEnv(filePath) {
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const index = trimmed.indexOf('=');
      if (index <= 0) continue;
      const key = trimmed.slice(0, index).trim();
      let value = trimmed.slice(index + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch {
    // .env is optional
  }
}

function resolveWebFile(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath || '/');
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const relative = decoded.replace(/^\/+/, '');
  const segments = relative.split('/').filter((segment) => segment.length > 0);
  if (segments.some((segment) => segment === '..' || segment === '.')) return null;

  let target = path.resolve(WEB_DIR, ...segments);
  if (target !== WEB_DIR && !target.startsWith(WEB_DIR + path.sep)) return null;

  if (segments.length === 0 || decoded.endsWith('/')) {
    target = path.join(target, 'index.html');
  }
  return target;
}

function sendText(res, status, text, method = 'GET') {
  const body = Buffer.from(String(text), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  });
  if (method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

function serveWebStatic(req, res, pathname, adminServer) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    sendText(res, 405, 'Method Not Allowed', method);
    return;
  }

  let filePath = resolveWebFile(pathname);
  if (!filePath) {
    sendText(res, 400, 'Bad Request', method);
    return;
  }

  let stat = null;
  try {
    stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      stat = fs.statSync(filePath);
    }
  } catch {
    stat = null;
  }

  if ((!stat || !stat.isFile()) && pathname === '/mapkeys.json') {
    const body = Buffer.from(JSON.stringify(adminServer.mapKeys.publicView()), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store'
    });
    if (method === 'HEAD') {
      res.end();
      return;
    }
    res.end(body);
    return;
  }

  if (!stat || !stat.isFile()) {
    const hasExtension = path.extname(pathname) !== '';
    if (!hasExtension) {
      const fallback = path.join(WEB_DIR, 'index.html');
      try {
        stat = fs.statSync(fallback);
        filePath = fallback;
      } catch {
        stat = null;
      }
    }
  }

  if (!stat || !stat.isFile()) {
    sendText(res, 404, 'Not Found', method);
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const isProd = process.env.NODE_ENV === 'production';
  const cacheControl = NO_STORE_PATHS.has(pathname) || ext === '.html'
    ? 'no-store'
    : (isProd ? 'public, max-age=604800' : 'no-cache');

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
    'X-Walkaholic-App': '1'
  });

  if (method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) sendText(res, 500, 'Internal Server Error', method);
    else res.destroy();
  });
  stream.pipe(res);
}

loadDotEnv(path.join(ROOT_DIR, '.env'));
loadDotEnv(path.join(ROOT_DIR, 'account', '.env'));
loadDotEnv(path.join(ROOT_DIR, 'admin', '.env'));

function resolvePort() {
  const rawPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  const defaultAppPort = Number(process.env.DEFAULT_APP_PORT) || 3000;
  if (Number.isFinite(rawPort) && rawPort > 0) {
    if (Number.isFinite(nginxPort) && nginxPort > 0 && rawPort === nginxPort) {
      return defaultAppPort;
    }
    return rawPort;
  }
  return defaultAppPort;
}

const port = resolvePort();
const host = process.env.HOST || '0.0.0.0';

const accountDataDir = process.env.WA_ACCOUNT_DATA_DIR || ACCOUNT_DATA_DIR;
const adminDataDir = process.env.WA_DATA_DIR || process.env.BW_DATA_DIR || ADMIN_DATA_DIR;
fs.mkdirSync(accountDataDir, { recursive: true });
fs.mkdirSync(adminDataDir, { recursive: true });

const accountServer = createAccountServer({
  dataDir: accountDataDir,
  env: process.env
});

const adminServer = createAdminServer({
  dataDir: adminDataDir,
  exportPath: process.env.WA_EXPORT_PATH || process.env.BW_EXPORT_PATH || path.join(WEB_DIR, 'pois.json'),
  accountDbPath: accountServer.store.dbPath,
  env: process.env
});

const server = http.createServer((req, res) => {
  let parsedUrl;
  try {
    parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
  } catch {
    sendText(res, 400, 'Bad Request', req.method || 'GET');
    return;
  }

  const pathname = parsedUrl.pathname;

  if (pathname === '/admin/api' || pathname.startsWith('/admin/api/')) {
    req.url = (req.url || '/').replace(/^\/admin/, '') || '/';
    adminServer.emit('request', req, res);
    return;
  }

  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    adminServer.emit('request', req, res);
    return;
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    accountServer.emit('request', req, res);
    return;
  }

  serveWebStatic(req, res, pathname, adminServer);
});

server.listen(port, host, () => {
  console.log(`Walkaholic running at http://localhost:${port}/ (listening on ${host}:${port})`);
  console.log(`  Web PWA   http://localhost:${port}/`);
  console.log(`  Account   http://localhost:${port}/api/health`);
  console.log(`  Admin UI  http://localhost:${port}/admin/`);
  if (adminServer.auth && adminServer.auth.passwordSource === 'generated') {
    console.log('  ' + adminServer.auth.getExitWarning());
  }
});

server.on('error', (error) => {
  console.error('Server failed to start:', error.message);
  try { adminServer.emit('close'); } catch {}
  try { accountServer.emit('close'); } catch {}
  process.exit(1);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const forceTimer = setTimeout(() => {
    try { adminServer.emit('close'); } catch {}
    try { accountServer.emit('close'); } catch {}
    process.exit(0);
  }, 1000);
  forceTimer.unref();

  server.close(() => {
    try { adminServer.emit('close'); } catch {}
    try { accountServer.emit('close'); } catch {}
    process.exit(0);
  });
  if (typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
