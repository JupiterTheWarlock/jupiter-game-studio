import { api, button, copyText, el, fileURL, formatBytes, notify, searchBox, segmented } from "/ui.js";
import { folderRail, optionSelect, pager, scanStrip } from "/assets.js";

const css = el("link");
css.rel = "stylesheet";
css.href = "/plugins/art/art.css";
document.head.append(css);

const TYPES = { "": "全部", image: "图片", material: "材质", shader: "Shader", prefab: "Prefab", model: "模型" };
const ISSUES = [["", "全部", "all"], ["orphan", "未引用", "orphan"], ["missing-meta", "缺 .meta", "missing-meta"], ["oversized", "超尺寸", "oversized"]];
const SORTS = [["path", "按文件夹"], ["modified", "最近修改"], ["size", "体积最大"]];
const THUMBABLE = new Set([".png", ".jpg", ".jpeg", ".webp", ".tga", ".psd", ".gif", ".svg"]);
const REF_GROUPS = [["scene", "场景"], ["prefab", "Prefab"], ["other", "其他"]];
const thumbURL = (path, w) => `/api/art/thumb?w=${w}&path=${encodeURIComponent(path)}`;
const parentOf = (path) => path.slice(0, path.lastIndexOf("/"));

export async function mount({ toolbar, workspace }) {
  const saved = JSON.parse(localStorage.getItem("art-view") || "{}");
  const query = { scope: saved.scope || "@engine", prefix: saved.prefix || "", type: saved.type || "", state: "", sort: saved.sort || "path", q: "" };
  let disposed = false,
    seq = 0,
    selected = null,
    lastFolder = null,
    folderCounts = {},
    first = null;

  // ── toolbar ──
  const search = el("input");
  search.type = "search";
  search.placeholder = "搜索路径或文件名";
  const typeSeg = segmented(TYPES, query.type, (v) => {
    query.type = v;
    changed();
  });
  const sort = optionSelect(SORTS, query.sort, "排序");
  toolbar.append(typeSeg, el("div", null, "grow"), sort, searchBox(search, "/"));

  // ── layout ──
  const shell = el("div", null, "art-shell");
  const rail = folderRail({
    plugin: "art",
    onSelect: (q) => {
      Object.assign(query, { scope: "@engine", prefix: "" }, q);
      changed();
    },
  });
  const main = el("section", null, "art-main");
  const head = el("div", null, "art-head");
  const issues = el("div", null, "art-issues");
  const density = el("label", null, "art-density");
  const slider = el("input");
  slider.type = "range";
  slider.min = 110;
  slider.max = 240;
  slider.value = saved.cell || 150;
  slider.setAttribute("aria-label", "缩略图密度");
  density.append("密度", slider);
  const strip = scanStrip("art", {
    onVersion: (s) => {
      if (!s.scanning || scroller.scrollTop < 40) refresh(true);
    },
  });
  head.append(issues, density, strip.el);
  const scroller = el("div", null, "art-scroll");
  const grid = el("div", null, "art-grid");
  scroller.append(grid);
  main.append(head, scroller);
  const detail = el("aside", null, "art-detail");
  detail.append(el("div", "选择一项查看尺寸、导入设置与引用位置。", "art-detail-empty"));
  shell.append(rail.el, main, detail);
  workspace.append(shell);
  const applyCell = () => grid.style.setProperty("--cell", slider.value + "px");
  slider.oninput = () => {
    applyCell();
    persist();
  };
  applyCell();

  function persist() {
    localStorage.setItem("art-view", JSON.stringify({ scope: query.scope, prefix: query.prefix, type: query.type, sort: query.sort, cell: slider.value }));
  }

  const load = async (offset) => {
    const page = offset === 0 && first ? first : await api("art/assets?" + new URLSearchParams({ ...query, offset, limit: 120 }));
    first = null;
    Object.assign(folderCounts, page.folderCounts || {});
    return page;
  };
  const list = pager({ list: grid, scroller, load, render, empty: "没有匹配的美术资产" });

  function render(a) {
    const frag = document.createDocumentFragment();
    const folder = parentOf(a.path);
    if (query.sort === "path" && folder !== lastFolder) {
      lastFolder = folder;
      const rel = query.prefix && folder.startsWith(query.prefix) ? folder.slice(query.prefix.length).replace(/^\//, "") : folder;
      const h = el("div", null, "art-fold");
      h.append(el("b", rel || folder.split("/").pop() || folder), el("span", String(folderCounts[folder] ?? "")));
      h.title = folder;
      frag.append(h);
    }
    frag.append(card(a));
    return frag;
  }

  function card(a) {
    const node = el("button", null, "art-card" + (selected === a.path ? " on" : ""));
    node.type = "button";
    node.dataset.path = a.path;
    const media = el("div", null, "art-thumb");
    if (THUMBABLE.has(a.extension)) {
      const img = document.createElement("img");
      img.loading = "lazy";
      img.decoding = "async";
      img.alt = "";
      img.src = thumbURL(a.path, 320);
      img.onerror = () => img.replaceWith(el("span", a.extension.slice(1).toUpperCase(), "art-ext"));
      media.append(img);
    } else media.append(el("span", a.extension.slice(1).toUpperCase(), "art-ext"));
    const flag = a.anomalies?.includes("missing-meta") ? ["缺 .meta", "warn"] : a.anomalies?.includes("oversized") ? ["超尺寸", "warn"] : a.engineStatus === "orphan" ? ["未引用", "mid"] : null;
    if (flag) media.append(el("span", flag[0], "art-badge " + flag[1]));
    const meta = el("div", null, "art-meta");
    meta.append(el("span", a.dimensions ? a.dimensions.join("×") : formatBytes(a.bytes), "mono"), el("span", a.engineStatus === "engine-referenced" ? `引用 ${a.referenceCount}` : ""));
    node.append(media, el("b", a.name), meta);
    node.title = a.path;
    node.onclick = () => showDetail(a.path, node);
    return node;
  }

  async function showDetail(path, node) {
    selected = path;
    grid.querySelectorAll(".art-card.on").forEach((n) => n.classList.remove("on"));
    node?.classList.add("on");
    const d = await api("art/detail?path=" + encodeURIComponent(path));
    if (disposed || selected !== path) return;
    detail.replaceChildren();
    if (THUMBABLE.has(d.extension)) {
      const img = document.createElement("img");
      img.src = d.extension === ".svg" ? fileURL(d.path) : thumbURL(d.path, 640);
      img.alt = d.name;
      const preview = el("div", null, "art-preview");
      preview.append(img);
      detail.append(preview);
    }
    const title = el("div", null, "art-detail-head");
    title.append(el("b", d.name, "art-detail-title"), el("div", d.path, "mono art-detail-path"));
    const actions = el("div", null, "art-actions");
    actions.append(
      button("打开原文件", () => api("action", { action: "open", path: d.path }), "minor"),
      button("打开所在位置", () => api("action", { action: "reveal", path: d.path }), "minor"),
    );
    if (d.guid)
      actions.append(button("复制 GUID", async () => {
        await copyText(d.guid);
        notify("GUID 已复制");
      }, "minor"));
    const facts = el("dl", null, "art-facts");
    const add = (k, v) => v != null && v !== "" && facts.append(el("dt", k), el("dd", String(v)));
    add("尺寸", d.dimensions ? d.dimensions.join(" × ") : null);
    add("体积", formatBytes(d.bytes));
    add("修改", new Date(d.modified * 1000).toLocaleString());
    add("GUID", d.guid);
    const m = d.meta || {};
    add("最大尺寸", m.maxTextureSize);
    add("Sprite", m.spriteMode != null ? { 0: "None", 1: "Single", 2: "Multiple" }[m.spriteMode] || m.spriteMode : null);
    add("PPU", m.spritePixelsToUnits);
    add("过滤", m.filterMode != null ? { 0: "Point", 1: "Bilinear", 2: "Trilinear" }[m.filterMode] || m.filterMode : null);
    add("压缩", m.textureCompression != null ? { 0: "None", 1: "Normal", 2: "High", 3: "Low" }[m.textureCompression] || m.textureCompression : null);
    detail.append(title, actions, facts);
    if (d.anomalies?.includes("oversized") && d.dimensions) {
      const max = Number(m.maxTextureSize) || 2048;
      detail.append(el("div", `原图 ${d.dimensions.join("×")} 超过最大尺寸 ${max}，导入后会被缩放到 ${max} 以内`, "art-warn"));
    }
    if (d.anomalies?.includes("missing-meta")) detail.append(el("div", "缺少 .meta：Unity 重新导入时会生成新的 GUID，现有引用可能失效", "art-warn"));
    const refsHead = el("div", null, "art-sect");
    refsHead.append(el("span", "被引用"), el("span", String(d.references.length), "muted"));
    detail.append(refsHead);
    if (!d.references.length) detail.append(el("div", d.kind === "engine" ? "没有找到引用" : "工程外资产，不统计引用", "art-none"));
    for (const [kind, label] of REF_GROUPS) {
      for (const ref of d.referenceGroups?.[kind] || []) {
        const row = button("", () => api("action", { action: "open", path: ref }), "art-ref");
        row.dataset.path = ref;
        row.title = ref;
        row.append(el("span", label, "art-ref-kind"), el("span", ref.split("/").pop()), el("small", parentOf(ref).split("/").slice(-2).join("/")));
        detail.append(row);
      }
    }
  }

  function paintIssues(states) {
    issues.replaceChildren();
    for (const [value, label, key] of ISSUES) {
      const n = states?.[key] ?? 0;
      const b = button("", () => {
        query.state = value;
        changed();
      }, "art-chip" + (query.state === value ? " on" : ""));
      b.append(label, el("b", n.toLocaleString()));
      b.setAttribute("aria-pressed", query.state === value);
      if (value && !n && query.state !== value) b.classList.add("zero");
      issues.append(b);
    }
  }

  function paintTypes(types, inScope) {
    // segmented() keeps button order equal to TYPES key order.
    [...typeSeg.children].forEach((b, i) => {
      const value = Object.keys(TYPES)[i];
      const n = value ? types?.[value] ?? 0 : inScope;
      b.textContent = `${TYPES[value]} ${Number(n || 0).toLocaleString()}`;
    });
  }

  async function refresh(reset = false) {
    const n = ++seq;
    const page = await api("art/assets?" + new URLSearchParams({ ...query, offset: 0, limit: 120 }));
    if (disposed || n !== seq) return;
    strip.update(page.scan);
    const engineCount = page.facets.scopes.filter((s) => s.kind === "engine").reduce((t, s) => t + s.count, 0);
    await rail.update({
      top: [{ key: "@engine", label: "全部工程资源", count: engineCount, query: { scope: "@engine", prefix: "" } }],
      scopes: page.facets.scopes,
      muted: page.muted || [],
      selected: query.prefix ? "p:" + query.prefix : "@engine",
    }, reset);
    paintIssues(page.facets.states);
    paintTypes(page.facets.types, page.facets.inScope);
    lastFolder = null;
    folderCounts = {};
    first = page;
    await list.reset();
  }

  function changed() {
    query.sort = sort.value;
    query.q = search.value.trim();
    persist();
    scroller.scrollTop = 0;
    refresh();
  }
  let typing = 0;
  search.oninput = () => {
    clearTimeout(typing);
    typing = setTimeout(changed, 180);
  };
  sort.onchange = changed;
  await refresh();
  return () => {
    disposed = true;
    strip.dispose();
    list.dispose();
  };
}
