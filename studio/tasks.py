#!/usr/bin/env python3
"""Check task records and rebuild only the marked Markdown index (stdlib only)."""

import argparse
import datetime
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import unquote, urlsplit

FIELDS = {"id", "title", "status", "priority", "created", "updated"}
OPEN = {"pending", "doing", "blocked", "review", "verify"}
CLOSED = {"completed", "cancelled", "superseded"}
LABELS = {"pending": "待处理", "doing": "进行中", "blocked": "受阻",
          "review": "待评价", "verify": "待核实", "completed": "已完成",
          "cancelled": "已取消", "superseded": "已替代"}
PRIORITIES = {"high": "高", "normal": "普通", "low": "低"}
SECTIONS = ("目标与范围", "完成条件", "进展与证据", "下一步", "版本同步")
START = "<!-- task-index:start -->"
END = "<!-- task-index:end -->"
LINK = re.compile(r"\[[^\]\n]*\]\((<[^>\n]+>|[^)\n]+)\)")


LOCAL_ARTIFACT_ROOTS = ("Experiments/", "Builds/")


def git_ignored_paths(root, rel_paths):
    if not rel_paths or not (root / ".git").exists():
        return set()
    try:
        proc = subprocess.run(
            ["git", "check-ignore", "-z", "--stdin"],
            input=("\0".join(sorted(rel_paths)) + "\0").encode("utf-8"),
            cwd=root,
            capture_output=True,
            timeout=10,
        )
    except (OSError, subprocess.SubprocessError):
        return set()
    return {
        item.decode("utf-8", errors="replace").replace("\\", "/")
        for item in proc.stdout.split(b"\0")
        if item
    }


def local_links(path, text, root, changes=None, ignored_cache=None):
    errors = []
    pending_local = []
    for match in LINK.finditer(text):
        target = match.group(1).strip().strip("<>")
        if not target or target.startswith("#"):
            continue
        url = urlsplit(target)
        if url.scheme or url.netloc:
            continue
        resolved = (path.parent / unquote(url.path)).resolve()
        if not resolved.is_relative_to(root):
            errors.append(f"{path.name}: 链接超出项目：{target}")
        elif (changes is not None and resolved in changes and changes[resolved] is None) or (
                not resolved.exists() and not (changes and changes.get(resolved) is not None)):
            rel = resolved.relative_to(root).as_posix()
            if rel.startswith(LOCAL_ARTIFACT_ROOTS):
                if ignored_cache is not None:
                    pending_local.append((rel, target))
                elif rel not in git_ignored_paths(root, {rel}):
                    errors.append(f"{path.name}: 本地链接不存在：{target}")
            else:
                errors.append(f"{path.name}: 本地链接不存在：{target}")
    if ignored_cache is not None and pending_local:
        ignored_cache.setdefault("candidates", set()).update(rel for rel, _ in pending_local)
        ignored_cache.setdefault("items", []).extend((path.name, rel, target) for rel, target in pending_local)
    return errors


def read_tasks(root, changes=None):
    records, errors, ids = [], [], set()
    ignored_cache = {}
    task_root = root / "tasks.md"
    for folder in ("todo", "done"):
        if not (task_root / folder).is_dir():
            errors.append(f"缺少目录 tasks.md/{folder}")
        paths = set((task_root / folder).glob("*.md"))
        if changes:
            paths.update(p for p in changes if p.parent == task_root / folder and p.suffix == ".md")
        for path in sorted(paths):
            if changes is not None and path in changes and changes[path] is None:
                continue
            content = changes[path] if changes and path in changes else path.read_text(encoding="utf-8-sig")
            content = content.lstrip("\ufeff").replace("\r\n", "\n")
            match = re.match(r"\A---\r?\n(.*?)\r?\n---\r?\n", content, re.DOTALL)
            if not match:
                errors.append(f"{path.name}: 缺少任务头")
                continue
            data = {}
            for line in match.group(1).splitlines():
                key, sep, value = line.partition(":")
                key, value = key.strip(), value.strip()
                if not sep or key not in FIELDS or key in data or not value:
                    errors.append(f"{path.name}: 非法或重复字段 {key!r}")
                    continue
                if value.startswith('"'):
                    try:
                        value = json.loads(value)
                    except ValueError:
                        errors.append(f"{path.name}: 字符串格式错误 {key}")
                        continue
                if not isinstance(value, str) or not value.strip() or "\n" in value:
                    errors.append(f"{path.name}: {key} 必须是单行文字")
                    continue
                data[key] = value
            if set(data) != FIELDS:
                errors.append(f"{path.name}: 必须包含六个标准字段")
                continue
            task_id = data["id"]
            if not re.fullmatch(r"T-\d{3,}", task_id) or not path.name.startswith(task_id + "-"):
                errors.append(f"{path.name}: 编号与文件名不符")
            if task_id in ids:
                errors.append(f"{path.name}: 重复编号 {task_id}")
            ids.add(task_id)
            if data["status"] not in (OPEN if folder == "todo" else CLOSED):
                errors.append(f"{path.name}: 状态与 {folder} 目录不符")
            if data["priority"] not in PRIORITIES:
                errors.append(f"{path.name}: 非法优先级")
            try:
                if any(not re.fullmatch(r"\d{4}-\d{2}-\d{2}", data[k]) for k in ("created", "updated")):
                    raise ValueError()
                dates = [datetime.date.fromisoformat(data[k]) for k in ("created", "updated")]
                if dates[0] > dates[1]:
                    raise ValueError()
            except ValueError:
                errors.append(f"{path.name}: 日期格式或先后顺序错误")
            body = content[match.end():]
            for heading in SECTIONS:
                if f"## {heading}\n" not in body:
                    errors.append(f"{path.name}: 缺少“{heading}”")
            criteria = re.search(r"## 完成条件\n(.*?)(?=\n## |\Z)", body, re.DOTALL)
            if not criteria or not re.search(r"^- \[[ xX]\] .+", criteria.group(1), re.MULTILINE):
                errors.append(f"{path.name}: 缺少可核对的完成条件")
            elif data["status"] == "completed" and re.search(r"^- \[ \]", criteria.group(1), re.MULTILINE):
                missing = re.findall(r"^- \[ \] (.+)$", criteria.group(1), re.MULTILINE)
                errors.append(f"{path.name}: 已完成任务还有未勾选条件：" + "、".join(missing))
            evidence = re.search(r"## 进展与证据\n(.*?)(?=\n## |\Z)", body, re.DOTALL)
            if data["status"] in CLOSED and (not evidence or not LINK.search(evidence.group(1))):
                errors.append(f"{path.name}: 归档事项缺少来源或证据链接")
            errors.extend(local_links(path, body, root, changes, ignored_cache))
            records.append({**data, "path": path, "folder": folder})
    if ignored_cache.get("items"):
        ignored = git_ignored_paths(root, ignored_cache["candidates"])
        for filename, rel, target in ignored_cache["items"]:
            if rel not in ignored:
                errors.append(f"{filename}: 本地链接不存在：{target}")
    return records, errors


def atomic_write(path, data):
    """Replace a file without truncating the original before the write succeeds."""
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".task-write-", delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def index_text(records):
    sections = []
    rank = {"high": 0, "normal": 1, "low": 2}
    for folder, label in (("todo", "未结束事项"), ("done", "已归档事项")):
        group = [r for r in records if r["folder"] == folder]
        group.sort(key=lambda r: (rank.get(r["priority"], 9) if folder == "todo" else 0, r["id"]))
        sections.extend([f"### {label}（{len(group)} 项）", "",
                         "| 编号与事项 | 状态 | 优先级 | 更新日期 |",
                         "| --- | --- | --- | --- |"])
        for r in group:
            title = r["title"].replace("|", "&#124;").replace("[", "&#91;").replace("]", "&#93;")
            sections.append(f'| [{r["id"]} {title}]({folder}/{r["path"].name}) | '
                            f'{LABELS.get(r["status"], r["status"])} | '
                            f'{PRIORITIES.get(r["priority"], r["priority"])} | {r["updated"]} |')
        sections.append("")
    return "\n".join(sections).rstrip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("check", "index"))
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[4])
    args = parser.parse_args()
    root = args.root.resolve()
    records, errors = read_tasks(root)
    readme = root / "tasks.md/README.md"
    text = readme.read_text(encoding="utf-8-sig") if readme.exists() else ""
    if text.count(START) != 1 or text.count(END) != 1 or text.find(START) > text.find(END):
        errors.append("任务入口缺少唯一、顺序正确的索引标记")
    else:
        before, rest = text.split(START, 1)
        _, after = rest.split(END, 1)
        expected = before + START + "\n\n" + index_text(records) + "\n\n" + END + after
        if args.command == "index" and not errors:
            atomic_write(readme, expected.encode("utf-8"))
            text = expected
        elif args.command == "check" and text != expected:
            errors.append("任务索引已过期，请执行 index")
    for doc in (root / "tasks.md").glob("*.md"):
        errors.extend(local_links(doc, doc.read_text(encoding="utf-8-sig"), root))
    if errors:
        print("\n".join(errors))
        return 1
    print(f"{'索引已更新' if args.command == 'index' else '检查通过'}："
          f"{sum(r['folder'] == 'todo' for r in records)} 项未结束，"
          f"{sum(r['folder'] == 'done' for r in records)} 项已归档。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
