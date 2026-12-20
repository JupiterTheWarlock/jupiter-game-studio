import { icon } from "./icons.js";
import {
  api,
  el,
  button,
  closeMenu,
  fileURL,
  iconButton,
  settings,
  notify,
} from "./ui.js";

const toolbar = document.querySelector("#toolbar"),
  workspace = document.querySelector("#workspace");
const nav = document.querySelector("nav");
const projectLabel = settings.project || "Jupiter Studio";
document.title = projectLabel;
document.querySelector("#brand").textContent = projectLabel;
const brandLogo = document.querySelector("#brand-logo");
if (brandLogo) brandLogo.textContent = (projectLabel.trim()[0] || "J").toUpperCase();
// Registered project icon (project-relative image) replaces the letter mark and favicon.
if (settings.projectIcon) {
  const src = `/__studio/api/projects/icon?id=${encodeURIComponent(settings.projectId)}&v=${encodeURIComponent(settings.projectIcon)}`;
  const img = document.createElement("img");
  img.alt = "";
  img.src = src;
  img.onload = () => {
    brandLogo?.replaceChildren(img);
    brandLogo?.classList.add("has-image");
  };
  const favicon = document.querySelector("link[rel=icon]");
  if (favicon) favicon.href = src;
}
const foot = document.querySelector(".side-foot");

function sideButton(label, key, act) {
  const b = button("", act);
  b.title = label;
  b.setAttribute("aria-label", label);
  b.append(icon(key), el("span", label));
  foot.append(b);
  return b;
}

const root = document.documentElement;
const paramTheme = new URLSearchParams(location.search).get("theme");
if (paramTheme === "light" || paramTheme === "dark") {
  root.dataset.theme = paramTheme;
} else {
  root.dataset.theme =
    localStorage.getItem("wb-theme") === "light" ? "light" : "dark";
}
const savedCollapsed = localStorage.getItem("wb-collapsed");
document.body.classList.toggle(
  "collapsed",
  savedCollapsed !== null ? savedCollapsed === "true" : window.innerWidth < 860,
);

// ── SSOT bottom-left status capsule + right slide-out drawer ──
let ssotData = null,
  ssotOpen = false;

const ssotBtn = sideButton("真源", "ssot", () => toggleSsotDrawer(true));
ssotBtn.id = "ssot-capsule";
const ssotDot = el("em", null, "count dot st-miss");
ssotBtn.append(ssotDot);
if (!settings.hasCanonicalRegistry) {
  ssotBtn.hidden = true;
}

const ssotScrim = el("div", null, "ssot-scrim");
const ssotDrawer = el("aside", null, "ssot-drawer");
ssotDrawer.setAttribute("aria-label", "真源");
ssotDrawer.hidden = true;
const ssotHeadDot = el("i", null, "dot st-miss");
const ssotMeta = el("span", "", "ssot-meta mono");
const ssotBody = el("div", null, "ssot-body");
const ssotHead = el("header", null, "ssot-head");
ssotHead.append(
  ssotHeadDot,
  el("b", "真源"),
  ssotMeta,
  el("div", null, "grow"),
  iconButton("刷新真源", "refresh", () => refreshSsot(true)),
  iconButton("关闭真源", "close", () => toggleSsotDrawer(false)),
);
ssotDrawer.append(ssotHead, ssotBody);
document.body.append(ssotScrim, ssotDrawer);
ssotScrim.onclick = () => toggleSsotDrawer(false);

function applyDotState(node, state) {
  node.className =
    (node === ssotDot ? "count " : "") +
    "dot st-" +
    ({ ok: "ok", warn: "warn", missing: "miss" }[state] || "miss");
}

function renderSsotBody() {
  ssotBody.replaceChildren();
  if (!ssotData) {
    ssotBody.append(el("div", "读取中…", "ssot-empty"));
    return;
  }
  const ov = ssotData.openviking;
  const reg = ssotData.registry || {};

  const banner = el("div", null, "ssot-banner");
  const regLine = el("div", null, "ssot-banner-row");
  regLine.append(
    el("i", null, "dot st-" + (reg.ok ? "ok" : "miss")),
    el("b", "正式资产真源"),
    el(
      "span",
      reg.ok
        ? (reg.ok_count || 0) + "/" + (reg.total || 0) + " 项路径与哈希自动核验完好"
        : "发现异常：" + ((reg.errors || []).join("；") || "文件缺失或哈希漂移"),
      "ssot-banner-text",
    ),
  );
  banner.append(regLine);

  if (ov) {
    const ovLine = el("div", null, "ssot-banner-row");
    const ovReady = ov.online && ov.authenticated;
    const ovHost = String(ov.base || "").replace(/^https?:\/\//, "");
    ovLine.append(
      el("i", null, "dot st-" + (ovReady ? "ok" : "warn")),
      el("b", "OpenViking 记忆"),
      el(
        "span",
        ovReady
          ? "在线 · " + ovHost + (ov.version ? " (v" + ov.version + ")" : "")
          : ov.online
            ? "已连接 " + ovHost + " · " + (ov.error || "待鉴权")
            : "离线（不影响本地资产校验）",
        "ssot-banner-text",
      ),
    );
    banner.append(ovLine);
  }
  ssotBody.append(banner);

  const slots = reg.slots || [];
  if (!slots.length) {
    ssotBody.append(el("div", "无注册表数据", "ssot-empty mono"));
    return;
  }

  const groups = new Map();
  for (const s of slots) {
    const g = s.ok ? s.group || "正式资产" : "需要处理的异常项";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(s);
  }
  const orderedKeys = [...groups.keys()].sort((a, b) =>
    a === "需要处理的异常项" ? -1 : b === "需要处理的异常项" ? 1 : 0,
  );

  for (const gName of orderedKeys) {
    const sec = el("section", null, "ssot-group");
    sec.append(el("h3", gName + " · " + groups.get(gName).length, "ssot-group-head"));
    for (const s of groups.get(gName)) {
      const row = el("div", null, "ssot-card" + (s.ok ? "" : " is-err"));
      if (s.preview_image) {
        const thumbWrap = el("div", null, "ssot-thumb");
        const img = document.createElement("img");
        img.src = fileURL(s.preview_image);
        img.alt = s.title;
        img.loading = "lazy";
        thumbWrap.append(img);
        row.append(thumbWrap);
      }
      const main = el("div", null, "ssot-card-main");
      const top = el("div", null, "ssot-row-top");
      top.append(
        el("i", null, "dot st-" + (s.ok ? "ok" : "miss")),
        el("span", s.title, "ssot-title"),
      );
      const sub = el("div", null, "ssot-tags");
      const badgeText =
        s.status + (s.variant_count > 0 ? " · 含 " + s.variant_count + " 项关联变体" : "");
      sub.append(el("span", badgeText, "ssot-badge" + (s.ok ? "" : " err")));
      if (s.active_path) {
        const actionKind = s.kind === "directory" ? "reveal" : "open";
        const actionLabel = s.kind === "directory" ? "打开目录" : "打开原件";
        const tag = button(
          actionLabel,
          () => api("action", { action: actionKind, path: s.active_path }),
          "ssot-tag",
        );
        if (s.exists) tag.dataset.path = s.active_path;
        tag.title = s.active_path + (s.sha256 ? " · SHA-256 " + s.sha256 : "");
        sub.append(tag);
      }
      main.append(top, sub);
      row.append(main);
      sec.append(row);
    }
    ssotBody.append(sec);
  }
}

async function refreshSsot(render = false) {
  if (!settings.hasCanonicalRegistry) return;
  try {
    ssotData = await api("ssot/status");
    const reg = ssotData.registry || {};
    applyDotState(ssotDot, ssotData.state);
    applyDotState(ssotHeadDot, ssotData.state);
    ssotMeta.textContent = (reg.ok_count || 0) + "/" + (reg.total || 0);
    ssotBtn.title = "真源 · 资产 " + (reg.ok_count || 0) + "/" + (reg.total || 0);
  } catch {
    applyDotState(ssotDot, "missing");
    applyDotState(ssotHeadDot, "missing");
    ssotMeta.textContent = "未就绪";
  }
  if (render || ssotOpen) renderSsotBody();
}

function toggleSsotDrawer(next) {
  ssotOpen = next;
  if (ssotOpen) {
    ssotDrawer.hidden = false;
    requestAnimationFrame(() => {
      ssotScrim.classList.add("on");
      ssotDrawer.classList.add("on");
    });
    refreshSsot(true);
  } else {
    ssotScrim.classList.remove("on");
    ssotDrawer.classList.remove("on");
    setTimeout(() => {
      if (!ssotOpen) ssotDrawer.hidden = true;
    }, 240);
  }
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && ssotOpen) {
    e.stopPropagation();
    toggleSsotDrawer(false);
  }
});

sideButton("切换外观", "theme", () => {
  root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem("wb-theme", root.dataset.theme);
});
const collapse = sideButton("收起侧栏", "collapse", () => {
  document.body.classList.toggle("collapsed");
  localStorage.setItem(
    "wb-collapsed",
    document.body.classList.contains("collapsed"),
  );
  collapseLabel();
});
function collapseLabel() {
  const label = document.body.classList.contains("collapsed")
    ? "展开侧栏"
    : "收起侧栏";
  collapse.title = label;
  collapse.setAttribute("aria-label", label);
  collapse.lastChild.textContent = label;
}
collapseLabel();

let active,
  cleanup,
  sequence = 0;
async function open(id) {
  if (!settings.plugins || !settings.plugins.length) {
    toolbar.replaceChildren(el("h1", "Jupiter Game Studio"));
    const wrap = el("div");
    wrap.style.cssText =
      "display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;height:100%;padding:32px;text-align:center;";
    wrap.append(
      el("b", "还没有注册项目"),
      el("span", "点击左上角项目名或下方按钮，注册一个本地项目文件夹即可按统一标准检视。"),
      button("注册项目", () => window.dispatchEvent(new CustomEvent("studio:open-register")), "primary"),
    );
    workspace.replaceChildren(wrap);
    return;
  }
  const plugin =
    settings.plugins.find((p) => p.id === id) || settings.plugins[0];
  if (active === plugin.id) return;
  if (cleanup?.() === false) {
    history.replaceState(null, "", "#" + active);
    return;
  }
  const n = ++sequence;
  active = plugin.id;
  cleanup = null;
  closeMenu();
  nav
    .querySelectorAll("button")
    .forEach(
      (b) => (
        b.classList.toggle("on", b.dataset.id === active),
        b.setAttribute(
          "aria-current",
          b.dataset.id === active ? "page" : "false",
        )
      ),
    );
  toolbar.replaceChildren(el("h1", plugin.label));
  workspace.replaceChildren();
  const module = await import("/plugins/" + plugin.id + "/" + plugin.entry);
  if (n !== sequence) return;
  const controls = el("div"),
    content = el("div");
  controls.style.display = "contents";
  content.style.display = "contents";
  toolbar.append(controls);
  workspace.append(content);
  const dispose = await module.mount({ toolbar: controls, workspace: content });
  if (n === sequence) cleanup = dispose;
  else dispose?.();
}
for (const p of settings.plugins || []) {
  const b = button(p.label, () => {
    location.hash = p.id;
  });
  b.replaceChildren(icon(p.icon), el("span", p.label));
  b.title = p.label;
  b.setAttribute("aria-label", p.label);
  if (p.badge) {
    const badge = el("em", null, "count mono");
    b.append(badge);
    const update = async () => {
      const v = await api(p.id + "/badge");
      if (v.count != null) badge.textContent = v.count;
      else {
        badge.className =
          "count dot st-" +
          { missing: "miss", warn: "warn", ok: "ok" }[v.state];
      }
    };
    update().catch(() => {});
    document.addEventListener(p.id + "-changed", () =>
      update().catch(() => {}),
    );
  }
  b.dataset.id = p.id;
  nav.append(b);
}
refreshSsot(false);
window.addEventListener("hashchange", () =>
  open(location.hash.slice(1)).catch((e) => notify(e.message)),
);
open(location.hash.slice(1)).catch((e) => notify(e.message));
