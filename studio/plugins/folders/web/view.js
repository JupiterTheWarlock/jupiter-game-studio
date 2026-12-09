import "/plugins/task/markdown.js";
import {
  api,
  button,
  el,
  escapeHtml,
  fileURL,
  fullPath,
  notify,
  picker,
  searchBox,
  settings,
} from "/ui.js";

const markdown = makeTaskMarkdown({ escapeHtml, fileUrl: fileURL, fullPath });

const css = el("link");
css.rel = "stylesheet";
css.href = "/plugins/folders/folders.css";
document.head.append(css);

function formatSize(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

export async function mount({ toolbar, workspace }) {
  const roots =
    Array.isArray(settings.inspectFolders) && settings.inspectFolders.length > 0
      ? settings.inspectFolders
      : [""];
  const rootOptions = {};
  for (const r of roots) rootOptions[r] = r || "项目根目录";
  if (!Object.prototype.hasOwnProperty.call(rootOptions, "")) {
    rootOptions[""] = "项目根目录";
  }

  let currentRoot = roots[0];
  let currentDir = currentRoot;
  let items = [];
  let searchItems = null;
  let selectedPath = null;
  let searchTimer = null;

  const searchInput = el("input");
  searchInput.type = "search";
  searchInput.placeholder = "按文件名过滤";
  searchInput.setAttribute("aria-label", "按文件名过滤");

  toolbar.append(
    picker(
      rootOptions,
      currentRoot,
      async (nextRoot) => {
        currentRoot = nextRoot;
        currentDir = nextRoot;
        searchInput.value = "";
        searchItems = null;
        await loadDir(currentDir);
      },
      "检视目录",
    ),
    el("div", null, "grow"),
    searchBox(searchInput, "/"),
  );

  const shell = el("div", null, "folders-shell");
  const tree = el("div", null, "folders-tree");
  const preview = el("div", null, "folders-preview");
  preview.append(el("div", "选择左侧文件以检视内容", "folders-empty"));
  shell.append(tree, preview);
  workspace.append(shell);

  function renderTree() {
    tree.replaceChildren();
    const list = searchItems ?? items;
    if (!searchItems && currentDir && currentDir !== currentRoot) {
      const up = button(
        "↩ 上一级",
        () => {
          const parts = currentDir.split("/").filter(Boolean);
          parts.pop();
          return loadDir(parts.join("/"));
        },
        "folders-row",
      );
      tree.append(up);
    }
    if (!list.length) {
      tree.append(el("div", "目录为空", "folders-empty"));
      return;
    }
    for (const item of list) {
      const row = button(
        "",
        () => (item.type === "dir" ? loadDir(item.path) : openFile(item.path)),
        "folders-row" + (selectedPath === item.path ? " on" : ""),
      );
      if (item.type === "file") row.dataset.path = item.path;
      const prefix = item.type === "dir" ? "▸ " : "";
      row.append(
        el("span", prefix + (searchItems ? item.path : item.name), "folders-row-name"),
      );
      if (item.type === "file") {
        row.append(el("span", formatSize(item.size), "folders-row-size mono"));
      }
      tree.append(row);
    }
  }

  async function loadDir(dir) {
    const res = await api("folders/list?dir=" + encodeURIComponent(dir || ""));
    currentDir = res.dir || "";
    items = res.items || [];
    renderTree();
  }

  async function openFile(relPath) {
    selectedPath = relPath;
    renderTree();
    preview.replaceChildren(el("div", "读取中…", "folders-empty"));
    try {
      const fp = await api("folders/preview?path=" + encodeURIComponent(relPath));
      const head = el("div", null, "folders-preview-head");
      const pathEl = el("span", fp.path, "folders-preview-path mono");
      pathEl.title = fullPath(fp.path);
      head.append(
        pathEl,
        button("打开所在位置", () => api("action", { action: "reveal", path: fp.path }), "btn"),
        button("打开原件", () => api("action", { action: "open", path: fp.path }), "btn"),
      );
      const body = el("div", null, "folders-preview-body");
      if (fp.kind === "markdown") {
        const md = el("div", null, "folders-md");
        md.innerHTML = markdown(fp.content || "", fp.path);
        md.addEventListener("click", (e) => {
          const link = e.target.closest("a[data-path]");
          if (link) {
            e.preventDefault();
            openFile(link.dataset.path).catch((err) => notify(err.message));
          }
        });
        body.append(md);
      } else if (fp.kind === "json") {
        const pre = el("pre", null, "folders-code");
        try {
          pre.textContent = JSON.stringify(JSON.parse(fp.content || ""), null, 2);
        } catch {
          pre.textContent = fp.content || "";
        }
        body.append(pre);
      } else if (fp.kind === "text") {
        body.append(el("pre", fp.content || "", "folders-code"));
      } else if (fp.kind === "image") {
        const img = document.createElement("img");
        img.className = "folders-media";
        img.src = fileURL(fp.path);
        img.alt = fp.name;
        img.dataset.path = fp.path;
        body.append(img);
      } else if (fp.kind === "video") {
        const v = document.createElement("video");
        v.className = "folders-media";
        v.controls = true;
        v.src = fileURL(fp.path);
        body.append(v);
      } else if (fp.kind === "audio") {
        const a = document.createElement("audio");
        a.controls = true;
        a.style.width = "100%";
        a.src = fileURL(fp.path);
        body.append(a);
      } else {
        body.append(el("div", `${fp.name} (${formatSize(fp.size)})`, "folders-empty"));
      }
      preview.replaceChildren(head, body);
    } catch (err) {
      preview.replaceChildren(el("div", err.message, "folders-empty"));
    }
  }

  searchInput.oninput = () => {
    clearTimeout(searchTimer);
    const q = searchInput.value.trim();
    if (!q) {
      searchItems = null;
      renderTree();
      return;
    }
    searchTimer = setTimeout(async () => {
      try {
        const res = await api(
          "folders/search?folder=" +
            encodeURIComponent(currentRoot) +
            "&q=" +
            encodeURIComponent(q),
        );
        searchItems = res.items || [];
        renderTree();
      } catch (err) {
        notify(err.message);
      }
    }, 180);
  };

  const onKey = (e) => {
    if (e.key === "/" && !e.target.closest("input,textarea,[contenteditable=true]")) {
      e.preventDefault();
      searchInput.focus();
    }
  };
  document.addEventListener("keydown", onKey);

  await loadDir(currentDir);
  return () => {
    clearTimeout(searchTimer);
    document.removeEventListener("keydown", onKey);
  };
}
