// Key zone of the Publishing plugin: stock overview, issuing drawer and a
// read-only issue log with an auto-saving edit drawer.
// Ledger writes always go through publishing/keys (field updates) or
// publishing/keys-issue (server picks the next unissued key); both are
// revision-checked, so a 409 means "reload and retry", never a silent overwrite.
import { api, button, copyText, el, notify, searchBox, segmented } from "/ui.js";

const css = el("link");
css.rel = "stylesheet";
css.href = "/plugins/publishing/keys.css";
document.head.append(css);

const LIFE = {
  unissued: ["未发", "life-unissued"],
  reserved: ["预留", "life-reserved"],
  sent: ["已发未激活", "life-sent"],
  activated: ["已激活", "life-activated"],
};
const STEPS = [["unissued", "未发"], ["reserved", "预留"], ["sent", "已发"], ["activated", "已激活"]];
const FIELDS = [
  ["recipient", "领取人"],
  ["profile", "主页"],
  ["channel", "活动 / 渠道"],
  ["contact", "联系方式"],
  ["method", "派发方式"],
  ["sentAt", "发送日期"],
  ["notes", "备注"],
];
const today = () => new Date().toLocaleDateString("sv-SE");

/** Normalise ledger dates (ISO, RFC, YYYY/MM/DD) to YYYY-MM-DD for display. */
export function keyDate(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const d = new Date(text.replace(/\//g, "-"));
  return Number.isNaN(d.getTime()) ? text : d.toLocaleDateString("sv-SE");
}

const lifecycleOf = (row) => row.lifecycle || (row.activationStatus === "activated" ? "activated" : row.status);

export function createKeysZone({ workspace, isActive, onModel }) {
  let model = null,
    tab = "all",
    typeFilter = "all",
    term = "",
    drawer = null, // { mode: "issue" } | { mode: "edit", id }
    reveal = false,
    seq = 0,
    issueState = { type: "Giveaway", batch: false, recipient: "", contact: "", channel: "", method: "", lines: "" };

  function onKey(e) {
    if (e.key === "Escape" && drawer && isActive()) {
      e.stopPropagation();
      closeDrawer();
    }
  }
  document.addEventListener("keydown", onKey);

  async function load() {
    const n = ++seq;
    const next = await api("publishing/keys");
    if (n !== seq || !isActive()) return;
    setModel(next);
  }
  function setModel(next) {
    model = next;
    onModel?.(next);
    if (drawer?.mode === "edit" && !model.rows.some((r) => r.id === drawer.id)) drawer = null;
    paint();
  }
  function closeDrawer() {
    drawer = null;
    reveal = false;
    paint();
  }

  function lastChecked() {
    const values = (model?.rows || []).map((r) => r.checkedAt).filter(Boolean).sort();
    return values.length ? keyDate(values[values.length - 1]) : "";
  }

  function toolbar(bar) {
    const search = el("input");
    search.type = "search";
    search.placeholder = "领取人、渠道、编号";
    search.value = term;
    search.oninput = () => {
      term = search.value;
      paintList();
    };
    const checked = lastChecked();
    const check = button(checked ? `核查激活 · ${checked}` : "核查激活", async () => {
      try {
        notify("正在核查已发 Key…");
        const result = await api("publishing/keys-check", {});
        setModel(result.ledger);
        notify(`已核查 ${result.checked || 0} 枚 Key`);
      } catch (error) {
        notify(error?.message || "激活核查未完成，请确认 Steamworks 页面已登录");
      }
    }, "minor");
    check.title = "通过 Steamworks 核查已发 Key 的激活状态";
    const issue = button("＋ 发放 Key", () => {
      drawer = { mode: "issue" };
      paint();
    }, "primary");
    bar.append(el("div", null, "grow"), searchBox(search), check, issue);
  }

  // ── layout ──
  const root = el("div", null, "kz");
  const main = el("div", null, "kz-main");
  const side = el("aside", null, "kz-drawer");
  side.setAttribute("aria-label", "Key 详情");
  root.append(main, side);
  const stockBox = el("div", null, "kz-stock");
  const tabsBox = el("div", null, "kz-tabs");
  const listBox = el("div", null, "kz-list");
  main.append(stockBox, tabsBox, listBox);

  function paint() {
    if (!model || !isActive()) return;
    if (!root.isConnected) workspace.replaceChildren(root);
    paintStock();
    paintTabs();
    paintList();
    paintDrawer();
  }

  function paintStock() {
    const s = model.summary || {};
    stockBox.replaceChildren();
    for (const [kind, item] of Object.entries(s.byType || {})) {
      const total = item.total || 0;
      const activated = item.activated || 0;
      const sentOnly = Math.max(0, (item.sent || 0) - activated);
      const card = el("section", null, "kz-card");
      const head = el("div", null, "kz-card-h");
      const count = el("span", null, "kz-count");
      count.append(String(item.unissued || 0), el("small", ` / ${total}`));
      head.append(el("b", kind), el("small", "剩余可发"), count);
      const bar = el("div", null, "kz-bar");
      for (const [n, cls] of [[activated, "life-activated"], [sentOnly, "life-sent"], [item.reserved || 0, "life-reserved"]]) {
        if (!n) continue;
        const seg = el("i", null, cls);
        seg.style.width = `${(n / Math.max(1, total)) * 100}%`;
        bar.append(seg);
      }
      const legend = el("div", null, "kz-legend");
      if (activated + sentOnly + (item.reserved || 0) === 0) legend.append(el("span", "尚未发放", "muted"));
      else
        for (const [label, n, cls] of [["已激活", activated, "life-activated"], ["已发未激活", sentOnly, "life-sent"], ["预留", item.reserved || 0, "life-reserved"]]) {
          const span = el("span");
          span.append(el("i", null, cls), `${label} ${n}`);
          legend.append(span);
        }
      card.append(head, bar, legend);
      stockBox.append(card);
    }
    const f = s.followup || {};
    const follow = el("section", null, "kz-card kz-follow");
    const followHead = el("div", null, "kz-card-h");
    followHead.append(el("b", "待跟进"));
    follow.append(followHead);
    for (const [label, n] of [["已发超过 3 天仍未激活", f.sentOverdue || 0], ["缺联系方式", f.missingContact || 0]]) {
      const row = el("div", null, "kz-follow-row");
      row.append(el("span", label), el("b", String(n), n ? "warn" : ""));
      follow.append(row);
    }
    stockBox.append(follow);
  }

  function counts() {
    const rows = model.rows.filter((r) => r.status !== "unissued" || lifecycleOf(r) === "activated");
    const c = { all: rows.length, reserved: 0, sent: 0, activated: 0 };
    for (const r of rows) c[lifecycleOf(r)] = (c[lifecycleOf(r)] || 0) + 1;
    return c;
  }

  function paintTabs() {
    const c = counts();
    tabsBox.replaceChildren();
    for (const [id, label] of [["all", "发放记录"], ["reserved", "预留"], ["sent", "已发未激活"], ["activated", "已激活"]]) {
      const b = button("", () => {
        tab = id;
        paintTabs();
        paintList();
      }, "kz-tab" + (tab === id ? " on" : ""));
      b.append(label, el("em", String(c[id] || 0)));
      b.setAttribute("aria-pressed", tab === id);
      tabsBox.append(b);
    }
    tabsBox.append(el("div", null, "grow"));
    const kinds = { all: "全部", ...Object.fromEntries(Object.keys(model.summary?.byType || {}).map((k) => [k, k])) };
    const seg = segmented(kinds, typeFilter, (v) => {
      typeFilter = v;
      paintList();
    });
    seg.classList.add("kz-types");
    tabsBox.append(seg);
  }

  function visibleRows() {
    const q = term.trim().toLowerCase();
    return model.rows.filter((r) => {
      const life = lifecycleOf(r);
      if (life === "unissued") return false;
      if (tab !== "all" && life !== tab) return false;
      if (typeFilter !== "all" && r.type !== typeFilter) return false;
      return !q || [r.number, r.recipient, r.channel, r.contact, r.notes].join(" ").toLowerCase().includes(q);
    });
  }

  function paintList() {
    if (!model) return;
    const table = el("table", null, "kz-table");
    const head = el("tr");
    for (const [text, cls] of [["编号", "c-no"], ["领取人", ""], ["状态", "c-life"], ["发出", "c-date"], ["激活", "c-date"], ["", "c-act"]]) head.append(el("th", text, cls));
    const thead = el("thead");
    thead.append(head);
    table.append(thead);
    const body = el("tbody");
    for (const r of visibleRows()) {
      const tr = el("tr");
      tr.tabIndex = 0;
      tr.dataset.keyId = r.id;
      if (drawer?.mode === "edit" && drawer.id === r.id) tr.className = "on";
      const open = () => {
        drawer = { mode: "edit", id: r.id };
        reveal = false;
        paint();
      };
      tr.onclick = (e) => {
        if (!e.target.closest("button")) open();
      };
      tr.onkeydown = (e) => {
        if (e.key === "Enter") open();
      };
      const who = el("td", null, "kz-who");
      who.append(el("b", r.recipient || "—"), el("span", [r.channel, r.type].filter(Boolean).join(" · ") || "—"));
      const [label, cls] = LIFE[lifecycleOf(r)] || LIFE.sent;
      const life = el("td", null, "c-life");
      life.append(el("span", label, "kz-pill " + cls));
      const copy = button("复制", async () => {
        await copyText(r.steamKey);
        notify(`${r.number} 的 Key 已复制`);
      }, "kz-copy");
      copy.setAttribute("aria-label", `复制 ${r.number} 的 Key`);
      const act = el("td", null, "c-act");
      act.append(copy);
      tr.append(el("td", r.number, "mono c-no"), who, life, el("td", keyDate(r.sentAt) || "—", "mono c-date"), el("td", keyDate(r.activationTime) || "—", "mono c-date"), act);
      body.append(tr);
    }
    table.append(body);
    const stock = model.summary?.unissued || 0;
    const parts = Object.entries(model.summary?.byType || {}).map(([k, v]) => `${k} ${v.unissued || 0}`).join(" · ");
    listBox.replaceChildren(table);
    if (!body.children.length) listBox.append(el("div", "没有匹配的发放记录", "kz-empty"));
    if (stock && tab === "all") listBox.append(el("div", `另有 ${stock} 枚未发库存（${parts}），通过“发放 Key”自动分配`, "kz-stockrow"));
  }

  // ── drawers ──
  function paintDrawer() {
    root.classList.toggle("drawer-open", !!drawer);
    side.replaceChildren();
    if (!drawer) return;
    if (drawer.mode === "issue") paintIssue();
    else paintEdit(model.rows.find((r) => r.id === drawer.id));
  }

  function drawerHead(title, extra) {
    const head = el("div", null, "kz-dh");
    if (extra) head.append(extra);
    head.append(el("b", title));
    const x = button("✕", closeDrawer, "kz-x");
    x.setAttribute("aria-label", "关闭");
    head.append(x);
    return head;
  }

  function field(label, input) {
    const box = el("label", null, "kz-field");
    box.append(el("span", label), input);
    return box;
  }

  function textInput(value, placeholder, onInput) {
    const input = el("input");
    input.value = value || "";
    if (placeholder) input.placeholder = placeholder;
    input.oninput = () => onInput(input.value);
    return input;
  }

  function nextUnissued(type, n) {
    return model.rows.filter((r) => r.type === type && r.status === "unissued" && lifecycleOf(r) !== "activated").slice(0, n);
  }

  function parseLines(text) {
    return text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [recipient, ...rest] = line.split(/[,，\t]/);
        return { recipient: recipient.trim(), contact: rest.join(",").trim() };
      });
  }

  function paintIssue() {
    const st = issueState;
    const byType = model.summary?.byType || {};
    if (!byType[st.type]) st.type = Object.keys(byType)[0] || "Giveaway";
    const typeSeg = segmented(
      Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, `${k} · 余 ${v.unissued || 0}`])),
      st.type,
      (v) => {
        st.type = v;
        paintDrawer();
      },
    );
    const modeSeg = segmented({ one: "单个", batch: "批量粘贴" }, st.batch ? "batch" : "one", (v) => {
      st.batch = v === "batch";
      paintDrawer();
    });
    const body = el("div", null, "kz-dbody");
    const preview = el("div", null, "kz-assign");
    const methods = [...new Set(model.rows.map((r) => r.method).filter(Boolean))];
    const list = el("datalist");
    list.id = "kz-methods";
    for (const m of methods) list.append(new Option(m));
    const method = textInput(st.method, "站内私信 / 邮件 / QQ", (v) => (st.method = v));
    method.setAttribute("list", "kz-methods");
    const shared = [
      field("活动 / 渠道", textInput(st.channel, "例如 TapTap 论坛抽奖 #64924", (v) => (st.channel = v))),
      field("派发方式", method),
    ];
    function paintPreview() {
      const lines = st.batch ? parseLines(st.lines) : [{ recipient: st.recipient, contact: st.contact }];
      const keys = nextUnissued(st.type, Math.max(1, lines.length));
      preview.replaceChildren();
      if (keys.length < lines.length) {
        preview.append(el("div", `${st.type} 库存不足：需要 ${lines.length} 枚，剩余 ${keys.length} 枚`, "kz-warn"));
        return;
      }
      if (!st.batch) {
        const k = keys[0];
        const a = el("div");
        a.append(el("span", "自动分配", "muted"), el("b", k ? k.number : "—", "mono"));
        const b = el("div");
        b.append(el("span", "Key", "muted"), el("span", k ? k.maskedKey : "无可发库存", "mono"));
        preview.append(a, b);
        return;
      }
      if (!lines.length) {
        preview.append(el("div", "每行一位：领取人, 联系方式", "muted"));
        return;
      }
      lines.forEach((line, i) => {
        const row = el("div");
        row.append(el("span", line.recipient + (line.contact ? ` · ${line.contact}` : "")), el("b", keys[i].number, "mono"));
        preview.append(row);
      });
    }
    if (st.batch) {
      const area = el("textarea");
      area.rows = 6;
      area.value = st.lines;
      area.placeholder = "阿涂, QQ 10001\nMoriyama, mori@example.com";
      area.oninput = () => {
        st.lines = area.value;
        paintPreview();
      };
      body.append(field("每行一位：领取人, 联系方式", area), preview, ...shared);
    } else {
      const two = el("div", null, "kz-two");
      two.append(
        field("领取人", textInput(st.recipient, "昵称", (v) => ((st.recipient = v), paintPreview()))),
        field("联系方式", textInput(st.contact, "QQ / 邮箱", (v) => (st.contact = v))),
      );
      body.append(preview, two, ...shared);
    }
    paintPreview();
    async function issue(mode) {
      const lines = st.batch ? parseLines(st.lines) : [{ recipient: st.recipient.trim(), contact: st.contact.trim() }];
      if (!lines.length || lines.some((l) => !l.recipient)) return notify("请填写领取人");
      const fields = {};
      if (st.channel.trim()) fields.channel = st.channel.trim();
      if (st.method.trim()) fields.method = st.method.trim();
      try {
        const result = await api("publishing/keys-issue", { revision: model.revision, type: st.type, mode, recipients: lines, fields });
        const issued = result.issued || [];
        if (mode === "send" && issued.length) {
          await copyText(issued.length === 1 ? issued[0].key : issued.map((x) => `${x.recipient}\t${x.key}`).join("\n"));
          notify(issued.length === 1 ? `${issued[0].id} 已标记已发，Key 已复制` : `已发放 ${issued.length} 枚，已复制“领取人 + Key”列表`);
        } else notify(`已预留 ${issued.length} 枚`);
        issueState = { ...st, recipient: "", contact: "", lines: "" };
        drawer = null;
        setModel(result);
      } catch (error) {
        notify(error?.message || "发放失败");
        if (/变化|刷新/.test(error?.message || "")) load();
      }
    }
    const actions = el("div", null, "kz-actions");
    actions.append(button("复制 Key 并标记已发", () => issue("send"), "primary"), button("仅预留", () => issue("reserve"), "minor"));
    side.append(drawerHead("发放 Key"), typeSeg, modeSeg, body, list, actions);
  }

  function paintEdit(row) {
    if (!row) return;
    const saved = el("div", "", "kz-saved");
    async function save(fields, message = "已保存") {
      try {
        const next = await api("publishing/keys", { revision: model.revision, updates: [{ id: row.id, fields }] });
        model = next;
        onModel?.(next);
        paintStock();
        paintTabs();
        paintList();
        row = model.rows.find((r) => r.id === row.id) || row;
        saved.textContent = `${message} · ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`;
        saved.classList.add("on");
        return true;
      } catch (error) {
        notify((error?.message || "保存失败") + "，已重新加载台账");
        await load();
        return false;
      }
    }
    const typePill = el("span", row.type, "kz-pill life-sent");
    const keyBox = el("div", null, "kz-keybox");
    const keyText = el("span", reveal ? row.steamKey : row.maskedKey, "mono");
    const eye = button(reveal ? "隐藏" : "显示", () => {
      reveal = !reveal;
      paintDrawer();
    }, "kz-copy");
    const copy = button("复制", async () => {
      await copyText(row.steamKey);
      notify("Key 已复制");
    }, "kz-copy");
    keyBox.append(keyText, eye, copy);
    const life = lifecycleOf(row);
    const steps = el("div", null, "kz-steps");
    STEPS.forEach(([id, label], i) => {
      const cur = STEPS.findIndex(([s]) => s === life);
      const b = button(label, async () => {
        if (id === life) return;
        if (id === "activated") return notify("激活状态来自 Steamworks 核查，不能手动设置");
        if (id === "unissued") return revoke();
        const fields = { status: id };
        if (id === "sent" && !row.sentAt) fields.sentAt = today();
        if (await save(fields, "状态已更新")) paintDrawer();
      }, "kz-step" + (i < cur ? " done" : i === cur ? " cur" : ""));
      b.setAttribute("aria-pressed", id === life);
      if (id === "activated") b.disabled = life !== "activated";
      steps.append(b);
    });
    async function revoke() {
      if (!window.confirm(`把 ${row.number} 撤回为未发？\n将清空领取人、主页、联系方式、派发方式和发送日期，Key 回到库存。`)) return;
      if (await save({ status: "unissued", recipient: "", profile: "", contact: "", method: "", sentAt: "" }, "已撤回")) closeDrawer();
    }
    const body = el("div", null, "kz-dbody");
    body.append(field("状态", steps));
    for (const [name, label] of FIELDS) {
      const input = el(name === "notes" ? "textarea" : "input");
      if (name === "notes") input.rows = 3;
      if (name === "sentAt") input.placeholder = "YYYY-MM-DD";
      input.value = row[name] || "";
      input.onchange = () => {
        if (input.value !== (row[name] || "")) save({ [name]: input.value });
      };
      body.append(field(label, input));
    }
    const revokeBtn = button("撤回为未发", revoke, "kz-danger");
    side.append(drawerHead(row.number, typePill), keyBox, body, saved, revokeBtn);
  }

  return {
    toolbar,
    render: load,
    paint,
    dispose() {
      document.removeEventListener("keydown", onKey);
    },
  };
}
