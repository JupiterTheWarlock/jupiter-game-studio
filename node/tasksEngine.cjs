'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const STATUS_LABELS = {
  doing: '进行中',
  pending: '待处理',
  review: '待确认',
  verify: '待验证',
  blocked: '阻塞',
  done: '已完成',
  cancelled: '已取消',
  superseded: '已替代',
};

const OPEN_STATUSES = new Set(['doing', 'pending', 'review', 'verify', 'blocked']);
const PRIORITIES = ['P0', 'P1', 'P2', 'P3'];

function sha256Buf(buf) {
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

function stripQuotes(s) {
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function parseFrontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return { frontmatter: {}, body: text };
  const fm = {};
  for (const line of match[1].split('\n')) {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (kv) fm[kv[1]] = stripQuotes(kv[2].trim());
  }
  return { frontmatter: fm, body: match[2].replace(/^\n+/, '') };
}

function normalizeStatus(raw, folder) {
  const s = String(raw || '').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(STATUS_LABELS, s)) return s;
  if (s === 'in_progress' || s === 'active' || s === 'wip') return 'doing';
  if (s === 'todo') return 'pending';
  return folder === 'done' ? 'done' : 'pending';
}

function normalizePriority(raw) {
  const p = String(raw || '').trim().toUpperCase();
  return PRIORITIES.includes(p) ? p : 'P2';
}

function collectTaskFiles(root) {
  const result = [];
  for (const folder of ['todo', 'done']) {
    const dir = path.join(root, 'tasks.md', folder);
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
      result.push({
        folder,
        fullPath: path.join(dir, entry.name),
        relPath: `tasks.md/${folder}/${entry.name}`,
        fileName: entry.name,
      });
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
      // skip
    }
  }
  return h.digest('hex');
}

function parseTaskEntry(entry) {
  const raw = fs.readFileSync(entry.fullPath);
  const st = fs.statSync(entry.fullPath);
  const { text } = decodeBuffer(raw);
  const { frontmatter, body } = parseFrontmatter(text);
  const idMatch = entry.fileName.match(/^(T-\d+)/i);
  const id = String(frontmatter.id || (idMatch ? idMatch[1].toUpperCase() : entry.fileName.replace(/\.md$/i, '')));
  const heading = body.match(/^#\s+(.+)$/m);
  const title = String(frontmatter.title || (heading ? heading[1].replace(/^T-\d+\s+/, '').trim() : entry.fileName.replace(/\.md$/i, '')));
  const today = new Date(st.mtimeMs).toISOString().slice(0, 10);
  return {
    id,
    title,
    status: normalizeStatus(frontmatter.status, entry.folder),
    priority: normalizePriority(frontmatter.priority),
    folder: entry.folder,
    created: String(frontmatter.created || today),
    updated: String(frontmatter.updated || today),
    path: entry.relPath,
    fullPath: entry.fullPath,
    body,
    version: sha256Buf(raw),
  };
}

function listTasks(root) {
  const files = collectTaskFiles(root);
  const tasks = [];
  for (const entry of files) {
    try {
      tasks.push(parseTaskEntry(entry));
    } catch {
      // skip unreadable
    }
  }
  return {
    service: 'jupiter-game-studio',
    project: path.basename(root),
    root,
    tasks,
    errors: [],
    statuses: STATUS_LABELS,
    priorities: PRIORITIES,
    stamp: computeStamp(root),
  };
}

function countOpenTasks(root) {
  const dir = path.join(root, 'tasks.md', 'todo');
  if (!fs.existsSync(dir)) return 0;
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.md') && e.name.toLowerCase() !== 'readme.md')
      .length;
  } catch {
    return 0;
  }
}

function saveTask(root, data) {
  const files = collectTaskFiles(root);
  const parsed = files.map(parseTaskEntry);
  const byId = new Map(parsed.map((t) => [t.id, t]));

  const requestedId = typeof data?.id === 'string' && data.id.trim() ? data.id.trim() : null;
  const old = requestedId ? byId.get(requestedId) : null;
  if (requestedId && !old) {
    const err = new Error('此任务已移动、删除或格式发生变化，请刷新后重试。');
    err.status = 409;
    throw err;
  }
  if (old && data.version && data.version !== old.version) {
    const err = new Error('任务已被其他会话修改，请刷新后合并。');
    err.status = 409;
    throw err;
  }

  const title = String(data?.title || '').trim();
  const status = String(data?.status || 'pending').trim();
  const priority = normalizePriority(data?.priority || 'P2');
  let body = String(data?.body || '').replace(/\r\n/g, '\n').trim() + '\n';

  if (!title || title.length > 200 || /[\r\n]/.test(title)) {
    throw new Error('请填写不超过 200 字的单行标题。');
  }
  if (!Object.prototype.hasOwnProperty.call(STATUS_LABELS, status)) {
    throw new Error('请选择有效的任务状态。');
  }

  let taskId = old ? old.id : null;
  if (!taskId) {
    let maxNum = 0;
    for (const f of files) {
      const m = f.fileName.match(/^T-(\d+)-/i);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    taskId = `T-${String(maxNum + 1).padStart(3, '0')}`;
  }

  const folder = OPEN_STATUSES.has(status) ? 'todo' : 'done';
  const targetDir = path.join(root, 'tasks.md', folder);
  fs.mkdirSync(targetDir, { recursive: true });
  const fileName = old ? path.basename(old.fullPath) : `${taskId}-task.md`;
  const targetAbs = path.join(targetDir, fileName);
  const targetRel = `tasks.md/${folder}/${fileName}`;

  if ((!old || targetAbs !== old.fullPath) && fs.existsSync(targetAbs)) {
    const err = new Error('目标任务文件已存在，请刷新后重试。');
    err.status = 409;
    throw err;
  }

  const heading = `# ${taskId} ${title}`;
  if (/^# [^\n]+/.test(body)) {
    body = body.replace(/^# [^\n]+/, heading);
  } else {
    body = `${heading}\n\n${body}`;
  }

  const today = new Date().toISOString().slice(0, 10);
  const header = {
    id: taskId,
    title,
    status,
    priority,
    created: old ? old.created : today,
    updated: today,
  };
  const fullText =
    '---\n' +
    Object.entries(header)
      .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
      .join('\n') +
    '\n---\n\n' +
    body;

  const priorMeta = old ? decodeBuffer(fs.readFileSync(old.fullPath)) : { hasBom: false, usesCrlf: false };
  const encoded = encodeBuffer(fullText, priorMeta);

  if (old && targetAbs !== old.fullPath) {
    fs.writeFileSync(targetAbs, encoded);
    fs.unlinkSync(old.fullPath);
  } else {
    const tmp = targetAbs + '.tmp.' + process.pid;
    fs.writeFileSync(tmp, encoded);
    fs.renameSync(tmp, targetAbs);
  }

  return {
    ok: true,
    id: taskId,
    path: targetRel,
    listing: listTasks(root),
  };
}

module.exports = {
  STATUS_LABELS,
  PRIORITIES,
  listTasks,
  countOpenTasks,
  computeStamp,
  saveTask,
};
