const I18N = {
  'zh-CN': {
    noProjects: '还没有注册项目',
    noProjectsDesc: '注册一个本地项目文件夹，按统一目录标准检视任务看板、文档、资产或项目自带工作台。',
    registerProject: '注册项目',
    editProject: '项目设置',
    projectName: '项目名称',
    projectPath: '项目目录路径',
    browse: '选择目录',
    probe: '扫描目录',
    inspectFolders: '检视文件夹',
    customFolderPlaceholder: '添加子目录相对路径（如 Docs/Design）',
    add: '添加',
    save: '保存',
    cancel: '取消',
    remove: '移除注册',
    removeConfirm: '仅从工作台列表中移除，不会删除磁盘文件。',
    tabTasks: '任务',
    tabFolders: '目录检视',
    tabAssets: '真源资产',
    tabWorkbench: '项目工作台',
    searchTasks: '搜索任务 (/ 聚焦)',
    searchFiles: '按文件名过滤…',
    allStatuses: '全部',
    viewList: '列表',
    viewBoard: '看板',
    back: '返回',
    edit: '编辑源码',
    preview: '预览',
    reveal: '定位文件',
    openNative: '系统打开',
    openBrowser: '浏览器打开',
    restart: '重启服务',
    startingWorkbench: '正在启动项目工作台…',
    workbenchFailed: '项目工作台启动失败',
    retry: '重试',
    emptyFolder: '目录为空',
    selectFileHint: '选择左侧文件以预览内容',
    rootFolder: '项目根目录',
    saved: '已保存',
    statusLabels: {
      todo: '待办',
      in_progress: '进行中',
      review: '待验收',
      blocked: '阻塞',
      done: '已归档',
    },
    assetStatus: {
      ok: '完好',
      local_only_absent: '本机留档未检出',
      missing: '缺失',
      hash_drift: '哈希漂移',
      type_mismatch: '类型不符',
      invalid_path: '路径非法',
      variant_missing: '变体缺失',
      variant_hash_drift: '变体漂移',
      variant_invalid: '变体非法',
    },
    detectedHints: {
      tasks: '发现 tasks.md',
      ssot: '发现真源清单',
      workbench: '发现项目工作台',
    },
  },
  en: {
    noProjects: 'No Projects Registered',
    noProjectsDesc: 'Register a local project folder to inspect tasks, docs, canonical assets, or a project workbench under one unified standard.',
    registerProject: 'Register Project',
    editProject: 'Project Settings',
    projectName: 'Project Name',
    projectPath: 'Project Folder Path',
    browse: 'Browse',
    probe: 'Scan',
    inspectFolders: 'Folders to Inspect',
    customFolderPlaceholder: 'Add relative folder (e.g. Docs/Design)',
    add: 'Add',
    save: 'Save',
    cancel: 'Cancel',
    remove: 'Unregister',
    removeConfirm: 'Only removes from the list; disk files are untouched.',
    tabTasks: 'Tasks',
    tabFolders: 'Folders',
    tabAssets: 'Assets',
    tabWorkbench: 'Workbench',
    searchTasks: 'Search tasks (/ to focus)',
    searchFiles: 'Filter files by name…',
    allStatuses: 'All',
    viewList: 'List',
    viewBoard: 'Board',
    back: 'Back',
    edit: 'Edit',
    preview: 'Preview',
    reveal: 'Reveal',
    openNative: 'Open',
    openBrowser: 'Open in Browser',
    restart: 'Restart',
    startingWorkbench: 'Starting project workbench…',
    workbenchFailed: 'Failed to start project workbench',
    retry: 'Retry',
    emptyFolder: 'Folder is empty',
    selectFileHint: 'Select a file to inspect',
    rootFolder: 'Project Root',
    saved: 'Saved',
    statusLabels: {
      todo: 'Todo',
      in_progress: 'In Progress',
      review: 'Review',
      blocked: 'Blocked',
      done: 'Done',
    },
    assetStatus: {
      ok: 'OK',
      local_only_absent: 'Local Only',
      missing: 'Missing',
      hash_drift: 'Hash Drift',
      type_mismatch: 'Type Mismatch',
      invalid_path: 'Invalid Path',
      variant_missing: 'Variant Missing',
      variant_hash_drift: 'Variant Drift',
      variant_invalid: 'Variant Invalid',
    },
    detectedHints: {
      tasks: 'tasks.md detected',
      ssot: 'canonical-registry detected',
      workbench: 'Project workbench detected',
    },
  },
};

const params = new URLSearchParams(location.search);
const isEmbedded = params.get('embed') === '1' || window.parent !== window;

const state = {
  lang: (params.get('lang') || navigator.language || 'en').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en',
  theme: params.get('theme') === 'light' ? 'light' : 'dark',
  token: '',
  projects: [],
  activeProjectId: null,
  activeTab: 'tasks',
  // Tasks
  tasksData: null,
  taskQuery: '',
  taskStatusFilter: 'all',
  taskViewMode: window.innerWidth >= 760 ? 'board' : 'list',
  selectedTaskPath: null,
  taskEditing: false,
  // Explorer
  explorerRoot: '',
  explorerDir: '',
  explorerItems: [],
  explorerQuery: '',
  explorerSearchResults: null,
  selectedFile: null,
  filePreview: null,
  // SSOT
  ssotData: null,
  // Embedded workbench
  workbench: { available: false, running: false },
  workbenchLoading: false,
  workbenchError: '',
  workbenchCacheBust: 0,
};

const pendingPickResolvers = new Map();

function t(key) {
  return I18N[state.lang]?.[key] ?? I18N.en[key] ?? key;
}

function applyThemeAndLang() {
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.lang = state.lang;
}
applyThemeAndLang();

window.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'studio:host-context') {
    let changed = false;
    if (data.theme === 'light' || data.theme === 'dark') {
      if (state.theme !== data.theme) {
        state.theme = data.theme;
        changed = true;
      }
    }
    if (typeof data.lang === 'string') {
      const nextLang = data.lang.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
      if (state.lang !== nextLang) {
        state.lang = nextLang;
        changed = true;
      }
    }
    if (changed) {
      applyThemeAndLang();
      renderAll();
    }
  } else if (data.type === 'studio:pick-folder-result' && data.reqId) {
    const resolver = pendingPickResolvers.get(data.reqId);
    if (resolver) {
      pendingPickResolvers.delete(data.reqId);
      resolver(data);
    }
  }
});

function requestHostPickFolder(title) {
  if (!isEmbedded) return Promise.resolve({ ok: false, reason: 'not-embedded' });
  const reqId = `pick-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve) => {
    pendingPickResolvers.set(reqId, resolve);
    window.parent.postMessage({ type: 'studio:pick-folder', reqId, title }, '*');
    setTimeout(() => {
      if (pendingPickResolvers.has(reqId)) {
        pendingPickResolvers.delete(reqId);
        resolve({ ok: false, reason: 'timeout' });
      }
    }, 120000);
  });
}

function openExternalUrl(url) {
  if (isEmbedded) {
    window.parent.postMessage({ type: 'studio:open-link', url }, '*');
  } else {
    window.open(url, '_blank', 'noopener');
  }
}

let toastTimer;
function showToast(msg) {
  const el = document.querySelector('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

async function apiGet(path) {
  const res = await fetch(path);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function apiPost(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Studio-Token': state.token,
    },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function activeProject() {
  return state.projects.find((p) => p.id === state.activeProjectId) || null;
}

function fileUrl(projectId, relPath) {
  return `/api/file?projectId=${encodeURIComponent(projectId)}&path=${encodeURIComponent(relPath)}`;
}

function availableTabs(project) {
  if (!project) return [];
  const tabs = [];
  if (project.capabilities.workbenchConfig) {
    tabs.push({ id: 'workbench', label: project.capabilities.workbenchConfig.title || t('tabWorkbench') });
  }
  if (project.capabilities.hasTasks) {
    tabs.push({ id: 'tasks', label: t('tabTasks'), badge: state.tasksData?.todoCount });
  }
  tabs.push({ id: 'folders', label: t('tabFolders') });
  if (project.capabilities.canonicalRegistryPath) {
    tabs.push({
      id: 'assets',
      label: t('tabAssets'),
      dot: state.ssotData ? (state.ssotData.ok ? 'ok' : 'err') : null,
    });
  }
  return tabs;
}

function pickDefaultTab(project) {
  const tabs = availableTabs(project);
  if (tabs.some((tab) => tab.id === state.activeTab)) return state.activeTab;
  if (tabs.some((tab) => tab.id === 'workbench')) return 'workbench';
  if (tabs.some((tab) => tab.id === 'tasks')) return 'tasks';
  return tabs[0]?.id || 'folders';
}

async function bootstrap() {
  const data = await apiGet('/api/bootstrap');
  state.token = data.token;
  state.projects = data.projects || [];
  state.activeProjectId = data.activeProjectId || null;
  state.workbench = data.workbench || { available: false, running: false };
  await loadProjectData();
}

async function loadProjectData() {
  const project = activeProject();
  state.tasksData = null;
  state.selectedTaskPath = null;
  state.taskEditing = false;
  state.ssotData = null;
  state.explorerSearchResults = null;
  state.explorerQuery = '';
  state.selectedFile = null;
  state.filePreview = null;
  state.workbenchError = '';

  if (!project) {
    renderAll();
    return;
  }

  state.activeTab = pickDefaultTab(project);
  state.explorerRoot = project.inspectFolders[0] || '';
  state.explorerDir = state.explorerRoot;
  renderAll();

  const tasksPromise = project.capabilities.hasTasks
    ? apiGet(`/api/tasks/list?projectId=${encodeURIComponent(project.id)}`)
        .then((d) => { state.tasksData = d; })
        .catch(() => {})
    : Promise.resolve();

  const ssotPromise = project.capabilities.canonicalRegistryPath
    ? apiGet(`/api/ssot/status?projectId=${encodeURIComponent(project.id)}`)
        .then((d) => { state.ssotData = d; })
        .catch(() => {})
    : Promise.resolve();

  const dirPromise = apiGet(
    `/api/explorer/list?projectId=${encodeURIComponent(project.id)}&dir=${encodeURIComponent(state.explorerDir)}`,
  )
    .then((d) => { state.explorerItems = d.items || []; })
    .catch(() => { state.explorerItems = []; });

  await Promise.all([tasksPromise, ssotPromise, dirPromise]);
  renderAll();

  if (state.activeTab === 'workbench' && project.capabilities.workbenchConfig) {
    void ensureEmbeddedWorkbench();
  }
}

async function ensureEmbeddedWorkbench(restart = false) {
  const project = activeProject();
  if (!project || !project.capabilities.workbenchConfig) return;
  state.workbenchLoading = true;
  state.workbenchError = '';
  renderWorkspace();
  try {
    const endpoint = restart ? '/api/workbench/restart' : '/api/workbench/ensure';
    state.workbench = await apiPost(endpoint, { projectId: project.id });
    state.workbenchCacheBust = Date.now();
  } catch (err) {
    state.workbenchError = err.message || t('workbenchFailed');
  } finally {
    state.workbenchLoading = false;
    renderWorkspace();
  }
}

function renderAll() {
  renderTopbar();
  renderTabbar();
  renderWorkspace();
}

function renderTopbar() {
  const select = document.querySelector('#project-select');
  const editBtn = document.querySelector('#btn-edit-project');
  const addBtn = document.querySelector('#btn-add-project');
  const refreshBtn = document.querySelector('#btn-refresh');
  const openBtn = document.querySelector('#btn-open-browser');

  addBtn.title = t('registerProject');
  editBtn.title = t('editProject');
  openBtn.title = t('openBrowser');
  refreshBtn.title = state.lang === 'zh-CN' ? '刷新' : 'Refresh';

  select.replaceChildren();
  if (state.projects.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = t('noProjects');
    select.append(opt);
    select.disabled = true;
    editBtn.hidden = true;
  } else {
    select.disabled = false;
    editBtn.hidden = false;
    for (const p of state.projects) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      if (p.id === state.activeProjectId) opt.selected = true;
      select.append(opt);
    }
  }
}

function renderTabbar() {
  const bar = document.querySelector('#tabbar');
  const project = activeProject();
  if (!project) {
    bar.hidden = true;
    return;
  }
  const tabs = availableTabs(project);
  bar.hidden = false;
  bar.replaceChildren();
  for (const tab of tabs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tab-btn${state.activeTab === tab.id ? ' active' : ''}`;
    if (tab.dot) {
      const dot = document.createElement('span');
      dot.className = `dot ${tab.dot}`;
      btn.append(dot);
    }
    const label = document.createElement('span');
    label.textContent = tab.label;
    btn.append(label);
    if (typeof tab.badge === 'number') {
      const b = document.createElement('span');
      b.className = 'badge';
      b.textContent = String(tab.badge);
      btn.append(b);
    }
    btn.onclick = () => {
      state.activeTab = tab.id;
      renderTabbar();
      renderWorkspace();
      if (tab.id === 'workbench' && !state.workbench.running && !state.workbenchLoading) {
        void ensureEmbeddedWorkbench();
      }
    };
    bar.append(btn);
  }
}

function renderWorkspace() {
  const root = document.querySelector('#workspace');
  root.replaceChildren();
  const project = activeProject();
  if (!project) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const h = document.createElement('h3');
    h.textContent = t('noProjects');
    const p = document.createElement('p');
    p.textContent = t('noProjectsDesc');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary';
    btn.textContent = '+ ' + t('registerProject');
    btn.onclick = () => openProjectModal(null);
    empty.append(h, p, btn);
    root.append(empty);
    return;
  }

  if (state.activeTab === 'tasks') renderTasksView(root, project);
  else if (state.activeTab === 'folders') renderExplorerView(root, project);
  else if (state.activeTab === 'assets') renderAssetsView(root, project);
  else if (state.activeTab === 'workbench') renderWorkbenchView(root, project);
}

/* ---------------- Tasks View ---------------- */

function renderTasksView(root, project) {
  if (!state.tasksData) {
    const loading = document.createElement('div');
    loading.className = 'empty-state';
    loading.textContent = '…';
    root.append(loading);
    return;
  }

  if (state.selectedTaskPath) {
    const task = state.tasksData.tasks.find((item) => item.path === state.selectedTaskPath);
    if (task) {
      renderTaskDetail(root, project, task);
      return;
    }
    state.selectedTaskPath = null;
  }

  const sub = document.createElement('div');
  sub.className = 'subbar';

  const search = document.createElement('input');
  search.type = 'search';
  search.id = 'task-search';
  search.className = 'search-input';
  search.placeholder = t('searchTasks');
  search.value = state.taskQuery;
  search.oninput = () => {
    state.taskQuery = search.value;
    renderTaskCards(scroll, project);
  };
  sub.append(search);

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'btn btn-sm';
  toggleBtn.textContent = state.taskViewMode === 'board' ? t('viewList') : t('viewBoard');
  toggleBtn.onclick = () => {
    state.taskViewMode = state.taskViewMode === 'board' ? 'list' : 'board';
    renderWorkspace();
  };
  sub.append(toggleBtn);

  const statusBar = document.createElement('div');
  statusBar.className = 'subbar';
  const statuses = ['all', 'todo', 'in_progress', 'review', 'blocked', 'done'];
  for (const s of statuses) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `chip${state.taskStatusFilter === s ? ' active' : ''}`;
    chip.textContent = s === 'all' ? t('allStatuses') : (t('statusLabels')[s] || s);
    chip.onclick = () => {
      state.taskStatusFilter = s;
      renderWorkspace();
    };
    statusBar.append(chip);
  }

  const scroll = document.createElement('div');
  scroll.className = 'tasks-scroll';
  renderTaskCards(scroll, project);

  root.append(sub, statusBar, scroll);
}

function filteredTasks() {
  const q = state.taskQuery.trim().toLowerCase();
  return (state.tasksData?.tasks || []).filter((task) => {
    if (state.taskStatusFilter !== 'all' && task.status !== state.taskStatusFilter) return false;
    if (!q) return true;
    return (
      task.id.toLowerCase().includes(q) ||
      task.title.toLowerCase().includes(q) ||
      task.area.toLowerCase().includes(q) ||
      task.content.toLowerCase().includes(q)
    );
  });
}

function makeTaskCard(task) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'task-card';
  const top = document.createElement('div');
  top.className = 'task-card-top';
  const idEl = document.createElement('span');
  idEl.className = 'task-id';
  idEl.textContent = task.id;
  const pill = document.createElement('span');
  pill.className = `status-pill ${task.status}`;
  pill.textContent = t('statusLabels')[task.status] || task.status;
  top.append(idEl, pill);

  const title = document.createElement('div');
  title.className = 'task-title';
  title.textContent = task.title;

  const meta = document.createElement('div');
  meta.className = 'task-meta';
  if (task.priority) {
    const pr = document.createElement('span');
    pr.textContent = task.priority;
    meta.append(pr);
  }
  if (task.checklistTotal > 0) {
    const ck = document.createElement('span');
    ck.textContent = `${task.checklistDone}/${task.checklistTotal}`;
    meta.append(ck);
  }
  if (task.updated) {
    const upd = document.createElement('span');
    upd.textContent = task.updated;
    meta.append(upd);
  }
  card.append(top, title, meta);
  card.onclick = () => {
    state.selectedTaskPath = task.path;
    state.taskEditing = false;
    renderWorkspace();
  };
  return card;
}

function renderTaskCards(container) {
  container.replaceChildren();
  const list = filteredTasks();
  if (state.taskViewMode === 'board' && state.taskStatusFilter === 'all') {
    const grid = document.createElement('div');
    grid.className = 'kanban-grid';
    for (const colStatus of ['todo', 'in_progress', 'review', 'blocked', 'done']) {
      const items = list.filter((x) => x.status === colStatus);
      const col = document.createElement('div');
      col.className = 'kanban-col';
      const head = document.createElement('div');
      head.className = 'kanban-col-head';
      const label = document.createElement('span');
      label.textContent = t('statusLabels')[colStatus] || colStatus;
      const count = document.createElement('span');
      count.className = 'badge';
      count.textContent = String(items.length);
      head.append(label, count);
      col.append(head);
      for (const task of items) col.append(makeTaskCard(task));
      grid.append(col);
    }
    container.append(grid);
    return;
  }

  const stack = document.createElement('div');
  stack.className = 'task-list';
  for (const task of list) stack.append(makeTaskCard(task));
  container.append(stack);
}

function renderTaskDetail(root, project, task) {
  const pane = document.createElement('div');
  pane.className = 'detail-pane';

  const bar = document.createElement('div');
  bar.className = 'subbar';

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'btn btn-sm';
  backBtn.textContent = '← ' + t('back');
  backBtn.onclick = () => {
    state.selectedTaskPath = null;
    state.taskEditing = false;
    renderWorkspace();
  };

  const statusSel = document.createElement('select');
  statusSel.className = 'project-select';
  statusSel.style.maxWidth = '120px';
  statusSel.style.flex = '0 0 auto';
  for (const s of ['todo', 'in_progress', 'review', 'blocked', 'done']) {
    const opt = document.createElement('option');
    opt.value = s;
    opt.textContent = t('statusLabels')[s] || s;
    if (s === task.status) opt.selected = true;
    statusSel.append(opt);
  }
  statusSel.onchange = async () => {
    try {
      const res = await apiPost('/api/tasks/save', {
        projectId: project.id,
        path: task.path,
        digest: task.digest,
        status: statusSel.value,
      });
      await refreshTaskItem(project, res.task);
      showToast(t('saved'));
    } catch (err) {
      showToast(err.message);
      renderWorkspace();
    }
  };

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'btn btn-sm';
  editBtn.textContent = state.taskEditing ? t('preview') : t('edit');
  editBtn.onclick = () => {
    state.taskEditing = !state.taskEditing;
    renderWorkspace();
  };

  const revealBtn = document.createElement('button');
  revealBtn.type = 'button';
  revealBtn.className = 'btn btn-sm';
  revealBtn.textContent = t('reveal');
  revealBtn.onclick = () => void apiPost('/api/action', { projectId: project.id, action: 'reveal', path: task.path }).catch((e) => showToast(e.message));

  bar.append(backBtn, statusSel, editBtn, revealBtn);

  const body = document.createElement('div');
  body.className = 'detail-body';

  if (state.taskEditing) {
    const ta = document.createElement('textarea');
    ta.className = 'md-editor';
    ta.value = task.content;
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary';
    saveBtn.style.marginTop = '8px';
    saveBtn.textContent = t('save');
    saveBtn.onclick = async () => {
      try {
        const res = await apiPost('/api/tasks/save', {
          projectId: project.id,
          path: task.path,
          digest: task.digest,
          content: ta.value,
        });
        state.taskEditing = false;
        await refreshTaskItem(project, res.task);
        showToast(t('saved'));
      } catch (err) {
        showToast(err.message);
      }
    };
    body.append(ta, saveBtn);
  } else {
    if (task.checklist.length > 0) {
      const ckBox = document.createElement('div');
      ckBox.className = 'checklist';
      for (const item of task.checklist) {
        const row = document.createElement('label');
        row.className = `check-row${item.checked ? ' checked' : ''}`;
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = item.checked;
        input.onchange = async () => {
          try {
            const res = await apiPost('/api/tasks/save', {
              projectId: project.id,
              path: task.path,
              digest: task.digest,
              toggleLine: item.line,
            });
            await refreshTaskItem(project, res.task);
          } catch (err) {
            showToast(err.message);
            renderWorkspace();
          }
        };
        const txt = document.createElement('span');
        txt.textContent = item.text;
        row.append(input, txt);
        ckBox.append(row);
      }
      body.append(ckBox);
    }

    const md = document.createElement('div');
    md.className = 'md-view';
    renderMarkdown(md, stripFrontmatter(task.content), project.id, task.path);
    body.append(md);

    const mediaRefs = task.links.filter((l) => l.exists && l.isMedia);
    if (mediaRefs.length > 0) {
      for (const ref of mediaRefs) {
        const url = fileUrl(project.id, ref.path);
        if (['.mp4', '.webm'].includes(ref.ext)) {
          const v = document.createElement('video');
          v.controls = true;
          v.className = 'preview-media';
          v.src = url;
          body.append(v);
        } else if (['.mp3', '.wav', '.ogg'].includes(ref.ext)) {
          const a = document.createElement('audio');
          a.controls = true;
          a.src = url;
          body.append(a);
        } else {
          const img = document.createElement('img');
          img.className = 'preview-media';
          img.src = url;
          img.alt = ref.name;
          body.append(img);
        }
      }
    }
  }

  pane.append(bar, body);
  root.append(pane);
}

async function refreshTaskItem(project, updatedTask) {
  state.selectedTaskPath = updatedTask.path;
  state.tasksData = await apiGet(`/api/tasks/list?projectId=${encodeURIComponent(project.id)}`);
  renderAll();
}

/* ---------------- Explorer View ---------------- */

function renderExplorerView(root, project) {
  const folderBar = document.createElement('div');
  folderBar.className = 'subbar';

  const folders = project.inspectFolders.length > 0 ? project.inspectFolders : [''];
  for (const folder of folders) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `chip${state.explorerRoot === folder ? ' active' : ''}`;
    chip.textContent = folder || t('rootFolder');
    chip.onclick = async () => {
      state.explorerRoot = folder;
      state.explorerDir = folder;
      state.explorerQuery = '';
      state.explorerSearchResults = null;
      await loadExplorerDir(project, folder);
    };
    folderBar.append(chip);
  }

  if (!folders.includes('')) {
    const rootChip = document.createElement('button');
    rootChip.type = 'button';
    rootChip.className = `chip${state.explorerRoot === '' ? ' active' : ''}`;
    rootChip.textContent = t('rootFolder');
    rootChip.onclick = async () => {
      state.explorerRoot = '';
      state.explorerDir = '';
      state.explorerQuery = '';
      state.explorerSearchResults = null;
      await loadExplorerDir(project, '');
    };
    folderBar.append(rootChip);
  }

  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'search-input';
  search.placeholder = t('searchFiles');
  search.value = state.explorerQuery;
  let searchTimer;
  search.oninput = () => {
    state.explorerQuery = search.value;
    clearTimeout(searchTimer);
    if (!state.explorerQuery.trim()) {
      state.explorerSearchResults = null;
      renderExplorerList(listPane, project);
      return;
    }
    searchTimer = setTimeout(async () => {
      try {
        const res = await apiGet(
          `/api/explorer/search?projectId=${encodeURIComponent(project.id)}&folder=${encodeURIComponent(state.explorerRoot)}&q=${encodeURIComponent(state.explorerQuery.trim())}`,
        );
        state.explorerSearchResults = res.items || [];
        renderExplorerList(listPane, project);
      } catch (err) {
        showToast(err.message);
      }
    }, 180);
  };
  folderBar.append(search);

  const split = document.createElement('div');
  split.className = 'explorer-split';

  const listPane = document.createElement('div');
  listPane.className = 'explorer-list';
  renderExplorerList(listPane, project);

  const previewPane = document.createElement('div');
  previewPane.className = 'explorer-preview';
  renderFilePreview(previewPane, project);

  split.append(listPane, previewPane);
  root.append(folderBar, split);
}

async function loadExplorerDir(project, dir) {
  try {
    const data = await apiGet(`/api/explorer/list?projectId=${encodeURIComponent(project.id)}&dir=${encodeURIComponent(dir)}`);
    state.explorerDir = data.dir;
    state.explorerItems = data.items || [];
    renderWorkspace();
  } catch (err) {
    showToast(err.message);
  }
}

async function openExplorerFile(project, relPath) {
  state.selectedFile = relPath;
  try {
    state.filePreview = await apiGet(`/api/explorer/preview?projectId=${encodeURIComponent(project.id)}&path=${encodeURIComponent(relPath)}`);
  } catch (err) {
    state.filePreview = { error: err.message, path: relPath };
  }
  renderWorkspace();
}

function renderExplorerList(container, project) {
  container.replaceChildren();
  const isSearch = Array.isArray(state.explorerSearchResults);

  if (!isSearch && state.explorerDir && state.explorerDir !== state.explorerRoot) {
    const up = document.createElement('button');
    up.type = 'button';
    up.className = 'file-row';
    up.textContent = '↩ ..';
    up.onclick = () => {
      const parts = state.explorerDir.split('/').filter(Boolean);
      parts.pop();
      void loadExplorerDir(project, parts.join('/'));
    };
    container.append(up);
  }

  const items = isSearch ? state.explorerSearchResults : state.explorerItems;
  if (!items || items.length === 0) {
    const empty = document.createElement('div');
    empty.style.padding = '12px';
    empty.style.color = 'var(--text-muted)';
    empty.textContent = t('emptyFolder');
    container.append(empty);
    return;
  }

  for (const item of items) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `file-row${state.selectedFile === item.path ? ' active' : ''}`;
    const left = document.createElement('span');
    left.className = 'file-row-name';
    left.textContent = (item.type === 'dir' ? '📁 ' : iconForKind(item.kind) + ' ') + (isSearch ? item.path : item.name);
    row.append(left);
    if (item.type === 'file') {
      const meta = document.createElement('span');
      meta.className = 'file-row-meta';
      meta.textContent = formatSize(item.size);
      row.append(meta);
    }
    row.onclick = () => {
      if (item.type === 'dir') {
        void loadExplorerDir(project, item.path);
      } else {
        void openExplorerFile(project, item.path);
      }
    };
    container.append(row);
  }
}

function renderFilePreview(container, project) {
  container.replaceChildren();
  const fp = state.filePreview;
  if (!fp) {
    const hint = document.createElement('div');
    hint.className = 'empty-state';
    const p = document.createElement('p');
    p.textContent = t('selectFileHint');
    hint.append(p);
    container.append(hint);
    return;
  }

  const bar = document.createElement('div');
  bar.className = 'subbar';
  const pathEl = document.createElement('span');
  pathEl.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--mono);font-size:11.5px;color:var(--text-muted)';
  pathEl.textContent = fp.path;

  const revealBtn = document.createElement('button');
  revealBtn.type = 'button';
  revealBtn.className = 'btn btn-sm';
  revealBtn.textContent = t('reveal');
  revealBtn.onclick = () => void apiPost('/api/action', { projectId: project.id, action: 'reveal', path: fp.path }).catch((e) => showToast(e.message));

  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'btn btn-sm';
  openBtn.textContent = t('openNative');
  openBtn.onclick = () => void apiPost('/api/action', { projectId: project.id, action: 'open', path: fp.path }).catch((e) => showToast(e.message));

  bar.append(pathEl, revealBtn, openBtn);
  container.append(bar);

  const scroll = document.createElement('div');
  scroll.className = 'preview-scroll';

  if (fp.error) {
    scroll.textContent = fp.error;
  } else if (fp.kind === 'markdown') {
    const md = document.createElement('div');
    md.className = 'md-view';
    renderMarkdown(md, fp.content || '', project.id, fp.path);
    scroll.append(md);
  } else if (fp.kind === 'json') {
    const pre = document.createElement('pre');
    pre.className = 'code-block';
    try {
      pre.textContent = JSON.stringify(JSON.parse(fp.content || ''), null, 2);
    } catch {
      pre.textContent = fp.content || '';
    }
    scroll.append(pre);
  } else if (fp.kind === 'text') {
    const pre = document.createElement('pre');
    pre.className = 'code-block';
    pre.textContent = fp.content || '';
    scroll.append(pre);
  } else if (fp.kind === 'image') {
    const img = document.createElement('img');
    img.className = 'preview-media';
    img.src = fileUrl(project.id, fp.path);
    img.alt = fp.name;
    scroll.append(img);
  } else if (fp.kind === 'video') {
    const v = document.createElement('video');
    v.controls = true;
    v.className = 'preview-media';
    v.src = fileUrl(project.id, fp.path);
    scroll.append(v);
  } else if (fp.kind === 'audio') {
    const a = document.createElement('audio');
    a.controls = true;
    a.style.width = '100%';
    a.src = fileUrl(project.id, fp.path);
    scroll.append(a);
  } else {
    const p = document.createElement('p');
    p.style.color = 'var(--text-muted)';
    p.textContent = `${fp.name} (${formatSize(fp.size)})`;
    scroll.append(p);
  }
  container.append(scroll);
}

/* ---------------- Canonical Assets View ---------------- */

function renderAssetsView(root, project) {
  const data = state.ssotData;
  if (!data) {
    const d = document.createElement('div');
    d.className = 'empty-state';
    d.textContent = '…';
    root.append(d);
    return;
  }
  const sub = document.createElement('div');
  sub.className = 'subbar';
  const dot = document.createElement('span');
  dot.className = `dot ${data.ok ? 'ok' : 'err'}`;
  const info = document.createElement('span');
  info.textContent = `${data.okCount}/${data.total} · ${data.registryPath || ''}`;
  sub.append(dot, info);

  const grid = document.createElement('div');
  grid.className = 'asset-grid';
  for (const slot of data.slots || []) {
    const card = document.createElement('div');
    card.className = `asset-card${slot.ok ? '' : ' fail'}`;
    if (slot.isImage) {
      const img = document.createElement('img');
      img.className = 'asset-thumb';
      img.loading = 'lazy';
      img.src = fileUrl(project.id, slot.path);
      img.alt = slot.title;
      card.append(img);
    }
    const top = document.createElement('div');
    top.className = 'task-card-top';
    const title = document.createElement('span');
    title.className = 'task-title';
    title.textContent = slot.title;
    const status = document.createElement('span');
    status.className = `status-pill ${slot.ok ? 'done' : 'blocked'}`;
    status.textContent = t('assetStatus')[slot.status] || slot.status;
    top.append(title, status);

    const pEl = document.createElement('div');
    pEl.style.cssText = 'font:11px var(--mono);color:var(--text-muted);overflow-wrap:anywhere';
    pEl.textContent = slot.path;

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:6px;margin-top:auto';
    if (slot.path) {
      const rev = document.createElement('button');
      rev.type = 'button';
      rev.className = 'btn btn-sm';
      rev.textContent = t('reveal');
      rev.onclick = () => void apiPost('/api/action', { projectId: project.id, action: 'reveal', path: slot.path }).catch((e) => showToast(e.message));
      actions.append(rev);
    }
    card.append(top, pEl, actions);
    grid.append(card);
  }
  root.append(sub, grid);
}

/* ---------------- Embedded Workbench View ---------------- */

function renderWorkbenchView(root) {
  const wrap = document.createElement('div');
  wrap.className = 'embed-wrap';

  if (state.workbenchLoading) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const p = document.createElement('p');
    p.textContent = t('startingWorkbench');
    empty.append(p);
    wrap.append(empty);
    root.append(wrap);
    return;
  }

  if (state.workbenchError || !state.workbench.running || !state.workbench.proxyUrl) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const h = document.createElement('h3');
    h.textContent = t('workbenchFailed');
    const p = document.createElement('p');
    p.textContent = state.workbenchError || '';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary';
    btn.textContent = t('retry');
    btn.onclick = () => void ensureEmbeddedWorkbench(true);
    empty.append(h, p, btn);
    wrap.append(empty);
    root.append(wrap);
    return;
  }

  const sub = document.createElement('div');
  sub.className = 'subbar';
  const label = document.createElement('span');
  label.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;color:var(--text-muted)';
  label.textContent = `${state.workbench.source || ''} · ${state.workbench.directUrl || ''}`;

  const restartBtn = document.createElement('button');
  restartBtn.type = 'button';
  restartBtn.className = 'btn btn-sm';
  restartBtn.textContent = t('restart');
  restartBtn.onclick = () => void ensureEmbeddedWorkbench(true);

  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'btn btn-sm';
  openBtn.textContent = t('openBrowser');
  openBtn.onclick = () => {
    if (state.workbench.directUrl) openExternalUrl(state.workbench.directUrl);
  };
  sub.append(label, restartBtn, openBtn);

  const frame = document.createElement('iframe');
  frame.className = 'embed-frame';
  frame.title = state.workbench.title || 'Project Workbench';
  frame.src = `${state.workbench.proxyUrl}?_s=${state.workbenchCacheBust}`;
  wrap.append(sub, frame);
  root.append(wrap);
}

/* ---------------- Register / Edit Project Modal ---------------- */

function openProjectModal(existing) {
  const backdrop = document.querySelector('#modal-backdrop');
  const titleEl = document.querySelector('#modal-title');
  const body = document.querySelector('#modal-body');
  titleEl.textContent = existing ? t('editProject') : t('registerProject');
  body.replaceChildren();

  let draftFolders = new Set(existing?.inspectFolders || []);
  let knownTopFolders = [...(existing?.capabilities?.topFolders || [])];
  for (const f of draftFolders) {
    if (!knownTopFolders.includes(f)) knownTopFolders.push(f);
  }

  const nameField = document.createElement('div');
  nameField.className = 'field';
  const nameLabel = document.createElement('label');
  nameLabel.textContent = t('projectName');
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.value = existing?.name || '';
  nameField.append(nameLabel, nameInput);

  const pathField = document.createElement('div');
  pathField.className = 'field';
  const pathLabel = document.createElement('label');
  pathLabel.textContent = t('projectPath');
  const pathRow = document.createElement('div');
  pathRow.className = 'input-row';
  const pathInput = document.createElement('input');
  pathInput.type = 'text';
  pathInput.value = existing?.root || '';
  pathInput.placeholder = 'C:\\path\\to\\project';

  const browseBtn = document.createElement('button');
  browseBtn.type = 'button';
  browseBtn.className = 'btn';
  browseBtn.textContent = t('browse');
  browseBtn.hidden = !isEmbedded;
  browseBtn.onclick = async () => {
    browseBtn.disabled = true;
    try {
      const picked = await requestHostPickFolder(t('registerProject'));
      if (picked.ok && picked.path) {
        pathInput.value = picked.path;
        if (!nameInput.value.trim() && picked.name) nameInput.value = picked.name;
        await runProbe(picked.path);
      }
    } finally {
      browseBtn.disabled = false;
    }
  };

  const scanBtn = document.createElement('button');
  scanBtn.type = 'button';
  scanBtn.className = 'btn';
  scanBtn.textContent = t('probe');
  scanBtn.onclick = () => void runProbe(pathInput.value);

  pathRow.append(pathInput, browseBtn, scanBtn);
  pathField.append(pathLabel, pathRow);

  const hintsEl = document.createElement('div');
  hintsEl.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;font-size:11.5px;color:var(--text-muted)';

  const foldersField = document.createElement('div');
  foldersField.className = 'field';
  const foldersLabel = document.createElement('label');
  foldersLabel.textContent = t('inspectFolders');
  const checksEl = document.createElement('div');
  checksEl.className = 'folder-checks';

  const customRow = document.createElement('div');
  customRow.className = 'input-row';
  const customInput = document.createElement('input');
  customInput.type = 'text';
  customInput.placeholder = t('customFolderPlaceholder');
  const customAddBtn = document.createElement('button');
  customAddBtn.type = 'button';
  customAddBtn.className = 'btn';
  customAddBtn.textContent = t('add');
  customAddBtn.onclick = () => {
    const clean = customInput.value.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!clean) return;
    if (!knownTopFolders.includes(clean)) knownTopFolders.push(clean);
    draftFolders.add(clean);
    customInput.value = '';
    renderChecks();
  };
  customRow.append(customInput, customAddBtn);
  foldersField.append(foldersLabel, checksEl, customRow);

  const errorEl = document.createElement('div');
  errorEl.style.cssText = 'color:var(--err);font-size:12px';

  function renderChecks() {
    checksEl.replaceChildren();
    for (const f of knownTopFolders) {
      const label = document.createElement('label');
      label.className = 'folder-check';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = draftFolders.has(f);
      cb.onchange = () => {
        if (cb.checked) draftFolders.add(f);
        else draftFolders.delete(f);
      };
      const span = document.createElement('span');
      span.textContent = f;
      label.append(cb, span);
      checksEl.append(label);
    }
  }

  function renderHints(caps) {
    hintsEl.replaceChildren();
    if (!caps) return;
    const h = t('detectedHints');
    if (caps.hasTasks) addHintChip(h.tasks);
    if (caps.canonicalRegistryPath) addHintChip(h.ssot);
    if (caps.workbenchConfig) addHintChip(`${h.workbench} (${caps.workbenchConfig.source})`);
  }

  function addHintChip(text) {
    const s = document.createElement('span');
    s.className = 'status-pill done';
    s.textContent = text;
    hintsEl.append(s);
  }

  async function runProbe(rootVal) {
    errorEl.textContent = '';
    if (!rootVal.trim()) return;
    try {
      const res = await apiPost('/api/projects/probe', { root: rootVal.trim() });
      if (!nameInput.value.trim()) nameInput.value = res.defaultName || '';
      knownTopFolders = [...(res.capabilities.topFolders || [])];
      draftFolders = new Set(res.capabilities.suggestedFolders || []);
      renderHints(res.capabilities);
      renderChecks();
    } catch (err) {
      errorEl.textContent = err.message;
    }
  }

  renderHints(existing?.capabilities);
  renderChecks();

  const actions = document.createElement('div');
  actions.className = 'modal-actions';

  if (existing) {
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger';
    delBtn.style.marginRight = 'auto';
    delBtn.textContent = t('remove');
    delBtn.title = t('removeConfirm');
    delBtn.onclick = async () => {
      try {
        const res = await apiPost('/api/projects/remove', { id: existing.id });
        state.projects = res.projects || [];
        state.activeProjectId = res.activeProjectId || null;
        closeModal();
        await loadProjectData();
      } catch (err) {
        errorEl.textContent = err.message;
      }
    };
    actions.append(delBtn);
  }

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn';
  cancelBtn.textContent = t('cancel');
  cancelBtn.onclick = closeModal;

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = t('save');
  saveBtn.onclick = async () => {
    errorEl.textContent = '';
    const rootVal = pathInput.value.trim();
    const nameVal = nameInput.value.trim();
    if (!rootVal) {
      errorEl.textContent = t('projectPath');
      return;
    }
    saveBtn.disabled = true;
    try {
      let res;
      if (existing) {
        res = await apiPost('/api/projects/update', {
          id: existing.id,
          name: nameVal || existing.name,
          root: rootVal,
          inspectFolders: Array.from(draftFolders),
        });
      } else {
        res = await apiPost('/api/projects', {
          name: nameVal,
          root: rootVal,
          inspectFolders: Array.from(draftFolders),
          activate: true,
        });
      }
      state.projects = res.projects || [];
      state.activeProjectId = res.activeProjectId || null;
      closeModal();
      await loadProjectData();
      showToast(t('saved'));
    } catch (err) {
      errorEl.textContent = err.message;
    } finally {
      saveBtn.disabled = false;
    }
  };

  actions.append(cancelBtn, saveBtn);
  body.append(pathField, nameField, hintsEl, foldersField, errorEl, actions);
  backdrop.hidden = false;
}

function closeModal() {
  document.querySelector('#modal-backdrop').hidden = true;
}

/* ---------------- Markdown Renderer (Safe DOM-only) ---------------- */

function stripFrontmatter(md) {
  return String(md || '').replace(/^---\n[\s\S]*?\n---\n?/, '');
}

function resolveRelativePath(baseFile, rel) {
  const clean = rel.split('#')[0].split('?')[0];
  const baseParts = baseFile.split('/').slice(0, -1);
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') baseParts.pop();
    else baseParts.push(seg);
  }
  return baseParts.join('/');
}

function renderInline(parent, text, projectId, baseFile) {
  const tokenRe = /(!?\[[^\]]*\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  for (const m of text.matchAll(tokenRe)) {
    if (m.index > last) parent.append(document.createTextNode(text.slice(last, m.index)));
    const tok = m[0];
    if (tok.startsWith('`')) {
      const code = document.createElement('code');
      code.textContent = tok.slice(1, -1);
      parent.append(code);
    } else if (tok.startsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = tok.slice(2, -2);
      parent.append(strong);
    } else if (tok.startsWith('![')) {
      const parts = tok.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (parts) {
        const href = parts[2].trim().split(/\s+/)[0];
        if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) {
          const img = document.createElement('img');
          img.alt = parts[1];
          img.src = fileUrl(projectId, resolveRelativePath(baseFile, decodeURIComponent(href)));
          parent.append(img);
        }
      }
    } else if (tok.startsWith('[')) {
      const parts = tok.match(/^\[([^\]]*)\]\(([^)]+)\)$/);
      if (parts) {
        const label = parts[1];
        const href = parts[2].trim().split(/\s+/)[0];
        const a = document.createElement('a');
        a.textContent = label || href;
        if (/^https?:\/\//i.test(href)) {
          a.href = href;
          a.onclick = (e) => {
            e.preventDefault();
            openExternalUrl(href);
          };
        } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) && !href.startsWith('#')) {
          const resolved = resolveRelativePath(baseFile, decodeURIComponent(href));
          a.href = '#';
          a.onclick = (e) => {
            e.preventDefault();
            const proj = activeProject();
            if (proj) {
              state.activeTab = 'folders';
              void openExplorerFile(proj, resolved);
            }
          };
        }
        parent.append(a);
      }
    }
    last = m.index + tok.length;
  }
  if (last < text.length) parent.append(document.createTextNode(text.slice(last)));
}

function renderMarkdown(container, markdown, projectId, baseFile) {
  container.replaceChildren();
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      const codeLines = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.append(code);
      container.append(pre);
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      const h = document.createElement(`h${heading[1].length}`);
      renderInline(h, heading[2].trim(), projectId, baseFile);
      container.append(h);
      i++;
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const ul = document.createElement('ul');
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const li = document.createElement('li');
        renderInline(li, lines[i].replace(/^\s*[-*]\s+/, ''), projectId, baseFile);
        ul.append(li);
        i++;
      }
      container.append(ul);
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const bq = document.createElement('blockquote');
      const parts = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        parts.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      renderInline(bq, parts.join('\n'), projectId, baseFile);
      container.append(bq);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(```|#{1,3}\s+|[-*]\s+|>\s?)/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    const p = document.createElement('p');
    renderInline(p, paraLines.join(' '), projectId, baseFile);
    container.append(p);
  }
}

function iconForKind(kind) {
  if (kind === 'markdown') return '📄';
  if (kind === 'image') return '🖼';
  if (kind === 'video') return '🎬';
  if (kind === 'audio') return '🔊';
  if (kind === 'json') return '{}';
  return '📃';
}

function formatSize(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/* ---------------- Topbar & Global Shortcuts ---------------- */

document.querySelector('#project-select').onchange = async (e) => {
  const id = e.target.value;
  if (!id || id === state.activeProjectId) return;
  try {
    const res = await apiPost('/api/projects/active', { id });
    state.projects = res.projects || [];
    state.activeProjectId = res.activeProjectId || null;
    state.workbench = res.workbench || { available: false, running: false };
    await loadProjectData();
  } catch (err) {
    showToast(err.message);
  }
};

document.querySelector('#btn-add-project').onclick = () => openProjectModal(null);
document.querySelector('#btn-edit-project').onclick = () => {
  const proj = activeProject();
  if (proj) openProjectModal(proj);
};
document.querySelector('#btn-refresh').onclick = () => void bootstrap();
document.querySelector('#btn-open-browser').onclick = () => {
  if (state.activeTab === 'workbench' && state.workbench.directUrl) {
    openExternalUrl(state.workbench.directUrl);
  } else {
    openExternalUrl(location.origin + '/');
  }
};
document.querySelector('#modal-close').onclick = closeModal;
document.querySelector('#modal-backdrop').onclick = (e) => {
  if (e.target.id === 'modal-backdrop') closeModal();
};

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.querySelector('#modal-backdrop').hidden) {
    closeModal();
    return;
  }
  if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
    const taskSearch = document.querySelector('#task-search');
    if (taskSearch) {
      e.preventDefault();
      taskSearch.focus();
    }
  }
});

void bootstrap();
