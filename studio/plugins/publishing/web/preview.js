import { pages, modelFromURL, sizePreview } from "./preview-state.js";
import { accountFlag, capsuleArt, accountMode } from "./capsule-state.js";
const host = document.querySelector("#preview");
const element = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const block = (cls, ...nodes) => {
  const n = element("div", cls);
  n.append(...nodes);
  return n;
};
const control = (text, act, cls = "steam-button") => {
  const b = element("button", cls, text);
  b.onclick = act;
  return b;
};
const fragment = (html) => {
  const t = document.createElement("template");
  t.innerHTML = html || "";
  return t.content;
};
const file = (path) => "/api/file?path=" + encodeURIComponent(path);
let data,
  view,
  lang,
  target,
  sub,
  simulation,
  chrome,
  slots,
  copy,
  name,
  zh,
  labels,
  surfaces,
  community,
  peerSlots,
  hoverTimer;
let flagTerms;
const modeFor = (ctx) => accountMode(simulation.capsuleFlag, ctx === slots);
const L = (key) => {
  if (!labels[key])
    throw Error("Missing Steam translation: " + lang + "/" + key);
  return labels[key];
};
const navigate = (view, sub) =>
  parent.postMessage({ type: "navigate", view, sub }, location.origin);
const localizedTags = () =>
  [...fragment(chrome.summary).querySelectorAll(".glance_tags a.app_tag")]
    .map((el) => el.textContent.trim())
    .filter((x) => x && x !== "+");
const keyed = (node, key) => {
  node.dataset.slot = key;
  return node;
};
function image(key, cls, context = slots) {
  const slot = context[key];
  if (!slot?.path || slot.status === "文件缺失") {
    const placeholder = keyed(
      control(
        L("placeholder"),
        (e) => {
          e.stopPropagation();
          askAsset(key, e.clientX, e.clientY);
        },
        "placeholder " + (cls || ""),
      ),
      key,
    );
    if (slot?.size) placeholder.style.aspectRatio = slot.size.join("/");
    return placeholder;
  }
  const img = element("img", cls);
  img.src = file(slot.path);
  if (key.startsWith("store-") && slot.size)
    capsuleArt(img, slot);
  img.alt = "";
  img.dataset.slot = key;
  if (context !== slots) img.dataset.peer = "true";
  return img;
}
function movie(key, loop = false) {
  const slot = slots[key];
  if (!slot?.path || slot.status === "文件缺失") return image(key);
  const m = element("video");
  m.controls = !loop;
  m.loop = loop;
  m.muted = true;
  m.autoplay = loop || !matchMedia("(prefers-reduced-motion: reduce)").matches;
  m.playsInline = true;
  m.preload = loop ? "metadata" : "none";
  m.src = file(slot.path);
  if (!loop && slots["shot-01"]?.path) m.poster = file(slots["shot-01"].path);
  return keyed(m, key);
}
function askAsset(slot, x, y, peer = false) {
  parent.postMessage({ type: "asset", slot, x, y, peer }, location.origin);
}
document.addEventListener("contextmenu", (e) => {
  const study = e.target.closest("[data-study-path]");
  const n = e.target.closest("[data-slot]");
  if (n?.dataset.artPath || study) {
    const path = n?.dataset.artPath || study.dataset.studyPath;
    e.preventDefault();
    parent.postMessage(
      {
        type: "previewAsset",
        path,
        x: e.clientX,
        y: e.clientY,
      },
      location.origin,
    );
    return;
  }
  if (n) {
    e.preventDefault();
    askAsset(n.dataset.slot, e.clientX, e.clientY, n.dataset.peer === "true");
  } else if (e.target instanceof HTMLImageElement && e.target.src) {
    const url = new URL(e.target.src);
    if (
      url.origin === location.origin &&
      url.pathname.startsWith("/plugins/publishing/steam/")
    ) {
      e.preventDefault();
      parent.postMessage(
        {
          type: "reference",
          name: url.pathname.split("/").pop(),
          x: e.clientX,
          y: e.clientY,
        },
        location.origin,
      );
    }
  }
});
function sample(key) {
  return fragment(surfaces[key]).firstElementChild;
}
function part(node, name) {
  return node.querySelector('[data-part="' + name + '"]');
}
function communityPart(id) {
  const node = fragment(community["english-" + id]).firstElementChild;
  node.classList.add("community-" + id);
  node.querySelectorAll("img").forEach((n) => n.remove());
  node.querySelectorAll("[data-l10n]").forEach((n) => {
    n.textContent = L(n.dataset.l10n).replace("%1$s", "2026");
  });
  if (id === "mast") {
    node.replaceChildren(
      image("store-header"),
      block(
        "community-info",
        element("h1", null, name),
        element("p", null, L("EventDisplay_NewsHubSubtitle")),
      ),
    );
  }
  return node;
}
function heading(text) {
  return element("h2", "steam-heading", text);
}
function top(nav = true) {
  const header = block("official-head");
  header.append(fragment(chrome.chromeheader));
  const menu = header
    .querySelector("a[aria-label]")
    ?.closest("div")?.nextElementSibling;
  if (menu && view === "achievements") {
    [...menu.children].forEach((node, i) => {
      node.classList.toggle("community-active", i === 1);
      node.classList.toggle("community-inactive", i === 0);
    });
  }
  const account = menu?.nextElementSibling?.firstElementChild;
  account?.classList.add("steam-account-bar");
  account?.firstElementChild?.classList.add("steam-install");
  if (nav) header.append(block("official-nav", fragment(chrome.chromenav)));
  return header;
}
function mediaGallery() {
  const shots = Object.keys(slots).filter((k) => k.startsWith("shot-"));
  return galleryItems(
    ["trailer", ...shots],
    (k) => slots[k]?.label || k,
    (k) => (k === "trailer" ? movie(k) : image(k)),
    (k) => image(k === "trailer" ? "shot-01" : k),
    (k) => k === "trailer",
  );
}
function galleryItems(items, label, present, thumbnail, isMovie) {
  const gallery = block("gallery"),
    stage = block("gallery-stage"),
    strip = block("gallery-strip");
  let current = 0;
  function select(i) {
    current = (i + items.length) % items.length;
    const k = items[current];
    stage.replaceChildren(present(k));
    [...strip.children].forEach((b, j) =>
      b.classList.toggle("selected", j === current),
    );
    strip.children[current]?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }
  items.forEach((k, i) => {
    const b = control("", () => select(i), "gallery-thumb");
    b.setAttribute("aria-label", label(k));
    b.append(thumbnail(k));
    if (isMovie(k)) b.append(element("span", "play-sign", "▶"));
    strip.append(b);
  });
  gallery.append(
    stage,
    strip,
    block(
      "gallery-nav",
      control("❮", () => select(current - 1)),
      control("❯", () => select(current + 1)),
    ),
  );
  select(0);
  return gallery;
}
function rich(bb) {
  const body = element("div", "game_area_description"),
    escape = (text) =>
      text
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
  const parsed = escape(bb || "")
    .replaceAll("[p]", '<p class="bb_paragraph">')
    .replaceAll("[/p]", "</p>")
    .replace(/\[h2\]([\s\S]*?)\[\/h2\]/g, '<h2 class="bb_tag">$1</h2>')
    .replace(/\[b\]([\s\S]*?)\[\/b\]/g, "<strong>$1</strong>")
    .replaceAll("[list]", '<ul class="bb_ul">')
    .replaceAll("[/list]", "</ul>")
    .replace(/\[\*\]([^\n]*)/g, "<li>$1</li>")
    .replace(
      /\[img src="\{STEAM_APP_IMAGE\}\/extras\/[^"\]]+"\]\[\/img\]/g,
      '<span class="bb_img_ctn"><i data-loop></i></span>',
    )
    .replace(/\n\n/g, "<br><br>");
  body.innerHTML = parsed;
  body
    .querySelectorAll("[data-loop]")
    .forEach((n, i) =>
      n.replaceWith(
        movie("loop-" + String(i + 1).padStart(2, "0") + "-mp4", true),
      ),
    );
  return body;
}
const section = (title, ...nodes) =>
  block("steam-section", ...(title ? [heading(title)] : []), ...nodes);
function systemRequirements() {
  const node = fragment(chrome.system);
  const spec = data.metadata.requirements.minimum;
  const fields = [
    spec.os,
    spec.processor,
    spec.memoryGB + " GB RAM",
    spec.graphics,
    String(spec.directX),
    spec.storageGB + " GB",
    copy.requirementsNote,
  ];
  const items = [...node.querySelectorAll("li")].filter(
    (li) => li.firstElementChild?.tagName === "STRONG",
  );
  items.forEach((li, i) => {
    if (i >= fields.length) return;
    const text = [...li.childNodes].find(
      (n) => n.nodeType === 3 && n.textContent.trim(),
    );
    if (!text) return;
    if (i === 2 || i === 4 || i === 5) {
      const value = [spec.memoryGB, spec.directX, spec.storageGB][
        [2, 4, 5].indexOf(i)
      ];
      text.textContent = text.textContent.replace(/\d+/, String(value));
    } else text.textContent = " " + fields[i];
  });
  return node;
}
function achievementNames() {
  const assets = data.metadata.achievements || [];
  if (assets.length) {
    const a = assets[0];
    return { ...a, ...(a.localized?.[lang] || a.localized?.english || {}) };
  }
  const text = slots["achievement-copy"]?.previewText || "";
  try {
    const t = JSON.parse(text);
    return {
      name: t[lang]?.name || t.name,
      description: t[lang]?.description || t.description,
      hidden: t.hidden,
    };
  } catch {
    return {
      name: text.split("\n")[0] || L("placeholder"),
      description: text.split("\n").slice(1).join(" ") || L("placeholder"),
    };
  }
}
function achievementBox() {
  return block(
    "achievement-box",
    heading(L("AppDetails_SectionTitle_Achievements")),
    block(
      "ach-icons",
      image("achievement-unlocked"),
      image("achievement-locked"),
    ),
  );
}
function eventCard(click) {
  const card = element("div", "event-card");
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  card.onclick = click;
  card.onkeydown = (e) => {
    if (e.key === "Enter" && e.target === card) click();
  };
  card.append(
    image("event-cover"),
    block(
      "event-caption",
      image("app-icon"),
      element("strong", null, name),
      element("small", null, L("StartPage_News")),
    ),
  );
  return card;
}
function store() {
  host.append(top(), block("official-banner", fragment(chrome.chromebanner)));
  const page = block("game_page_background game");
  host.append(page);
  const bgKey = slots["page-background"]?.path ? "page-background" : "shot-01";
  const background = block(
    "game_page_background_ctn game",
    image(bgKey, "gameColor"),
    image(bgKey, "gameTexture"),
  );
  page.append(background);
  const title = block("page_top_area", fragment(chrome.title));
  title.querySelector(".apphub_AppName").textContent = name;
  title.querySelector(".breadcrumbs .blockbg a:last-child").textContent = name;
  keyed(title, "copy");
  page.append(title);
  const high = block("block_content page_content");
  high.id = "game_highlights";
  const right = block("rightcol", fragment(chrome.summary)),
    left = block("leftcol", mediaGallery());
  const header = right.querySelector(".game_header_image_full");
  if (header)
    header.replaceWith(image("store-header", "game_header_image_full"));
  const nameTag = right.querySelector(".apphub_AppName");
  if (nameTag) nameTag.textContent = name;
  const short = right.querySelector(".game_description_snippet");
  if (short) {
    short.textContent = copy.short || "";
    keyed(short, "copy");
  }
  const tagBox = right.querySelector(".glance_tags");
  if (tagBox) {
    keyed(tagBox, "tags");
    const tags = block("metadata-tags");
    tags.hidden = true;
    for (const t of localizedTags()) tags.append(element("span", "app_tag", t));
    const more = control("+", () => (tags.hidden = !tags.hidden), "app_tag");
    const last = tagBox.lastElementChild;
    if (last?.textContent.trim() === "+") last.replaceWith(more);
    else tagBox.append(more);
    tagBox.after(tags);
  }
  high.append(right, left);
  page.append(block("game_background_glow", high));
  const wrap = block("page_content middle_page");
  const queue = block("queue-strip", fragment(chrome.queue));
  page.append(queue, wrap);
  const main = block("leftcol game_description_column"),
    side = block("rightcol game_meta_data");
  wrap.append(main, side);
  const purchase = block("purchase", fragment(chrome.purchase));
  keyed(purchase, "metadata");
  if (sub === "price") {
    const formatter = new Intl.NumberFormat(chrome.locale, {
      style: "currency",
      currency: "USD",
    });
    const { price, discount } = simulation;
    const actions = block("purchase-actions");
    if (discount > 0)
      actions.append(
        element("span", "discount_pct", "−" + discount + "%"),
        element("del", null, formatter.format(price)),
      );
    actions.append(
      element("span", null, formatter.format(price * (1 - discount / 100))),
      element("span", "offer-action", L("Store_AddToCart")),
    );
    purchase.replaceChildren(
      block("demo-offer", element("h2", null, name), actions),
    );
  }
  main.append(purchase);
  if (target === "main")
    main.append(
      keyed(
        block(
          "demo-offer",
          element("h2", null, data.peer.copy.name),
          element("span", "offer-action", L("GameAction_Download")),
        ),
        "metadata",
      ),
    );
  main.append(
    keyed(
      block(
        "input-notice",
        element(
          "strong",
          null,
          target === "demo" ? L("keyboard") : L("ControllerSupportLabelTitle"),
        ),
      ),
      "metadata",
    ),
  );
  main.append(
    section(
      L("AppOverlay_GameOverview_RecentNews"),
      eventCard(() => navigate("events", "detail")),
    ),
  );
  const about = rich(copy.bbcode);
  about.prepend(fragment(chrome.aboutHeading));
  main.append(
    keyed(about, "copy"),
    keyed(section(L("system"), fragment(chrome.system)), "metadata"),
  );
  const ratingKey = {
    unknown: "SteamDeckVerified_Category_Unknown",
    playable: "SteamDeckVerified_Category_Playable",
    verified: "SteamDeckVerified_Category_Verified",
  }[simulation.deck];
  const rating = element("span", "deck-value", L(ratingKey));
  rating.dataset.rating = simulation.deck;
  const deck = section(
    L("SteamDeckVerified_Store_CompatSectionHeader_Desktop"),
    rating,
  );
  side.append(
    keyed(block("features", fragment(chrome.features)), "metadata"),
    keyed(block("languages", fragment(chrome.languages)), "metadata"),
    achievementBox(),
    keyed(deck, "metadata"),
    keyed(block("details-block", fragment(chrome.details)), "metadata"),
  );
  const languages = side.querySelector("#languageTable");
  const expand = languages?.querySelector(".all_languages");
  if (expand) {
    const rows = [...languages.querySelectorAll("tbody tr")].slice(6);
    const original = expand.textContent;
    let open = false;
    expand.tabIndex = 0;
    expand.setAttribute("role", "button");
    expand.onclick = () => {
      open = !open;
      rows.forEach((r) => {
        r.style.display = open ? "table-row" : "none";
      });
      expand.textContent = open ? L("Button_Hide") : original;
    };
    expand.onkeydown = (e) => {
      if (["Enter", " "].includes(e.key)) expand.click();
    };
  }
  const details = side.querySelector("#appDetailsUnderlinedLinks");
  if (details) {
    const first = details.querySelector("b");
    const next = first?.nextSibling;
    if (next?.nodeType === 3) next.textContent = " " + name;
  }
  const social = section(L("Menu_Community"));
  const discord = element("a", "linkbar", "Discord");
  discord.href = data.metadata.community.discord;
  discord.target = "_blank";
  discord.rel = "noopener noreferrer";
  social.append(discord);
  if (zh)
    social.append(
      element("p", "linkbar", "QQ群 " + data.metadata.community.qqGroup),
    );
  side.append(keyed(social, "metadata"));
}
function studyImage(path, cls = "") {
  const img = element("img", cls);
  img.src = file(path);
  img.alt = "";
  img.dataset.studyPath = path;
  return img;
}
function studyMarkup(html) {
  const content = fragment(html);
  for (const node of content.querySelectorAll("[data-media]")) {
    node.src = file(node.dataset.media);
    (node.closest("video") || node).dataset.studyPath = node.dataset.media;
    if (node.tagName === "IMG") node.loading = "lazy";
  }
  return content;
}
function openReference(id, query) {
  parent.postMessage({ type: "openReference", id, query }, location.origin);
}
function referenceStore(game, query) {
  host.append(top());
  document.title = game.name + " · Steam";
  const page = block("game_page_background game study-store");
  host.append(page);
  if (game.background)
    page.append(
      block(
        "game_page_background_ctn game",
        studyImage(game.background, "gameColor"),
        studyImage(game.background, "gameTexture"),
      ),
    );
  const title = block("page_top_area", fragment(chrome.title));
  title.querySelector(".apphub_AppName").textContent = game.name;
  const crumbs = title.querySelector(".breadcrumbs .blockbg");
  crumbs.replaceChildren(
    control(
      L("FilterEdit_SearchResults"),
      () => openReference("", query),
      "study-back",
    ),
    document.createTextNode(" > " + game.breadcrumbs.slice(1).join(" > ")),
  );
  const official = title.querySelector(".apphub_OtherSiteInfo a");
  official.href = game.source;
  official.target = "_blank";
  official.rel = "noopener noreferrer";
  official.textContent = L("AppDetails_Link_Store");
  const high = block("block_content page_content");
  high.id = "game_highlights";
  const right = block(
    "rightcol",
    block(
      "glance_ctn",
      studyImage(game.header, "game_header_image_full"),
      element("div", "game_description_snippet", game.short),
    ),
  );
  const info = right.firstChild;
  for (const [label, value] of game.rows)
    info.append(
      block(
        "study-fact",
        element("small", null, label),
        element("span", null, value),
      ),
    );
  info.append(
    block(
      "glance_tags",
      ...game.tags.slice(0, 6).map((t) => element("span", "app_tag", t)),
    ),
  );
  const items = [game.trailer, ...game.shots].filter(Boolean);
  const thumbnail = (k) => studyImage(k === game.trailer ? game.shots[0] : k);
  const gallery = galleryItems(
    items,
    (k) => game.name + " · " + (items.indexOf(k) + 1),
    (k) => {
      if (k !== game.trailer) return studyImage(k);
      const v = element("video");
      v.src = file(k);
      v.controls = true;
      v.playsInline = true;
      v.preload = "metadata";
      v.poster = file(game.shots[0]);
      v.dataset.studyPath = k;
      return v;
    },
    thumbnail,
    (k) => k === game.trailer,
  );
  high.append(right, block("leftcol", gallery));
  const about = block("game_area_description", studyMarkup(game.about));
  const main = block(
    "leftcol game_description_column",
    block(
      "study-purchase",
      element("strong", null, game.purchase || game.name),
      studyPrice(game),
    ),
    about,
    section(L("system"), studyMarkup(game.requirements)),
  );
  const table = studyMarkup(game.languages);
  const side = block(
    "rightcol game_meta_data",
    block(
      "features",
      ...game.features.map((f) => element("div", "study-feature", f)),
    ),
    block("languages", table),
  );
  page.append(
    title,
    block("game_background_glow", high),
    block("page_content middle_page", main, side),
  );
}
function studyPrice(game) {
  const price = element("span", "study-price");
  if (game.discount) {
    price.append(
      element("b", "study-discount", "−" + game.discount + "%"),
      element("del", null, game.originalPrice),
    );
  }
  price.append(document.createTextNode(game.price || ""));
  return price;
}
function demosHub(games) {
  host.append(top());
  const isDemoTarget = target === "demo";
  const demoCtx = isDemoTarget ? slots : peerSlots;
  const demoModel = isDemoTarget ? data : data.peer;
  const demoName = demoModel?.copy?.name || name;
  const demoShort = demoModel?.copy?.short || copy.short || "";
  const tags = localizedTags();
  const terms = chrome.demos || {};
  const freeDemoText = terms.free || (zh ? "免费试用版" : "Free Demo");
  const installDemoText = terms.install || (zh ? "安装试用版" : "Install Demo");
  const hubTitleText = terms.title || (zh ? "试玩" : "Free Demos");
  const popularTitleText = terms.popular || (zh ? "热门游戏试用版" : "Popular Demos");
  const trailerPreviewText = (terms.trailer || (zh ? "宣传片预览" : "Trailer Preview")) + " | " + demoName;
  const newBadgeText = terms.new || (zh ? "新品" : "New");

  const hub = block("demos-hub");
  host.append(hub);
  hub.append(block("demos-title-bar", element("h1", null, hubTitleText)));

  // 1. Top Hero Carousel (Left 16:9 trailer/shot preview + Right store-main 1232x706 with green Demo ribbon)
  const heroMedia = block(
    "demos-hero-media",
    element("span", "demos-preview-badge", trailerPreviewText),
    image("shot-01", "demos-hero-shot", demoCtx),
  );
  const heroMainCap = block(
    "demos-hero-cap-wrap store_capsule",
    image("store-main", "demos-hero-cap", demoCtx),
  );
  accountFlag(heroMainCap, modeFor(demoCtx), flagTerms);
  const heroRight = block(
    "demos-hero-side",
    heroMainCap,
    block(
      "demos-hero-tags",
      ...tags.slice(0, 6).map((t) => element("span", "app_tag", t)),
    ),
    element("p", "demos-hero-desc", demoShort),
    block("demos-install-btn", installDemoText),
  );
  hub.append(
    block("demos-hero", heroMedia, heroRight),
    block(
      "demos-dots",
      ...Array.from({ length: 8 }, (_, i) =>
        element("span", i === 0 ? "demos-dot active" : "demos-dot"),
      ),
    ),
  );

  // Category navigation strip matching store.steampowered.com/demos/
  const catLabels = terms.categories || (zh
    ? ["精选作品", "动作", "冒险", "休闲", "角色扮演", "模拟", "策略", "体育和竞速"]
    : ["Featured", "Action", "Adventure", "Casual", "RPG", "Simulation", "Strategy", "Sports"]);
  hub.append(
    block(
      "demos-cat-bar",
      ...catLabels.map((t, i) =>
        element("span", i === 0 ? "demos-cat active" : "demos-cat", t),
      ),
    ),
  );

  const peers = Object.values(games).filter((g) => g.header);
  function peerRibbon() {
    const r = element("img", "demos-peer-ribbon");
    r.src = "steam/ribbon-header_2x.png";
    r.alt = "";
    return r;
  }
  function hubHeaderCard(gameOrOwn) {
    const isOwn = gameOrOwn === "own";
    const artWrap = block("demos-card-art store_capsule");
    if (isOwn) {
      artWrap.append(image("store-header", "", demoCtx));
      accountFlag(artWrap, modeFor(demoCtx), flagTerms);
      artWrap.onclick = () => navigate("store", "coming");
    } else {
      artWrap.append(studyImage(gameOrOwn.header), peerRibbon());
    }
    const foot = block(
      "demos-card-foot",
      element("span", "platform-win"),
      element("span", "demos-free-label", freeDemoText),
    );
    return block(isOwn ? "demos-card is-own" : "demos-card", artWrap, foot);
  }

  // 2. 3-Column Popular Demos Header Capsule Grid (373x174 — the primary 45.6% Demo Hub exposure slot)
  const grid3Items = [peers[1], "own", peers[2], peers[0], peers[3], peers[4]].filter(Boolean);
  hub.append(
    block(
      "demos-panel",
      element("h2", "demos-sec-title", popularTitleText),
      block("demos-grid-3", ...grid3Items.map(hubHeaderCard)),
    ),
  );

  // 3. Wide Browse Rows (318x149 store-header on left + metadata & Install Demo on right)
  function wideDemoRow(gameOrOwn) {
    const isOwn = gameOrOwn === "own";
    const cap = block("demos-row-cap store_capsule");
    if (isOwn) {
      cap.append(image("store-header", "", demoCtx));
      accountFlag(cap, modeFor(demoCtx), flagTerms);
    } else {
      cap.append(studyImage(gameOrOwn.header), peerRibbon());
    }
    const rowTitle = isOwn ? demoName : gameOrOwn.name + " Demo";
    const rowTags = (isOwn ? tags : gameOrOwn.tags || []).slice(0, 5);
    const rowDate = isOwn ? L("Store_ComingSoon_ComingSoon") : gameOrOwn.release || "";
    const meta = block(
      "demos-row-meta",
      element("strong", "demos-row-title", rowTitle),
      block("demos-row-tags", ...rowTags.map((t) => element("span", "app_tag", t))),
      block("demos-row-sub", element("span", null, rowDate), element("span", "platform-win")),
    );
    const right = block(
      "demos-row-actions",
      ...(isOwn ? [element("span", "demos-new-pill", newBadgeText)] : []),
      element("span", "demos-free-label", freeDemoText),
      element("span", "demos-row-btn", installDemoText),
    );
    const row = block(isOwn ? "demos-row is-own" : "demos-row", cap, meta, right);
    if (isOwn) row.onclick = () => navigate("store", "coming");
    return row;
  }
  const rowItems = [peers[5] || peers[1], "own", peers[6] || peers[2]].filter(Boolean);
  hub.append(block("demos-list", ...rowItems.map(wideDemoRow)));

  // 4. 2-Column Large Header Capsule Cards (556x260)
  const grid2Items = ["own", peers[1] || peers[0]].filter(Boolean);
  hub.append(
    block(
      "demos-panel",
      block("demos-grid-2", ...grid2Items.map(hubHeaderCard)),
    ),
  );
}
function discovery(games) {
  host.append(top());
  const page = block("discovery");
  host.append(page);
  if (current.searchParams.get("page") === "ranking")
    page.append(heading(flagTerms.ranking));
  const shots = Object.keys(slots)
    .filter((k) => k.startsWith("shot-"))
    .slice(0, 4);
  const featured = sample("featured");
  featured.classList.add("featured-sample");
  part(featured, "review_summary")?.remove();
  const featuredReason = part(featured, "reason");
  const tags = localizedTags();
  featuredReason.replaceChildren(
    element("strong", null, L("Store_ComingSoon_ComingSoon")),
    block(
      "featured-tags",
      ...tags.slice(0, 4).map((t) => element("span", "app_tag", t)),
    ),
  );
  part(featured, "discount_block").replaceChildren(
    element("span", "platform-win"),
  );
  const indicators = block("carousel-thumbs");
  const feature = (peer) => {
    const source = peer ? peerSlots : slots;
    accountFlag(featured, modeFor(source), flagTerms);
    const model = peer ? data.peer : data;
    part(featured, "main_capsule").replaceChildren(
      image("store-main", "featured-cover", source),
    );
    part(featured, "app_name").textContent = model.copy.name;
    part(featured, "screenshots").replaceChildren(
      ...shots.map((k) => {
        const tile = image(k, "", source);
        const main = part(featured, "main_capsule");
        tile.onmouseenter = () =>
          main.replaceChildren(image(k, "featured-cover", source));
        tile.onmouseleave = () =>
          main.replaceChildren(image("store-main", "featured-cover", source));
        return tile;
      }),
    );
    [...indicators.children].forEach((n, i) =>
      n.classList.toggle("active", i === Number(peer)),
    );
  };
  for (const [i, title] of [name, data.peer.copy.name].entries()) {
    const dot = control("", () => feature(Boolean(i)), "carousel-dot");
    dot.setAttribute("aria-label", title);
    indicators.append(dot);
  }
  feature(false);
  if (sub !== "search")
    page.append(
      section(L("featured"), block("home-flags", featured), indicators),
    );
  const own = {
    name,
    original: name,
    aliases: Array.isArray(data.metadata?.aliases) ? data.metadata.aliases : [],
    small: slots["store-small"].path,
    shots: shots.map((k) => slots[k].path),
    tags,
    release: L("Store_ComingSoon_ComingSoon"),
  };
  const search = element("input", "store-search");
  search.type = "search";
  search.placeholder = L("GameList_Search");
  search.value = current.searchParams.get("query") || "";
  const results = block("study-results");
  function smallRow(id, game) {
    const b = sample("search");
    b.classList.add("sample-search", "search_result_row");
    if (id === "own") {
      b.classList.add("ds_collapse_flag");
      part(b, "search_capsule").classList.add("search_capsule");
      part(b, "search_name").classList.add("search_name");
      accountFlag(b, modeFor(slots), flagTerms);
    }
    b.dataset.appid = id;
    const destination = new URL(current);
    destination.searchParams.set("page", id === "own" ? "store" : "search");
    if (id !== "own") destination.searchParams.set("reference", id);
    destination.searchParams.delete("embed");
    b.href = destination.href;
    b.setAttribute("aria-label", game.name);
    b.onclick = (e) => {
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (id === "own") navigate("store", "coming");
      else openReference(id, search.value);
    };
    part(b, "search_capsule").replaceChildren(
      id === "own"
        ? image("store-small", "small-cover")
        : studyImage(game.small, "small-cover"),
    );
    part(b, "title").textContent = game.name;
    part(b, "platform_img").classList.add("platform-win");
    if (game.platforms?.mac) {
      const mac = element("span", "study-platform-mac");
      mac.title = "macOS";
      part(b, "platform_img").after(mac);
    }
    part(b, "search_released").textContent = game.release;
    const review = part(b, "search_reviewscore");
    review.textContent = game.review || "";
    review.title = game.reviewDetail || "";
    part(b, "search_discount_block").replaceChildren(studyPrice(game));
    function close() {
      clearInterval(hoverTimer);
      page.querySelector(".hover-preview")?.remove();
    }
    function show() {
      close();
      const hover = block("hover-preview", element("strong", null, game.name));
      const pic = id === "own" ? image(shots[0]) : studyImage(game.shots[0]);
      hover.append(
        pic,
        element("small", null, game.tags.slice(0, 4).join(" · ")),
      );
      page.append(hover);
      const rect = b.getBoundingClientRect();
      hover.style.left =
        Math.min(innerWidth - hover.offsetWidth - 8, rect.right + 6) + "px";
      hover.style.top =
        Math.min(innerHeight - hover.offsetHeight - 8, Math.max(0, rect.top)) +
        "px";
      let i = 0;
      hoverTimer = setInterval(() => {
        i = (i + 1) % Math.min(4, game.shots.length);
        pic.src = file(game.shots[i]);
        if (id === "own") pic.dataset.slot = shots[i];
        else pic.dataset.studyPath = game.shots[i];
      }, 1400);
    }
    b.onmouseenter = b.onfocus = show;
    b.onmouseleave = b.onblur = close;
    return b;
  }
  const entries = Object.entries(games);
  entries.splice(2, 0, ["own", own]);
  const rows = entries.map(([id, game]) => ({
    node: smallRow(id, game),
    text: [game.name, game.original, ...(game.aliases || []), ...game.tags]
      .join(" ")
      .toLocaleLowerCase(),
  }));
  results.append(...rows.map((r) => r.node));
  function applySearch() {
    const term = search.value.trim().toLocaleLowerCase();
    for (const row of rows) row.node.hidden = !row.text.includes(term);
  }
  search.oninput = () => {
    applySearch();
    parent.postMessage(
      { type: "searchQuery", query: search.value },
      location.origin,
    );
  };
  applySearch();
  const filters = block("search-sidebar");
  filters.append(
    heading(L("priceFilter")),
    block("price-track", element("i")),
    element("p", null, L("FacetedBrowse_Price_Any")),
    heading(L("langFilter")),
  );
  // Steam lists supported languages in the same order as the store's language table.
  fragment(chrome.languages)
    .querySelectorAll("tbody tr")
    .forEach((tr) => {
      const t = tr.querySelector("td");
      if (!t) return;
      const check = control(
        t.textContent.trim(),
        (e) => e.currentTarget.classList.toggle("selected"),
        "filter-check",
      );
      filters.append(check);
    });
  if (current.searchParams.get("page") !== "offers")
    page.append(
      section(
        sub === "search" ? "" : L("FilterEdit_SearchResults"),
        block(
          "search-layout",
          block(
            "search-main",
            block(
              "search-controls",
              search,
              control(L("GameList_Search"), applySearch),
              element("small", null, L("Library_SortCollectionBy")),
            ),
            results,
          ),
          filters,
        ),
      ),
    );
  const offers = block("home-offers home-flags");
  for (const [i, context] of [slots, slots, peerSlots].entries()) {
    const tile = block(
      "deal-capsule store_capsule",
      image("store-small", "", context),
      element("small", null, L("Store_ComingSoon_ComingSoon")),
    );
    tile.style.width = (i ? 231 : 462) + "px";
    accountFlag(tile, modeFor(context), flagTerms);
    offers.append(tile);
  }
  const wall = block("sale-wall home-flags");
  for (const context of [slots, peerSlots]) {
    const vertical = block(
      "vertical-tile",
      image("store-vertical", "", context),
      element("small", null, L("Store_ComingSoon_ComingSoon")),
    );
    vertical.classList.add("hero_capsule");
    accountFlag(vertical, modeFor(context), flagTerms);
    wall.append(vertical);
  }
  page.append(section(L("Sale_default_label_152"), offers, wall));
}
function library(sectionView = "detail") {
  host.replaceChildren();
  const frame = block("client");
  host.append(frame);
  frame.append(
    block(
      "client-menubar",
      element(
        "small",
        null,
        [
          "Steam",
          ...["Menu_View", "Menu_Friends", "Menu_Games", "Menu_Help"].map(L),
        ].join("　 "),
      ),
      block(
        "client-tabs",
        element("span", null, L("StartPage_Store")),
        element("b", null, L("StartPage_Library")),
        element("span", null, L("Menu_Community")),
      ),
    ),
  );
  const list = block(
    "game-tree",
    control(L("GameList_Home"), () => navigate("library", "shelf")),
    element("small", null, L("Showcase_AllYourGames")),
  );
  const entry = control("", () => navigate("library", "detail"));
  entry.append(image("app-icon"), document.createTextNode(name));
  list.append(entry);
  const peer = control("", () =>
    parent.postMessage({ type: "switchTarget" }, location.origin),
  );
  peer.append(
    image("app-icon", "", peerSlots),
    document.createTextNode(data.peer.copy.name),
  );
  list.append(peer);
  const search = element("input", "lib-search");
  search.type = "search";
  search.placeholder = L("FilterEdit_SearchPrompt");
  search.oninput = () =>
    [entry, peer].forEach(
      (b) =>
        (b.hidden = !b.textContent
          .toLowerCase()
          .includes(search.value.toLowerCase())),
    );
  list.insertBefore(search, entry);
  const content = block("library-content");
  frame.append(block("client-body", list, content));
  if (sectionView === "shelf") {
    const recent = image("library-header");
    recent.onclick = () => navigate("library", "detail");
    content.append(section(L("LibraryHome_RecentGames"), recent));
    const covers = block("shelf");
    const cover = image("library-capsule");
    cover.onclick = () => navigate("library", "detail");
    const peerCover = image("library-capsule", "", peerSlots);
    peerCover.onclick = () =>
      parent.postMessage({ type: "switchTarget" }, location.origin);
    for (const tile of [cover, peerCover])
      tile.style.width = simulation.cover + "px";
    covers.append(cover, peerCover);
    content.append(section(L("Showcase_AllYourGames"), covers));
    return;
  }
  const hero = block("library-hero");
  hero.append(
    image("hero", "hero-art"),
    block("hero-fade", image("hero", "reflected-art")),
  );
  const logo = image("library-logo", "hero-logo");
  const place = data.metadata.logoPlacement;
  logo.style.maxWidth = place.widthPercent + "%";
  logo.style.maxHeight = place.heightPercent + "%";
  if (place.anchor === "center") logo.classList.add("center");
  hero.append(logo);
  content.append(hero);
  const bar = block(
    "play-bar",
    block(
      "play-split",
      element("span", "play", "▶　" + L("GameAction_Play")),
      element("span", "play-arrow", "▾"),
    ),
  );
  const icons = {
    cloud: "M6 18a5 5 0 0 1-1-9.9A7 7 0 0 1 18.5 7a5.5 5.5 0 0 1 .5 11Z",
    clock: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2",
    time: "M7 3h10M7 21h10M8 3v3c0 3 2 4 4 6-2 2-4 3-4 6v3m8-18v3c0 3-2 4-4 6 2 2 4 3 4 6v3",
    trophy:
      "M7 3h10v5c0 5-2 7-5 7S7 13 7 8V3Zm0 2H3v2c0 2 2 4 5 4m9-6h4v2c0 2-2 4-5 4m-4 4v5m-5 1h10",
  };
  const stats = [
    [
      "cloud",
      "AppDetails_SectionTitle_CloudStatus",
      L("AppDetails_CloudStatus_Unknown"),
    ],
    ["clock", "AppDetails_SectionTitle_LastPlayed", "—"],
    ["time", "AppDetails_SectionTitle_PlayTime", "0"],
    [
      "trophy",
      "AppDetails_SectionTitle_Achievements",
      "0 / " + data.metadata.achievements.length,
    ],
  ];
  for (const [icon, key, value] of stats) {
    const label = block(
      "play-stat",
      element("small", null, L(key)),
      element("b", null, value),
    );
    if (icon === "trophy") label.append(block("lib-progress"));
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", icons[icon]);
    svg.append(path);
    bar.append(block("stat-unit", svg, label));
  }
  content.append(keyed(bar, "metadata"));
  const links = block(
    "client-links",
    control(L("AppDetails_Link_Store"), () => navigate("store", "coming")),
  );
  for (const [key, suffix] of [
    ["AppDetails_Link_GameHub", ""],
    ["AppDetails_Link_Discussions", "/discussions/"],
    ["AppDetails_Link_Guides", "/guides/"],
  ]) {
    const a = element("a", null, L(key));
    a.href =
      "https://steamcommunity.com/app/" +
      String(data.target?.appid || "0") +
      suffix +
      "?l=" +
      encodeURIComponent(lang);
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    links.append(a);
  }
  content.append(links);
  content.append(
    block(
      "library-panels",
      section(
        L("AppDetails_SectionTitle_Activity"),
        eventCard(() => navigate("events", "detail")),
      ),
      block(
        "library-side",
        achievementBox(),
        section(L("AppDetails_SectionTitle_Screenshots"), image("shot-01")),
      ),
    ),
  );
}
function events(sub = "feed") {
  host.replaceChildren(top(false));
  const hub = block("events-page");
  const rail = communityPart("sidebar");
  host.append(block("news-layout", rail, hub));
  const event = data.metadata.events?.[0];
  const localized = event?.localized?.[lang] || event?.localized?.english || {};
  const copy =
    slots["event-copy"]?.previewText || localized.bbcode || L("placeholder");
  const eventTitle = localized.title || name;
  if (sub === "popup") {
    const popup = block(
      "news-popup",
      block(
        "news-bar",
        element("b", null, "STEAM"),
        element("span", null, L("StartPage_News")),
        control("×", () => navigate("events", "feed")),
      ),
      image("news-poster"),
      control(L("MajorUpdate_ViewDetails"), () => navigate("events", "detail")),
    );
    host.replaceChildren(block("news-popup-canvas", popup));
    return;
  }
  if (sub === "detail") {
    hub.append(
      block(
        "event-detail",
        image("event-header"),
        heading(eventTitle),
        keyed(rich(copy), "event-copy"),
      ),
    );
    return;
  }
  const article = sample("event");
  article.classList.add("feed-sample");
  article.tabIndex = 0;
  article.onclick = () => navigate("events", "detail");
  article.onkeydown = (e) => {
    if (e.key === "Enter") article.click();
  };
  part(article, "art").replaceChildren(image("event-cover"));
  part(article, "title").textContent = eventTitle;
  part(article, "category").textContent = L("StartPage_News");
  part(article, "body").append(
    keyed(element("span", null, copy.split("\n")[0]), "event-copy"),
  );
  hub.prepend(communityPart("mast"));
  hub.append(article);
}
function achievements() {
  host.append(top(false));
  const item = achievementNames();
  const switcher = control(
    "",
    () => setGlobal(switcher.getAttribute("aria-checked") !== "true"),
    "global-switch",
  );
  switcher.setAttribute("role", "switch");
  switcher.setAttribute("aria-label", L("showGlobal"));
  const search = element("input", "ach-search");
  search.type = "search";
  search.placeholder = L("Achievements_Filter_Default") + "…";
  const count = data.metadata.achievements.length;
  const storeLink = control(
    L("AppDetails_Link_Store"),
    () => navigate("store", "coming"),
    "community-store-link",
  );
  const banner = block(
    "ach-banner",
    image("hero", "ach-backdrop"),
    block(
      "ach-banner-content",
      image("library-capsule", "ach-capsule"),
      block(
        "ach-summary",
        block("ach-title", element("h1", null, name), storeLink),
        block(
          "ach-stat-card",
          element(
            "strong",
            null,
            L("AppDetails_SectionTitle_Achievements") + "　" + count,
          ),
          element("small", null, count ? name : L("placeholder")),
        ),
      ),
    ),
  );
  const filters = block(
    "achievement-filters",
    block("global-toggle", element("span", null, L("showGlobal")), switcher),
    element(
      "span",
      "filter-collection",
      L("AllCollectionsView_InfoIconCollections") + "　(1)　⌄",
    ),
    search,
  );
  const rows = block("achievement-rows");
  const nameOfHidden = L("AppDetailsAchievement_Hidden");
  for (const [key, title] of [
    ["achievement-unlocked", item.hidden ? nameOfHidden : item.name],
    ["achievement-locked", nameOfHidden],
  ]) {
    const row = block(
      "community-ach-row",
      image(key),
      block(
        "ach-copy",
        element("strong", null, title),
        keyed(element("span", null, item.description), "achievement-copy"),
      ),
    );
    const rate = block(
      "global-rate",
      element("span", null, simulation.rate + "%"),
      block("ach-progress", element("i")),
    );
    rate.lastChild.firstChild.style.width = simulation.rate + "%";
    row.append(rate);
    rows.append(row);
    if (key === "achievement-locked") {
      const text = row.querySelector("strong");
      text.tabIndex = 0;
      const reveal = () => {
        text.textContent =
          text.textContent === nameOfHidden ? item.name : nameOfHidden;
      };
      text.onclick = reveal;
      text.onkeydown = (e) => {
        if (e.key === "Enter") reveal();
      };
    }
  }
  function setGlobal(on) {
    switcher.setAttribute("aria-checked", String(on));
    for (const el of rows.querySelectorAll(".global-rate")) el.hidden = !on;
  }
  setGlobal(false);
  search.oninput = () => {
    for (const row of rows.children)
      row.hidden = !row.textContent
        .toLocaleLowerCase()
        .includes(search.value.toLocaleLowerCase().trim());
  };
  const group = control(
    L("AppDetails_Feature_SinglePlayer"),
    () => {
      rows.hidden = !rows.hidden;
      group.setAttribute("aria-expanded", String(!rows.hidden));
    },
    "achievement-group",
  );
  group.setAttribute("aria-expanded", "true");
  const page = block("achievements-page", filters, group, rows);
  host.append(banner, page);
  if (sub === "toast")
    page.append(
      block(
        "steam-toast",
        image("achievement-unlocked"),
        block(
          "",
          element("small", null, L("unlocked")),
          element("b", null, item.name),
        ),
      ),
    );
}
async function renderPreview(e) {
  if (
    e.source !== parent ||
    e.origin !== location.origin ||
    e.data.type !== "render"
  )
    return;
  try {
    ({ model: data, view, lang, target, sub, simulation } = e.data);
    slots = Object.fromEntries(data.slots.map((s) => [s.key, s]));
    copy = data.copy || {};
    name = copy.name || "Game";
    if (view === "taptap") {
      const card = block("taptap-store");
      for (const slot of data.slots.filter(
        (x) => x.path && /\.(png|jpg|jpeg)$/i.test(x.path),
      ))
        card.append(image(slot.key));
      for (const field of ["description", "developer", "release"])
        if (copy[field])
          card.append(keyed(element("p", null, copy[field]), "copy"));
      host.replaceChildren(card);
      document.body.dataset.ready = "taptap";
      document.body.dataset.target = target;
      document.body.dataset.lang = lang;
      return;
    }
    zh = ["schinese", "tchinese"].includes(lang);
    [chrome, surfaces, community, flagTerms] = await Promise.all([
      fetch("steam/" + encodeURIComponent(lang) + ".json").then((r) =>
        r.json(),
      ),
      fetch("steam/surfaces.json").then((r) => r.json()),
      fetch("steam/community.json").then((r) => r.json()),
      fetch("steam/account-flags.json")
        .then((r) => r.json())
        .then((all) => all[lang]),
    ]);
    peerSlots = Object.fromEntries(data.peer.slots.map((s) => [s.key, s]));
    // The older Steam snapshots predate Italian interface support.
    const supported = data.metadata?.languages?.interface || [];
    if (lang !== "italian" && supported.includes("italian")) {
      const table = fragment(chrome.languages).querySelector("#languageTable");
      const rows = table.querySelectorAll("tr:has(td.ellipsis)");
      if (rows.length && rows.length + 1 === supported.length) {
        const row = rows[rows.length - 1].cloneNode(true);
        row.querySelector("td.ellipsis").textContent = new Intl.DisplayNames(
          [chrome.locale], { type: "language" },
        ).of("it");
        rows[rows.length - 1].after(row);
        const more = table.querySelector(".all_languages");
        if (more) more.textContent = more.textContent.replace(String(rows.length), String(supported.length));
        chrome.languages = table.outerHTML;
      }
    }
    labels = chrome.labels;
    document.documentElement.lang = chrome.locale;
    document.title = name + " · Steam";
    host.replaceChildren();
    if (view === "discover") {
      const response = await fetch(
        "benchmarks/" + encodeURIComponent(lang) + ".json",
      );
      if (!response.ok) throw Error("无法读取商店对标资料");
      const games = await response.json(),
        id = current.searchParams.get("reference");
      if (sub === "demos") {
        demosHub(games);
      } else if (id && sub === "search" && Object.hasOwn(games, id)) {
        referenceStore(games[id], current.searchParams.get("query") || "");
        document.body.dataset.reference = id;
      } else discovery(games);
    } else ({ store, library, events, achievements })[view](sub);
    if (e.data.page === "offers")
      host.querySelector(".home-offers")?.scrollIntoView({ block: "start" });
    if (e.data.page === "hover") {
      const row = host.querySelector('.search_result_row[data-appid="own"]');
      row?.scrollIntoView({ block: "center" });
      row?.focus({ preventScroll: true });
    }
    document.body.dataset.sub = sub || "";
    document.body.dataset.ready = view;
    document.body.dataset.target = target;
    document.body.dataset.lang = lang;
  } catch (err) {
    parent.postMessage(
      { type: "error", message: err.message },
      location.origin,
    );
    throw err;
  }
}
window.addEventListener("message", renderPreview);
const current = new URL(location.href);
if (current.searchParams.has("target")) {
  if (window === window.top) {
    const pane = document.createElement("div");
    pane.style.cssText =
      "position:fixed;inset:0;background:#08090a;overflow:auto;display:flex;align-items:flex-start;justify-content:center";
    host.append(pane);
    const frame = document.createElement("iframe");
    frame.title = "Steam";
    sizePreview(pane, frame, current.searchParams.get("device"));
    const inner = new URL(current);
    inner.searchParams.set("embed", "1");
    frame.src = inner.href;
    window.addEventListener("message", async (e) => {
      if (e.source !== frame.contentWindow || e.origin !== location.origin)
        return;
      if (
        e.data.type === "previewAsset" &&
        typeof e.data.path === "string" &&
        /^(Docs|Experiments)\//.test(e.data.path)
      ) {
        const { fileMenu } = await import("/ui.js");
        if (!document.querySelector("link[data-file-menu]")) {
          const css = document.createElement("link");
          css.rel = "stylesheet";
          css.href = "/shell.css";
          css.dataset.fileMenu = "";
          document.head.append(css);
        }
        const r = frame.getBoundingClientRect(),
          scale = r.width / frame.offsetWidth;
        return fileMenu(
          e.data.path,
          r.left + e.data.x * scale,
          r.top + e.data.y * scale,
        );
      }
      const q = current.searchParams;
      if (e.data.type === "searchQuery") {
        if (e.data.query) q.set("query", e.data.query);
        else q.delete("query");
        history.replaceState(null, "", current.href);
        return;
      }
      if (e.data.type === "openReference") {
        q.set("page", "search");
        if (e.data.id) q.set("reference", e.data.id);
        else q.delete("reference");
        if (e.data.query) q.set("query", e.data.query);
        else q.delete("query");
      } else if (e.data.type === "navigate") {
        q.delete("reference");
        q.delete("query");
        const entry = Object.entries(pages).find(
          ([, p]) => p[1] === e.data.view && p[2] === e.data.sub,
        );
        if (!entry) return;
        q.set("page", entry[0]);
      } else if (e.data.type === "switchTarget") {
        q.set("target", q.get("target") === "main" ? "demo" : "main");
        q.set("capsuleFlag", "none");
      } else return;
      location.assign(current.href);
    });
  } else {
    modelFromURL(current)
      .then((data) =>
        renderPreview({ source: parent, origin: location.origin, data }),
      )
      .catch((err) => {
        host.textContent = err.message;
      });
    document.addEventListener("keydown", (e) => {
      if (
        e.key.toLowerCase() === "o" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.target.closest("input,textarea,[contenteditable=true]")
      ) {
        e.preventDefault();
        parent.postMessage({ type: "openPreview" }, location.origin);
      }
    });
    document.addEventListener("click", (e) => {
      const hit = e.target.closest("[data-slot]");
      if (hit && !e.target.closest("button,a,input,video,[role=button]"))
        parent.postMessage(
          {
            type: "inspect",
            slot: hit.dataset.slot,
            peer: hit.dataset.peer === "true",
          },
          location.origin,
        );
    });
  }
}
