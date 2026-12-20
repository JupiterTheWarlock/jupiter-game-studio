'use strict';

const http = require('node:http');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');

const PORT = 60188;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const SERVER_PY = path.resolve(__dirname, '..', 'studio', 'server.py');

let child = null;
let startPromise = null;

function httpRequest(method, pathname, body) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: PORT,
        path: pathname,
        method,
        headers: {
          Host: `127.0.0.1:${PORT}`,
          Origin: ORIGIN,
          ...(payload
            ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) }
            : {}),
        },
        timeout: 4000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // non-json
          }
          resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 400, json, text });
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Request timeout'));
    });
    if (payload) req.write(payload);
    req.end();
  });
}

async function isHealthy() {
  try {
    const res = await httpRequest('GET', '/api/health');
    return Boolean(res.ok && res.json?.service === 'jupiter-game-studio');
  } catch {
    return false;
  }
}

function spawnPythonServer() {
  const candidates =
    process.platform === 'win32'
      ? [
          { cmd: 'py', args: ['-3', SERVER_PY, '--port', String(PORT)] },
          { cmd: 'python', args: [SERVER_PY, '--port', String(PORT)] },
        ]
      : [
          { cmd: 'python3', args: [SERVER_PY, '--port', String(PORT)] },
          { cmd: 'python', args: [SERVER_PY, '--port', String(PORT)] },
        ];

  return new Promise((resolve, reject) => {
    let index = 0;
    const tryNext = () => {
      if (index >= candidates.length) {
        reject(new Error('Python 3.10+ is required to run Jupiter Game Studio.'));
        return;
      }
      const { cmd, args } = candidates[index++];
      const logs = [];
      const proc = spawn(cmd, args, {
        cwd: path.dirname(SERVER_PY),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      proc.stdout.on('data', (c) => logs.push(c.toString('utf8').trim()));
      proc.stderr.on('data', (c) => logs.push(c.toString('utf8').trim()));

      let settled = false;
      proc.on('error', () => {
        if (!settled) {
          settled = true;
          tryNext();
        }
      });
      proc.on('exit', (code) => {
        if (child === proc) child = null;
        if (!settled) {
          settled = true;
          reject(new Error(`Studio server exited (code ${code}): ${logs.slice(-3).join(' ')}`));
        }
      });

      const deadline = Date.now() + 12000;
      const poll = async () => {
        if (settled) return;
        if (await isHealthy()) {
          settled = true;
          child = proc;
          resolve({ origin: ORIGIN, port: PORT });
          return;
        }
        if (Date.now() >= deadline) {
          settled = true;
          try {
            proc.kill();
          } catch {
            // ignore
          }
          reject(new Error(`Studio server did not become ready on port ${PORT}. ${logs.slice(-3).join(' ')}`));
          return;
        }
        setTimeout(() => void poll(), 200);
      };
      setTimeout(() => void poll(), 150);
    };
    tryNext();
  });
}

async function ensureServer() {
  if (await isHealthy()) return { origin: ORIGIN, port: PORT };
  if (!startPromise) {
    startPromise = spawnPythonServer().finally(() => {
      startPromise = null;
    });
  }
  return startPromise;
}

function reply(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleRpc(req) {
  const method = req.method;
  const params = req.params || {};

  if (method === 'studio/ensure' || method === 'studio/status') {
    await ensureServer();
    const listRes = await httpRequest('GET', '/__studio/api/projects');
    const state = listRes.json || { activeProjectId: null, projects: [] };
    return {
      ok: true,
      url: ORIGIN + '/',
      origin: ORIGIN,
      port: PORT,
      activeProjectId: state.activeProjectId,
      projects: (state.projects || []).map((p) => ({
        id: p.id,
        name: p.name,
        root: p.root,
        inspectFolders: p.inspectFolders,
        icon: p.icon || null,
        hasTasks: Boolean(p.capabilities?.hasTasks),
        hasPublishing: Boolean(p.capabilities?.hasPublishing),
        hasCanonicalRegistry: Boolean(p.capabilities?.canonicalRegistryPath),
      })),
    };
  }

  if (method === 'studio/ping') {
    await ensureServer();
    return { ok: true, origin: ORIGIN, ts: Date.now() };
  }

  if (method === 'studio/register') {
    await ensureServer();
    const res = await httpRequest('POST', '/__studio/api/projects', {
      name: params.name,
      root: params.root,
      inspectFolders: params.inspectFolders,
      icon: params.icon,
      activate: true,
    });
    if (!res.ok) throw new Error(res.json?.error || `HTTP ${res.status}`);
    const data = res.json || {};
    return {
      ok: true,
      url: ORIGIN + '/',
      project: {
        id: data.project?.id,
        name: data.project?.name,
        root: data.project?.root,
        inspectFolders: data.project?.inspectFolders,
        icon: data.project?.icon || null,
      },
      activeProjectId: data.activeProjectId,
    };
  }

  const err = new Error(`Method not found: ${method}`);
  err.code = -32601;
  throw err;
}

function cleanup() {
  if (child) {
    try {
      child.kill();
    } catch {
      // ignore
    }
    child = null;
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

// Warm start eagerly when worker spawns
void ensureServer().catch((err) => {
  process.stderr.write(`[jupiter-game-studio] startup error: ${err.message}\n`);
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
