import { api, button, el, fileURL, formatBytes, searchBox, segmented, copyText, notify } from "/ui.js";
import { optionSelect, pager, scanStrip, scopeSelect } from "/assets.js";

const css = el("link");
css.rel = "stylesheet";
css.href = "/plugins/art/art.css";
document.head.append(css);

const TYPES = [["", "全部类型"], ["image", "图片"], ["material", "材质"], ["shader", "Shader"], ["prefab", "Prefab"], ["model", "模型"]];
const STATES = [["", "全部状态"], ["engine-referenced", "已被引擎引用"], ["orphan", "工程内未引用"], ["outside", "工程外"], ["missing-meta", "缺少 .meta"]];
const SORTS = [["path", "按路径"], ["modified", "最近修改"], ["size", "体积最大"]];
const STATE_LABEL = { "engine-referenced": "已引用", orphan: "未引用", outside: "工程外" };
const THUMBABLE = new Set([".png", ".jpg", ".jpeg", ".webp", ".tga", ".psd", ".gif", ".svg"]);
const thumbURL = (path, w) => `/api/art/thumb?w=${w}&path=${encodeURIComponent(path)}`;

export async function mount({ toolbar, workspace }) {
  const saved = JSON.parse(localStorage.getItem("art-query") || "{}");
  const query = { scope: saved.scope || "@engine", type: saved.type || "", state: saved.state || "", sort: saved.sort || "path", q: "" };
  let disposed = false,
    seq = 0,
    selected = null;

  const search = el("input");
  search.type = "search";
  search.placeholder = "搜索路径或文件名";
  let scope = scopeSelect([], query.scope);
  const type = segmented(Object.fromEntries(TYPES.map(([value, label]) => [value || "all", label])), query.type || "all", (v) => { query.type = v === "all" ? "" : v; changed(); });
  const state = segmented({ all: "全部", orphan: "未引用", "missing-meta": "缺 .meta", oversized: "超尺寸" }, query.state || "all", (v) => { query.state = v === "all" ? "" : v; changed(); });
  const sort = optionSelect(SORTS, query.sort, "排序");
  toolbar.append(scope, type, state, el("div", null, "grow"), searchBox(search, "/"));
  const density = el("input"); density.type = "range"; density.min = "120"; density.max = "240"; density.value = localStorage.getItem("art-density") || "170"; density.title = "网格密度"; density.oninput = () => { localStorage.setItem("art-density", density.value); grid.style.setProperty("--cell", `${density.value}px`); }; toolbar.append(density);

  const shell = el("div", null, "art-shell");
  const rail = el("aside", null, "art-rail");
  const head = el("div", null, "art-head");
  const summary = el("div", null, "art-summary");
  const scroller = el("div", null, "art-scroll");
  const grid = el("div", null, "art-grid");
  const detail = el("aside", null, "art-detail");
  detail.append(el("div", "选择一项查看尺寸、导入设置与引用位置。", "art-detail-empty"));
  scroller.append(grid);
  const strip = scanStrip("art", {
    // Partial results arrive per scan root; only reset the list while the user is near the top.
    onVersion: (s) => {
      if (!s.scanning || scroller.scrollTop < 40) refresh();
    },
    onRescan: () => {},
  });
  head.append(summary, strip.el);
  shell.append(rail, head, scroller, detail);
  workspace.append(shell);

  const load = (offset) => api("art/assets?" + new URLSearchParams({ ...query, offset, limit: 120 }));
  const list = pager({ list: grid, scroller, load, render: card, empty: "没有匹配的美术资产" });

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
    const meta = [a.dimensions ? a.dimensions.join("×") : null, formatBytes(a.bytes)].filter(Boolean).join(" · ");
    const chip = el("span", a.anomalies?.length ? "缺 .meta" : STATE_LABEL[a.engineStatus] || a.engineStatus, "art-chip st-" + (a.anomalies?.length ? "warn" : a.engineStatus));
    if (a.engineStatus === "engine-referenced") chip.textContent = `引用 ${a.referenceCount}`;
    node.append(media, el("b", a.name), el("span", meta, "mono art-meta"), chip);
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
    detail.append(el("b", d.name, "art-detail-title"), el("div", d.path, "mono art-detail-path"));
    const facts = el("dl", null, "art-facts");
    const add = (k, v) => v != null && v !== "" && facts.append(el("dt", k), el("dd", String(v)));
    add("尺寸", d.dimensions ? d.dimensions.join(" × ") : null);
    add("体积", formatBytes(d.bytes));
    add("修改", new Date(d.modified * 1000).toLocaleString());
    add("位置", d.scope);
    add("GUID", d.guid);
    for (const [k, v] of Object.entries(d.meta || {})) if (k !== "guid") add(k, v);
    detail.append(facts);
    const actions = el("div", null, "art-actions");
    actions.append(
      button("打开原文件", () => api("action", { action: "open", path: d.path }), "minor"),
      button("打开所在位置", () => api("action", { action: "reveal", path: d.path }), "minor"),
      button("复制 GUID", () => d.guid && copyText(d.guid).then(() => notify("GUID 已复制")), "minor"),
    );
    detail.append(actions);
    detail.append(el("h4", d.references.length ? `被 ${d.references.length} 个文件引用` : d.kind === "engine" ? "没有找到引用" : "工程外资产，不统计引用"));
    const refs = el("div", null, "art-refs");
    for (const ref of d.references) {
      const row = el("div", ref, "mono");
      row.dataset.path = ref;
      refs.append(row);
    }
    detail.append(refs);
  }

  function paintSummary(data) {
    const f = data.facets;
    rail.replaceChildren(el("h4", "位置"));
    for (const scope of f.scopes || []) { const item = el("button", null, "art-scope"); item.append(el("span", scope.id), el("em", String(scope.count))); item.onclick = () => { query.scope = scope.id; refresh(); }; rail.append(item); }
    const engine = `${data.engine.kind}${data.engine.version ? " " + data.engine.version : ""}`;
    summary.textContent = `${engine} · 当前位置 ${f.inScope.toLocaleString()} 项 · 匹配 ${data.matched.toLocaleString()} 项 · 已引用 ${f.states["engine-referenced"]} · 未引用 ${f.states.orphan}${f.states["missing-meta"] ? ` · 缺 .meta ${f.states["missing-meta"]}` : ""}`;
    const next = scopeSelect(f.scopes, query.scope);
    next.onchange = scope.onchange;
    scope.replaceWith(next);
    scope = next;
  }

  async function refresh() {
    const n = ++seq;
    const first = await load(0);
    if (disposed || n !== seq) return;
    strip.update(first.scan);
    paintSummary(first);
    await list.reset(first);
  }

  function changed() {
    query.scope = scope.value;
    query.type = query.type || "";
    query.state = query.state || "";
    query.q = search.value.trim();
    localStorage.setItem("art-query", JSON.stringify({ scope: query.scope, type: query.type, state: query.state, sort: query.sort }));
    scroller.scrollTop = 0;
    refresh();
  }
  let typing = 0;
  search.oninput = () => {
    clearTimeout(typing);
    typing = setTimeout(changed, 180);
  };
  scope.onchange = changed;
  summary.textContent = "读取索引…";
  await refresh();
  return () => {
    disposed = true;
    strip.dispose();
    list.dispose();
  };
}
