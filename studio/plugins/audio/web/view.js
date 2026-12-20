import { api, button, el, fileMenu, fileURL, formatBytes, searchBox } from "/ui.js";

const css = el("link"); css.rel = "stylesheet"; css.href = "/plugins/audio/audio.css"; document.head.append(css);
export async function mount({ toolbar, workspace }) {
  const query = el("input"); query.type = "search"; query.placeholder = "搜索音频路径";
  const filter = el("select"); for (const [v,t] of [["","全部状态"],["engine-used","引擎正式在用"],["experiment-candidate","仅实验候选"],["unreferenced","未被引用"]]) { const o=el("option",t); o.value=v; filter.append(o); }
  toolbar.append(filter, searchBox(query, "/"));
  const summary = el("div", null, "audio-summary"), list = el("div", null, "audio-list"), shell = el("div", null, "audio-shell"); shell.append(summary,list); workspace.append(shell);
  const data = await api("audio/assets");
  summary.textContent = `${data.total} 条资产 · ${data.used} 条引擎正式在用 · ${data.candidates} 条实验候选`;
  const render = () => { list.replaceChildren(); const q=query.value.trim().toLowerCase(), f=filter.value; for (const a of data.assets.filter(x=>(!f||x.engineStatus===f) && (!q||x.path.toLowerCase().includes(q)))) { const row=el("div",null,"audio-row"); row.dataset.path=a.path; const meta=a.meta?.meta ? ` · ${a.meta.compressionFormat || "已导入"}` : " · 缺少 .meta"; row.append(el("b",a.name),el("span",`${a.engineStatus}${meta}`,"audio-state"),el("span",a.path,"mono audio-path"),el("span",formatBytes(a.bytes),"mono")); if (a.extension!==".odb") { const audio=document.createElement("audio"); audio.controls=true; audio.preload="metadata"; audio.src=fileURL(a.path); row.append(audio); } else row.append(button("在 openDAW 打开",()=>api("audio/open-odb",{path:a.path}),"btn")); list.append(row); } }; query.oninput=filter.onchange=render; render(); return () => {};
}
