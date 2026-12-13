import { pages, defaults, previewURL, sizePreview } from "./preview-state.js";
import { flagModes, ribbonObservation } from "./capsule-state.js";
import {
  el,
  button,
  picker,
  segmented,
  iconButton,
  searchBox,
  notify,
  api,
  fileURL,
  fileMenu,
  fullPath,
  settings,
} from "/ui.js";
const langs = {
  schinese: "简体中文",
  english: "English",
  tchinese: "繁體中文",
  japanese: "日本語",
  koreana: "한국어",
  russian: "Русский",
  german: "Deutsch",
  french: "Français",
  spanish: "Español",
  latam: "Español · Latinoamérica",
  brazilian: "Português",
  polish: "Polski",
  turkish: "Türkçe",
  thai: "ไทย",
};
const pt = settings.publishingTargets || {};
const targetLabel = (key, base) => {
  const info = pt[key];
  if (info?.label) return info.label;
  return info?.appid ? `${base} · ${info.appid}` : base;
};
const targets = {};
if (!Object.keys(pt).length || pt.main) targets.main = targetLabel("main", "主游戏");
if (!Object.keys(pt).length || pt.demo) targets.demo = targetLabel("demo", "Demo");
if (!Object.keys(pt).length || pt.taptap) targets.taptap = pt.taptap?.label || "TapTap";
for (const key of Object.keys(pt)) {
  if (!targets[key]) targets[key] = targetLabel(key, key);
}
const css = el("link");
css.rel = "stylesheet";
css.href = "/plugins/publishing/publishing.css";
document.head.append(css);
const assetOrder = [
  "store-header",
  "store-small",
  "store-main",
  "store-vertical",
  "page-background",
  "bundle",
  "overrides",
  "library-capsule",
  "library-header",
  "hero",
  "library-logo",
  "app-icon",
  "shortcut",
  "copy",
  "tags",
  "metadata",
  "trailer",
];
const slotRank = (s) =>
  assetOrder.includes(s.key) ? assetOrder.indexOf(s.key) : 100;
const pageGroups = [
  ["store", "featured", "search", "ranking", "offers", "hover"],
  ["library", "shelf"],
  ["popup", "news", "article"],
  ["achievements", "toast"],
];
function groupOf(s) {
  if (s.target === "taptap") return s.key === "copy" ? "文案" : "商店";
  if (s.key.startsWith("library-") || s.key === "hero") return "库";
  if (["shortcut", "app-icon"].includes(s.key)) return "图标";
  if (/^(event|news|achievement)/.test(s.key)) return "活动与成就";
  if (/^(store-|page-background|bundle|overrides)/.test(s.key)) return "商店";
  return "正文与媒体";
}
export async function mount({ toolbar, workspace }) {
  let target = "main",
    lang = "schinese",
    mode = "preview",
    page =
      new URLSearchParams(location.search).get("page") === "search"
        ? "search"
        : "store",
    reference = "",
    query = "",
    device = "desktop",
    filter = "",
    utmFilter = "",
    customSource = "",
    chosen = "store-header",
    model,
    frame,
    snapshot = "",
    revision = 0,
    stopSize,
    disposed = false;
  const simulation = { ...defaults },
    overrides = new Map();
  const key = (s) => [target, s.language, s.key].join("/");
  const url = () =>
    previewURL({
      target,
      lang,
      page: target === "taptap" ? "taptap" : page,
      device,
      simulation,
      snapshot,
      reference,
      query,
    });
  async function openBrowser() {
    const href = url().href;
    try {
      const r = await api("publishing/open-preview", { url: href });
      if (r.opened) return;
    } catch {}
    window.open(href, "_blank", "noopener");
  }
  function keyboard(e) {
    if (
      e.key.toLowerCase() === "o" &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.repeat &&
      !e.target.closest("input,textarea,[contenteditable=true],dialog")
    ) {
      e.preventDefault();
      openBrowser();
    }
  }
  document.addEventListener("keydown", keyboard);
  function simulate(trigger) {
    const panel = el("div", null, "sim-panel");
    panel.setAttribute("popover", "auto");
    document.body.append(panel);
    const rect = trigger.getBoundingClientRect();
    panel.style.left = "4px";
    panel.style.top = rect.bottom + 5 + "px";
    const set = (k, v) => {
      simulation[k] = v;
      paintPreview();
    };
    const choices = (label, k, opts) => {
      const row = el("div", null, "sim-row");
      row.append(
        el("span", label),
        segmented(opts, String(simulation[k]), (v) => {
          set(k, typeof defaults[k] === "number" ? Number(v) : v);
          if (k === "purchase") {
            panel.hidePopover();
            simulate(trigger);
          }
        }),
      );
      panel.append(row);
    };
    if (
      ["store", "featured", "search", "offers", "hover", "ranking"].includes(
        page,
      )
    ) {
      const row = el("div", null, "sim-row");
      row.append(
        el("span", "账户状态"),
        picker(
          flagModes,
          simulation.capsuleFlag,
          (v) => set("capsuleFlag", v),
          "角标状态",
        ),
      );
      panel.append(row);
    }
    if (page === "store") {
      choices("购买框", "purchase", { coming: "即将推出", price: "模拟定价" });
      choices("兼容性", "deck", {
        unknown: "未知",
        verified: "已验证",
        playable: "可玩",
      });
      if (simulation.purchase === "price")
        for (const [k, label, max] of [
          ["price", "模拟定价（美元）", 9999],
          ["discount", "折扣百分比", 100],
        ]) {
          const row = el("label", label, "sim-row");
          const n = el("input");
          n.type = "number";
          n.min = 0;
          n.max = max;
          n.step = k === "price" ? 0.01 : 1;
          n.value = simulation[k];
          n.onchange = () => {
            n.value = Math.min(max, Math.max(0, Number(n.value)));
            set(k, Number(n.value));
          };
          row.append(n);
          panel.append(row);
        }
    }
    if (page === "shelf")
      choices("封面大小", "cover", { 140: "小", 190: "中", 260: "大" });
    if (["achievements", "toast"].includes(page)) {
      choices("达成率", "rate", { 10: "10%", 50: "50%", 90: "90%" });
      panel.append(
        button(
          page === "toast" ? "隐藏解锁提示" : "显示解锁提示",
          () => {
            panel.hidePopover();
            changePage(page === "toast" ? "achievements" : "toast");
          },
          "minor",
        ),
      );
    }
    if (["popup", "news", "article"].includes(page))
      panel.append(
        button(
          page === "popup" ? "新闻中心" : "显示新闻弹窗",
          () => {
            panel.hidePopover();
            changePage(page === "popup" ? "news" : "popup");
          },
          "minor",
        ),
      );
    panel.addEventListener("toggle", (e) => {
      if (e.newState === "closed") panel.remove();
    });
    panel.showPopover();
    panel.style.left = Math.max(4, Math.min(rect.left, innerWidth - panel.offsetWidth - 4)) + "px";
  }
  const cleanUtmSource = (raw) =>
    String(raw || "")
      .trim()
      .replace(/[^A-Za-z0-9$_.!*(),%'-]/g, "");
  const steamAppId = () =>
    target === "demo"
      ? model?.target?.appid || pt.demo?.appid || pt.main?.appid || ""
      : target === "main"
        ? model?.target?.appid || pt.main?.appid || ""
        : pt.main?.appid || model?.target?.appid || "";
  const buildUtmUrl = (source) =>
    `https://store.steampowered.com/app/${steamAppId()}?utm_source=${source}`;
  function controls() {
    toolbar.replaceChildren(
      segmented(
        { preview: "玩家视角", list: "物料", utm: "渠道 UTM" },
        mode,
        (v) => {
          mode = v;
          if (mode === "utm" && target === "taptap" && targets.main) {
            target = "main";
            controls();
            return render();
          }
          controls();
          paint();
        },
      ),
      el("div", null, "grow"),
    );
    if (mode === "list") {
      const search = el("input");
      search.type = "search";
      search.placeholder = "搜索槽位";
      search.value = filter;
      search.oninput = () => {
        filter = search.value;
        paintList();
      };
      toolbar.append(searchBox(search));
    }
    if (mode === "utm") {
      const search = el("input");
      search.type = "search";
      search.placeholder = "搜索渠道";
      search.setAttribute("aria-label", "搜索渠道");
      search.value = utmFilter;
      search.oninput = () => {
        utmFilter = search.value;
        paintUtm();
      };
      toolbar.append(
        searchBox(search),
        button(
          "复制全部",
          async () => {
            const list = (model?.metadata?.utmChannels || []).filter(
              (c) => c.source,
            );
            if (!list.length) return;
            const text = list
              .map((c) => `${c.label}: ${buildUtmUrl(c.source)}`)
              .join("\n");
            await navigator.clipboard.writeText(text);
            notify(`已复制 ${list.length} 条渠道 UTM`);
          },
          "minor",
        ),
      );
    }
    const steamOnly = Object.fromEntries(
      Object.entries(targets).filter(([k]) => k !== "taptap"),
    );
    const pickerTargets =
      mode === "utm" && Object.keys(steamOnly).length ? steamOnly : targets;
    toolbar.append(
      picker(
        pickerTargets,
        target === "taptap" && mode === "utm" && pickerTargets.main
          ? "main"
          : target,
        (v) => {
          target = v;
          simulation.capsuleFlag = "none";
          reference = "";
          query = "";
          chosen = null;
          filter = "";
          controls();
          return render();
        },
        "发行目标",
      ),
    );
    if (target !== "taptap" && mode !== "utm")
      toolbar.append(
        picker(
          langs,
          lang,
          (v) => {
            lang = v;
            return render();
          },
          "商店语言",
        ),
      );
    if (mode === "preview") {
      toolbar.append(
        segmented({ desktop: "桌面", deck: "Deck" }, device, (v) => {
          device = v;
          paintPreview();
        }),
      );
      if (
        target !== "taptap" &&
        [
          "store",
          "search",
          "featured",
          "offers",
          "hover",
          "ranking",
          "shelf",
          "news",
          "popup",
          "article",
          "achievements",
          "toast",
        ].includes(page)
      ) {
        const sim = button("模拟", () => simulate(sim), "picker");
        sim.setAttribute("aria-label", "模拟");
        toolbar.append(sim);
      }
    }
    toolbar.append(iconButton("在浏览器打开 · O", "open", openBrowser));
  }
  function changePage(next) {
    reference = "";
    query = "";
    page = next;
    controls();
    paintPreview();
  }
  async function setOverride(slot, value) {
    const next = new Map(overrides);
    if (value) next.set(key(slot), value);
    else next.delete(key(slot));
    const paths = Object.fromEntries([...next].map(([id, s]) => [id, s.path]));
    const nextSnapshot = next.size
      ? (await api("publishing/snapshot", { paths })).id
      : "";
    snapshot = nextSnapshot;
    if (value) overrides.set(key(slot), value);
    else overrides.delete(key(slot));
  }
  async function replace(slot, drop) {
    const dialog = el("dialog");
    dialog.className = "replace-dialog";
    const form = el("form");
    form.method = "dialog";
    const input = el("input");
    input.placeholder = "项目内文件路径";
    input.setAttribute("aria-label", "项目内文件路径");
    dialog.ondragover = (e) => e.preventDefault();
    const applyDrop = async (transfer) => {
      const raw =
        transfer.getData("text/plain") || transfer.getData("text/uri-list");
      if (!raw && transfer.files.length) {
        const file = transfer.files[0];
        const digest = await crypto.subtle.digest(
          "SHA-256",
          await file.arrayBuffer(),
        );
        const sha256 = [...new Uint8Array(digest)]
          .map((n) => n.toString(16).padStart(2, "0"))
          .join("");
        const result = await api("publishing/locate", {
          name: file.name,
          size: file.size,
          sha256,
        });
        if (result.paths.length === 1) input.value = result.paths[0];
        else if (result.paths.length) {
          const results = el("div", null, "drop-paths");
          for (const path of result.paths)
            results.append(
              button(path, () => {
                input.value = path;
                results.remove();
              }),
            );
          form.append(results);
        } else error.textContent = "请填写这份文件在项目内的路径。";
        return;
      }
      if (raw) {
        try {
          const u = new URL(raw);
          input.value =
            u.origin === location.origin && u.searchParams.has("path")
              ? u.searchParams.get("path")
              : raw;
        } catch {
          input.value = raw;
        }
      }
    };
    const error = el("p");
    const ok = el("button", "预览替换", "primary");
    ok.type = "submit";
    form.append(
      el("strong", slot.label),
      input,
      error,
      button("取消", () => dialog.close()),
      ok,
    );
    dialog.append(form);
    document.body.append(dialog);
    dialog.onclose = () => dialog.remove();
    dialog.showModal();
    dialog.ondrop = (e) => {
      e.preventDefault();
      applyDrop(e.dataTransfer).catch((ex) => (error.textContent = ex.message));
    };
    if (drop) applyDrop(drop).catch((ex) => (error.textContent = ex.message));
    input.focus();
    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const path = input.value
          .trim()
          .replaceAll("\\", "/")
          .replace(settings.root.replaceAll("\\", "/") + "/", "");
        const isText = slot.key.endsWith("copy");
        if (isText && !/\.(md|txt|json)$/i.test(path))
          throw Error("请选择 Markdown、TXT 或 JSON 文件。");
        if (!isText && !/\.(png|jpe?g|gif|mp4|webm)$/i.test(path))
          throw Error("请选择本地图片或视频。");
        const result = await api("publishing/replacement", {
          path,
          size: slot.size,
        });
        if (result.status === "尺寸不符")
          throw Error(
            "尺寸不符，请使用 " + slot.size.join(" × ") + " 的原件。",
          );
        const changed = {
          ...slot,
          ...result,
          key: slot.key,
          label: slot.label,
          status: "本次替换",
        };
        if (/\.(md|txt|json)$/i.test(path))
          changed.previewText = (
            await api("document?path=" + encodeURIComponent(path))
          ).text;
        await setOverride(slot, changed);
        chosen = slot.key;
        dialog.close();
        await render();
      } catch (ex) {
        error.textContent = ex.message;
      }
    };
  }

  function thumb(slot, large = false) {
    const holder = el("div", null, large ? "ins-prev" : "thumb");
    if (slot.path && slot.status !== "文件缺失") {
      holder.dataset.path = slot.path;
      const media = /\.(png|jpe?g|gif|webp|ico)$/i.test(slot.path)
        ? "img"
        : /\.(mp4|webm)$/i.test(slot.path)
          ? "video"
          : null;
      if (media) {
        const n = el(media);
        n.src = fileURL(slot.path) + (media === "video" ? "#t=0.1" : "");
        if (media === "img") n.loading = "eager";
        n.muted = true;
        n.preload = "metadata";
        n.controls = large && media === "video";
        holder.append(n);
      } else
        holder.append(el("code", slot.path.split(".").pop().toUpperCase()));
    } else {
      const ph = el("span", slot.sourceTarget ? "随正式版" : "待补", "missing");
      const [w, h] = slot.size || [16, 9];
      ph.style.aspectRatio = w + "/" + h;
      ph.style.width = "min(70%, " + (w / h) * (large ? 180 : 104) + "px)";
      holder.append(ph);
    }
    return holder;
  }
  function health(s) {
    return s.status === "本次替换" ? "warn" : s.health || "missing";
  }
  function dot(s) {
    const v = s.sourceTarget && !s.path ? "shared" : health(s);
    const n = el(
      "i",
      null,
      "dot st-" +
        { missing: "miss", ok: "ok", warn: "warn", shared: "shared" }[v],
    );
    n.title = s.status;
    return n;
  }
  function dimensions(s) {
    return (
      (s.actualSize || s.size || []).join("×") ||
      (s.characters != null ? s.characters + "/300" : "")
    );
  }
  function inspect(s) {
    const ins = el("aside", null, "inspect");
    if (!s) return ins;
    const body = el("div", null, "ins-b"),
      ops = el("div", null, "ins-a");
    ins.append(thumb(s, true), body, ops);
    body.append(el("h3", s.label));
    for (const [label, v] of [
      ["Demo 丝带", s.target === "demo" ? ribbonObservation(s.key) : null],
      ["来源", s.sourceTarget === "main" ? (pt.main?.appid ? `随正式版 · ${pt.main.appid}` : "随正式版") : null],
      [
        "状态",
        s.sourceTarget && !s.path
          ? "随正式版"
          : s.status === "本地已定稿 · 与公开版不同"
            ? "本地已定稿"
            : { missing: "待补", ok: "已对齐", warn: "需更新" }[health(s)],
      ],
      ["校验", s.status],
      ["尺寸", dimensions(s)],
      ["分组", groupOf(s)],
      ["路径", s.path],
      ["SHA-1", s.actualSHA1],
      ["线上 SHA-1", s.cdnSourceSHA1],
      ["回执", s.receipt],
    ]) {
      if (!v) continue;
      const row = el("div", null, "row");
      row.append(el("span", label), el("span", v));
      body.append(row);
    }
    if (s.path && s.status !== "文件缺失") {
      ops.append(
        button("所在目录", () =>
          api("action", { action: "reveal", path: s.path }),
        ),
        button("复制路径", () =>
          navigator.clipboard.writeText(fullPath(s.path)),
        ),
        button(
          "打开",
          () => api("action", { action: "open", path: s.path }),
          "primary",
        ),
      );
    } else ops.append(button("替换预览", () => replace(s), "primary"));
    if (overrides.has(key(s)))
      ops.prepend(
        button("还原", async () => {
          await setOverride(s, null);
          return render();
        }),
      );
    if (!s.path || s.status === "文件缺失") bindDrop(ins, s);
    return ins;
  }
  function bindDrop(node, s) {
    node.ondragover = (e) => {
      e.preventDefault();
      node.classList.add("drop-target");
    };
    node.ondragleave = () => node.classList.remove("drop-target");
    node.ondrop = (e) => {
      e.preventDefault();
      node.classList.remove("drop-target");
      replace(s, e.dataTransfer);
    };
  }
  function paintList() {
    if (!model) return;
    stopSize?.();
    frame = null;
    const pub = el("div", null, "pub"),
      assets = el("div", null, "assets");
    const slots = model.slots.filter((s) =>
      (s.label + " " + s.key)
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
    );
    let selected = slots.find((s) => s.key === chosen) || slots[0];
    chosen = selected?.key;
    let ins = inspect(selected);
    pub.append(assets, ins);
    workspace.replaceChildren(pub);
    for (const group of [
      "商店",
      "库",
      "图标",
      "正文与媒体",
      "活动与成就",
      "文案",
    ]) {
      const items = slots.filter((s) => groupOf(s) === group);
      if (!items.length) continue;
      const section = el("section", null, "grp"),
        head = el("div", null, "grp-h"),
        grid = el("div", null, "grid");
      head.append(el("b", group), el("span", items.length, "mono"));
      section.append(head, grid);
      assets.append(section);
      for (const s of items) {
        const card = button(
          "",
          () => {
            chosen = s.key;
            assets.querySelector(".sel")?.classList.remove("sel");
            card.classList.add("sel");
            const next = inspect(s);
            ins.replaceWith(next);
            ins = next;
          },
          "asset asset-row",
        );
        card.dataset.slot = s.key;
        card.classList.toggle("sel", s === selected);
        if (s.path) {
          card.dataset.path = s.path;
          card.draggable = true;
          card.ondragstart = (e) =>
            e.dataTransfer.setData("text/plain", s.path);
        }
        if (!s.path || s.status === "文件缺失") bindDrop(card, s);
        const foot = el("div", null, "asset-f");
        foot.append(
          dot(s),
          el("b", s.label),
          el("small", dimensions(s), "dim"),
        );
        card.append(thumb(s), foot);
        grid.append(card);
      }
    }
  }
  function paintPreview() {
    stopSize?.();
    const layout = el("div", null, "pv"),
      rail = el("div", null, "pv-nav"),
      stage = el("div", null, "stage");
    const groups = target === "taptap" ? [["taptap"]] : pageGroups;
    for (const [i, group] of groups.entries()) {
      if (i) rail.append(el("hr"));
      for (const id of group) {
        const b = button(pages[id][0], () => changePage(id));
        b.classList.toggle(
          "on",
          id === (target === "taptap" ? "taptap" : page),
        );
        rail.append(b);
      }
    }
    layout.append(rail, stage);
    workspace.replaceChildren(layout);
    frame = el("iframe", null, "frame");
    frame.title = pages[target === "taptap" ? "taptap" : page][0];
    stopSize = sizePreview(stage, frame, device);
    frame.src = url().href;
  }
  function copyUtmText(text, btn) {
    navigator.clipboard.writeText(text).then(
      () => {
        if (btn) {
          const prev = btn.textContent;
          btn.textContent = "已复制";
          btn.classList.add("copied");
          setTimeout(() => {
            btn.textContent = prev;
            btn.classList.remove("copied");
          }, 1200);
        }
      },
      (err) => notify(err.message),
    );
  }
  function paintUtm() {
    if (!model) return;
    stopSize?.();
    frame = null;
    const wrap = el("div", null, "utm-wrap"),
      list = el("div", null, "utm-list");
    const q = utmFilter.trim().toLowerCase();
    const channels = (model.metadata?.utmChannels || []).filter(
      (c) =>
        c.source &&
        `${c.label} ${c.source} ${c.account || ""}`.toLowerCase().includes(q),
    );
    for (const c of channels) {
      const href = buildUtmUrl(c.source);
      const row = el("div", null, "utm-row");
      row.dataset.utm = c.source;
      const who = el("div", null, "utm-who");
      who.append(el("b", c.label));
      if (c.account) who.append(el("span", c.account, "utm-acct"));
      const src = el("code", c.source, "utm-src mono");
      const link = el("code", href, "utm-url mono");
      link.title = href;
      const copyBtn = button(
        "复制",
        () => copyUtmText(href, copyBtn),
        "utm-copy",
      );
      link.onclick = () => copyUtmText(href, copyBtn);
      row.append(who, src, link, copyBtn);
      list.append(row);
    }
    if (!q) {
      const customRow = el("div", null, "utm-row utm-custom");
      const input = el("input", null, "utm-input mono");
      input.type = "text";
      input.placeholder = "自定义 source";
      input.setAttribute("aria-label", "自定义 utm_source");
      input.value = customSource;
      const cleaned = () => cleanUtmSource(customSource);
      const link = el(
        "code",
        buildUtmUrl(cleaned() || "<source>"),
        "utm-url mono",
      );
      const copyBtn = button(
        "复制",
        () => {
          const s = cleaned();
          if (!s) return input.focus();
          copyUtmText(buildUtmUrl(s), copyBtn);
        },
        "utm-copy",
      );
      const syncCustom = () => {
        const s = cleaned();
        link.textContent = buildUtmUrl(s || "<source>");
        link.classList.toggle("is-placeholder", !s);
        copyBtn.disabled = !s;
      };
      input.oninput = () => {
        customSource = input.value;
        syncCustom();
      };
      input.onkeydown = (e) => {
        if (e.key === "Enter" && cleaned()) {
          e.preventDefault();
          copyUtmText(buildUtmUrl(cleaned()), copyBtn);
        }
      };
      link.onclick = () => {
        const s = cleaned();
        if (s) copyUtmText(buildUtmUrl(s), copyBtn);
        else input.focus();
      };
      syncCustom();
      customRow.append(input, link, copyBtn);
      list.append(customRow);
    }
    wrap.append(list);
    workspace.replaceChildren(wrap);
  }
  function paint() {
    if (mode === "list") paintList();
    else if (mode === "utm") paintUtm();
    else paintPreview();
  }
  async function render() {
    const seq = ++revision;
    const next = await api(
      "publishing/catalog?" + new URLSearchParams({ target, lang }),
    );
    if (disposed || seq !== revision) return;
    next.slots = next.slots
      .map((s) => overrides.get(key(s)) || s)
      .sort((a, b) => slotRank(a) - slotRank(b));
    model = next;
    paint();
  }
  async function message(e) {
    if (e.origin !== location.origin) return;
    const source = frame;
    if (!source || source.contentWindow !== e.source) return;
    if (e.data.type === "previewAsset") {
      const path = e.data.path;
      if (typeof path !== "string" || !/^(Docs|Experiments)\//.test(path))
        return;
      const r = source.getBoundingClientRect(),
        scale = r.width / source.offsetWidth;
      return fileMenu(
        path,
        r.left + e.data.x * scale,
        r.top + e.data.y * scale,
        source,
      );
    }
    const d = e.data;
    if (d.type === "searchQuery") {
      query = d.query;
      return;
    }
    if (d.type === "openReference") {
      page = "search";
      reference = d.id;
      query = d.query || "";
      controls();
      paintPreview();
      return;
    }
    if (d.type === "openPreview") return openBrowser();
    if (d.type === "error") return notify(d.message);
    if (d.type === "switchTarget") {
      target = target === "main" ? "demo" : "main";
      simulation.capsuleFlag = "none";
      controls();
      return render();
    }
    if (d.type === "navigate") {
      const next = Object.entries(pages).find(
        ([, v]) => v[1] === d.view && v[2] === d.sub,
      );
      if (next) changePage(next[0]);
      return;
    }
    if (d.type === "inspect") {
      if (d.peer) {
        target = target === "main" ? "demo" : "main";
        simulation.capsuleFlag = "none";
      }
      chosen = d.slot;
      filter = "";
      mode = "list";
      controls();
      await render();
      workspace
        .querySelector(".asset.sel")
        ?.scrollIntoView({ block: "nearest" });
      return;
    }
    const rect = frame.getBoundingClientRect(),
      scale = rect.width / frame.offsetWidth;
    const x = rect.left + d.x * scale,
      y = rect.top + d.y * scale;
    if (
      d.type === "reference" &&
      /^[a-z0-9_-]+\.(svg|png|jpe?g)$/i.test(d.name)
    )
      return fileMenu(
        "tools/workbench/plugins/publishing/web/steam/" + d.name,
        x,
        y,
      );
    if (d.type === "asset") {
      let slots = model.slots;
      if (d.peer)
        slots = (
          await api(
            "publishing/catalog?" +
              new URLSearchParams({
                target: target === "main" ? "demo" : "main",
                lang,
              }),
          )
        ).slots;
      const slot = slots.find((s) => s.key === d.slot);
      if (slot?.path) return fileMenu(slot.path, x, y);
      if (slot) return replace(slot);
    }
  }
  window.addEventListener("message", message);
  controls();
  await render();
  return () => {
    disposed = true;
    stopSize?.();
    document.querySelector(".sim-panel")?.remove();
    document.removeEventListener("keydown", keyboard);
    window.removeEventListener("message", message);
  };
}
