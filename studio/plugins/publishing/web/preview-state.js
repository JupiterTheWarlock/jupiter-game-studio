export const pages = {
  store: ["商店详情", "store", "coming"],
  demos: ["试用中心", "discover", "demos"],
  featured: ["推荐轮播", "discover", "featured"],
  search: ["搜索列表", "discover", "search"],
  ranking: ["热销列表", "discover", "search"],
  offers: ["特惠", "discover", "search"],
  hover: ["悬停预览", "discover", "search"],
  library: ["游戏页", "library", "detail"],
  shelf: ["书架", "library", "shelf"],
  popup: ["新闻弹窗", "events", "popup"],
  news: ["新闻中心", "events", "feed"],
  article: ["公告详情", "events", "detail"],
  achievements: ["成就统计", "achievements", "stats"],
  toast: ["解锁提示", "achievements", "toast"],
  taptap: ["TapTap 商店", "taptap", "store"],
};
export const defaults = {
  price: 9.99,
  discount: 0,
  rate: 50,
  cover: 190,
  deck: "unknown",
  purchase: "coming",
  capsuleFlag: "none",
};
export function previewURL({
  target,
  lang,
  page,
  device,
  simulation,
  snapshot,
  reference,
  query,
}) {
  const url = new URL("/plugins/publishing/preview.html", location.origin);
  const q = url.searchParams;
  for (const [k, v] of Object.entries({
    target,
    lang,
    page,
    device,
    ...simulation,
  }))
    q.set(k, v);
  if (snapshot) q.set("snapshot", snapshot);
  if (page === "search" && reference) q.set("reference", reference);
  if (page === "search" && query) q.set("query", query);
  return url;
}
export function sizePreview(container, frame, device) {
  const width = device === "deck" ? 1280 : 1754,
    height = device === "deck" ? 800 : 1024;
  const wrap = document.createElement("div");
  wrap.className = "scaled-frame";
  container.append(wrap);
  wrap.append(frame);
  function size() {
    const scale = Math.min(1, container.clientWidth / width);
    wrap.style.cssText =
      "position:relative;flex:none;width:" +
      width * scale +
      "px;height:" +
      height * scale +
      "px";
    frame.style.cssText =
      "position:absolute;top:0;left:0;border:0;width:" +
      width +
      "px;height:" +
      height +
      "px;transform-origin:top left;transform:scale(" +
      scale +
      ")";
  }
  size();
  const observer = new ResizeObserver(size);
  observer.observe(container);
  return () => observer.disconnect();
}
export async function modelFromURL(url) {
  const q = url.searchParams,
    target = q.get("target") || "main",
    lang = q.get("lang") || "schinese",
    page =
      target === "taptap"
        ? "taptap"
        : Object.hasOwn(pages, q.get("page"))
          ? q.get("page")
          : "store";
  const simulation = { ...defaults };
  for (const k of Object.keys(defaults))
    if (q.has(k))
      simulation[k] =
        typeof defaults[k] === "number" ? Number(q.get(k)) : q.get(k);
  let changes = {};
  if (q.has("snapshot")) {
    const res = await fetch(
      "/api/publishing/snapshot?" +
        new URLSearchParams({ id: q.get("snapshot") }),
    );
    if (!res.ok) throw Error("无法读取本地替换记录");
    changes = await res.json();
  }
  async function catalog(id) {
    const res = await fetch(
      "/api/publishing/catalog?" + new URLSearchParams({ target: id, lang }),
    );
    if (!res.ok) throw Error("无法读取发行清单");
    const model = await res.json();
    for (const slot of model.slots) {
      const path = changes[[id, slot.language, slot.key].join("/")];
      if (!path) continue;
      slot.path = path;
      slot.status = "本次替换";
      if (/\.(md|txt|json)$/i.test(path)) {
        const d = await fetch("/api/document?path=" + encodeURIComponent(path));
        if (d.ok) slot.previewText = (await d.json()).text;
      }
    }
    return model;
  }
  const [model, peer] = await Promise.all([
    catalog(target),
    target === "taptap" ? null : catalog(target === "main" ? "demo" : "main"),
  ]);
  model.peer = peer;
  const [, view, sub] = pages[page];
  return {
    type: "render",
    model,
    target,
    lang,
    view,
    sub: page === "store" ? simulation.purchase : sub,
    simulation,
    page,
  };
}
