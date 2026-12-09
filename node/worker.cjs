'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');

const registry = require('./registry.cjs');
const tasksEngine = require('./tasksEngine.cjs');
const explorerEngine = require('./explorerEngine.cjs');
const ssotEngine = require('./ssotEngine.cjs');
const { ProjectWorkbenchManager } = require('./projectWorkbench.cjs');

const PORT = 60188;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const WEB_DIR = path.resolve(__dirname, '..', 'web');
const TOKEN = crypto.randomBytes(18).toString('base64url');
const wbManager = new ProjectWorkbenchManager();

let httpServer = null;

function sendJson(res, status, data) {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  });
  res.end(body);
}

function sendStatic(res, filePath) {
  const body = fs.readFileSync(filePath);
  const mime = explorerEngine.mimeFor(filePath);
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': String(body.length),
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'",
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 2 * 1024 * 1024) {
        const err = new Error('Request payload too large.');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        const err = new Error('Invalid JSON payload.');
        err.status = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function requireTaskToken(req) {
  const tok = req.headers['x-task-token'] || req.headers['x-studio-token'];
  if (tok !== TOKEN) {
    const err = new Error('请求来源无效。');
    err.status = 403;
    throw err;
  }
}

function requireActiveProject(projectId) {
  const project = registry.getProject(projectId);
  if (!project) {
    const err = new Error('当前没有选中的项目。');
    err.status = 404;
    throw err;
  }
  if (!project.capabilities.exists) {
    const err = new Error(`项目目录不存在：${project.root}`);
    err.status = 404;
    throw err;
  }
  return project;
}

function formatSsotForV2Shell(raw) {
  const slots = (raw.slots || []).map((s) => ({
    id: s.id,
    title: s.title,
    group: s.domain || '正式资产',
    ok: s.ok,
    status: s.ok ? '完好' : s.status,
    active_path: s.path,
    kind: s.kind,
    exists: s.status !== 'missing' && s.status !== 'invalid_path',
    preview_image: s.isImage ? s.path : null,
    variant_count: 0,
  }));
  return {
    state: !raw.exists ? 'missing' : raw.ok ? 'ok' : 'missing',
    registry: {
      exists: raw.exists,
      ok: raw.ok,
      total: raw.total,
      ok_count: raw.okCount,
      errors: raw.errors,
      slots,
    },
  };
}

async function resolveActiveEntryUrl() {
  await ensureHttpServer();
  await wbManager.ensureProxyServer().catch(() => {});
  const state = registry.listProjects();
  const active = state.projects.find((p) => p.id === state.activeProjectId) || null;
  if (active && active.capabilities.workbenchConfig) {
    try {
      const wb = await wbManager.ensureStarted(active);
      if (wb.running && wb.proxyUrl) {
        return { url: wb.proxyUrl, mode: 'embedded-workbench', workbench: wb, state };
      }
    } catch (err) {
      process.stderr.write(`[jupiter-game-studio] Embedded workbench fallback: ${err.message}\n`);
    }
  }
  return { url: ORIGIN + '/', mode: 'unified-v2', workbench: null, state };
}

async function handleHttp(req, res) {
  try {
    const host = req.headers.host;
    if (host !== `127.0.0.1:${PORT}`) {
      return sendJson(res, 403, { error: 'Forbidden host.' });
    }
    const url = new URL(req.url, ORIGIN);
    const pathname = url.pathname;
    const query = Object.fromEntries(url.searchParams.entries());

    // Shared switcher script
    if (pathname === '/__studio/switcher.js' && (req.method === 'GET' || req.method === 'HEAD')) {
      return sendStatic(res, path.join(WEB_DIR, 'switcher.js'));
    }

    // Multi-project registry APIs (shared by both 60188 and 60189 via /__studio/api/*)
    if (pathname === '/__studio/api/projects' && req.method === 'GET') {
      return sendJson(res, 200, registry.listProjects());
    }
    if (pathname === '/__studio/api/projects/probe' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const root = registry.normalizeRoot(body.root);
      return sendJson(res, 200, {
        root,
        defaultName: path.basename(root),
        capabilities: registry.detectProjectCapabilities(root),
      });
    }
    if (pathname === '/__studio/api/projects' && req.method === 'POST') {
      const body = await readJsonBody(req);
      return sendJson(
        res,
        200,
        registry.registerProject({
          name: body.name,
          root: body.root,
          inspectFolders: body.inspectFolders,
          activate: body.activate !== false,
        }),
      );
    }
    if (pathname === '/__studio/api/projects/active' && req.method === 'POST') {
      const body = await readJsonBody(req);
      return sendJson(res, 200, registry.setActiveProject(body.id));
    }
    if (pathname === '/__studio/api/projects/update' && req.method === 'POST') {
      const body = await readJsonBody(req);
      return sendJson(
        res,
        200,
        registry.updateProject(body.id, {
          name: body.name,
          root: body.root,
          inspectFolders: body.inspectFolders,
        }),
      );
    }
    if (pathname === '/__studio/api/projects/remove' && req.method === 'POST') {
      const body = await readJsonBody(req);
      wbManager.stop(body.id);
      return sendJson(res, 200, registry.removeProject(body.id));
    }

    // Health
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, service: 'jupiter-game-studio', origin: ORIGIN, port: PORT });
    }

    // v2 Shell bootstrap: /api/plugins
    if (pathname === '/api/plugins' && req.method === 'GET') {
      const active = registry.getProject();
      if (!active) {
        return sendJson(res, 200, {
          service: 'jupiter-game-studio',
          project: 'Jupiter Studio',
          root: '',
          token: TOKEN,
          hasCanonicalRegistry: false,
          inspectFolders: [],
          plugins: [],
        });
      }
      const plugins = [];
      if (active.capabilities.hasTasks) {
        plugins.push({ id: 'task', label: 'Task', entry: 'view.js', icon: 'board', badge: true });
      }
      plugins.push({ id: 'folders', label: 'Folders', entry: 'view.js', icon: 'folder', badge: false });
      return sendJson(res, 200, {
        service: 'jupiter-game-studio',
        project: active.name,
        root: active.root,
        token: TOKEN,
        hasCanonicalRegistry: Boolean(active.capabilities.canonicalRegistryPath),
        inspectFolders: active.inspectFolders,
        plugins,
      });
    }

    // v2 Task plugin APIs
    if (pathname === '/api/task/badge' && req.method === 'GET') {
      const active = requireActiveProject();
      return sendJson(res, 200, { count: tasksEngine.countOpenTasks(active.root) });
    }
    if (pathname === '/api/task/list' && req.method === 'GET') {
      const active = requireActiveProject();
      return sendJson(res, 200, tasksEngine.listTasks(active.root));
    }
    if (pathname === '/api/task/stamp' && req.method === 'GET') {
      const active = requireActiveProject();
      return sendJson(res, 200, { stamp: tasksEngine.computeStamp(active.root) });
    }
    if (pathname === '/api/task/save' && req.method === 'POST') {
      requireTaskToken(req);
      const body = await readJsonBody(req);
      const active = requireActiveProject();
      return sendJson(res, 200, tasksEngine.saveTask(active.root, body));
    }

    // v2 Folders plugin APIs
    if (pathname === '/api/folders/list' && req.method === 'GET') {
      const active = requireActiveProject();
      return sendJson(res, 200, explorerEngine.listDirectory(active.root, query.dir || ''));
    }
    if (pathname === '/api/folders/search' && req.method === 'GET') {
      const active = requireActiveProject();
      const folders = query.folder ? [query.folder] : active.inspectFolders;
      return sendJson(res, 200, explorerEngine.searchFiles(active.root, folders, query.q || ''));
    }
    if (pathname === '/api/folders/preview' && req.method === 'GET') {
      const active = requireActiveProject();
      return sendJson(res, 200, explorerEngine.readPreview(active.root, query.path || ''));
    }

    // v2 SSOT API
    if (pathname === '/api/ssot/status' && req.method === 'GET') {
      const active = requireActiveProject();
      return sendJson(res, 200, formatSsotForV2Shell(ssotEngine.inspectCanonicalRegistry(active.root)));
    }

    // v2 Shared document, file, and native action APIs
    if (pathname === '/api/document' && req.method === 'GET') {
      const active = requireActiveProject();
      const preview = explorerEngine.readPreview(active.root, query.path || '');
      return sendJson(res, 200, { path: preview.path, text: preview.content || '' });
    }
    if (pathname === '/api/file' && (req.method === 'GET' || req.method === 'HEAD')) {
      const active = requireActiveProject();
      return explorerEngine.streamRawFile(req, res, active.root, query.path || '');
    }
    if (pathname === '/api/action' && req.method === 'POST') {
      requireTaskToken(req);
      const body = await readJsonBody(req);
      const active = requireActiveProject();
      return sendJson(res, 200, explorerEngine.performNativeAction(active.root, body.action, body.path));
    }

    // Static web frontend
    if (req.method === 'GET' || req.method === 'HEAD') {
      const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const target = path.resolve(WEB_DIR, rel);
      if (target.startsWith(WEB_DIR + path.sep) && fs.existsSync(target) && fs.statSync(target).isFile()) {
        return sendStatic(res, target);
      }
      return sendJson(res, 404, { error: 'Not found.' });
    }

    return sendJson(res, 405, { error: 'Method not allowed.' });
  } catch (err) {
    const status = Number.isInteger(err?.status) ? err.status : 400;
    if (!res.headersSent) {
      sendJson(res, status, { error: err?.message || 'Unexpected error.' });
    }
  }
}

function ensureHttpServer() {
  if (httpServer) return Promise.resolve({ origin: ORIGIN, port: PORT });
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      void handleHttp(req, res);
    });
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        resolve({ origin: ORIGIN, port: PORT, reused: true });
      } else {
        reject(err);
      }
    });
    server.listen(PORT, '127.0.0.1', () => {
      httpServer = server;
      resolve({ origin: ORIGIN, port: PORT, reused: false });
    });
  });
}

function reply(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

async function handleRpc(request) {
  const method = request.method;
  const params = request.params || {};

  if (method === 'studio/ensure' || method === 'studio/status') {
    const resolved = await resolveActiveEntryUrl();
    return {
      ok: true,
      url: resolved.url,
      mode: resolved.mode,
      origin: ORIGIN,
      port: PORT,
      activeProjectId: resolved.state.activeProjectId,
      projects: resolved.state.projects.map((p) => ({
        id: p.id,
        name: p.name,
        root: p.root,
        inspectFolders: p.inspectFolders,
        hasTasks: p.capabilities.hasTasks,
        hasCanonicalRegistry: Boolean(p.capabilities.canonicalRegistryPath),
        hasEmbeddedWorkbench: Boolean(p.capabilities.workbenchConfig),
      })),
    };
  }

  if (method === 'studio/ping') {
    await ensureHttpServer();
    return { ok: true, origin: ORIGIN, ts: Date.now() };
  }

  if (method === 'studio/register') {
    await ensureHttpServer();
    const result = registry.registerProject({
      name: params.name,
      root: params.root,
      inspectFolders: params.inspectFolders,
      activate: true,
    });
    const resolved = await resolveActiveEntryUrl();
    return {
      ok: true,
      url: resolved.url,
      mode: resolved.mode,
      project: {
        id: result.project.id,
        name: result.project.name,
        root: result.project.root,
        inspectFolders: result.project.inspectFolders,
      },
      activeProjectId: result.activeProjectId,
    };
  }

  const err = new Error(`Method not found: ${method}`);
  err.code = -32601;
  throw err;
}

ensureHttpServer().catch((err) => {
  process.stderr.write(`[jupiter-game-studio] HTTP server failed: ${err.message}\n`);
});

function cleanup() {
  wbManager.shutdownAll();
  if (httpServer) {
    try {
      httpServer.close();
    } catch {
      // ignore
    }
    httpServer = null;
  }
}

process.on('SIGTERM', () => {
  cleanup();
  process.exit(0);
});
process.on('SIGINT', () => {
  cleanup();
  process.exit(0);
});
process.stdin.on('end', () => {
  cleanup();
  process.exit(0);
});

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return;
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    reply({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  try {
    const result = await handleRpc(request);
    if (request.id !== undefined) {
      reply({ jsonrpc: '2.0', id: request.id, result });
    }
  } catch (err) {
    if (request.id !== undefined) {
      reply({
        jsonrpc: '2.0',
        id: request.id,
        error: { code: err.code || -32000, message: err.message || 'Internal error' },
      });
    }
  }
});
