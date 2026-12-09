'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const STATUS_ORDER = ['todo', 'in_progress', 'review', 'blocked', 'done'];
const MEDIA_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.mp4', '.webm', '.mp3', '.wav', '.ogg']);
const CHECKBOX_RE = /^(\s*[-*]\s+)\[([ xX])\]\s+(.*)$/;
const LINK_RE = /!?\[[^\]]*\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g;

function sha256Text(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function decodeBuffer(buf) {
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  const raw = (hasBom ? buf.subarray(3) : buf).toString('utf8');
  const usesCrlf = raw.includes('\r\n');
  return {
    text: raw.replace(/\r\n/g, '\n'),
    hasBom,
    usesCrlf,
  };
}

function encodeBuffer(text, meta) {
  const normalized = text.replace(/\r\n/g, '\n');
  const body = meta?.usesCrlf ? normalized.replace(/\n/g, '\r\n') : normalized;
  const payload = Buffer.from(body, 'utf8');
  return meta?.hasBom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), payload]) : payload;
}

function parseFrontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, body: text, rawFrontmatter: null };
  }
  const fm = {};
  const lines = match[1].split('\n');
  let currentListKey = null;
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const listItem = line.match(/^\s+-\s+(.*)$/);
    if (listItem && currentListKey) {
      if (!Array.isArray(fm[currentListKey])) fm[currentListKey] = [];
      fm[currentListKey].push(stripQuotes(listItem[1].trim()));
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (kv) {
      const key = kv[1];
      const val = kv[2].trim();
      if (val === '') {
        currentListKey = key;
        fm[key] = [];
      } else {
        currentListKey = null;
        if (val.startsWith('[') && val.endsWith(']')) {
          fm[key] = val
            .slice(1, -1)
            .split(',')
            .map((s) => stripQuotes(s.trim()))
            .filter(Boolean);
        } else {
          fm[key] = stripQuotes(val);
        }
      }
    }
  }
  return { frontmatter: fm, body: match[2], rawFrontmatter: match[1] };
}

function stripQuotes(s) {
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function updateFrontmatterField(text, key, value) {
  const match = text.match(/^---\n([\s\S]*?)\n---(\n?[\s\S]*)$/);
  const serialized = `${key}: ${value}`;
  if (!match) {
    return `---\n${serialized}\n---\n\n${text}`;
  }
  const lines = match[1].split('\n');
  const re = new RegExp(`^${key}\\s*:`);
  let replaced = false;
  const next = lines.map((line) => {
    if (!replaced && re.test(line)) {
      replaced = true;
      return serialized;
    }
    return line;
  });
  if (!replaced) next.push(serialized);
  return `---\n${next.join('\n')}\n---${match[2]}`;
}

function extractChecklist(text) {
  const lines = text.split('\n');
  const items = [];
  let inCode = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const m = line.match(CHECKBOX_RE);
    if (m) {
      items.push({
        line: i,
        checked: m[2].toLowerCase() === 'x',
        text: m[3].trim(),
      });
    }
  }
  return items;
}

function extractLinks(root, taskFilePath, text) {
  const dir = path.dirname(taskFilePath);
  const refs = [];
  const seen = new Set();
  for (const match of text.matchAll(LINK_RE)) {
    let rawTarget = match[1].trim();
    const spaceIdx = rawTarget.indexOf(' "');
    if (spaceIdx > 0) rawTarget = rawTarget.slice(0, spaceIdx);
    rawTarget = rawTarget.replace(/^<|>$/g, '');
    if (!rawTarget || rawTarget.startsWith('#') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawTarget)) {
      continue;
    }
    const cleanPath = decodeURIComponent(rawTarget.split('#')[0].split('?')[0]);
    if (!cleanPath) continue;
    const resolved = path.resolve(dir, cleanPath);
    const rel = path.relative(root, resolved);
    if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
    const posix = rel.split(path.sep).join('/');
    if (seen.has(posix)) continue;
    seen.add(posix);
    const exists = fs.existsSync(resolved) && fs.statSync(resolved).isFile();
    const ext = path.extname(resolved).toLowerCase();
    refs.push({
      path: posix,
      name: path.basename(resolved),
      exists,
      isMedia: MEDIA_EXTS.has(ext),
      ext,
    });
  }
  return refs;
}

function extractTitle(frontmatter, body, fileName) {
  if (typeof frontmatter.title === 'string' && frontmatter.title.trim()) {
    return frontmatter.title.trim();
  }
  const heading = body.match(/^#\s+(.+)$/m);
  if (heading) return heading[1].trim();
  return fileName.replace(/\.md$/i, '');
}

function normalizeStatus(raw, bucket) {
  if (bucket === 'done') return 'done';
  const s = String(raw || 'todo').trim().toLowerCase();
  if (STATUS_ORDER.includes(s)) return s;
  if (s === 'doing' || s === 'active' || s === 'wip') return 'in_progress';
  return 'todo';
}

function collectTaskFiles(root) {
  const result = [];
  for (const bucket of ['todo', 'done']) {
    const dir = path.join(root, 'tasks.md', bucket);
    if (!fs.existsSync(dir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
      if (entry.name.toLowerCase() === 'readme.md') continue;
      const fullPath = path.join(dir, entry.name);
      result.push({ bucket, fullPath, relPath: `tasks.md/${bucket}/${entry.name}`, fileName: entry.name });
    }
  }
  return result;
}

function computeStamp(root) {
  const files = collectTaskFiles(root).sort((a, b) => a.relPath.localeCompare(b.relPath));
  const h = crypto.createHash('sha256');
  for (const f of files) {
    try {
      const st = fs.statSync(f.fullPath);
      h.update(`${f.relPath}:${st.size}:${st.mtimeMs}\n`);
    } catch {
      // skip vanished file
    }
  }
  return h.digest('hex');
}

function parseTaskFile(root, entry) {
  const buf = fs.readFileSync(entry.fullPath);
  const stat = fs.statSync(entry.fullPath);
  const { text } = decodeBuffer(buf);
  const { frontmatter, body } = parseFrontmatter(text);
  const checklist = extractChecklist(text);
  const doneCount = checklist.filter((c) => c.checked).length;
  const links = extractLinks(root, entry.fullPath, text);
  const idMatch = entry.fileName.match(/^(T-\d+)/i);
  const id = String(frontmatter.id || (idMatch ? idMatch[1].toUpperCase() : entry.fileName.replace(/\.md$/i, '')));
  const status = normalizeStatus(frontmatter.status, entry.bucket);
  return {
    id,
    title: extractTitle(frontmatter, body, entry.fileName),
    status,
    bucket: entry.bucket,
    priority: String(frontmatter.priority || ''),
    owner: String(frontmatter.owner || frontmatter.assignee || ''),
    area: String(frontmatter.area || frontmatter.game || frontmatter.category || ''),
    updated: String(frontmatter.updated || new Date(stat.mtimeMs).toISOString().slice(0, 10)),
    path: entry.relPath,
    digest: sha256Text(buf),
    checklistTotal: checklist.length,
    checklistDone: doneCount,
    checklist,
    links,
    frontmatter,
    content: text,
  };
}

function listTasks(root) {
  const files = collectTaskFiles(root);
  const tasks = [];
  for (const entry of files) {
    try {
      tasks.push(parseTaskFile(root, entry));
    } catch {
      // Skip unreadable file
    }
  }
  tasks.sort((a, b) => {
    const bucketDiff = (a.bucket === 'done' ? 1 : 0) - (b.bucket === 'done' ? 1 : 0);
    if (bucketDiff !== 0) return bucketDiff;
    return String(b.updated).localeCompare(String(a.updated)) || a.id.localeCompare(b.id);
  });
  const todoCount = tasks.filter((t) => t.bucket === 'todo').length;
  return {
    exists: fs.existsSync(path.join(root, 'tasks.md')),
    stamp: computeStamp(root),
    todoCount,
    totalCount: tasks.length,
    tasks,
  };
}

function resolveTaskPath(root, relPath) {
  if (typeof relPath !== 'string' || !/^tasks\.md\/(todo|done)\/[^/\\]+\.md$/i.test(relPath)) {
    throw new Error('Invalid task file path.');
  }
  const abs = path.resolve(root, relPath);
  const rel = path.relative(root, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Task path escapes project root.');
  }
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    throw new Error('Task file not found.');
  }
  return abs;
}

function todayDate() {
  return new Date().toISOString().slice(0, 10);
}

function saveTask(root, payload) {
  const { path: relPath, digest, content, status, toggleLine } = payload || {};
  const absPath = resolveTaskPath(root, relPath);
  const originalBuf = fs.readFileSync(absPath);
  const currentDigest = sha256Text(originalBuf);
  if (digest && digest !== currentDigest) {
    const err = new Error('Task file changed externally. Reload and retry.');
    err.status = 409;
    throw err;
  }

  const decoded = decodeBuffer(originalBuf);
  let nextText = typeof content === 'string' ? content.replace(/\r\n/g, '\n') : decoded.text;

  if (Number.isInteger(toggleLine)) {
    const lines = nextText.split('\n');
    if (toggleLine < 0 || toggleLine >= lines.length || !CHECKBOX_RE.test(lines[toggleLine])) {
      throw new Error('Checklist line is out of date.');
    }
    lines[toggleLine] = lines[toggleLine].replace(CHECKBOX_RE, (_, prefix, mark, rest) => {
      const nextMark = mark.toLowerCase() === 'x' ? ' ' : 'x';
      return `${prefix}[${nextMark}] ${rest}`;
    });
    nextText = lines.join('\n');
  }

  let targetRel = relPath;
  let targetAbs = absPath;

  if (typeof status === 'string' && STATUS_ORDER.includes(status)) {
    nextText = updateFrontmatterField(nextText, 'status', status);
    nextText = updateFrontmatterField(nextText, 'updated', todayDate());
    const desiredBucket = status === 'done' ? 'done' : 'todo';
    const currentBucket = relPath.startsWith('tasks.md/done/') ? 'done' : 'todo';
    if (desiredBucket !== currentBucket) {
      const destDir = path.join(root, 'tasks.md', desiredBucket);
      fs.mkdirSync(destDir, { recursive: true });
      const fileName = path.basename(absPath);
      targetRel = `tasks.md/${desiredBucket}/${fileName}`;
      targetAbs = path.join(destDir, fileName);
      if (fs.existsSync(targetAbs)) {
        throw new Error(`Destination already exists: ${targetRel}`);
      }
    }
  } else if (nextText !== decoded.text) {
    nextText = updateFrontmatterField(nextText, 'updated', todayDate());
  }

  const encoded = encodeBuffer(nextText, decoded);
  if (targetAbs !== absPath) {
    fs.writeFileSync(targetAbs, encoded);
    fs.unlinkSync(absPath);
  } else {
    const tmp = absPath + '.tmp.' + process.pid;
    fs.writeFileSync(tmp, encoded);
    fs.renameSync(tmp, absPath);
  }

  const bucket = targetRel.startsWith('tasks.md/done/') ? 'done' : 'todo';
  return {
    task: parseTaskFile(root, {
      bucket,
      fullPath: targetAbs,
      relPath: targetRel,
      fileName: path.basename(targetAbs),
    }),
    stamp: computeStamp(root),
  };
}

module.exports = {
  STATUS_ORDER,
  listTasks,
  computeStamp,
  saveTask,
};
