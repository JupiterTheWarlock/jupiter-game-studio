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
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self' cindy-mcp-app:",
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
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self' http://127.0.0.1:60189; frame-ancestors 'self' cindy-mcp-app:; object-src 'none'; base-uri 'none'; form-action 'none'",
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

function requireToken(req) {
  if (req.headers['x-studio-token'] !== TOKEN) {
    const err = new Error('Invalid studio token.');
    err.status = 403;
    throw err;
  }
}

function requireProject(projectId) {
  const project = registry.getProject(projectId);
  if (!project) {
    const err = new Error('No project selected or project not found.');
    err.status = 404;
    throw err;
  }
  if (!project.capabilities.exists) {
    const err = new Error(`Project directory does not exist: ${project.root}`);
    err.status = 404;
    throw err;
  }
  return project;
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

    // Health & Bootstrap
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        service: 'jupiter-game-studio',
        origin: ORIGIN,
        port: PORT,
      });
    }

    if (req.method === 'GET' && pathname === '/api/bootstrap') {
      const state = registry.listProjects();
      const active = state.projects.find((p) => p.id === state.activeProjectId) || null;
      return sendJson(res, 200, {
        service: 'jupiter-game-studio',
        origin: ORIGIN,
        token: TOKEN,
        activeProjectId: state.activeProjectId,
        configPath: state.configPath,
        projects: state.projects,
        workbench: active ? wbManager.getStatus(active) : { available: false, running: false },
      });
    }

    // Project registry APIs
    if (pathname === '/api/projects' && req.method === 'GET') {
      return sendJson(res, 200, registry.listProjects());
    }

    if (pathname === '/api/projects/probe' && req.method === 'POST') {
      requireToken(req);
      const body = await readJsonBody(req);
      const root = registry.normalizeRoot(body.root);
      const capabilities = registry.detectProjectCapabilities(root);
      return sendJson(res, 200, {
        root,
        defaultName: path.basename(root),
        capabilities,
      });
    }

    if (pathname === '/api/projects' && req.method === 'POST') {
      requireToken(req);
      const body = await readJsonBody(req);
      const result = registry.registerProject({
        name: body.name,
        root: body.root,
        inspectFolders: body.inspectFolders,
        activate: body.activate !== false,
      });
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/projects/active' && req.method === 'POST') {
      requireToken(req);
      const body = await readJsonBody(req);
      const state = registry.setActiveProject(body.id);
      const active = state.projects.find((p) => p.id === state.activeProjectId) || null;
      return sendJson(res, 200, {
        ...state,
        workbench: active ? wbManager.getStatus(active) : { available: false, running: false },
      });
    }

    if (pathname === '/api/projects/update' && req.method === 'POST') {
      requireToken(req);
      const body = await readJsonBody(req);
      const result = registry.updateProject(body.id, {
        name: body.name,
        root: body.root,
        inspectFolders: body.inspectFolders,
      });
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/projects/remove' && req.method === 'POST') {
      requireToken(req);
      const body = await readJsonBody(req);
      wbManager.stop(body.id);
      return sendJson(res, 200, registry.removeProject(body.id));
    }

    // Tasks APIs
    if (pathname === '/api/tasks/list' && req.method === 'GET') {
      const project = requireProject(query.projectId);
      return sendJson(res, 200, tasksEngine.listTasks(project.root));
    }

    if (pathname === '/api/tasks/stamp' && req.method === 'GET') {
      const project = requireProject(query.projectId);
      return sendJson(res, 200, { stamp: tasksEngine.computeStamp(project.root) });
    }

    if (pathname === '/api/tasks/save' && req.method === 'POST') {
      requireToken(req);
      const body = await readJsonBody(req);
      const project = requireProject(body.projectId);
      return sendJson(res, 200, tasksEngine.saveTask(project.root, body));
    }

    // Explorer APIs
    if (pathname === '/api/explorer/list' && req.method === 'GET') {
      const project = requireProject(query.projectId);
      return sendJson(res, 200, explorerEngine.listDirectory(project.root, query.dir || ''));
    }

    if (pathname === '/api/explorer/search' && req.method === 'GET') {
      const project = requireProject(query.projectId);
      const folders = query.folder ? [query.folder] : project.inspectFolders;
      return sendJson(res, 200, explorerEngine.searchFiles(project.root, folders, query.q || ''));
    }

    if (pathname === '/api/explorer/preview' && req.method === 'GET') {
      const project = requireProject(query.projectId);
      return sendJson(res, 200, explorerEngine.readPreview(project.root, query.path || ''));
    }

    if (pathname === '/api/file' && (req.method === 'GET' || req.method === 'HEAD')) {
      const project = requireProject(query.projectId);
      return explorerEngine.streamRawFile(req, res, project.root, query.path || '');
    }

    if (pathname === '/api/action' && req.method === 'POST') {
      requireToken(req);
      const body = await readJsonBody(req);
      const project = requireProject(body.projectId);
      return sendJson(res, 200, explorerEngine.performNativeAction(project.root, body.action, body.path));
    }

    // Canonical Assets (SSOT) APIs
    if (pathname === '/api/ssot/status' && req.method === 'GET') {
      const project = requireProject(query.projectId);
      return sendJson(res, 200, ssotEngine.inspectCanonicalRegistry(project.root));
    }

    // Embedded Project Workbench APIs
    if (pathname === '/api/workbench/status' && req.method === 'GET') {
      const project = requireProject(query.projectId);
      return sendJson(res, 200, wbManager.getStatus(project));
    }

    if (pathname === '/api/workbench/ensure' && req.method === 'POST') {
      requireToken(req);
      const body = await readJsonBody(req);
      const project = requireProject(body.projectId);
      const status = await wbManager.ensureStarted(project);
      return sendJson(res, 200, status);
    }

    if (pathname === '/api/workbench/restart' && req.method === 'POST') {
      requireToken(req);
      const body = await readJsonBody(req);
      const project = requireProject(body.projectId);
      const status = await wbManager.restart(project);
      return sendJson(res, 200, status);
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
        // Another instance is already running on PORT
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
    const info = await ensureHttpServer();
    await wbManager.ensureProxyServer().catch(() => {});
    const state = registry.listProjects();
    return {
      ok: true,
      url: info.origin + '/',
      origin: info.origin,
      port: info.port,
      activeProjectId: state.activeProjectId,
      projects: state.projects.map((p) => ({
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
    return {
      ok: true,
      url: ORIGIN + '/',
      project: {
        id: result.project.id,
        name: result.project.name,
        root: result.project.root,
        inspectFolders: result.project.inspectFolders,
      },
      activeProjectId: result.activeProjectId,
    };
  }

  if (method === 'studio/probe') {
    const root = registry.normalizeRoot(params.root);
    return {
      ok: true,
      root,
      defaultName: path.basename(root),
      capabilities: registry.detectProjectCapabilities(root),
    };
  }

  const err = new Error(`Method not found: ${method}`);
  err.code = -32601;
  throw err;
}

// Start HTTP server eagerly when worker spawns so sidebar opens fast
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
