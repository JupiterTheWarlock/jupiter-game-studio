/* Native v2-styled multi-project switcher attached to .brand in Jupiter Game Studio. */

const pendingPicks = new Map();

function applyHostTheme(theme) {
  if (theme === "light" || theme === "dark") {
    document.documentElement.dataset.theme = theme;
  }
}

window.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;
  if (data.type === "studio:host-context") {
    applyHostTheme(data.theme);
  } else if (data.type === "studio:pick-folder-result" && data.reqId) {
    const resolve = pendingPicks.get(data.reqId);
    if (resolve) {
      pendingPicks.delete(data.reqId);
      resolve(data);
    }
  }
});

function pickFolderFromHost(title) {
  if (window.parent === window) return Promise.resolve({ ok: false });
  const reqId = "pick-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
  return new Promise((resolve) => {
    pendingPicks.set(reqId, resolve);
    window.parent.postMessage({ type: "studio:pick-folder", reqId, title }, "*");
    setTimeout(() => {
      if (pendingPicks.has(reqId)) {
        pendingPicks.delete(reqId);
        resolve({ ok: false });
      }
    }, 120000);
  });
}

async function studioApi(path, body) {
  const opts =
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        };
  const res = await fetch("/__studio/api/" + path, opts);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

function reloadStudio() {
  location.hash = "";
  location.reload();
}

function injectStyles() {
  if (document.getElementById("jgs-switcher-style")) return;
  const style = document.createElement("style");
  style.id = "jgs-switcher-style";
  style.textContent = `
    .brand.jgs-switchable {
      cursor: pointer;
      border-radius: 8px;
      transition: background 0.12s;
      position: relative;
      user-select: none;
    }
    .brand.jgs-switchable:hover {
      background: var(--hover, rgba(255,255,255,0.05));
    }
    .brand.jgs-switchable .jgs-caret {
      margin-left: auto;
      font-size: 11px;
      color: var(--text3, #686a71);
      flex: none;
    }
    .app.collapsed .brand.jgs-switchable .jgs-caret {
      display: none;
    }
    .jgs-menu {
      position: fixed;
      z-index: 9999;
      min-width: 224px;
      max-width: 300px;
      padding: 5px;
      border-radius: 10px;
      background: var(--surface, #18191c);
      color: var(--text, #ececee);
      box-shadow: var(--shadow-lift, 0 12px 36px rgba(0,0,0,0.55));
      border: 1px solid var(--line, #232529);
      display: flex;
      flex-direction: column;
      gap: 2px;
      font-size: 13px;
    }
    .jgs-menu-item {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      padding: 7px 9px;
      border-radius: 7px;
      text-align: left;
      color: var(--text2, #a0a2a8);
      background: none;
      border: 0;
      cursor: pointer;
      font: inherit;
    }
    .jgs-menu-item:hover {
      background: var(--hover, rgba(255,255,255,0.06));
      color: var(--text, #ececee);
    }
    .jgs-menu-item.on {
      color: var(--text, #ececee);
      font-weight: 600;
    }
    .jgs-menu-sep {
      height: 1px;
      margin: 4px 6px;
      background: var(--line, #232529);
    }
    .jgs-menu-icon {
      width: 18px;
      height: 18px;
      border-radius: 5px;
      flex: none;
      object-fit: cover;
      background: var(--sunk, #131417);
      display: grid;
      place-items: center;
      font-size: 10px;
      font-weight: 700;
      font-style: normal;
      color: var(--text3, #686a71);
    }
    .jgs-backdrop {
      position: fixed;
      inset: 0;
      z-index: 10000;
      background: var(--scrim, rgba(0,0,0,0.55));
      display: grid;
      place-items: center;
      padding: 16px;
    }
    .jgs-dialog {
      width: 100%;
      max-width: 440px;
      max-height: 88vh;
      overflow: auto;
      border-radius: 12px;
      background: var(--surface, #18191c);
      color: var(--text, #ececee);
      border: 1px solid var(--line2, #2f3238);
      box-shadow: var(--shadow-lift, 0 12px 36px rgba(0,0,0,0.55));
      padding: 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      font-size: 13px;
    }
    .jgs-dialog h3 {
      margin: 0;
      font-size: 15px;
      font-weight: 650;
    }
    .jgs-field {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .jgs-field label {
      font-size: 12px;
      color: var(--text2, #a0a2a8);
    }
    .jgs-row {
      display: flex;
      gap: 6px;
    }
    .jgs-input {
      flex: 1;
      min-width: 0;
      height: 32px;
      padding: 0 10px;
      border-radius: 7px;
      border: 1px solid var(--line2, #2f3238);
      background: var(--sunk, #131417);
      color: var(--text, #ececee);
      font: inherit;
    }
    .jgs-btn {
      height: 32px;
      padding: 0 12px;
      border-radius: 7px;
      border: 1px solid var(--line2, #2f3238);
      background: var(--sunk, #131417);
      color: var(--text, #ececee);
      cursor: pointer;
      font: 500 12.5px inherit;
      white-space: nowrap;
    }
    .jgs-btn:hover { background: var(--hover, rgba(255,255,255,0.06)); }
    .jgs-btn.primary {
      background: var(--btn, #ececee);
      color: var(--btn-text, #0f1012);
      border-color: transparent;
      font-weight: 600;
    }
    .jgs-btn.danger {
      color: var(--hi, #f06a3e);
    }
    .jgs-checks {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 8px;
      border-radius: 8px;
      border: 1px solid var(--line, #232529);
      background: var(--sunk, #131417);
      max-height: 130px;
      overflow: auto;
    }
    .jgs-check {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 8px;
      border-radius: 6px;
      background: var(--surface, #18191c);
      font-size: 12px;
      cursor: pointer;
    }
    .jgs-hints {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 11.5px;
    }
    .jgs-pill {
      padding: 2px 8px;
      border-radius: 99px;
      background: var(--accent-soft, rgba(125,155,255,0.12));
      color: var(--accent, #7d9bff);
    }
    .jgs-err {
      color: var(--hi, #f06a3e);
      font-size: 12px;
    }
    .jgs-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 4px;
    }
  `;
  document.head.append(style);
}

function closeSwitcherMenu() {
  document.querySelector(".jgs-menu")?.remove();
}

async function openProjectDialog(existing) {
  closeSwitcherMenu();
  document.querySelector(".jgs-backdrop")?.remove();

  const backdrop = document.createElement("div");
  backdrop.className = "jgs-backdrop";
  const dialog = document.createElement("div");
  dialog.className = "jgs-dialog";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");

  const title = document.createElement("h3");
  title.textContent = existing ? "项目设置" : "注册项目";

  let draftFolders = new Set(existing?.inspectFolders || []);
  let knownFolders = [...(existing?.capabilities?.topFolders || [])];
  for (const f of draftFolders) {
    if (!knownFolders.includes(f)) knownFolders.push(f);
  }

  const pathField = document.createElement("div");
  pathField.className = "jgs-field";
  const pathLbl = document.createElement("label");
  pathLbl.textContent = "项目文件夹路径";
  const pathRow = document.createElement("div");
  pathRow.className = "jgs-row";
  const pathInput = document.createElement("input");
  pathInput.className = "jgs-input";
  pathInput.value = existing?.root || "";
  pathInput.placeholder = "C:\\path\\to\\project";

  const browseBtn = document.createElement("button");
  browseBtn.type = "button";
  browseBtn.className = "jgs-btn";
  browseBtn.textContent = "选择目录";
  if (window.parent === window) browseBtn.hidden = true;
  browseBtn.onclick = async () => {
    browseBtn.disabled = true;
    try {
      const picked = await pickFolderFromHost("选择项目文件夹");
      if (picked.ok && picked.path) {
        pathInput.value = picked.path;
        if (!nameInput.value.trim() && picked.name) nameInput.value = picked.name;
        await probeDir(picked.path);
      }
    } finally {
      browseBtn.disabled = false;
    }
  };

  const scanBtn = document.createElement("button");
  scanBtn.type = "button";
  scanBtn.className = "jgs-btn";
  scanBtn.textContent = "扫描";
  scanBtn.onclick = () => void probeDir(pathInput.value);

  pathRow.append(pathInput, browseBtn, scanBtn);
  pathField.append(pathLbl, pathRow);

  const nameField = document.createElement("div");
  nameField.className = "jgs-field";
  const nameLbl = document.createElement("label");
  nameLbl.textContent = "项目名称";
  const nameInput = document.createElement("input");
  nameInput.className = "jgs-input";
  nameInput.value = existing?.name || "";
  nameField.append(nameLbl, nameInput);

  const iconField = document.createElement("div");
  iconField.className = "jgs-field";
  const iconLbl = document.createElement("label");
  iconLbl.textContent = "项目图标（可选，项目内图片路径）";
  const iconInput = document.createElement("input");
  iconInput.className = "jgs-input";
  iconInput.placeholder = "如 Docs/Shared/Publishing/icon-256.png，留空则显示首字母";
  iconInput.value = existing?.icon || "";
  iconField.append(iconLbl, iconInput);

  const hints = document.createElement("div");
  hints.className = "jgs-hints";

  const folderField = document.createElement("div");
  folderField.className = "jgs-field";
  const folderLbl = document.createElement("label");
  folderLbl.textContent = "检视目录（按项目结构自动识别，也可自定义）";
  const checks = document.createElement("div");
  checks.className = "jgs-checks";
  const customRow = document.createElement("div");
  customRow.className = "jgs-row";
  const customInput = document.createElement("input");
  customInput.className = "jgs-input";
  customInput.placeholder = "补充子目录（如 Docs/Design）";
  const customAdd = document.createElement("button");
  customAdd.type = "button";
  customAdd.className = "jgs-btn";
  customAdd.textContent = "添加";
  customAdd.onclick = () => {
    const v = customInput.value.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!v) return;
    if (!knownFolders.includes(v)) knownFolders.push(v);
    draftFolders.add(v);
    customInput.value = "";
    renderChecks();
  };
  customRow.append(customInput, customAdd);
  folderField.append(folderLbl, checks, customRow);

  const errEl = document.createElement("div");
  errEl.className = "jgs-err";

  function renderChecks() {
    checks.replaceChildren();
    for (const f of knownFolders) {
      const lb = document.createElement("label");
      lb.className = "jgs-check";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = draftFolders.has(f);
      cb.onchange = () => {
        if (cb.checked) draftFolders.add(f);
        else draftFolders.delete(f);
      };
      const sp = document.createElement("span");
      sp.textContent = f;
      lb.append(cb, sp);
      checks.append(lb);
    }
  }

  function renderHints(caps) {
    hints.replaceChildren();
    if (!caps) return;
    const tags = [];
    if (caps.hasTasks) tags.push("Task 看板 (tasks.md)");
    if (caps.hasPublishing) tags.push("Publishing 发行预览");
    if (caps.canonicalRegistryPath) tags.push("真源资产清单");
    for (const txt of tags) {
      const p = document.createElement("span");
      p.className = "jgs-pill";
      p.textContent = txt;
      hints.append(p);
    }
  }

  async function probeDir(rootPath) {
    errEl.textContent = "";
    if (!rootPath.trim()) return;
    try {
      const res = await studioApi("projects/probe", { root: rootPath.trim() });
      if (!nameInput.value.trim()) nameInput.value = res.defaultName || "";
      knownFolders = [...(res.capabilities.topFolders || [])];
      draftFolders = new Set(res.capabilities.suggestedFolders || []);
      renderHints(res.capabilities);
      renderChecks();
    } catch (e) {
      errEl.textContent = e.message;
    }
  }

  renderHints(existing?.capabilities);
  renderChecks();

  const actions = document.createElement("div");
  actions.className = "jgs-actions";

  if (existing) {
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "jgs-btn danger";
    removeBtn.style.marginRight = "auto";
    removeBtn.textContent = "移除注册";
    removeBtn.onclick = async () => {
      try {
        await studioApi("projects/remove", { id: existing.id });
        backdrop.remove();
        reloadStudio();
      } catch (e) {
        errEl.textContent = e.message;
      }
    };
    actions.append(removeBtn);
  }

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "jgs-btn";
  cancelBtn.textContent = "取消";
  cancelBtn.onclick = () => backdrop.remove();

  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.className = "jgs-btn primary";
  saveBtn.textContent = "保存";
  saveBtn.onclick = async () => {
    errEl.textContent = "";
    const rootVal = pathInput.value.trim();
    if (!rootVal) {
      errEl.textContent = "请填写项目文件夹路径。";
      return;
    }
    saveBtn.disabled = true;
    try {
      if (existing) {
        await studioApi("projects/update", {
          id: existing.id,
          name: nameInput.value.trim() || existing.name,
          root: rootVal,
          inspectFolders: Array.from(draftFolders),
          icon: iconInput.value.trim(),
        });
      } else {
        await studioApi("projects", {
          name: nameInput.value.trim(),
          root: rootVal,
          inspectFolders: Array.from(draftFolders),
          icon: iconInput.value.trim() || undefined,
          activate: true,
        });
      }
      backdrop.remove();
      reloadStudio();
    } catch (e) {
      errEl.textContent = e.message;
    } finally {
      saveBtn.disabled = false;
    }
  };

  actions.append(cancelBtn, saveBtn);
  dialog.append(title, pathField, nameField, iconField, hints, folderField, errEl, actions);
  backdrop.append(dialog);
  backdrop.onclick = (e) => {
    if (e.target === backdrop) backdrop.remove();
  };
  document.body.append(backdrop);
}

async function openProjectMenu(anchor) {
  closeSwitcherMenu();
  let state;
  try {
    state = await studioApi("projects");
  } catch {
    return;
  }
  const menuEl = document.createElement("div");
  menuEl.className = "jgs-menu";
  menuEl.setAttribute("role", "menu");

  const projects = state.projects || [];
  const activeId = state.activeProjectId;

  for (const proj of projects) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "jgs-menu-item" + (proj.id === activeId ? " on" : "");
    const mark = document.createElement(proj.icon ? "img" : "i");
    mark.className = "jgs-menu-icon";
    if (proj.icon) {
      mark.src = `/__studio/api/projects/icon?id=${encodeURIComponent(proj.id)}&v=${encodeURIComponent(proj.icon)}`;
      mark.alt = "";
    } else mark.textContent = (proj.name.trim()[0] || "?").toUpperCase();
    const label = document.createElement("span");
    label.textContent = proj.name;
    item.append(mark, label);
    if (proj.id === activeId) item.setAttribute("aria-checked", "true");
    item.title = proj.root;
    item.onclick = async () => {
      closeSwitcherMenu();
      if (proj.id === activeId) return;
      await studioApi("projects/active", { id: proj.id });
      reloadStudio();
    };
    menuEl.append(item);
  }

  if (projects.length > 0) {
    const sep = document.createElement("div");
    sep.className = "jgs-menu-sep";
    menuEl.append(sep);
  }

  const addItem = document.createElement("button");
  addItem.type = "button";
  addItem.className = "jgs-menu-item";
  addItem.textContent = "+ 注册新项目…";
  addItem.onclick = () => void openProjectDialog(null);
  menuEl.append(addItem);

  const activeProj = projects.find((p) => p.id === activeId);
  if (activeProj) {
    const editItem = document.createElement("button");
    editItem.type = "button";
    editItem.className = "jgs-menu-item";
    editItem.textContent = "⚙ 当前项目设置…";
    editItem.onclick = () => void openProjectDialog(activeProj);
    menuEl.append(editItem);
  }

  document.body.append(menuEl);
  const rect = anchor.getBoundingClientRect();
  menuEl.style.left = Math.max(6, Math.min(rect.left, window.innerWidth - menuEl.offsetWidth - 8)) + "px";
  menuEl.style.top = Math.min(rect.bottom + 4, window.innerHeight - menuEl.offsetHeight - 8) + "px";
}

function attachBrandSwitcher() {
  injectStyles();
  const brand = document.querySelector(".brand");
  if (!brand || brand.dataset.jgsAttached) return;
  brand.dataset.jgsAttached = "1";
  brand.classList.add("jgs-switchable");
  brand.title = "切换或注册项目";
  brand.setAttribute("role", "button");
  brand.setAttribute("tabindex", "0");
  const caret = document.createElement("span");
  caret.className = "jgs-caret";
  caret.textContent = "▾";
  brand.append(caret);

  brand.addEventListener("click", (e) => {
    e.stopPropagation();
    if (document.querySelector(".jgs-menu")) closeSwitcherMenu();
    else void openProjectMenu(brand);
  });
  brand.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      void openProjectMenu(brand);
    }
  });
}

document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest(".jgs-menu, .brand.jgs-switchable")) closeSwitcherMenu();
});
window.addEventListener("studio:open-register", () => void openProjectDialog(null));

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", attachBrandSwitcher);
} else {
  attachBrandSwitcher();
}
