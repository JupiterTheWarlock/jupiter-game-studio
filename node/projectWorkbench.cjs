'use strict';

const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PROXY_PORT = 60189;
const MAIN_PORT = 60188;
const WEB_DIR = path.resolve(__dirname, '..', 'web');

function findFreePort(startPort = 60210) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => {
      if (startPort < 60900) resolve(findFreePort(startPort + 1));
      else {
        const fallback = net.createServer();
        fallback.listen(0, '127.0.0.1', () => {
          const port = fallback.address().port;
          fallback.close(() => resolve(port));
        });
      }
    });
    server.listen(startPort, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function httpProbe(urlStr, timeoutMs = 1200) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    try {
      const u = new URL(urlStr);
      const req = http.request(
        {
          hostname: u.hostname,
          port: u.port,
          path: u.pathname + u.search,
          method: 'GET',
          headers: { Host: u.host, Origin: u.origin },
          timeout: timeoutMs,
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => {
            if (chunks.length < 32) chunks.push(c);
          });
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let json = null;
            try {
              json = JSON.parse(text);
            } catch {
              // non-json
            }
            done({ ok: res.statusCode >= 200 && res.statusCode < 400, status: res.statusCode, json, text });
          });
        },
      );
      req.on('error', () => done({ ok: false }));
      req.on('timeout', () => {
        req.destroy();
        done({ ok: false });
      });
      req.end();
    } catch {
      done({ ok: false });
    }
  });
}

function sameRoot(a, b) {
  if (!a || !b) return false;
  return path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase();
}

function resolvePythonLauncher() {
  if (process.platform === 'win32') {
    return { cmd: 'py', prefixArgs: ['-3'] };
  }
  return { cmd: 'python3', prefixArgs: [] };
}

class ProjectWorkbenchManager {
  constructor() {
    this.instances = new Map();
    this.activeProxyTarget = null;
    this.proxyServer = null;
    this.proxyPort = PROXY_PORT;
  }

  ensureProxyServer() {
    if (this.proxyServer) return Promise.resolve(this.proxyPort);
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => this.handleProxyRequest(req, res));
      server.on('error', (err) => {
        if (err.code === 'EADDRINUSE') {
          this.proxyServer = null;
          resolve(this.proxyPort);
        } else {
          reject(err);
        }
      });
      server.listen(this.proxyPort, '127.0.0.1', () => {
        this.proxyServer = server;
        resolve(this.proxyPort);
      });
    });
  }

  forwardToMainStudio(req, res) {
    const headers = { ...req.headers, host: `127.0.0.1:${MAIN_PORT}` };
    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: MAIN_PORT,
        path: req.url,
        method: req.method,
        headers,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );
    proxyReq.on('error', (err) => {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message }));
    });
    req.pipe(proxyReq);
  }

  handleProxyRequest(req, res) {
    const pathname = (req.url || '/').split('?')[0];

    // Serve shared v2 project switcher script and studio project registry APIs on the same origin
    if (pathname === '/__studio/switcher.js' && (req.method === 'GET' || req.method === 'HEAD')) {
      const body = fs.readFileSync(path.join(WEB_DIR, 'switcher.js'));
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Content-Length': String(body.length),
        'Cache-Control': 'no-cache',
      });
      if (req.method === 'HEAD') res.end();
      else res.end(body);
      return;
    }

    if (pathname.startsWith('/__studio/api/')) {
      this.forwardToMainStudio(req, res);
      return;
    }

    const target = this.activeProxyTarget;
    if (!target) {
      res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;padding:24px;background:#0f1012;color:#a0a2a8">No embedded project workbench is active.</body>');
      return;
    }

    const upstreamHost = `127.0.0.1:${target.port}`;
    const upstreamOrigin = `http://${upstreamHost}`;
    const proxyOrigin = `http://127.0.0.1:${this.proxyPort}`;

    const headers = { ...req.headers };
    headers.host = upstreamHost;
    delete headers['accept-encoding'];
    if (typeof headers.origin === 'string' && headers.origin.startsWith(proxyOrigin)) {
      headers.origin = upstreamOrigin;
    }
    if (typeof headers.referer === 'string' && headers.referer.startsWith(proxyOrigin)) {
      headers.referer = upstreamOrigin + headers.referer.slice(proxyOrigin.length);
    }

    const shouldInjectSwitcher = req.method === 'GET' && (pathname === '/' || pathname === '/index.html');

    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: target.port,
        path: req.url,
        method: req.method,
        headers,
      },
      (proxyRes) => {
        const outHeaders = { ...proxyRes.headers };
        delete outHeaders['x-frame-options'];
        const cspKey = Object.keys(outHeaders).find((k) => k.toLowerCase() === 'content-security-policy');
        if (cspKey && typeof outHeaders[cspKey] === 'string') {
          const cleaned = outHeaders[cspKey]
            .replace(/;?\s*frame-ancestors\s+[^;]+/gi, '')
            .replace(/^;\s*/, '')
            .trim();
          if (cleaned) outHeaders[cspKey] = cleaned;
          else delete outHeaders[cspKey];
        }
        if (typeof outHeaders.location === 'string' && outHeaders.location.startsWith(upstreamOrigin)) {
          outHeaders.location = proxyOrigin + outHeaders.location.slice(upstreamOrigin.length);
        }

        const ct = String(outHeaders['content-type'] || '').toLowerCase();
        if (shouldInjectSwitcher && proxyRes.statusCode === 200 && ct.includes('text/html')) {
          const chunks = [];
          proxyRes.on('data', (c) => chunks.push(c));
          proxyRes.on('end', () => {
            let html = Buffer.concat(chunks).toString('utf8');
            const tag = '<script type="module" src="/__studio/switcher.js"></script>';
            if (!html.includes('/__studio/switcher.js')) {
              html = html.includes('</body>') ? html.replace('</body>', `${tag}\n</body>`) : html + tag;
            }
            const out = Buffer.from(html, 'utf8');
            delete outHeaders['content-encoding'];
            outHeaders['content-length'] = String(out.length);
            res.writeHead(200, outHeaders);
            res.end(out);
          });
          return;
        }

        res.writeHead(proxyRes.statusCode || 502, outHeaders);
        proxyRes.pipe(res);
      },
    );

    proxyReq.on('error', (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end(`Project workbench upstream error: ${err.message}`);
    });

    req.pipe(proxyReq);
  }

  getStatus(project) {
    const wb = project?.capabilities?.workbenchConfig;
    if (!wb) {
      return { available: false, running: false };
    }
    const inst = this.instances.get(project.id);
    return {
      available: true,
      running: Boolean(inst && inst.running),
      title: wb.title || 'Project Workbench',
      source: wb.source,
      port: inst?.port || wb.port || null,
      directUrl: inst?.origin ? `${inst.origin}/` : null,
      proxyUrl: inst?.running ? `http://127.0.0.1:${this.proxyPort}/` : null,
    };
  }

  async ensureStarted(project) {
    const wb = project?.capabilities?.workbenchConfig;
    if (!wb) {
      throw new Error('This project does not declare an embedded workbench.');
    }
    await this.ensureProxyServer();

    const existing = this.instances.get(project.id);
    if (existing && existing.port) {
      const check = await httpProbe(`http://127.0.0.1:${existing.port}${wb.healthPath || '/'}`);
      if (check.ok) {
        existing.running = true;
        this.activeProxyTarget = { projectId: project.id, port: existing.port, origin: existing.origin };
        return this.getStatus(project);
      }
    }

    if (wb.url) {
      const parsed = new URL(wb.url);
      if (!['127.0.0.1', 'localhost'].includes(parsed.hostname)) {
        throw new Error('Embedded workbench URL must point to loopback.');
      }
      const port = Number(parsed.port || 80);
      const check = await httpProbe(wb.url);
      if (!check.ok) {
        throw new Error(`Configured workbench URL is not reachable: ${wb.url}`);
      }
      this.instances.set(project.id, {
        port,
        origin: `http://127.0.0.1:${port}`,
        running: true,
        startedByUs: false,
        child: null,
      });
      this.activeProxyTarget = { projectId: project.id, port, origin: `http://127.0.0.1:${port}` };
      return this.getStatus(project);
    }

    let targetPort = wb.port || 0;
    if (targetPort) {
      const probe = await httpProbe(`http://127.0.0.1:${targetPort}${wb.healthPath || '/'}`);
      if (probe.ok) {
        if (!probe.json?.root || sameRoot(probe.json.root, project.root)) {
          const origin = `http://127.0.0.1:${targetPort}`;
          this.instances.set(project.id, {
            port: targetPort,
            origin,
            running: true,
            startedByUs: false,
            child: null,
          });
          this.activeProxyTarget = { projectId: project.id, port: targetPort, origin };
          return this.getStatus(project);
        }
        targetPort = await findFreePort(60210);
      }
    } else {
      targetPort = await findFreePort(60210);
    }

    let cmd;
    let args;
    if (Array.isArray(wb.command) && wb.command.length > 0) {
      cmd = wb.command[0];
      args = wb.command
        .slice(1)
        .map((a) => String(a).replace(/\{port\}/g, String(targetPort)).replace(/\{root\}/g, project.root));
    } else if (wb.script) {
      const scriptAbs = path.resolve(project.root, wb.script);
      if (!fs.existsSync(scriptAbs)) {
        throw new Error(`Workbench script not found: ${wb.script}`);
      }
      const py = resolvePythonLauncher();
      cmd = py.cmd;
      args = [...py.prefixArgs, scriptAbs, '--root', project.root, '--port', String(targetPort)];
    } else {
      throw new Error('Workbench configuration has neither command nor script.');
    }

    const logs = [];
    const child = spawn(cmd, args, {
      cwd: project.root,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const recordLog = (chunk) => {
      const text = chunk.toString('utf8').trim();
      if (text) {
        logs.push(text);
        if (logs.length > 20) logs.shift();
      }
    };
    child.stdout.on('data', recordLog);
    child.stderr.on('data', recordLog);

    let exited = false;
    let exitCode = null;
    child.on('exit', (code) => {
      exited = true;
      exitCode = code;
      const cur = this.instances.get(project.id);
      if (cur && cur.child === child) {
        cur.running = false;
        cur.child = null;
      }
    });

    const origin = `http://127.0.0.1:${targetPort}`;
    const healthUrl = `${origin}${wb.healthPath || '/'}`;
    const deadline = Date.now() + 12000;
    let ready = false;
    while (Date.now() < deadline && !exited) {
      const probe = await httpProbe(healthUrl, 800);
      if (probe.ok) {
        ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    if (!ready) {
      try {
        child.kill();
      } catch {
        // ignore
      }
      const tail = logs.slice(-4).join(' | ');
      throw new Error(
        exited
          ? `Project workbench exited early (code ${exitCode}). ${tail}`
          : `Project workbench did not become ready on port ${targetPort}. ${tail}`,
      );
    }

    this.instances.set(project.id, {
      port: targetPort,
      origin,
      running: true,
      startedByUs: true,
      child,
      logs,
    });
    this.activeProxyTarget = { projectId: project.id, port: targetPort, origin };
    return this.getStatus(project);
  }

  async restart(project) {
    this.stop(project.id);
    return this.ensureStarted(project);
  }

  stop(projectId) {
    const inst = this.instances.get(projectId);
    if (inst?.child && inst.startedByUs) {
      try {
        inst.child.kill();
      } catch {
        // ignore
      }
    }
    this.instances.delete(projectId);
    if (this.activeProxyTarget?.projectId === projectId) {
      this.activeProxyTarget = null;
    }
  }

  shutdownAll() {
    for (const [id] of this.instances) {
      this.stop(id);
    }
    if (this.proxyServer) {
      try {
        this.proxyServer.close();
      } catch {
        // ignore
      }
      this.proxyServer = null;
    }
  }
}

module.exports = {
  PROXY_PORT,
  ProjectWorkbenchManager,
};
