import { icon } from "./icons.js";
export const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
export function button(text, action, cls) {
  const b = el("button", text, cls);
  b.type = "button";
  b.onclick = (event) =>
    Promise.resolve()
      .then(() => action(event))
      .catch((error) => notify(error.message));
  return b;
}
let timer;
export function notify(text) {
  const box = document.querySelector("#toast");
  box.textContent = text;
  box.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (box.hidden = true), 6500);
}
export async function copyText(text) {
  if (
    navigator.clipboard?.writeText &&
    document.featurePolicy?.allowsFeature("clipboard-write") !== false
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Some embedded browsers only support a user-initiated copy event.
    }
  }

  // Supply plain text for this click only, preserving focus and selections.
  let written = false;
  const onCopy = (event) => {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", text);
    written = true;
  };
  document.addEventListener("copy", onCopy, true);
  try {
    if (document.execCommand("copy") && written) return;
  } finally {
    document.removeEventListener("copy", onCopy, true);
  }
  throw new Error("复制未完成，请选中文字后按 Ctrl+C。");
}

export const settings = await fetch("/api/plugins").then((r) => r.json());
export async function api(endpoint, data) {
  const options =
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Task-Token": settings.token,
          },
          body: JSON.stringify(data),
        };
  const res = await fetch("/api/" + endpoint, options);
  const result = await res.json();
  if (!res.ok) throw Error(result.error);
  return result;
}
export const fileURL = (path, download = false) =>
  "/api/file?path=" +
  encodeURIComponent(path) +
  (download ? "&download=1" : "");
export const fullPath = (path) =>
  settings.root +
  (settings.root.includes("\\")
    ? "\\" + path.replaceAll("/", "\\")
    : "/" + path);
export const formatBytes = (bytes) => {
  if (!bytes) return "0 B";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
};
export const escapeHtml = (str) =>
  String(str).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export function closeMenu() {
  document.querySelector(".menu")?.remove();
}
export function menu(x, y, items, trigger) {
  closeMenu();
  const node = el("div", null, "menu");
  node.setAttribute("role", "menu");
  for (const item of items) {
    const b = button(item.label, () => {
      closeMenu();
      trigger?.focus();
      return item.run();
    });
    b.setAttribute(
      "role",
      item.selected === undefined ? "menuitem" : "menuitemradio",
    );
    if (item.selected !== undefined)
      b.setAttribute("aria-checked", item.selected);
    b.title = item.title || "";
    node.append(b);
  }
  (trigger?.closest("dialog[open],[popover]:popover-open") || document.body).append(node);
  node.style.left =
    Math.max(2, Math.min(x, innerWidth - node.offsetWidth - 4)) + "px";
  node.style.top =
    Math.max(2, Math.min(y, innerHeight - node.offsetHeight - 4)) + "px";
  (node.querySelector("[aria-checked=true]") || node.firstChild)?.focus();
  node.onkeydown = (e) => {
    const rows = [...node.children],
      i = rows.indexOf(document.activeElement);
    if (e.key === "Escape") {
      closeMenu();
      trigger?.focus();
    }
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      rows[
        (i + rows.length + (e.key === "ArrowDown" ? 1 : -1)) % rows.length
      ].focus();
    }
  };
}
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest(".menu,.picker")) closeMenu();
});
export function picker(options, current, change, label) {
  const b = button(
    options[current],
    () => {
      const rect = b.getBoundingClientRect();
      menu(
        rect.left,
        rect.bottom + 3,
        Object.entries(options).map(([key, value]) => ({
          label: value,
          selected: key === current,
          run: () => {
            current = key;
            b.textContent = value;
            return change(key);
          },
        })),
        b,
      );
    },
    "picker",
  );
  b.setAttribute("aria-label", label);
  b.setAttribute("aria-haspopup", "menu");
  return b;
}
export function fileMenu(path, x, y, trigger) {
  const items = [
    ["打开原文件", () => api("action", { action: "open", path })],
    ["打开所在位置", () => api("action", { action: "reveal", path })],
    ["复制文件", () => api("action", { action: "copy", path })],
  ];
  if (/\.(png|jpg|jpeg|webp|gif)$/i.test(path))
    items.push([
      "复制图片",
      async () => {
        const img = await createImageBitmap(
          await (await fetch(fileURL(path))).blob(),
        );
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        c.getContext("2d").drawImage(img, 0, 0);
        img.close();
        await navigator.clipboard.write([
          new ClipboardItem({
            "image/png": await new Promise((r) => c.toBlob(r)),
          }),
        ]);
      },
    ]);
  if (/\.(md|txt|json)$/i.test(path))
    items.push([
      "复制内容",
      async () => copyText((await api("document?path=" + encodeURIComponent(path))).text),
    ]);
  items.push(
    [
      "复制文件路径",
      () => copyText(fullPath(path)),
      fullPath(path),
    ],
    [
      "另存为 / 下载",
      () => {
        const a = el("a");
        a.href = fileURL(path, true);
        a.download = "";
        a.click();
      },
    ],
  );
  menu(
    x,
    y,
    items.map(([label, run, title]) => ({ label, run, title })),
    trigger,
  );
}
document.addEventListener("contextmenu", (e) => {
  const t = e.target.closest("[data-path]");
  if (t) {
    e.preventDefault();
    fileMenu(t.dataset.path, e.clientX, e.clientY);
  }
});

export function iconButton(label, key, action) {
  const b = button("", action, "ghost");
  b.title = label;
  b.setAttribute("aria-label", label);
  b.append(icon(key));
  return b;
}
export function segmented(options, current, change) {
  const group = el("div", null, "seg");
  for (const [value, label] of Object.entries(options)) {
    const b = button(label, () => {
      for (const item of group.children) {
        item.classList.toggle("on", item === b);
        item.setAttribute("aria-pressed", item === b);
      }
      return change(value);
    });
    b.classList.toggle("on", value === current);
    b.setAttribute("aria-pressed", value === current);
    group.append(b);
  }
  return group;
}
export function searchBox(input, shortcut) {
  const box = el("label", null, "search");
  box.append(icon("search"), input);
  if (shortcut) box.append(el("kbd", shortcut));
  return box;
}
