import { api, button, el, formatBytes, fileURL, searchBox, notify, segmented } from "/ui.js";
import { optionSelect, pager, scanStrip, scopeSelect } from "/assets.js";

const css = el("link");
css.rel = "stylesheet";
css.href = "/plugins/audio/audio.css";
document.head.append(css);

const STATES = [["", "全部状态"], ["engine-used", "引擎正式在用"], ["experiment-candidate", "实验候选"], ["unreferenced", "未被引用"], ["project", "openDAW 工程"]];
const STATE_LABEL = { "engine-used": "正式在用", "experiment-candidate": "实验候选", unreferenced: "未引用", project: "openDAW" };
const SORTS = [["path", "按路径"], ["modified", "最近修改"], ["size", "体积最大"]];

export async function mount({ toolbar, workspace }) {
  const saved = JSON.parse(localStorage.getItem("audio-query") || "{}");
  const query = { scope: saved.scope || "@engine", state: saved.state || "", sort: saved.sort || "path", q: "" };
  let disposed = false,
    seq = 0,
    playing = null;

  const search = el("input");
  search.type = "search";
  search.placeholder = "搜索音频路径";
  let scope = scopeSelect([], query.scope);
  const state = segmented({ all: "全部", music: "音乐", sound: "音效", daw: "DAW" }, query.state || "all", (v) => { query.state = v === "all" ? "" : v; changed(); });
  const sort = optionSelect(SORTS, query.sort, "排序");
  toolbar.append(scope, state, el("div", null, "grow"), searchBox(search, "/"));

  const shell = el("div", null, "audio-shell");
  const head = el("div", null, "audio-head");
  const summary = el("div", null, "audio-summary");
  const scroller = el("div", null, "audio-scroll");
  const list = el("div", null, "audio-list");
  scroller.append(list);
  const strip = scanStrip("audio", {
    onVersion: (s) => {
      if (!s.scanning || scroller.scrollTop < 40) refresh();
    },
  });
  head.append(summary, strip.el);

  // One shared player: rows only reference it, so long lists never preload media.
  const player = el("div", null, "audio-player");
  const nowName = el("b", "未播放");
  const nowPath = el("span", "点击列表中的 ▶ 试听", "mono");
  const now = el("div", null, "audio-now");
  now.append(nowName, nowPath);
  const audio = document.createElement("audio");
  audio.controls = true;
  audio.preload = "none";
  player.append(now, audio);
  shell.append(head, scroller, player);
  workspace.append(shell);

  audio.onplay = audio.onpause = audio.onended = () => paintPlaying();
  function paintPlaying() {
    for (const b of list.querySelectorAll(".audio-play")) {
      const on = b.dataset.path === playing && !audio.paused;
      b.classList.toggle("on", on);
      b.textContent = on ? "❚❚" : "▶";
      b.setAttribute("aria-label", on ? "暂停" : "试听");
    }
  }
  function play(a) {
    if (playing === a.path) {
      if (audio.paused) audio.play().catch((e) => notify(e.message));
      else audio.pause();
      return;
    }
    playing = a.path;
    audio.src = fileURL(a.path);
    nowName.textContent = a.name;
    nowPath.textContent = a.path;
    audio.play().catch((e) => notify("无法播放：" + e.message));
  }

  const load = (offset) => api("audio/assets?" + new URLSearchParams({ ...query, offset, limit: 100 })).then((d) => ({ ...d, items: d.assets }));
  const rows = pager({ list, scroller, load, render: row, empty: "没有匹配的音频" });

  function row(a) {
    const node = el("div", null, "audio-row");
    node.dataset.path = a.path;
    let lead;
    if (a.extension === ".odb") {
      lead = button("DAW", () => api("audio/open-odb", { path: a.path }), "audio-play audio-odb");
      lead.title = "在 openDAW 打开";
    } else {
      lead = button("▶", () => play(a), "audio-play");
      lead.dataset.path = a.path;
      lead.setAttribute("aria-label", "试听");
    }
    const name = el("div", null, "audio-name");
    name.append(el("b", a.name), el("span", a.path, "mono"));
    const fmt = a.extension === ".odb" ? "工程" : a.meta?.meta ? a.meta.compressionFormat || a.meta.loadType || "已导入" : a.kind === "engine" ? "缺 .meta" : a.extension.slice(1);
    node.append(
      lead,
      name,
      el("span", STATE_LABEL[a.engineStatus] || a.engineStatus, "audio-chip st-" + a.engineStatus),
      el("span", fmt, "audio-fmt"),
      el("span", formatBytes(a.bytes), "mono audio-size"),
      el("span", new Date(a.modified * 1000).toLocaleDateString(), "mono audio-date"),
    );
    if (a.extension !== ".odb") {
      const metrics = el("span", "…", "audio-metrics mono");
      node.append(metrics);
      api("audio/metrics?path=" + encodeURIComponent(a.path)).then((m) => { if (m.duration != null) metrics.textContent = `${Math.floor(m.duration / 60)}:${String(Math.round(m.duration % 60)).padStart(2, "0")}`; else metrics.textContent = "—"; }).catch(() => { metrics.textContent = "—"; });
    }
    if (a.path === playing) queueMicrotask(paintPlaying);
    return node;
  }

  function paintSummary(data) {
    const s = data.facets.states;
    summary.textContent = `当前位置 ${data.facets.inScope.toLocaleString()} 条 · 匹配 ${data.matched.toLocaleString()} 条 · 正式在用 ${s["engine-used"] || 0} · 实验候选 ${s["experiment-candidate"] || 0} · 未引用 ${s.unreferenced || 0}`;
    const next = scopeSelect(data.facets.scopes, query.scope);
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
    await rows.reset(first);
  }
  function changed() {
    query.scope = scope.value;
    query.state = query.state || "";
    query.q = search.value.trim();
    localStorage.setItem("audio-query", JSON.stringify({ scope: query.scope, state: query.state, sort: query.sort }));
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
    audio.pause();
    audio.removeAttribute("src");
    strip.dispose();
    rows.dispose();
  };
}
