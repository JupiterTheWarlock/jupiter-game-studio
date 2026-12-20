// Shared helpers for index-backed asset views (Art, Audio).
// The backend index scans in a worker thread; views show the cached snapshot
// immediately, poll `<plugin>/status` while a scan runs, and page results.
import { api, el, iconButton } from "/ui.js";

const SCOPE_GROUPS = [
  ["engine", "工程资源"],
  ["Docs", "文档"],
  ["Experiments", "实验"],
  ["other", "其他"],
];

/** Build a <select> of index scopes grouped by engine roots / Docs / Experiments. */
export function scopeSelect(scopes, current, { allLabel = "全部位置" } = {}) {
  const select = el("select", null, "picker");
  select.setAttribute("aria-label", "位置");
  const engineTotal = scopes.filter((s) => s.kind === "engine").reduce((n, s) => n + s.count, 0);
  const total = scopes.reduce((n, s) => n + s.count, 0);
  select.append(new Option(`${allLabel} · ${total}`, "@all"));
  if (engineTotal) select.append(new Option(`全部工程资源 · ${engineTotal}`, "@engine"));
  const grouped = new Map(SCOPE_GROUPS.map(([key]) => [key, []]));
  for (const s of scopes) {
    const head = s.id.split("/")[0];
    const key = s.kind === "engine" ? "engine" : grouped.has(head) ? head : "other";
    grouped.get(key).push(s);
  }
  for (const [key, label] of SCOPE_GROUPS) {
    const items = grouped.get(key);
    if (!items.length) continue;
    const group = document.createElement("optgroup");
    group.label = label;
    if (key !== "engine" && items.length > 1) {
      const sum = items.reduce((n, s) => n + s.count, 0);
      group.append(new Option(`全部${label} · ${sum}`, key));
    }
    // Large folders first; long tails of one-off run folders sink to the bottom.
    for (const s of [...items].sort((a, b) => b.count - a.count)) {
      const name = key === "engine" ? s.id : s.id.split("/").slice(1).join("/") || s.id;
      group.append(new Option(`${name} · ${s.count}`, s.id));
    }
    select.append(group);
  }
  select.value = [...select.options].some((o) => o.value === current) ? current : "@all";
  return select;
}

export function optionSelect(options, current, label) {
  const select = el("select", null, "picker");
  select.setAttribute("aria-label", label);
  for (const [value, text] of options) select.append(new Option(text, value));
  select.value = current;
  return select;
}

/**
 * Scan status strip. Polls only while a scan is running and calls
 * `onVersion` when the index publishes new results.
 */
export function scanStrip(pluginId, { onVersion, onRescan }) {
  const strip = el("div", null, "scan-strip");
  const label = el("span", "", "scan-label");
  const bar = el("div", null, "scan-bar");
  const fill = el("i");
  bar.append(fill);
  const rescan = iconButton("重新扫描", "refresh", async () => {
    const status = await api(pluginId + "/scan", {});
    update(status);
    onRescan?.();
  });
  strip.append(label, bar, rescan);
  let timer = 0;
  let version = null;
  let disposed = false;
  function describe(s) {
    if (s.scanning) {
      const where = s.current ? ` · ${s.current}` : "";
      const pct = s.progress != null ? ` ${Math.round(s.progress * 100)}%` : "";
      return `正在索引${where} · 已检查 ${s.scanned.toLocaleString()} 个文件${pct}`;
    }
    if (s.state === "error") return `索引失败：${s.error || "未知错误"}（仍显示上次结果）`;
    if (!s.finishedAt) return "尚未建立索引";
    const age = Math.max(0, Date.now() / 1000 - s.finishedAt);
    const when = age < 60 ? "刚刚" : age < 3600 ? `${Math.round(age / 60)} 分钟前` : new Date(s.finishedAt * 1000).toLocaleString();
    return `索引更新于 ${when}${s.state === "cached" ? " · 显示缓存" : ""}`;
  }
  function update(s) {
    if (disposed) return;
    strip.classList.toggle("is-scanning", !!s.scanning);
    strip.classList.toggle("is-indeterminate", !!s.scanning && s.progress == null);
    fill.style.width = s.scanning && s.progress != null ? `${Math.max(3, s.progress * 100)}%` : s.scanning ? "" : "0";
    label.textContent = describe(s);
    if (version !== null && s.version !== version) onVersion?.(s);
    version = s.version;
    clearTimeout(timer);
    if (s.scanning) timer = setTimeout(poll, 700);
  }
  async function poll() {
    try {
      update(await api(pluginId + "/status"));
    } catch {
      timer = setTimeout(poll, 2000);
    }
  }
  return {
    el: strip,
    update,
    dispose() {
      disposed = true;
      clearTimeout(timer);
    },
  };
}

/**
 * Left rail shared by Art and Audio: fixed top entries, then index scopes
 * grouped as 工程资源 / 文档 / 实验 / 其他, each lazily expandable through
 * `<plugin>/folders?prefix=`. Paths listed in the project's
 * .workbench/studio.json `inventory.muted` are shown dimmed, never hidden.
 * `onSelect(query)` receives the query fragment of the clicked node.
 */
export function folderRail({ plugin, onSelect }) {
  const nav = el("nav", null, "rail");
  nav.setAttribute("aria-label", "位置");
  let top = [],
    scopes = [],
    muted = [],
    selected = null;
  const expanded = new Set(),
    kids = new Map();
  const isMuted = (path) => muted.some((m) => path === m || path.startsWith(m + "/"));

  async function loadKids(path) {
    kids.set(path, await api(`${plugin}/folders?prefix=${encodeURIComponent(path)}`));
  }
  async function toggle(path) {
    if (expanded.has(path)) expanded.delete(path);
    else {
      if (!kids.has(path)) await loadKids(path);
      expanded.add(path);
    }
    paint();
  }
  function choose(key, query) {
    selected = key;
    paint();
    onSelect(query);
  }
  function node(label, count, key, query, { depth = 0, path = null, dim = false, dot = null } = {}) {
    const row = el("div", null, "rail-row");
    row.style.paddingLeft = `${depth * 14}px`;
    const caret = el("button", path ? (expanded.has(path) ? "▾" : "▸") : "", "rail-caret");
    caret.type = "button";
    if (path) {
      caret.setAttribute("aria-label", expanded.has(path) ? "收起" : "展开");
      caret.onclick = () => toggle(path).catch(() => {});
    } else caret.disabled = true;
    const b = el("button", null, "rail-item" + (selected === key ? " on" : "") + (dim ? " dim" : ""));
    b.type = "button";
    if (dot) {
      const d = el("i", null, "rail-dot");
      d.style.background = dot;
      b.append(d);
    }
    b.append(el("span", label), el("em", count == null ? "" : Number(count).toLocaleString()));
    b.title = path || label;
    b.setAttribute("aria-current", selected === key ? "true" : "false");
    b.onclick = () => choose(key, query);
    row.append(caret, b);
    return row;
  }
  function tree(path, depth) {
    const out = [];
    for (const f of kids.get(path)?.folders || []) {
      out.push(node(f.name, f.count, "p:" + f.path, { prefix: f.path, scope: "@all" }, { depth, path: f.path, dim: isMuted(f.path) }));
      if (expanded.has(f.path)) out.push(...tree(f.path, depth + 1));
    }
    return out;
  }
  function paint() {
    nav.replaceChildren();
    for (const t of top) {
      if (t.header) nav.append(el("h5", t.header));
      else nav.append(node(t.label, t.count, t.key, t.query, { dot: t.dot, dim: t.dim }));
    }
    const groups = new Map(SCOPE_GROUPS.map(([k]) => [k, []]));
    for (const s of scopes) {
      const head = s.id.split("/")[0];
      groups.get(s.kind === "engine" ? "engine" : groups.has(head) ? head : "other").push(s);
    }
    for (const [key, label] of SCOPE_GROUPS) {
      const items = groups.get(key);
      if (!items.length) continue;
      nav.append(el("h5", label));
      for (const s of [...items].sort((a, b) => (key === "engine" ? 0 : b.count - a.count))) {
        const name = key === "engine" || key === "other" ? s.id : s.id.split("/").slice(1).join("/") || s.id;
        nav.append(node(name, s.count, "p:" + s.id, { prefix: s.id, scope: "@all" }, { path: s.id, dim: isMuted(s.id) }));
        if (expanded.has(s.id)) nav.append(...tree(s.id, 1));
      }
    }
  }
  return {
    el: nav,
    /** Refresh counts; `reset` drops cached sub-folders after the index changed. */
    async update(next, reset = false) {
      top = next.top || top;
      scopes = next.scopes || scopes;
      muted = next.muted || muted;
      if (selected == null) selected = next.selected ?? top.find((t) => !t.header)?.key ?? null;
      if (reset) {
        kids.clear();
        await Promise.all([...expanded].map((p) => loadKids(p).catch(() => expanded.delete(p))));
      }
      paint();
    },
    get selected() {
      return selected;
    },
  };
}

/**
 * Infinite pager: renders the first page, then appends pages when the
 * sentinel scrolls into view. `load(offset)` resolves to `{ items, matched }`.
 */
export function pager({ list, scroller, load, render, empty = "没有匹配的资产" }) {
  const sentinel = el("div", null, "pager-sentinel");
  let offset = 0,
    matched = 0,
    busy = false,
    generation = 0;
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) more();
    },
    { root: scroller, rootMargin: "600px" },
  );
  async function more() {
    if (busy || offset >= matched) return;
    busy = true;
    const gen = generation;
    try {
      const page = await load(offset);
      if (gen !== generation) return;
      for (const item of page.items) list.append(render(item));
      offset += page.items.length;
      matched = page.matched;
      sentinel.textContent = offset < matched ? "加载中…" : "";
    } finally {
      busy = false;
    }
    if (gen === generation && offset < matched && sentinel.getBoundingClientRect().top < scroller.getBoundingClientRect().bottom + 600) more();
  }
  async function reset(first) {
    const gen = ++generation;
    busy = false;
    const page = first || (await load(0));
    if (gen !== generation) return null;
    list.replaceChildren();
    for (const item of page.items) list.append(render(item));
    offset = page.items.length;
    matched = page.matched;
    if (!matched) list.append(el("div", empty, "pager-empty"));
    sentinel.textContent = offset < matched ? "加载中…" : "";
    list.after(sentinel);
    observer.observe(sentinel);
    return page;
  }
  return { reset, dispose: () => observer.disconnect() };
}
