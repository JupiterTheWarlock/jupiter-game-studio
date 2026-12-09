'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const CONFIG_DIR = path.join(os.homedir(), '.jupiter-game-studio');
const CONFIG_FILE = path.join(CONFIG_DIR, 'projects.json');

const IGNORED_TOP_DIRS = new Set([
  '.git',
  '.svn',
  '.hg',
  'node_modules',
  'Library',
  'Temp',
  'Logs',
  'Obj',
  'obj',
  'bin',
  'Build',
  'Builds',
  '.vs',
  '.idea',
  '.vscode',
  '__pycache__',
  '.utmp',
]);

const SUGGESTED_FOLDERS = [
  'tasks.md',
  'Docs',
  'docs',
  'Experiments',
  'experiments',
  'design',
  'Design',
  'assets',
  'Assets',
  'src',
  'tools',
];

function slugify(input) {
  const base = String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return base || 'project';
}

function normalizeRoot(rootPath) {
  if (typeof rootPath !== 'string' || !rootPath.trim()) {
    throw new Error('Project folder path is required.');
  }
  const resolved = path.resolve(rootPath.trim());
  if (!fs.existsSync(resolved)) {
    throw new Error(`Folder does not exist: ${resolved}`);
  }
  if (!fs.statSync(resolved).isDirectory()) {
    throw new Error(`Path is not a directory: ${resolved}`);
  }
  return resolved;
}

function normalizeInspectFolders(root, folders) {
  if (!Array.isArray(folders)) return [];
  const seen = new Set();
  const result = [];
  for (const raw of folders) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!cleaned || cleaned === '.' || cleaned.includes('..')) continue;
    const abs = path.resolve(root, cleaned);
    if (!isWithin(root, abs)) continue;
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

function isWithin(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function detectProjectCapabilities(root) {
  const exists = fs.existsSync(root) && fs.statSync(root).isDirectory();
  if (!exists) {
    return {
      exists: false,
      hasTasks: false,
      canonicalRegistryPath: null,
      workbenchConfig: null,
      topFolders: [],
      suggestedFolders: [],
    };
  }

  let topFolders = [];
  try {
    topFolders = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !IGNORED_TOP_DIRS.has(d.name) && !d.name.startsWith('.'))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    topFolders = [];
  }

  const hasTasks =
    fs.existsSync(path.join(root, 'tasks.md', 'todo')) ||
    fs.existsSync(path.join(root, 'tasks.md', 'done'));

  let canonicalRegistryPath = null;
  for (const rel of ['Docs/Shared/canonical-registry.json', '.workbench/canonical-registry.json', 'canonical-registry.json']) {
    if (fs.existsSync(path.join(root, rel))) {
      canonicalRegistryPath = rel;
      break;
    }
  }

  let workbenchConfig = null;
  const manifestPath = path.join(root, '.workbench', 'workbench.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        workbenchConfig = {
          source: '.workbench/workbench.json',
          title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : 'Project Workbench',
          command: Array.isArray(parsed.command) ? parsed.command.map(String) : null,
          port: Number.isInteger(parsed.port) && parsed.port > 0 ? parsed.port : null,
          healthPath: typeof parsed.healthPath === 'string' ? parsed.healthPath : '/',
          url: typeof parsed.url === 'string' ? parsed.url : null,
        };
      }
    } catch {
      // Ignore malformed optional manifest
    }
  } else if (fs.existsSync(path.join(root, 'tools', 'workbench', 'server.py'))) {
    workbenchConfig = {
      source: 'tools/workbench/server.py',
      title: 'Project Workbench',
      command: null,
      script: 'tools/workbench/server.py',
      port: 60088,
      healthPath: '/api/plugins',
      url: null,
    };
  }

  const suggestedFolders = [];
  for (const candidate of SUGGESTED_FOLDERS) {
    if (topFolders.includes(candidate)) suggestedFolders.push(candidate);
  }
  if (suggestedFolders.length === 0) {
    suggestedFolders.push(...topFolders.slice(0, 6));
  }

  return {
    exists: true,
    hasTasks,
    canonicalRegistryPath,
    workbenchConfig,
    topFolders,
    suggestedFolders,
  };
}

function readState() {
  try {
    if (!fs.existsSync(CONFIG_FILE)) {
      return { version: 1, activeProjectId: null, projects: [] };
    }
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    const projects = Array.isArray(raw?.projects)
      ? raw.projects.filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.root === 'string')
      : [];
    const activeProjectId =
      typeof raw?.activeProjectId === 'string' && projects.some((p) => p.id === raw.activeProjectId)
        ? raw.activeProjectId
        : projects[0]?.id || null;
    return { version: 1, activeProjectId, projects };
  } catch {
    return { version: 1, activeProjectId: null, projects: [] };
  }
}

function writeState(state) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  const tmp = CONFIG_FILE + '.tmp.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, CONFIG_FILE);
}

function enrichProject(project) {
  const capabilities = detectProjectCapabilities(project.root);
  const inspectFolders =
    Array.isArray(project.inspectFolders) && project.inspectFolders.length > 0
      ? project.inspectFolders
      : capabilities.suggestedFolders;
  return {
    ...project,
    inspectFolders,
    capabilities,
  };
}

function listProjects() {
  const state = readState();
  return {
    activeProjectId: state.activeProjectId,
    configPath: CONFIG_FILE,
    projects: state.projects.map(enrichProject),
  };
}

function getProject(id) {
  const state = readState();
  const targetId = id || state.activeProjectId;
  const found = state.projects.find((p) => p.id === targetId);
  return found ? enrichProject(found) : null;
}

function registerProject({ id, name, root, inspectFolders, activate = true }) {
  const resolvedRoot = normalizeRoot(root);
  const trimmedName = String(name || path.basename(resolvedRoot)).trim().slice(0, 120);
  if (!trimmedName) throw new Error('Project name is required.');

  const state = readState();
  const caps = detectProjectCapabilities(resolvedRoot);
  const normalizedFolders =
    inspectFolders !== undefined
      ? normalizeInspectFolders(resolvedRoot, inspectFolders)
      : caps.suggestedFolders;

  const existingIndex = state.projects.findIndex(
    (p) => (id && p.id === id) || path.resolve(p.root).toLowerCase() === resolvedRoot.toLowerCase(),
  );

  const now = new Date().toISOString();
  let saved;
  if (existingIndex >= 0) {
    const prev = state.projects[existingIndex];
    saved = {
      ...prev,
      name: trimmedName,
      root: resolvedRoot,
      inspectFolders: normalizedFolders,
      updatedAt: now,
    };
    state.projects[existingIndex] = saved;
  } else {
    let nextId = slugify(trimmedName);
    if (state.projects.some((p) => p.id === nextId)) {
      nextId = `${nextId}-${crypto.randomBytes(2).toString('hex')}`;
    }
    saved = {
      id: nextId,
      name: trimmedName,
      root: resolvedRoot,
      inspectFolders: normalizedFolders,
      createdAt: now,
      updatedAt: now,
    };
    state.projects.push(saved);
  }

  if (activate || !state.activeProjectId) {
    state.activeProjectId = saved.id;
  }
  writeState(state);
  return {
    project: enrichProject(saved),
    activeProjectId: state.activeProjectId,
    projects: state.projects.map(enrichProject),
  };
}

function updateProject(id, patch) {
  const state = readState();
  const idx = state.projects.findIndex((p) => p.id === id);
  if (idx < 0) throw new Error(`Project not found: ${id}`);
  const prev = state.projects[idx];
  const root = patch.root !== undefined ? normalizeRoot(patch.root) : prev.root;
  const name = patch.name !== undefined ? String(patch.name).trim().slice(0, 120) : prev.name;
  if (!name) throw new Error('Project name is required.');
  const inspectFolders =
    patch.inspectFolders !== undefined
      ? normalizeInspectFolders(root, patch.inspectFolders)
      : prev.inspectFolders;

  const updated = {
    ...prev,
    name,
    root,
    inspectFolders,
    updatedAt: new Date().toISOString(),
  };
  state.projects[idx] = updated;
  writeState(state);
  return {
    project: enrichProject(updated),
    activeProjectId: state.activeProjectId,
    projects: state.projects.map(enrichProject),
  };
}

function setActiveProject(id) {
  const state = readState();
  if (!state.projects.some((p) => p.id === id)) {
    throw new Error(`Project not found: ${id}`);
  }
  state.activeProjectId = id;
  writeState(state);
  return listProjects();
}

function removeProject(id) {
  const state = readState();
  const next = state.projects.filter((p) => p.id !== id);
  if (next.length === state.projects.length) {
    throw new Error(`Project not found: ${id}`);
  }
  state.projects = next;
  if (state.activeProjectId === id) {
    state.activeProjectId = next[0]?.id || null;
  }
  writeState(state);
  return listProjects();
}

module.exports = {
  CONFIG_FILE,
  isWithin,
  normalizeRoot,
  detectProjectCapabilities,
  listProjects,
  getProject,
  registerProject,
  updateProject,
  setActiveProject,
  removeProject,
};
