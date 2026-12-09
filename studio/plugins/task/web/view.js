import "./markdown.js";
import {
  el,
  iconButton,
  segmented,
  searchBox,
  button,
  picker,
  notify,
  api,
  fileURL,
  fullPath,
  escapeHtml,
} from "/ui.js";
const markdown = makeTaskMarkdown({ escapeHtml, fileUrl: fileURL, fullPath });
const statuses = ["doing", "pending", "review", "verify", "blocked", "done"];
const section = /^## 完成条件\n([\s\S]*?)(?=^## |(?![\s\S]))/m;
const boxes = /^- \[([ xX])\] (.+)$/gm;
const template =
  "## 目标与范围\n\n\n## 完成条件\n\n- [ ] \n\n## 进展与证据\n\n\n## 下一步\n\n\n## 版本同步\n\n尚未提交。";
const css = el("link");
css.rel = "stylesheet";
css.href = "/plugins/task/task.css";
document.head.append(css);
export async function mount({ toolbar, workspace }) {
  let model,
    priority = "",
    expanded = false,
    mode = "board",
    selected = null,
    editing = false,
    dirty = false,
    timer,
    disposed = false;
  const search = el("input");
  search.type = "search";
  search.placeholder = "搜索任务";
  search.setAttribute("aria-label", "搜索任务");
  const board = el("div", null, "board");
  workspace.append(board);
  const drawer = el("aside", null, "drawer");
  drawer.hidden = true;
  const scrim = el("div", null, "scrim");
  workspace.append(scrim, drawer);
  scrim.onclick = () => close();
  const allowClose = () => !dirty || confirm("放弃未保存的任务修改？");
  const close = () => {
    if (!allowClose()) return;
    dirty = false;
    editing = false;
    selected = null;
    drawer.hidden = true;
    drawer.classList.remove("on");
    scrim.classList.remove("on");
    board.querySelector(".sel")?.classList.remove("sel");
    drawer.replaceChildren();
  };
  const key = (e) => {
    if (
      e.key === "/" &&
      drawer.hidden &&
      !e.target.closest("input,textarea,[contenteditable=true]")
    ) {
      e.preventDefault();
      search.focus();
    }
    if (e.key === "Escape" && !document.querySelector(".menu")) {
      if (e.target === search) {
        search.value = "";
        search.blur();
        paint();
      } else close();
    }
  };
  document.addEventListener("keydown", key);
  function paint() {
    const term = search.value.toLocaleLowerCase().trim();
    board.replaceChildren();
    board.classList.toggle("done-open", expanded || !!term);
    board.classList.toggle("list-mode", mode === "list");
    if (mode === "list") {
      const header = el("div", null, "task-line list-header");
      for (const key of ["编号", "标题", "状态", "优先级", "进度"])
        header.append(el("span", key));
      board.append(header);
    }
    for (const status of statuses) {
      const archived = status === "done";
      const rows = model.tasks
        .filter(
          (t) =>
            (archived ? t.folder === "done" : t.status === status) &&
            (!priority || priority === t.priority) &&
            (!term ||
              (t.id + " " + t.title + " " + t.body)
                .toLocaleLowerCase()
                .includes(term)),
        )
        .sort((a, b) => Number(b.id.slice(2)) - Number(a.id.slice(2)));
      const col = el("section", null, "col column");
      col.dataset.status = status;
      const header = el("header");
      header.className = "col-h";
      header.append(
        el("i", null, "ring " + status),
        el("strong", archived ? "已归档" : model.statuses[status]),
        el("small", String(rows.length)),
      );
      if (archived) {
        header.tabIndex = 0;
        header.setAttribute("role", "button");
        header.setAttribute("aria-expanded", !!term || expanded);
        header.onclick = () => {
          expanded = !expanded;
          paint();
        };
        header.onkeydown = (e) => {
          if (["Enter", " "].includes(e.key)) header.click();
        };
      }
      col.append(header);
      const list = el("div", null, "cards");
      col.append(list);
      if (mode === "board" && !rows.length && !archived)
        list.append(el("div", "拖到这里", "empty"));
      if (!archived || expanded || term || mode === "list")
        for (const t of rows) {
          const card = button(
            "",
            () => {
              if (allowClose()) detail(t);
            },
            "card",
          );
          card.draggable = mode === "board";
          card.classList.toggle("sel", selected === t.id);
          card.dataset.id = t.id;
          card.title = t.title;
          const top = el("div", null, "card-top");
          const rank = el(
            "span",
            null,
            "prio p" + { high: 3, normal: 2, low: 1 }[t.priority],
          );
          rank.title = model.priorities[t.priority];
          rank.setAttribute("aria-label", rank.title);
          rank.append(el("i"), el("i"), el("i"));
          top.append(el("code", t.id), rank);
          const checks = [
            ...(t.body.match(section)?.[1] || "").matchAll(boxes),
          ];
          const count = checks.filter((m) => m[1] !== " ").length;
          const foot = el("div", null, "card-foot"),
            progress = el("progress");
          progress.max = checks.length || 1;
          progress.value = count;
          foot.append(progress, el("small", count + "/" + checks.length));
          card.classList.toggle(
            "done-all",
            checks.length > 0 && count === checks.length,
          );
          if (mode === "list") {
            card.className = "task-line";
            card.append(
              el("code", t.id),
              el("strong", t.title),
              el("span", model.statuses[t.status]),
              rank,
              foot,
            );
            board.append(card);
            continue;
          }
          card.append(top, el("h3", t.title), foot);
          card.ondragstart = (e) => {
            e.dataTransfer.setData("text/plain", t.id);
            e.dataTransfer.effectAllowed = "move";
          };
          list.append(card);
        }
      col.ondragover = (e) => {
        e.preventDefault();
        col.classList.add("over");
      };
      col.ondragleave = () => col.classList.remove("over");
      col.ondrop = async (e) => {
        e.preventDefault();
        col.classList.remove("over");
        const t = model.tasks.find(
          (i) => i.id === e.dataTransfer.getData("text/plain"),
        );
        if (!t || t.status === status || (archived && t.folder === "done"))
          return;
        try {
          await save({ ...t, status: archived ? "completed" : status });
        } catch (err) {
          notify(err.message);
        }
      };
      if (mode === "board") board.append(col);
    }
  }
  async function refresh() {
    model = await api("task/list");
    if (disposed) return;
    paint();
    document.dispatchEvent(new Event("task-changed"));
    if (model.errors.length) notify(model.errors.join("\n"));
  }
  async function save(values, fromEditor = false) {
    const result = await api("task/save", values);
    await refresh();
    if (fromEditor || (!editing && selected === values.id)) {
      dirty = false;
      detail(model.tasks.find((t) => t.id === result.id));
    }
  }
  function scaffold(t, edit) {
    selected = t?.id || null;
    editing = edit;
    dirty = false;
    drawer.hidden = false;
    drawer.classList.add("on");
    scrim.classList.add("on");
    board.querySelector(".sel")?.classList.remove("sel");
    if (t)
      board.querySelector('[data-id="' + t.id + '"]')?.classList.add("sel");
    drawer.replaceChildren();
    const head = el("header", null, "dr-h");
    head.append(el("code", t?.id || "新建任务"));
    const actions = el("div", null, "push");
    head.append(actions, iconButton("关闭", "close", close));
    const article = el("article", null, "dr-b");
    drawer.append(head, article);
    return { actions, article };
  }
  function detail(t) {
    const { actions, article } = scaffold(t, false);
    const file = iconButton("打开文件", "open", () =>
      api("action", { action: "open", path: t.path }),
    );
    file.dataset.path = t.path;
    actions.append(
      iconButton("复制上下文", "copy", () =>
        navigator.clipboard.writeText(t.id + " " + t.title + "\n" + t.path),
      ),
      iconButton("编辑源码", "edit", () => edit(t)),
      file,
    );
    article.innerHTML = markdown(t.body, t.path);
    const meta = el("dl", null, "meta");
    const criteria = [...(t.body.match(section)?.[1] || "").matchAll(boxes)];
    for (const [label, value] of [
      ["状态", model.statuses[t.status]],
      ["优先级", model.priorities[t.priority]],
      [
        "进度",
        criteria.filter((x) => x[1] !== " ").length + "/" + criteria.length,
      ],
      ["更新日期", t.updated],
    ])
      meta.append(el("dt", label), el("dd", value));
    article.querySelector("h1")?.remove();
    article.prepend(el("h1", t.title), meta);
    const h = [...article.querySelectorAll("h2")].find(
      (n) => n.textContent === "完成条件",
    );
    const checks = h?.nextElementSibling?.querySelectorAll(".check-box") || [];
    checks.forEach((node, index) => {
      const cb = el("input");
      cb.type = "checkbox";
      cb.checked = node.classList.contains("checked");
      cb.setAttribute("aria-label", node.parentNode.textContent);
      node.replaceWith(cb);
      cb.onchange = async () => {
        cb.disabled = true;
        let i = 0;
        const body = t.body.replace(
          section,
          (all, part) =>
            "## 完成条件\n" +
            part.replace(boxes, (line, mark, label) =>
              i++ === index
                ? "- [" + (cb.checked ? "x" : " ") + "] " + label
                : line,
            ),
        );
        try {
          await save({ ...t, body });
        } catch (e) {
          cb.checked = !cb.checked;
          cb.disabled = false;
          notify(e.message);
        }
      };
    });
    for (const a of article.querySelectorAll("a[data-path]")) {
      const p = a.dataset.path;
      const type = /\.(mp4|webm)$/i.test(p)
        ? "video"
        : /\.(mp3|wav|ogg)$/i.test(p)
          ? "audio"
          : /\.(png|jpe?g|gif|webp)$/i.test(p)
            ? "img"
            : null;
      if (type) {
        const m = el(type);
        m.dataset.path = p;
        m.src = fileURL(p);
        m.controls = true;
        m.preload = "none";
        if (type === "img") m.loading = "lazy";
        a.after(el("br"), m);
      }
      a.onclick = (e) => {
        e.preventDefault();
        api("action", { action: "open", path: p }).catch((err) =>
          notify(err.message),
        );
      };
    }
  }
  function edit(t) {
    const { actions, article } = scaffold(t, true);
    const title = el("input");
    title.type = "text";
    title.placeholder = "任务标题";
    title.value = t?.title || "";
    let status = t?.status || "pending",
      rank = t?.priority || "normal";
    const options = el("div", null, "form-options");
    const body = el("textarea");
    body.value = t?.body || template;
    body.setAttribute("aria-label", "Markdown 正文");
    const reason = el("input"),
      replacement = el("input");
    reason.placeholder = "取消或替代的决定依据";
    replacement.placeholder = "替代任务编号";
    function fields() {
      reason.hidden =
        !["cancelled", "superseded"].includes(status) || status === t?.status;
      replacement.hidden = reason.hidden || status !== "superseded";
    }
    options.append(
      picker(
        model.statuses,
        status,
        (s) => {
          status = s;
          dirty = true;
          fields();
        },
        "任务状态",
      ),
      picker(
        model.priorities,
        rank,
        (s) => {
          rank = s;
          dirty = true;
        },
        "任务优先级",
      ),
    );
    fields();
    article.append(title, options, reason, replacement, body);
    article.oninput = () => (dirty = true);
    if (t)
      actions.append(
        iconButton("载入最新", "open", async () => {
          if (allowClose()) {
            await refresh();
            edit(model.tasks.find((r) => r.id === t.id));
          }
        }),
      );
    const submit = button(
      "保存",
      async () => {
        if (submit.disabled) return;
        submit.disabled = true;
        try {
          await save(
            {
              ...t,
              title: title.value,
              priority: rank,
              status,
              body: body.value,
              reason: reason.value,
              replacement: replacement.value,
            },
            true,
          );
        } finally {
          submit.disabled = false;
        }
      },
      "primary",
    );
    submit.title = "保存";
    submit.setAttribute("aria-label", "保存");
    submit.textContent = "✓";
    actions.append(submit);
    title.focus();
  }
  await refresh();
  if (disposed) return;
  search.oninput = paint;
  toolbar.append(
    segmented({ board: "看板", list: "列表" }, mode, (v) => {
      mode = v;
      paint();
    }),
    el("div", null, "grow"),
    searchBox(search, "/"),
    picker(
      { "": "全部优先级", ...model.priorities },
      "",
      (v) => {
        priority = v;
        paint();
      },
      "筛选优先级",
    ),
    button(
      "＋ 新建",
      () => {
        if (allowClose()) edit(null);
      },
      "primary",
    ),
  );
  async function poll() {
    try {
      const state = await api("task/stamp");
      if (disposed) return;
      if (state.stamp !== model.stamp) {
        await refresh();
        const current = model.tasks.find((t) => t.id === selected);
        if (current && !editing) detail(current);
      }
    } catch (e) {
      if (!disposed) notify(e.message);
    } finally {
      if (!disposed) timer = setTimeout(poll, 4000);
    }
  }
  timer = setTimeout(poll, 4000);
  return () => {
    if (!allowClose()) return false;
    disposed = true;
    clearTimeout(timer);
    document.removeEventListener("keydown", key);
  };
}
