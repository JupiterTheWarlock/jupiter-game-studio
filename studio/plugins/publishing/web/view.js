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
  copyText,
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

function formatBytes(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function baseName(relPath) {
  return String(relPath || "").split("/").pop() || "";
}

export async function mount({ toolbar, workspace }) {
  let model = null,
    socialModel = null;
  const getSteamTargets = () => {
    const src = model?.targets || socialModel?.targets || pt;
    const keys = Object.keys(src).filter((k) => k !== "taptap");
    if (!keys.length) return { main: "主游戏", demo: "Demo" };
    const out = {};
    for (const k of keys) {
      const info = src[k];
      if (info && info.enabled === false) continue;
      const base = k === "main" ? "主游戏" : k === "demo" ? "Demo" : k;
      out[k] = info?.label || (info?.appid ? `${base} · ${info.appid}` : base);
    }
    return out;
  };
  const defaultSteamTarget = Object.keys(getSteamTargets())[0] || "main";
  const initParams = new URLSearchParams(location.search);
  const initZone = initParams.get("zone");
  const initSub = initParams.get("sub");
  let zone = ["steam", "taptap", "social", "keys"].includes(initZone)
      ? initZone
      : "steam",
    steamTarget = initParams.get("target") || defaultSteamTarget,
    steamMode = initSub === "list" ? "list" : "preview",
    taptapMode = initSub === "list" ? "list" : "preview",
    socialMode = ["posts", "videos", "utm"].includes(initSub)
      ? initSub
      : "posts",
    utmTarget = initParams.get("target") || defaultSteamTarget,
    lang = initParams.get("lang") || "schinese",
    page = initParams.get("page") === "search" ? "search" : "store",
    reference = "",
    query = "",
    device = "desktop",
    filter = "",
    postFilter = "",
    postWave = "all",
    chosenPost = initParams.get("post") || "",
    videoFilter = "",
    chosenVideo = initParams.get("video") || "",
    utmFilter = "",
    keyFilter = "",
    keyTypeFilter = "all",
    keyStatusFilter = "all",
    keyActivationFilter = "all",
    bulkKeyStatus = "sent",
    keyModel = null,
    keyRevision = 0,
    keyReveal = new Set(),
    keyDrawer = null,
    customSource = "",
    chosen = "store-header",
    frame = null,
    snapshot = "",
    revision = 0,
    socialRevision = 0,
    stopSize = null,
    disposed = false;

  const simulation = { ...defaults },
    overrides = new Map();

  const activeCatalogTarget = () =>
    zone === "taptap" ? "taptap" : steamTarget;

  const activeMode = () =>
    zone === "taptap" ? taptapMode : steamMode;

  const taptapMeta = () =>
    socialModel?.targets?.taptap ?? model?.targets?.taptap ?? pt.taptap;

  const isTaptapEnabled = () => {
    const info = taptapMeta();
    return Boolean(info && info.enabled !== false);
  };

  const canOpenPreview = () =>
    zone === "steam" || (zone === "taptap" && isTaptapEnabled());

  const key = (s) => [activeCatalogTarget(), s.language, s.key].join("/");

  const url = () =>
    previewURL({
      target: activeCatalogTarget(),
      lang,
      page: zone === "taptap" ? "taptap" : page,
      device,
      simulation,
      snapshot,
      reference,
      query,
    });

  async function openBrowser() {
    if (!canOpenPreview()) return;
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
      if (!canOpenPreview()) return;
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
    panel.style.left =
      Math.max(4, Math.min(rect.left, innerWidth - panel.offsetWidth - 4)) +
      "px";
  }

  const cleanUtmSource = (raw) =>
    String(raw || "")
      .trim()
      .replace(/[^A-Za-z0-9$_.!*(),%'-]/g, "");

  const appIdFor = (targetKey) => {
    const summary = socialModel?.targets || model?.targets || pt;
    if (targetKey === "demo")
      return summary?.demo?.appid || pt.demo?.appid || summary?.main?.appid || "";
    return summary?.[targetKey]?.appid || summary?.main?.appid || pt.main?.appid || "";
  };

  const utmChannels = () =>
    (socialModel?.utmChannels || model?.metadata?.utmChannels || []).filter(
      (c) => c.source,
    );

  const buildUtmUrl = ({ source, steamLanguage }, forTarget = utmTarget) => {
    const url = `https://store.steampowered.com/app/${appIdFor(forTarget)}?utm_source=${source}`;
    return steamLanguage ? `${url}&l=${encodeURIComponent(steamLanguage)}` : url;
  };

  function copyWithFeedback(text, btn) {
    return copyText(text).then(
      () => {
        if (btn && !btn.classList.contains("copied")) {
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

  function controls() {
    const zoneSeg = segmented(
      { steam: "Steam", taptap: "TapTap", social: "社媒", keys: "Key" },
      zone,
      (nextZone) => {
        if (zone === nextZone) return;
        zone = nextZone;
        controls();
        if (zone === "social") return renderSocial();
        if (zone === "keys") return renderKeys();
        if (zone === "taptap" && !isTaptapEnabled()) {
          paint();
          return;
        }
        return render();
      },
    );
    zoneSeg.classList.add("zone-seg");
    const taptapBtn = zoneSeg.children[1];
    if (taptapBtn && !isTaptapEnabled()) {
      taptapBtn.classList.add("is-unenabled");
      taptapBtn.title = "当前未启用";
    }

    toolbar.replaceChildren(zoneSeg);

    if (zone === "keys") {
      const search = el("input");
      search.type = "search";
      search.placeholder = "领取人、渠道、编号";
      search.value = keyFilter;
      search.oninput = () => { keyFilter = search.value; paintKeys(); };
      toolbar.append(el("div", null, "grow"), searchBox(search));
      toolbar.append(button("核查激活", async () => {
        try {
          notify("正在核查已发 Key…");
          const result = await api("publishing/keys-check", {});
          keyModel = result.ledger;
          controls();
          paintKeys();
          notify(`已核查 ${result.checked || 0} 枚 Key`);
        } catch (error) {
          notify(error?.message || "激活核查未完成，请确认 Steamworks 页面已登录");
        }
      }, "minor"));
      toolbar.append(button("发放 Key", () => { keyDrawer = { mode: "issue", type: "Giveaway" }; paintKeys(); }, "primary"));
      return;
    }

    if (zone === "steam") {
      toolbar.append(
        segmented(
          { preview: "玩家视角", list: "物料" },
          steamMode,
          (v) => {
            steamMode = v;
            controls();
            paint();
          },
        ),
        el("div", null, "grow"),
      );
      if (steamMode === "list") {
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
      const currentSteamTargets = getSteamTargets();
      if (Object.keys(currentSteamTargets).length) {
        toolbar.append(
          picker(
            currentSteamTargets,
            currentSteamTargets[steamTarget] ? steamTarget : defaultSteamTarget,
            (v) => {
              steamTarget = v;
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
      }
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
      if (steamMode === "preview") {
        toolbar.append(
          segmented({ desktop: "桌面", deck: "Deck" }, device, (v) => {
            device = v;
            paintPreview();
          }),
        );
        if (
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
      return;
    }

    if (zone === "taptap") {
      if (!isTaptapEnabled()) {
        toolbar.append(el("div", null, "grow"));
        return;
      }
      toolbar.append(
        segmented(
          { preview: "玩家视角", list: "物料" },
          taptapMode,
          (v) => {
            taptapMode = v;
            controls();
            paint();
          },
        ),
        el("div", null, "grow"),
      );
      if (taptapMode === "list") {
        const search = el("input");
        search.type = "search";
        search.placeholder = "搜索槽位";
        search.value = filter;
        search.oninput = () => {
          filter = search.value;
          paintList();
        };
        toolbar.append(searchBox(search));
      } else {
        toolbar.append(
          segmented({ desktop: "桌面", deck: "Deck" }, device, (v) => {
            device = v;
            paintPreview();
          }),
        );
      }
      toolbar.append(iconButton("在浏览器打开 · O", "open", openBrowser));
      return;
    }

    // zone === "social"
    toolbar.append(
      segmented(
        { posts: "推广文章", videos: "视频", utm: "渠道 UTM" },
        socialMode,
        (v) => {
          socialMode = v;
          controls();
          paintSocial();
        },
      ),
      el("div", null, "grow"),
    );

    if (socialMode === "posts") {
      const waves = [
        ...new Set(
          (socialModel?.posts || []).map((p) => p.wave).filter(Boolean),
        ),
      ];
      if (waves.length > 1) {
        const waveOpts = { all: "全部波次" };
        for (const w of waves) waveOpts[w] = w;
        toolbar.append(
          picker(
            waveOpts,
            waveOpts[postWave] ? postWave : "all",
            (v) => {
              postWave = v;
              paintSocialPosts();
            },
            "宣发波次",
          ),
        );
      }
      const search = el("input");
      search.type = "search";
      search.placeholder = "搜索平台或文案";
      search.setAttribute("aria-label", "搜索推广文章");
      search.value = postFilter;
      search.oninput = () => {
        postFilter = search.value;
        paintSocialPosts();
      };
      toolbar.append(searchBox(search));
    } else if (socialMode === "videos") {
      const search = el("input");
      search.type = "search";
      search.placeholder = "搜索视频或渠道";
      search.setAttribute("aria-label", "搜索推广视频");
      search.value = videoFilter;
      search.oninput = () => {
        videoFilter = search.value;
        paintSocialVideos();
      };
      toolbar.append(searchBox(search));
    } else if (socialMode === "utm") {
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
            const list = utmChannels();
            if (!list.length) return;
            const text = list
              .map((c) => `${c.label}: ${buildUtmUrl(c)}`)
              .join("\n");
            await copyText(text);
            notify(`已复制 ${list.length} 条渠道 UTM`);
          },
          "minor",
        ),
      );
      const currentSteamTargets = getSteamTargets();
      if (Object.keys(currentSteamTargets).length) {
        toolbar.append(
          picker(
            currentSteamTargets,
            currentSteamTargets[utmTarget] ? utmTarget : defaultSteamTarget,
            (v) => {
              utmTarget = v;
              paintUtm();
            },
            "发行目标",
          ),
        );
      }
    }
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
        n.muted = !large;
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
    n.title = s.status || "";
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
    const mainAppId = appIdFor("main");
    for (const [label, v] of [
      ["Demo 丝带", s.target === "demo" ? ribbonObservation(s.key) : null],
      [
        "来源",
        s.sourceTarget === "main"
          ? mainAppId
            ? `随正式版 · ${mainAppId}`
            : "随正式版"
          : null,
      ],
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
        button("复制路径", () => copyText(fullPath(s.path))),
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
    const isTap = zone === "taptap";
    const layout = el("div", null, "pv"),
      rail = el("div", null, "pv-nav"),
      stage = el("div", null, "stage");
    const groups = isTap ? [["taptap"]] : pageGroups;
    for (const [i, group] of groups.entries()) {
      if (i) rail.append(el("hr"));
      for (const id of group) {
        const b = button(pages[id][0], () => changePage(id));
        b.classList.toggle("on", id === (isTap ? "taptap" : page));
        rail.append(b);
      }
    }
    layout.append(rail, stage);
    workspace.replaceChildren(layout);
    frame = el("iframe", null, "frame");
    frame.title = pages[isTap ? "taptap" : page][0];
    stopSize = sizePreview(stage, frame, device);
    frame.src = url().href;
  }

  function paintTaptapDisabled() {
    stopSize?.();
    frame = null;
    const wrap = el("div", null, "zone-empty");
    const card = el("div", null, "zone-empty-card");
    card.append(el("i", null, "dot st-miss"), el("b", "TapTap 区暂未启用"));
    wrap.append(card);
    workspace.replaceChildren(wrap);
  }

  function postStatusMeta(p) {
    if (p.fileStatus === "文件缺失")
      return { dot: "miss", short: "缺原件", full: "原件缺失" };
    if (p.status === "published")
      return { dot: "ok", short: "已发布", full: "已发布" };
    if (p.status === "ready")
      return { dot: "warn", short: "待发布", full: "待发布" };
    return { dot: "shared", short: "草稿", full: "待审草稿" };
  }

  function renderPostMediaCard(title, info) {
    const card = el("div", null, "post-media-card");
    const exists = info.path && info.status !== "文件缺失";
    if (exists) card.dataset.path = info.path;
    const prev = el("div", null, "post-media-thumb");
    if (exists) {
      const isImg = /\.(png|jpe?g|gif|webp|ico)$/i.test(info.path);
      const node = el(isImg ? "img" : "video");
      node.src = fileURL(info.path) + (isImg ? "" : "#t=0.1");
      node.muted = true;
      node.preload = "metadata";
      prev.append(node);
    } else {
      prev.append(el("span", "缺失", "dim"));
    }
    const meta = el("div", null, "post-media-meta");
    const nameEl = el("b", baseName(info.path));
    nameEl.title = info.path || "";
    const dims = [
      title,
      (info.actualSize || info.size || []).join("×"),
      formatBytes(info.bytes),
    ]
      .filter(Boolean)
      .join(" · ");
    meta.append(nameEl, el("span", dims, "mono dim"));
    const actions = el("div", null, "post-media-ops");
    if (exists) {
      actions.append(
        button(
          "目录",
          () => api("action", { action: "reveal", path: info.path }),
          "utm-copy",
        ),
        button(
          "打开",
          () => api("action", { action: "open", path: info.path }),
          "utm-copy",
        ),
      );
    }
    card.append(prev, meta, actions);
    return card;
  }

  function renderPostDetail(p) {
    const pane = el("section", null, "post-detail");
    if (!p) {
      pane.append(el("div", "暂无匹配的推广文章", "social-empty"));
      return pane;
    }
    const st = postStatusMeta(p);
    const head = el("header", null, "post-head");
    head.append(el("h3", p.channel));
    if (p.account) head.append(el("span", p.account, "post-chip"));
    head.append(el("span", st.full, "post-badge is-" + st.dot));
    head.append(el("div", null, "grow"));
    if (p.url) {
      head.append(
        button(
          "查看帖子 ↗",
          () => window.open(p.url, "_blank", "noopener"),
          "utm-copy",
        ),
      );
    }
    // Several localized posts may share a single analytics source.
    const channel = utmChannels().find((c) => c.id === p.utmChannel) || {
      source: p.utmSource,
    };
    if (channel.source) {
      const href = buildUtmUrl(channel, "main");
      const utmBtn = button(
        "复制 UTM",
        () => copyWithFeedback(href, utmBtn),
        "utm-copy",
      );
      utmBtn.title = href;
      head.append(utmBtn);
    }
    if (p.path && p.fileStatus !== "文件缺失") {
      const openBtn = button(
        "打开原件",
        () => api("action", { action: "open", path: p.path }),
        "utm-copy",
      );
      openBtn.dataset.path = p.path;
      openBtn.title = p.path;
      head.append(
        button(
          "所在目录",
          () => api("action", { action: "reveal", path: p.path }),
          "utm-copy",
        ),
        openBtn,
      );
    }
    pane.append(head);

    if (p.rule) {
      pane.append(el("div", p.rule, "post-rule"));
    }

    if (Array.isArray(p.tags) && p.tags.length) {
      const bar = el("div", null, "post-tags-bar");
      const tagList = el("div", null, "post-tags");
      for (const t of p.tags) tagList.append(el("code", "#" + t));
      const tagText = p.tags.map((t) => "#" + t).join(" ");
      const copyTags = button(
        "复制标签",
        () => copyWithFeedback(tagText, copyTags),
        "utm-copy",
      );
      bar.append(tagList, copyTags);
      pane.append(bar);
    }

    if (p.title) {
      const block = el("div", null, "post-block");
      const bh = el("div", null, "post-block-h");
      const copyTitle = button(
        "复制标题",
        () => copyWithFeedback(p.title, copyTitle),
        "utm-copy",
      );
      bh.append(
        el("b", "标题"),
        el("span", p.title.length + " 字", "mono dim"),
        el("div", null, "grow"),
        copyTitle,
      );
      block.append(bh, el("div", p.title, "post-box is-title"));
      if (Array.isArray(p.altTitles) && p.altTitles.length) {
        for (const alt of p.altTitles) {
          const row = el("div", null, "post-alt");
          const copyAlt = button(
            "复制",
            () => copyWithFeedback(alt, copyAlt),
            "utm-copy",
          );
          row.append(el("span", "备选", "dim"), el("span", alt, "post-alt-t"), copyAlt);
          block.append(row);
        }
      }
      pane.append(block);
    }

    if (p.body) {
      const block = el("div", null, "post-block");
      const bh = el("div", null, "post-block-h");
      const copyBody = button(
        "复制正文",
        () => copyWithFeedback(p.body, copyBody),
        "utm-copy",
      );
      bh.append(
        el("b", "正文"),
        el("span", p.body.length + " 字", "mono dim"),
        el("div", null, "grow"),
        copyBody,
      );
      block.append(bh, el("pre", p.body, "post-box"));
      pane.append(block);
    }

    if (p.reply) {
      const block = el("div", null, "post-block");
      const bh = el("div", null, "post-block-h");
      const copyReply = button(
        "复制首评",
        () => copyWithFeedback(p.reply, copyReply),
        "utm-copy",
      );
      bh.append(
        el("b", "首评 / 置顶"),
        el("span", p.reply.length + " 字", "mono dim"),
        el("div", null, "grow"),
        copyReply,
      );
      block.append(bh, el("pre", p.reply, "post-box"));
      pane.append(block);
    }

    if (p.videoInfo || p.coverInfo || channel.source) {
      const mediaGrid = el("div", null, "post-media-grid");
      if (p.videoInfo)
        mediaGrid.append(renderPostMediaCard("视频", p.videoInfo));
      if (p.coverInfo)
        mediaGrid.append(renderPostMediaCard("封面", p.coverInfo));
      pane.append(mediaGrid);
    }

    return pane;
  }

  function paintSocialPosts() {
    stopSize?.();
    frame = null;
    const allPosts = socialModel?.posts || [];
    const q = postFilter.trim().toLowerCase();
    const filtered = allPosts.filter((p) => {
      if (postWave !== "all" && p.wave !== postWave) return false;
      if (!q) return true;
      return [p.channel, p.account, p.wave, p.title, p.body, p.reply]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });

    const wrap = el("div", null, "social-posts"),
      nav = el("aside", null, "post-nav");
    let selected = filtered.find((p) => p.id === chosenPost) || filtered[0] || null;
    chosenPost = selected?.id || "";
    let detail = renderPostDetail(selected);

    const groups = new Map();
    for (const p of filtered) {
      const g = p.wave || "推广文章";
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(p);
    }
    if (!filtered.length) {
      nav.append(el("div", "无匹配项", "social-empty"));
    }
    for (const [gName, items] of groups) {
      const head = el("div", null, "grp-h post-grp-h");
      head.append(el("b", gName), el("span", items.length, "mono"));
      nav.append(head);
      for (const p of items) {
        const st = postStatusMeta(p);
        const item = button(
          "",
          () => {
            chosenPost = p.id;
            nav.querySelector(".on")?.classList.remove("on");
            item.classList.add("on");
            const next = renderPostDetail(p);
            detail.replaceWith(next);
            detail = next;
          },
          "post-item" + (p === selected ? " on" : ""),
        );
        item.dataset.post = p.id;
        const top = el("div", null, "post-item-top");
        top.append(
          el("i", null, "dot st-" + st.dot),
          el("b", p.channel),
          el("small", st.short, "dim"),
        );
        item.append(top);
        if (p.account) item.append(el("span", p.account, "post-item-sub"));
        nav.append(item);
      }
    }

    wrap.append(nav, detail);
    workspace.replaceChildren(wrap);
  }

  function inspectVideo(v) {
    const ins = el("aside", null, "inspect");
    if (!v) return ins;
    const body = el("div", null, "ins-b"),
      ops = el("div", null, "ins-a");
    ins.append(thumb(v, true), body, ops);
    body.append(el("h3", v.label));
    for (const [label, val] of [
      [
        "状态",
        { missing: "待补", ok: "已就绪", warn: "需核对" }[
          v.health || "missing"
        ],
      ],
      ["校验", v.status],
      ["尺寸", dimensions(v)],
      ["时长", v.duration],
      ["体积", formatBytes(v.bytes)],
      ["语种", v.language],
      [
        "投放渠道",
        Array.isArray(v.channels) && v.channels.length
          ? v.channels.join(" · ")
          : null,
      ],
      ["推荐封面", v.cover],
      ["路径", v.path],
      ["SHA-256", v.actualHash || v.sha256],
      ["回执", v.receipt],
    ]) {
      if (!val) continue;
      const row = el("div", null, "row");
      row.append(el("span", label), el("span", val));
      body.append(row);
    }
    if (v.path && v.status !== "文件缺失") {
      ops.append(
        button("所在目录", () =>
          api("action", { action: "reveal", path: v.path }),
        ),
        button("复制路径", () => copyText(fullPath(v.path))),
        button(
          "打开",
          () => api("action", { action: "open", path: v.path }),
          "primary",
        ),
      );
    }
    return ins;
  }

  function paintSocialVideos() {
    stopSize?.();
    frame = null;
    const allVideos = socialModel?.videos || [];
    const q = videoFilter.trim().toLowerCase();
    const videos = allVideos.filter((v) =>
      [v.label, v.key, v.group, v.language, ...(v.channels || [])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
    const pub = el("div", null, "pub"),
      assets = el("div", null, "assets");
    let selected = videos.find((v) => v.key === chosenVideo) || videos[0] || null;
    chosenVideo = selected?.key || "";
    let ins = inspectVideo(selected);
    pub.append(assets, ins);
    workspace.replaceChildren(pub);

    if (!videos.length) {
      assets.append(el("div", "暂无匹配的推广视频", "social-empty"));
      return;
    }

    const groups = [...new Set(videos.map((v) => v.group || "推广视频"))];
    for (const group of groups) {
      const items = videos.filter((v) => (v.group || "推广视频") === group);
      if (!items.length) continue;
      const section = el("section", null, "grp"),
        head = el("div", null, "grp-h"),
        grid = el("div", null, "grid");
      head.append(el("b", group), el("span", items.length, "mono"));
      section.append(head, grid);
      assets.append(section);
      for (const v of items) {
        const card = button(
          "",
          () => {
            chosenVideo = v.key;
            assets.querySelector(".sel")?.classList.remove("sel");
            card.classList.add("sel");
            const next = inspectVideo(v);
            ins.replaceWith(next);
            ins = next;
          },
          "asset asset-row",
        );
        card.dataset.video = v.key;
        card.classList.toggle("sel", v === selected);
        if (v.path && v.status !== "文件缺失") {
          card.dataset.path = v.path;
          card.draggable = true;
          card.ondragstart = (e) =>
            e.dataTransfer.setData("text/plain", v.path);
        }
        const metaRight = [dimensions(v), v.duration].filter(Boolean).join(" · ");
        const foot = el("div", null, "asset-f");
        foot.append(dot(v), el("b", v.label), el("small", metaRight, "dim"));
        card.append(thumb(v), foot);
        grid.append(card);
      }
    }
  }

  function paintUtm() {
    stopSize?.();
    frame = null;
    const wrap = el("div", null, "utm-wrap"),
      list = el("div", null, "utm-list");
    const q = utmFilter.trim().toLowerCase();
    const channels = utmChannels().filter((c) =>
      `${c.label} ${c.source} ${c.account || ""}`.toLowerCase().includes(q),
    );
    for (const c of channels) {
      const href = buildUtmUrl(c);
      const row = el("div", null, "utm-row");
      row.dataset.utm = c.source;
      row.dataset.channel = c.id || c.source;
      const who = el("div", null, "utm-who");
      who.append(el("b", c.label));
      if (c.account) who.append(el("span", c.account, "utm-acct"));
      const src = el("code", c.source, "utm-src mono");
      const link = el("code", href, "utm-url mono");
      link.title = href;
      const copyBtn = button(
        "复制",
        () => copyWithFeedback(href, copyBtn),
        "utm-copy",
      );
      link.onclick = () => copyWithFeedback(href, copyBtn);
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
      const customUrl = () => buildUtmUrl({ source: cleaned() || "<source>" });
      const link = el("code", customUrl(), "utm-url mono");
      const copyBtn = button(
        "复制",
        () => {
          const s = cleaned();
          if (!s) return input.focus();
          copyWithFeedback(customUrl(), copyBtn);
        },
        "utm-copy",
      );
      const syncCustom = () => {
        const s = cleaned();
        link.textContent = customUrl();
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
          copyWithFeedback(customUrl(), copyBtn);
        }
      };
      link.onclick = () => {
        const s = cleaned();
        if (s) copyWithFeedback(customUrl(), copyBtn);
        else input.focus();
      };
      syncCustom();
      customRow.append(input, link, copyBtn);
      list.append(customRow);
    }
    wrap.append(list);
    workspace.replaceChildren(wrap);
  }

  function keyInput(value, field, row) {
    const input = el(field === "notes" ? "textarea" : "input");
    input.className = "key-edit";
    input.value = value || "";
    input.dataset.field = field;
    input.dataset.keyId = row.id;
    input.title = field;
    return input;
  }

  function paintKeys() {
    const keyDate = (value) => { const d = value ? new Date(value) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : (value || "—"); };
    if (!keyModel) return;
    const wrap = el("div", null, "keys-wrap");
    const summary = keyModel.summary || {}; const stats = el("div", null, "keys-stats");
    for (const [label, value, cls] of [["总数", summary.total || 0, ""], ["已发", summary.sent || 0, "sent"], ["已激活", summary.activated || 0, "activated"], ["预留", summary.reserved || 0, "reserved"], ["未发", summary.unissued || 0, "unissued"], ["待跟进", summary.followup?.total || 0, "reserved"]]) { const item = el("span", null, "key-stat " + cls); item.append(el("b", label), el("strong", String(value))); stats.append(item); }
    wrap.append(stats, segmented({ all: "发放记录", reserved: "预留", sent: "已发未激活", activated: "已激活" }, keyStatusFilter, (v) => { keyStatusFilter = v; paintKeys(); }));
    const stock = el("div", null, "key-stock-cards");
    for (const kind of ["Giveaway", "Press"]) { const item = summary.byType?.[kind] || {}; const card = el("section", null, "key-stock-card"); card.append(el("b", kind), el("strong", `${item.unissued || 0} / ${item.total || 0}`)); const bar = el("div", null, "key-stock-bar"); for (const [n, c] of [[item.activated, "activated"], [item.sent, "sent"], [item.reserved, "reserved"]]) { const seg = el("i", null, c); seg.style.width = `${((n || 0) / Math.max(1, item.total || 1)) * 100}%`; bar.append(seg); } card.append(bar, el("small", `已激活 ${item.activated || 0} · 已发未激活 ${Math.max(0, (item.sent || 0) - (item.activated || 0))} · 预留 ${item.reserved || 0}`)); stock.append(card); }
    const follow = summary.followup || {}; const followCard = el("section", null, "key-stock-card key-follow-card"); followCard.append(el("b", "待跟进"), el("small", `已发超 3 天 ${follow.sentOverdue || 0} · 预留超 7 天 ${follow.reservedOverdue || 0} · 缺联系方式 ${follow.missingContact || 0}`)); stock.append(followCard); wrap.append(stock);
    const table = el("table", null, "keys-table"); const head = el("thead"); const hr = el("tr");
    for (const text of ["编号", "领取人 / 活动", "生命周期", "发出日期", "激活日期", "操作"]) hr.append(el("th", text)); head.append(hr);
    const body = el("tbody"); const term = keyFilter.trim().toLowerCase();
    const rows = keyModel.rows.filter((row) => { if (row.status === "unissued") return false; if (keyTypeFilter !== "all" && row.type !== keyTypeFilter) return false; if (keyStatusFilter === "activated" && row.activationStatus !== "activated") return false; if (keyStatusFilter === "sent" && (row.status !== "sent" || row.activationStatus === "activated")) return false; if (keyStatusFilter === "reserved" && row.status !== "reserved") return false; return !term || [row.number,row.recipient,row.channel,row.notes,row.contact].join(" " ).toLowerCase().includes(term); });
    for (const row of rows) {
      const tr = el("tr"); tr.tabIndex = 0; tr.onclick = () => { keyDrawer = { mode: "edit", row }; paintKeys(); }; tr.onkeydown = (e) => { if (e.key === "Enter") tr.click(); };
      const who = el("td"); who.append(el("b", row.recipient || "—"), el("span", `${row.channel || "—"} · ${row.type}`, "key-sub"));
      const lifecycle = row.activationStatus === "activated" ? "已激活" : row.statusLabel; const state = el("span", lifecycle, "key-type key-life-" + lifecycle);
      const copy = button("复制 Key", async (e) => { e.stopPropagation(); await copyText(row.steamKey); notify("Key 已复制"); }, "key-copy");
      tr.append(el("td", row.number, "mono"), who, el("td", null).appendChild(state).parentElement, el("td", keyDate(row.sentAt), "mono"), el("td", keyDate(row.activationTime), "mono"), el("td", null).appendChild(copy).parentElement); body.append(tr);
    }
    table.append(head, body); wrap.append(table); if (summary.unissued) wrap.append(el("div", `另有 ${summary.unissued} 枚未发库存，通过“发放 Key”自动分配`, "key-stock-note"));
    if (keyDrawer) { document.onkeydown = (event) => { if (event.key === "Escape") { keyDrawer = null; document.onkeydown = null; paintKeys(); } };
      const drawer = el("aside", null, "key-drawer"); const close = button("关闭", () => { keyDrawer = null; paintKeys(); }, "drawer-close"); drawer.append(el("h3", keyDrawer.mode === "issue" ? "发放 Key" : "编辑 Key"), close);
      if (keyDrawer.mode === "issue") { const type = el("select"); for (const kind of ["Giveaway", "Press"]) type.append(new Option(`${kind} · 余 ${summary.byType?.[kind]?.unissued || 0}`, kind)); type.value = keyDrawer.type; const modes = segmented({ send: "复制 Key 并标记已发", reserve: "仅预留" , batch: "batch"}, keyDrawer.issueMode || "send", (v) => { keyDrawer.issueMode = v; }); const recipient = el("input"); recipient.placeholder = "领取人"; const batch = el("textarea"); batch.placeholder = "批量粘贴领取人，每行一人"; const issue = button("确认发放", async () => { try { const names = keyDrawer.issueMode === "batch" ? batch.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) : null; const result = await api("publishing/keys-issue", { revision: keyModel.revision, type: type.value, mode: keyDrawer.issueMode === "reserve" ? "reserve" : "send", recipient: recipient.value, names }); keyModel = result; keyDrawer = null; controls(); paintKeys(); if (result.issued?.[0]?.key) await copyText(result.issued[0].key); notify("Key 已分配"); } catch (error) { notify(error?.message || "发放失败"); } }, "primary"); drawer.append(el("label", "Key 类型"), type, modes, el("label", "领取人"), recipient, el("label", "批量粘贴"), batch, issue); }
      else { const row = keyDrawer.row; const keybox = el("div", null, "keybox"); const text = el("span", keyReveal.has(row.id) ? row.steamKey : row.maskedKey, "mono"); keybox.append(text, button(keyReveal.has(row.id) ? "隐藏" : "显示", () => { if (keyReveal.has(row.id)) keyReveal.delete(row.id); else keyReveal.add(row.id); paintKeys(); }, "key-eye"), button("复制", () => copyText(row.steamKey), "key-copy")); drawer.append(keybox); for (const field of ["recipient", "profile", "channel", "contact", "method", "sentAt", "notes"]) { const input = keyInput(row[field], field, row); input.onblur = async () => { try { keyModel = await api("publishing/keys", { revision: keyModel.revision, updates: [{ id: row.id, fields: { [field]: input.value } }] }); keyDrawer.row = keyModel.rows.find((x) => x.id === row.id); notify("已保存"); } catch (error) { notify(error?.message || "保存冲突，请重新加载"); } }; drawer.append(el("label", field), input); } const revoke = button("撤回为未发", () => { if (window.confirm("确认撤回这枚 Key？")) notify("请在编辑字段后保存"); }, "dangerlink"); drawer.append(revoke); }
      wrap.append(drawer);
    }
    workspace.replaceChildren(wrap);
  }
  async function saveKeys() {
    if (!keyModel) return;
    const updates = [];
    for (const tr of workspace.querySelectorAll(".keys-table tbody tr")) {
      const fields = {};
      for (const input of tr.querySelectorAll("[data-field]")) {
        if (input.type === "checkbox") continue;
        const original = keyModel.rows.find((row) => row.id === input.dataset.keyId);
        if (original && String(input.value) !== String(original[input.dataset.field] || (input.dataset.field === "status" ? original.status : ""))) fields[input.dataset.field] = input.value;
      }
      if (Object.keys(fields).length) updates.push({ id: tr.dataset.keyId, fields });
    }
    if (!updates.length) return notify("没有需要保存的修改");
    keyModel = await api("publishing/keys", { revision: keyModel.revision, updates });
    notify(`已保存 ${updates.length} 枚 Key`);
    controls();
    paintKeys();
  }

  async function renderKeys() {
    const seq = ++keyRevision;
    const next = await api("publishing/keys");
    if (disposed || seq !== keyRevision) return;
    keyModel = next;
    controls();
    paintKeys();
  }

  function paintSocial() {
    if (!socialModel) return;
    if (socialMode === "videos") paintSocialVideos();
    else if (socialMode === "utm") paintUtm();
    else paintSocialPosts();
  }

  function paint() {
    if (zone === "keys") return paintKeys();
    if (zone === "social") return paintSocial();
    if (zone === "taptap" && !isTaptapEnabled()) return paintTaptapDisabled();
    if (activeMode() === "list") paintList();
    else paintPreview();
  }

  async function renderSocial() {
    const seq = ++socialRevision;
    const next = await api("publishing/social");
    if (disposed || seq !== socialRevision) return;
    socialModel = next;
    controls();
    if (zone === "social") paintSocial();
  }

  async function render() {
    if (zone === "keys") return renderKeys();
    if (zone === "social") return renderSocial();
    if (zone === "taptap" && !isTaptapEnabled()) {
      controls();
      paintTaptapDisabled();
      return;
    }
    const seq = ++revision;
    const target = activeCatalogTarget();
    const next = await api(
      "publishing/catalog?" + new URLSearchParams({ target, lang }),
    );
    if (disposed || seq !== revision) return;
    next.slots = next.slots
      .map((s) => overrides.get(key(s)) || s)
      .sort((a, b) => slotRank(a) - slotRank(b));
    model = next;
    controls();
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
      zone = "steam";
      steamTarget = steamTarget === "main" ? "demo" : "main";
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
        steamTarget = steamTarget === "main" ? "demo" : "main";
        simulation.capsuleFlag = "none";
      }
      chosen = d.slot;
      filter = "";
      if (zone === "taptap") taptapMode = "list";
      else {
        zone = "steam";
        steamMode = "list";
      }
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
                target: steamTarget === "main" ? "demo" : "main",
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
