function makeTaskMarkdown({ escapeHtml, fileUrl, fullPath }) {
  function targetInfo(target, source) {
    target = target.trim().replace(/^<|>$/g, "");
    if (/^(https?:|cindy:)/i.test(target)) return { external: target };
    if (/^[a-z][a-z\d+.-]*:/i.test(target) || target.startsWith("//"))
      return null;
    if (target.startsWith("#")) return { anchor: target };
    try {
      const result = new URL(
        target,
        "http://project/" + source.split("/").map(encodeURIComponent).join("/"),
      );
      return {
        path: decodeURIComponent(result.pathname.slice(1)),
        hash: result.hash,
      };
    } catch {
      return null;
    }
  }
  function inline(text, source) {
    const pieces = [];
    const reserve = (markup) => `\u0000${pieces.push(markup) - 1}\u0000`;
    text = text.replace(
      /`([^`\n]+)`|(!?)\[([^\]\n]*)\]\((<[^>\n]+>|[^)\n]+)\)/g,
      (_match, code, image, label, target) => {
        if (code !== undefined)
          return reserve(`<code>${escapeHtml(code)}</code>`);
        const info = targetInfo(target, source);
        if (!info) return reserve(escapeHtml(label));
        if (info.external)
          return reserve(
            `<a href="${escapeHtml(info.external)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)} ↗</a>`,
          );
        if (info.anchor)
          return reserve(
            `<a href="${escapeHtml(info.anchor)}">${escapeHtml(label)}</a>`,
          );
        const attrs = `data-path="${escapeHtml(info.path)}" title="${escapeHtml(fullPath(info.path))}"`;
        if (image)
          return reserve(
            `<img src="${fileUrl(info.path)}" alt="${escapeHtml(label)}" loading="lazy" ${attrs}>`,
          );
        return reserve(
          `<a href="${fileUrl(info.path)}" ${attrs}>${escapeHtml(label)}</a>`,
        );
      },
    );
    text = escapeHtml(text)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/~~([^~]+)~~/g, "<del>$1</del>");
    return text.replace(
      /\u0000(\d+)\u0000/g,
      (_, index) => pieces[Number(index)] || "",
    );
  }
  function markdown(text, source) {
    const lines = text.replace(/\r\n/g, "\n").split("\n");
    let html = "",
      list = null,
      fenced = false,
      code = [],
      paragraph = [],
      table = false;
    const flush = () => {
      if (paragraph.length) {
        html += `<p>${inline(paragraph.join("<LINE>"), source).replaceAll("&lt;LINE&gt;", "<br>")}</p>`;
        paragraph = [];
      }
    };
    const endList = () => {
      if (list) {
        html += `</${list}>`;
        list = null;
      }
    };
    const endTable = () => {
      if (table) {
        html += "</tbody></table>";
        table = false;
      }
    };
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (/^```/.test(line)) {
        flush();
        endList();
        endTable();
        if (fenced) {
          html += `<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`;
          code = [];
        }
        fenced = !fenced;
        continue;
      }
      if (fenced) {
        code.push(line);
        continue;
      }
      if (!line.trim()) {
        flush();
        endList();
        endTable();
        continue;
      }
      if (/^<!--/.test(line)) continue;
      const heading = line.match(/^(#{1,6})\s+(.+)/);
      if (heading) {
        flush();
        endList();
        endTable();
        html += `<h${heading[1].length}>${inline(heading[2], source)}</h${heading[1].length}>`;
        continue;
      }
      if (
        /^\|.*\|\s*$/.test(line) &&
        (table || /^\|[\s:|\-]+\|\s*$/.test(lines[index + 1] || ""))
      ) {
        flush();
        endList();
        const cells = line
          .trim()
          .slice(1, -1)
          .split("|")
          .map((cell) => inline(cell.trim(), source));
        if (!table) {
          html +=
            "<table><thead><tr>" +
            cells.map((cell) => `<th>${cell}</th>`).join("") +
            "</tr></thead><tbody>";
          table = true;
          index++;
        } else
          html +=
            "<tr>" + cells.map((cell) => `<td>${cell}</td>`).join("") + "</tr>";
        continue;
      }
      endTable();
      const item = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)/);
      if (item) {
        flush();
        const type = /^\s*\d/.test(line) ? "ol" : "ul";
        if (list !== type) {
          endList();
          html += `<${type}>`;
          list = type;
        }
        const check = item[1].match(/^\[([ xX])\]\s+(.*)/);
        html += check
          ? `<li class="check-item"><span class="check-box ${check[1] !== " " ? "checked" : ""}" aria-label="${check[1] !== " " ? "已完成" : "未完成"}">${check[1] !== " " ? "✓" : ""}</span><span>${inline(check[2], source)}</span></li>`
          : `<li>${inline(item[1], source)}</li>`;
        continue;
      }
      endList();
      if (/^>\s?/.test(line)) {
        flush();
        html += `<blockquote>${inline(line.replace(/^>\s?/, ""), source)}</blockquote>`;
        continue;
      }
      if (/^---+$/.test(line)) {
        flush();
        html += "<hr>";
        continue;
      }
      paragraph.push(line);
    }
    flush();
    endList();
    endTable();
    if (code.length)
      html += `<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`;
    return html;
  }
  return markdown;
}

globalThis.makeTaskMarkdown = makeTaskMarkdown;
