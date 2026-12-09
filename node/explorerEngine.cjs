'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'Library',
  'Temp',
  'Logs',
  'Obj',
  'obj',
  '__pycache__',
  '.utmp',
  '.vs',
  '.idea',
]);

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.yaml': 'text/plain; charset=utf-8',
  '.yml': 'text/plain; charset=utf-8',
  '.xml': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf',
};

const TEXT_EXTS = new Set([
  '.md', '.txt', '.json', '.yaml', '.yml', '.xml', '.csv', '.log',
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.css', '.html', '.htm',
  '.py', '.cs', '.shader', '.hlsl', '.glsl', '.gd', '.lua', '.toml', '.ini', '.sh', '.cmd', '.ps1',
]);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']);
const VIDEO_EXTS = new Set(['.mp4', '.webm']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg']);
const SAFE_OPEN_EXTS = new Set([
  ...IMAGE_EXTS,
  ...VIDEO_EXTS,
  ...AUDIO_EXTS,
  '.md', '.txt', '.json', '.pdf', '.html', '.htm', '.csv', '.log', '.yaml', '.yml',
]);

function mimeFor(filePath) {
  return MIME_MAP[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function classifyFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.md') return 'markdown';
  if (ext === '.json') return 'json';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (ext === '.pdf') return 'pdf';
  if (TEXT_EXTS.has(ext)) return 'text';
  return 'binary';
}

function resolveSafePath(root, relPath, { allowDirectory = false } = {}) {
  if (typeof relPath !== 'string' || !relPath.trim() || path.isAbsolute(relPath)) {
    const err = new Error('Please provide a project-relative path.');
    err.status = 400;
    throw err;
  }
  const abs = path.resolve(root, relPath);
  const rel = path.relative(root, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    const err = new Error('Path escapes project root.');
    err.status = 403;
    throw err;
  }
  const parts = rel.split(path.sep);
  if (parts.some((p) => p === '.git' || p === 'node_modules')) {
    const err = new Error('Protected directory cannot be accessed.');
    err.status = 403;
    throw err;
  }
  const base = path.basename(abs).toLowerCase();
  if (base.startsWith('.env') || base.endsWith('.pem') || base.endsWith('.key')) {
    const err = new Error('Sensitive credential file is blocked.');
    err.status = 403;
    throw err;
  }
  if (!fs.existsSync(abs)) {
    const err = new Error('File or folder not found.');
    err.status = 404;
    throw err;
  }
  const stat = fs.statSync(abs);
  if (!allowDirectory && !stat.isFile()) {
    const err = new Error('Target is not a file.');
    err.status = 400;
    throw err;
  }
  return { abs, rel: rel.split(path.sep).join('/'), stat };
}

function listDirectory(root, relDir = '', { maxEntries = 400 } = {}) {
  const absDir = relDir ? resolveSafePath(root, relDir, { allowDirectory: true }).abs : root;
  const stat = fs.statSync(absDir);
  if (!stat.isDirectory()) {
    const err = new Error('Target is not a directory.');
    err.status = 400;
    throw err;
  }
  const rawEntries = fs.readdirSync(absDir, { withFileTypes: true });
  const items = [];
  for (const entry of rawEntries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    if (entry.name.startsWith('.env')) continue;
    const childAbs = path.join(absDir, entry.name);
    const childRel = path.relative(root, childAbs).split(path.sep).join('/');
    let childStat;
    try {
      childStat = fs.statSync(childAbs);
    } catch {
      continue;
    }
    const isDir = childStat.isDirectory();
    items.push({
      name: entry.name,
      path: childRel,
      type: isDir ? 'dir' : 'file',
      kind: isDir ? 'dir' : classifyFile(childAbs),
      size: isDir ? 0 : childStat.size,
      mtime: childStat.mtimeMs,
    });
  }
  items.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
  return {
    dir: relDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
    truncated: items.length > maxEntries,
    items: items.slice(0, maxEntries),
  };
}

function searchFiles(root, baseFolders, query, { maxResults = 120 } = {}) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return { items: [], truncated: false };
  const roots = Array.isArray(baseFolders) && baseFolders.length > 0 ? baseFolders : [''];
  const matches = [];
  let visited = 0;
  const MAX_VISITED = 6000;

  function walk(absDir) {
    if (visited >= MAX_VISITED || matches.length >= maxResults) return;
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (visited >= MAX_VISITED || matches.length >= maxResults) return;
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.env')) continue;
      visited++;
      const childAbs = path.join(absDir, entry.name);
      const childRel = path.relative(root, childAbs).split(path.sep).join('/');
      if (entry.isDirectory()) {
        walk(childAbs);
      } else if (entry.isFile()) {
        if (childRel.toLowerCase().includes(q)) {
          let size = 0;
          let mtime = 0;
          try {
            const st = fs.statSync(childAbs);
            size = st.size;
            mtime = st.mtimeMs;
          } catch {
            // ignore
          }
          matches.push({
            name: entry.name,
            path: childRel,
            type: 'file',
            kind: classifyFile(childAbs),
            size,
            mtime,
          });
        }
      }
    }
  }

  for (const folder of roots) {
    try {
      const target = folder ? resolveSafePath(root, folder, { allowDirectory: true }).abs : root;
      if (fs.existsSync(target) && fs.statSync(target).isDirectory()) walk(target);
    } catch {
      // skip invalid folder
    }
  }
  return { items: matches, truncated: matches.length >= maxResults || visited >= MAX_VISITED };
}

function readPreview(root, relPath) {
  const { abs, rel, stat } = resolveSafePath(root, relPath);
  const kind = classifyFile(abs);
  const base = {
    path: rel,
    name: path.basename(abs),
    kind,
    mime: mimeFor(abs),
    size: stat.size,
    mtime: stat.mtimeMs,
  };
  if (kind === 'markdown' || kind === 'json' || kind === 'text') {
    const MAX_TEXT = 512 * 1024;
    const truncated = stat.size > MAX_TEXT;
    const fd = fs.openSync(abs, 'r');
    try {
      const len = Math.min(stat.size, MAX_TEXT);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, 0);
      return {
        ...base,
        truncated,
        content: buf.toString('utf8').replace(/^\uFEFF/, ''),
      };
    } finally {
      fs.closeSync(fd);
    }
  }
  return base;
}

function performNativeAction(root, action, relPath) {
  const { abs } = resolveSafePath(root, relPath, { allowDirectory: action === 'reveal' });
  const ext = path.extname(abs).toLowerCase();
  if (action === 'open' && !SAFE_OPEN_EXTS.has(ext)) {
    const err = new Error('File type is not opened directly for safety; use Reveal instead.');
    err.status = 400;
    throw err;
  }
  if (process.platform === 'win32') {
    if (action === 'reveal') {
      spawn('explorer.exe', [`/select,${abs}`], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      return { ok: true };
    }
    if (action === 'open') {
      spawn('cmd.exe', ['/c', 'start', '', abs], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      return { ok: true };
    }
  } else if (process.platform === 'darwin') {
    const args = action === 'reveal' ? ['-R', abs] : [abs];
    spawn('open', args, { detached: true, stdio: 'ignore' }).unref();
    return { ok: true };
  } else {
    const target = action === 'reveal' ? path.dirname(abs) : abs;
    spawn('xdg-open', [target], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true };
  }
  const err = new Error(`Unsupported action: ${action}`);
  err.status = 400;
  throw err;
}

function streamRawFile(req, res, root, relPath) {
  const { abs, stat } = resolveSafePath(root, relPath);
  const mime = mimeFor(abs);
  const headers = {
    'Content-Type': mime,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-cache',
    'Accept-Ranges': 'bytes',
  };
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || (!m[1] && !m[2])) {
      res.writeHead(416);
      res.end();
      return;
    }
    const start = m[1] ? Number(m[1]) : Math.max(0, stat.size - Number(m[2]));
    const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
    if (start < 0 || start > end || end >= stat.size) {
      res.writeHead(416);
      res.end();
      return;
    }
    res.writeHead(206, {
      ...headers,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Content-Length': String(end - start + 1),
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(abs, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Length': String(stat.size) });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(abs).pipe(res);
}

module.exports = {
  mimeFor,
  classifyFile,
  resolveSafePath,
  listDirectory,
  searchFiles,
  readPreview,
  performNativeAction,
  streamRawFile,
};
