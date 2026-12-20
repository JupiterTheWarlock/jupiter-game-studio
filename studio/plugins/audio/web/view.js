import { api, button, el, fileURL, formatBytes, notify, searchBox, segmented } from "/ui.js";
import { folderRail, optionSelect, pager, scanStrip } from "/assets.js";

const css = el("link");
css.rel = "stylesheet";
css.href = "/plugins/audio/audio.css";
document.head.append(css);

const USES = { "": "全部", music: "音乐", sound: "音效", daw: "DAW 工程" };
const STATUS = {
  "engine-used": ["正式在用", "ok"],
  unreferenced: ["工程内未引用", "mid"],
  "experiment-candidate": ["实验候选", "accent"],
  project: ["DAW 工程", "warn"],
};
const SORTS = [["path", "按文件夹"], ["modified", "最近修改"], ["duration", "时长最长"], ["size", "体积最大"]];
const ROW_BARS = 60;
const time = (s) => (s == null || !isFinite(s) ? "—" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);
// Short sounds read better in seconds: 0.25s, 2.4s; longer clips as m:ss.
const length = (s) => (s != null && s < 10 ? `${s.toFixed(s < 1 ? 2 : 1)}s` : time(s));
const parentOf = (path) => path.slice(0, path.lastIndexOf("/"));

/** Draw a peak envelope as rounded bars; bars left of `progress` (0..1) use the accent colour. */
function drawWave(canvas, peaks, bars, progress = -1) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
  if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const style = getComputedStyle(canvas);
  const on = style.getPropertyValue("--accent").trim() || "#7d9bff";
  const off = style.getPropertyValue("--text3").trim() || "#686a71";
  const values = [];
  if (peaks?.length) {
    const step = peaks.length / bars;
    for (let i = 0; i < bars; i++) {
      let m = 0;
      for (let j = Math.floor(i * step); j < Math.max(Math.floor((i + 1) * step), Math.floor(i * step) + 1); j++) m = Math.max(m, peaks[j] || 0);
      values.push(m);
    }
  } else for (let i = 0; i < bars; i++) values.push(0.12);
  const slot = w / bars,
    bw = Math.max(1, slot * 0.6);
  values.forEach((v, i) => {
    const bh = Math.max(2, v * (h - 2));
    ctx.fillStyle = progress >= 0 && i / bars < progress ? on : off;
    ctx.globalAlpha = peaks?.length ? (progress >= 0 && i / bars < progress ? 1 : 0.55) : 0.3;
    ctx.fillRect(i * slot + (slot - bw) / 2, (h - bh) / 2, bw, bh);
  });
  ctx.globalAlpha = 1;
}

export async function mount({ toolbar, workspace }) {
  const saved = JSON.parse(localStorage.getItem("audio-view") || "{}");
  const query = { scope: saved.scope || "@all", prefix: saved.prefix || "", state: saved.state ?? "engine-used", use: saved.use || "", sort: saved.sort || "path", q: "" };
  let disposed = false,
    seq = 0,
    lastFolder = null,
    folderCounts = {},
    first = null,
    placeLabel = "";
  const metrics = new Map(); // path -> metrics promise result
  const known = new Map(); // path -> row data (for the player)

  // ── toolbar ──
  const search = el("input");
  search.type = "search";
  search.placeholder = "搜索文件名或路径";
  const useSeg = segmented(USES, query.use, (v) => {
    query.use = v;
    changed();
  });
  const sort = optionSelect(SORTS, query.sort, "排序");
  toolbar.append(useSeg, el("div", null, "grow"), sort, searchBox(search, "/"));

  // ── layout ──
  const shell = el("div", null, "audio-shell");
  const rail = folderRail({
    plugin: "audio",
    onSelect: (q) => {
      Object.assign(query, { scope: "@all", prefix: "", state: "" }, q);
      changed();
    },
  });
  const main = el("section", null, "audio-main");
  const head = el("div", null, "audio-head");
  const title = el("div", null, "audio-title");
  const strip = scanStrip("audio", {
    onVersion: (s) => {
      if (!s.scanning || scroller.scrollTop < 40) refresh(true);
    },
  });
  head.append(title, strip.el);
  const scroller = el("div", null, "audio-scroll");
  const list = el("div", null, "audio-list");
  scroller.append(list);

  // ── shared player ──
  const audio = new Audio();
  audio.preload = "none";
  let current = null; // row data of the loaded track
  const player = el("div", null, "audio-player");
  const controls = el("div", null, "ap-controls");
  const prev = button("⏮", () => step(-1), "ap-btn");
  prev.setAttribute("aria-label", "上一首");
  const toggle = button("▶", () => (current ? togglePlay() : step(1)), "ap-main");
  toggle.setAttribute("aria-label", "播放");
  const next = button("⏭", () => step(1), "ap-btn");
  next.setAttribute("aria-label", "下一首");
  const loop = button("⟳", () => {
    audio.loop = !audio.loop;
    loop.classList.toggle("on", audio.loop);
    loop.setAttribute("aria-pressed", audio.loop);
  }, "ap-btn");
  loop.setAttribute("aria-label", "单曲循环");
  loop.title = "单曲循环";
  controls.append(prev, toggle, next, loop);
  const center = el("div", null, "ap-center");
  const meta = el("div", null, "ap-meta");
  const nowName = el("b", "未播放");
  const nowTime = el("span", "", "mono ap-time");
  const nowTag = el("span", "", "ap-tag");
  meta.append(nowName, nowTime, nowTag);
  const bigWave = el("canvas", null, "ap-wave");
  bigWave.setAttribute("aria-label", "播放进度，点击跳转");
  center.append(meta, bigWave);
  const compare = el("div", null, "ap-compare");
  const slots = { A: null, B: null };
  const slotEls = {};
  compare.append(el("span", "对比", "ap-compare-label"));
  for (const k of ["A", "B"]) {
    const wrap = el("div", null, "ap-slot");
    const main = button("", () => useSlot(k), "ap-slot-main");
    const clear = button("×", () => {
      slots[k] = null;
      paintSlots();
    }, "ap-slot-clear");
    clear.setAttribute("aria-label", `清空 ${k}`);
    wrap.append(main, clear);
    slotEls[k] = { wrap, main, clear };
    compare.append(wrap);
  }
  player.append(controls, center, compare);
  main.append(head, scroller, player);
  shell.append(rail.el, main);
  workspace.append(shell);

  function paintSlots() {
    for (const k of ["A", "B"]) {
      const s = slots[k],
        { wrap, main } = slotEls[k];
      wrap.classList.toggle("filled", !!s);
      wrap.classList.toggle("on", !!s && current?.path === s.path);
      main.textContent = s ? `${k} · ${s.name.replace(/\.[^.]+$/, "")}` : `${k} · 设为当前`;
      main.title = s ? `切换到 ${s.path}（保持播放位置）` : "把当前曲目放进这个对比位";
    }
  }
  function useSlot(k) {
    if (!slots[k]) {
      if (!current) return notify("先播放一首，再放进对比位");
      slots[k] = current;
      paintSlots();
      return;
    }
    const at = audio.currentTime,
      wasPlaying = !audio.paused || !current;
    load(slots[k]);
    const seek = () => {
      audio.currentTime = Math.min(at, audio.duration || at);
      audio.removeEventListener("loadedmetadata", seek);
    };
    audio.addEventListener("loadedmetadata", seek);
    if (wasPlaying) audio.play().catch(playFailed);
  }

  function load(a) {
    current = a;
    audio.src = fileURL(a.path);
    nowName.textContent = a.name;
    nowName.dataset.path = a.path;
    nowName.title = a.path;
    const [label, tone] = STATUS[a.engineStatus] || [a.engineStatus, ""];
    nowTag.textContent = label;
    nowTag.className = "ap-tag tone-" + tone;
    paintTime();
    fetchMetrics(a.path).then(() => paintBig());
    paintSlots();
    paintRows();
  }
  function playFailed(e) {
    notify(e?.name === "NotAllowedError" ? "浏览器拦下了自动播放，请再点一次播放" : "无法播放：" + (e?.message || ""));
  }
  function togglePlay() {
    if (audio.paused) audio.play().catch(playFailed);
    else audio.pause();
  }
  function play(a) {
    if (current?.path === a.path) return togglePlay();
    load(a);
    audio.play().catch(playFailed);
  }
  function step(delta) {
    const rows = [...list.querySelectorAll(".audio-row:not(.is-daw)")];
    if (!rows.length) return;
    const i = rows.findIndex((n) => n.dataset.path === current?.path);
    const target = rows[i < 0 ? 0 : i + delta];
    if (!target) return;
    target.scrollIntoView({ block: "nearest" });
    play(known.get(target.dataset.path));
  }
  function paintTime() {
    const total = isFinite(audio.duration) ? audio.duration : current?.duration;
    nowTime.textContent = current ? `${time(audio.currentTime)} / ${time(total)}` : "";
  }
  function progress() {
    const total = isFinite(audio.duration) && audio.duration ? audio.duration : current?.duration;
    return total ? audio.currentTime / total : 0;
  }
  function paintBig() {
    drawWave(bigWave, current ? metrics.get(current.path)?.waveform : null, Math.max(40, Math.floor(bigWave.clientWidth / 5)), current ? progress() : -1);
  }
  function paintRows() {
    for (const node of list.querySelectorAll(".audio-row")) {
      const on = node.dataset.path === current?.path;
      node.classList.toggle("on", on);
      const b = node.querySelector(".audio-play");
      if (b && !node.classList.contains("is-daw")) {
        const playing = on && !audio.paused;
        b.textContent = playing ? "❚❚" : "▶";
        b.setAttribute("aria-label", playing ? "暂停" : "试听");
      }
      const c = node.querySelector(".audio-wave");
      if (c && (on || c.dataset.progress)) {
        c.dataset.progress = on ? "1" : "";
        drawWave(c, metrics.get(node.dataset.path)?.waveform, ROW_BARS, on ? progress() : -1);
      }
    }
  }
  let raf = 0;
  function tick() {
    paintTime();
    paintBig();
    const c = list.querySelector(".audio-row.on .audio-wave");
    if (c) drawWave(c, metrics.get(current.path)?.waveform, ROW_BARS, progress());
    raf = audio.paused ? 0 : requestAnimationFrame(tick);
  }
  audio.onplay = () => {
    toggle.textContent = "❚❚";
    toggle.setAttribute("aria-label", "暂停");
    paintRows();
    if (!raf) raf = requestAnimationFrame(tick);
  };
  audio.onpause = audio.onended = () => {
    toggle.textContent = "▶";
    toggle.setAttribute("aria-label", "播放");
    paintRows();
    tick();
  };
  audio.onloadedmetadata = paintTime;
  audio.ontimeupdate = () => !raf && tick(); // keeps time moving when animation frames are throttled
  audio.onerror = () => current && notify("无法播放：" + current.name);
  function seekAt(e) {
    if (!current) return;
    const r = bigWave.getBoundingClientRect();
    const total = isFinite(audio.duration) ? audio.duration : current.duration;
    if (!total) return;
    audio.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total;
    tick();
  }
  bigWave.onpointerdown = (e) => {
    seekAt(e);
    bigWave.setPointerCapture(e.pointerId);
    bigWave.onpointermove = seekAt;
  };
  bigWave.onpointerup = () => (bigWave.onpointermove = null);

  // ── waveform metrics: only rows that scroll into view, three at a time ──
  const waiting = [];
  let active = 0;
  function fetchMetrics(path) {
    if (metrics.has(path)) return Promise.resolve(metrics.get(path));
    return new Promise((resolve) => {
      waiting.push({ path, resolve });
      pump();
    });
  }
  function pump() {
    while (active < 3 && waiting.length) {
      const { path, resolve } = waiting.shift();
      if (metrics.has(path)) {
        resolve(metrics.get(path));
        continue;
      }
      active++;
      api("audio/metrics?path=" + encodeURIComponent(path))
        .catch(() => ({ waveform: null }))
        .then((m) => {
          metrics.set(path, m);
          resolve(m);
        })
        .finally(() => {
          active--;
          if (!disposed) pump();
        });
    }
  }
  const seen = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        seen.unobserve(e.target);
        const row = e.target.closest(".audio-row");
        const c = e.target;
        drawWave(c, null, ROW_BARS);
        fetchMetrics(row.dataset.path).then((m) => {
          if (disposed || !c.isConnected) return;
          drawWave(c, m.waveform, ROW_BARS, row.dataset.path === current?.path ? progress() : -1);
          if (m.waveform == null) c.classList.add("empty");
        });
      }
    },
    { root: scroller, rootMargin: "120px" },
  );

  // ── list ──
  const fetchPage = async (offset) => {
    const page = offset === 0 && first ? first : await api("audio/assets?" + new URLSearchParams({ ...query, offset, limit: 100 }));
    first = null;
    Object.assign(folderCounts, page.folderCounts || {});
    return { ...page, items: page.assets };
  };
  const pages = pager({ list, scroller, load: fetchPage, render, empty: "这里没有符合条件的音频" });

  function render(a) {
    known.set(a.path, a);
    const frag = document.createDocumentFragment();
    const folder = parentOf(a.path);
    if (query.sort === "path" && folder !== lastFolder) {
      lastFolder = folder;
      const rel = query.prefix && folder.startsWith(query.prefix) ? folder.slice(query.prefix.length).replace(/^\//, "") : folder;
      const h = el("div", null, "audio-fold");
      h.append(el("b", rel || folder.split("/").pop() || folder), el("span", `${folderCounts[folder] ?? ""} 条`));
      h.title = folder;
      frag.append(h);
    }
    frag.append(row(a));
    return frag;
  }

  function row(a) {
    const daw = a.extension === ".odb";
    const node = el("div", null, "audio-row" + (daw ? " is-daw" : "") + (current?.path === a.path ? " on" : ""));
    node.dataset.path = a.path;
    node.title = a.path;
    let lead;
    if (daw) {
      lead = button("DAW", async () => {
        const r = await api("audio/open-odb", { path: a.path });
        notify(r.opened ? "已在 openDAW 打开" : "请先启动 openDAW（127.0.0.1:8791）");
      }, "audio-play audio-daw");
      lead.setAttribute("aria-label", "在 openDAW 打开");
      lead.title = "在 openDAW 打开";
    } else {
      lead = button(current?.path === a.path && !audio.paused ? "❚❚" : "▶", () => play(a), "audio-play");
      lead.setAttribute("aria-label", "试听");
    }
    const name = el("div", null, "audio-name");
    const sub = [new Date(a.modified * 1000).toLocaleDateString(), a.extension.slice(1).toUpperCase(), formatBytes(a.bytes)];
    if (daw) sub[1] = "openDAW 工程";
    name.append(el("b", a.name), el("span", sub.join(" · ")));
    const wave = el("canvas", null, "audio-wave");
    if (daw) wave.classList.add("empty");
    const [label, tone] = STATUS[a.engineStatus] || [a.engineStatus, ""];
    node.append(lead, name, wave, el("span", daw ? "—" : length(a.duration), "mono audio-dur"), el("span", label, "audio-chip tone-" + tone));
    if (!daw) {
      seen.observe(wave);
      node.ondblclick = () => play(a);
    }
    return node;
  }

  function paintTitle(data) {
    const n = data.matched.toLocaleString();
    title.replaceChildren(el("b", placeLabel || "音频"), el("span", `${n} 条`));
    if (data.durations) title.append(el("span", `正在读取时长 ${data.durations.done.toLocaleString()} / ${data.durations.total.toLocaleString()}，音乐/音效计数会随之更新`, "audio-pending"));
    const u = data.facets.uses;
    [...useSeg.children].forEach((b, i) => {
      const key = Object.keys(USES)[i];
      b.textContent = `${USES[key]} ${(key ? u[key] : data.facets.inPlace).toLocaleString()}`;
    });
  }

  async function refresh(reset = false) {
    const n = ++seq;
    const page = await api("audio/assets?" + new URLSearchParams({ ...query, offset: 0, limit: 100 }));
    if (disposed || n !== seq) return;
    strip.update(page.scan);
    const s = page.facets.states;
    const top = [
      { key: "@all", label: "全部音频", count: page.total, query: { scope: "@all", prefix: "", state: "" } },
      { header: "游戏内" },
      { key: "@used", label: "正式在用", count: s["engine-used"] || 0, query: { scope: "@all", prefix: "", state: "engine-used" }, dot: "var(--ok)" },
      { key: "@unused", label: "工程内未引用", count: s.unreferenced || 0, query: { scope: "@engine", prefix: "", state: "unreferenced" }, dot: "var(--mid)" },
    ];
    const selected = query.prefix ? "p:" + query.prefix : query.state === "engine-used" ? "@used" : query.state === "unreferenced" ? "@unused" : query.scope === "@all" ? "@all" : "p:" + query.scope;
    await rail.update({ top, scopes: page.facets.scopes, muted: page.muted || [], selected }, reset);
    placeLabel = top.find((t) => t.key === selected)?.label || (query.prefix || query.scope).split("/").slice(-2).join(" / ");
    if (selected.startsWith("p:")) placeLabel = selected.slice(2).split("/").slice(-2).join(" / ");
    paintTitle(page);
    lastFolder = null;
    folderCounts = {};
    first = page;
    await pages.reset();
    clearTimeout(pendingTimer);
    if (page.durations) pendingTimer = setTimeout(() => !disposed && (scroller.scrollTop < 40 ? refresh() : (pendingTimer = 0)), 2500);
  }
  let pendingTimer = 0;

  function persist() {
    localStorage.setItem("audio-view", JSON.stringify({ scope: query.scope, prefix: query.prefix, state: query.state, use: query.use, sort: query.sort }));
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

  // Space: play / pause, ← →: seek 5 s (ignored while typing or on a focused control).
  function onKey(e) {
    if (e.target.closest("input,textarea,select,[contenteditable]") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === "Space" && !e.target.closest("button")) {
      e.preventDefault();
      current ? togglePlay() : step(1);
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && current) {
      e.preventDefault();
      audio.currentTime = Math.max(0, audio.currentTime + (e.key === "ArrowLeft" ? -5 : 5));
      tick();
    }
  }
  document.addEventListener("keydown", onKey);
  const resize = new ResizeObserver(() => paintBig());
  resize.observe(bigWave);

  paintSlots();
  title.textContent = "读取索引…";
  await refresh();
  paintBig();
  return () => {
    disposed = true;
    clearTimeout(pendingTimer);
    cancelAnimationFrame(raf);
    audio.pause();
    audio.removeAttribute("src");
    document.removeEventListener("keydown", onKey);
    resize.disconnect();
    seen.disconnect();
    strip.dispose();
    pages.dispose();
  };
}
