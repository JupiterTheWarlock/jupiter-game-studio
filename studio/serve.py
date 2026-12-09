#!/usr/bin/env python3
"""Local companion for tasks.md. Python standard library; no database."""

import argparse
import datetime as dt
import errno
import hashlib
import json
import mimetypes
import os
import re
import secrets
import socket
import subprocess
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit, urlunsplit
from urllib.request import ProxyHandler, build_opener

import tasks

WEB = Path(__file__).resolve().parents[1] / "assets" / "board"
SKIP = {".git", "node_modules", "Library", "Temp", "Logs", "Build", "Builds", "Obj",
        "obj", "artifacts", "Experiments", ".browser-test", ".utmp", ".claude", "__pycache__"}
OPEN_TYPES = {".md", ".txt", ".json", ".pdf", ".html", ".htm", ".png", ".jpg", ".jpeg", ".webp", ".gif",
              ".svg", ".wav", ".mp3", ".ogg", ".mp4", ".webm"}
TEXT_TYPES = {".md", ".txt", ".json", ".py", ".cs", ".js", ".cjs", ".css", ".html",
              ".yaml", ".yml", ".shader", ".xml", ".csv", ".log"}


class Problem(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_bytes(path):
    return path.read_bytes() if path.exists() else None


def decode(data):
    return data.decode("utf-8-sig").replace("\r\n", "\n")


def encode(text, previous=None):
    # Preserve BOM and newline convention for existing documents.
    if previous and b"\r\n" in previous:
        text = text.replace("\r\n", "\n").replace("\n", "\r\n")
    return (b"\xef\xbb\xbf" if previous and previous.startswith(b"\xef\xbb\xbf") else b"") + text.encode("utf-8")


def task_paths(root):
    return set((root / "tasks.md/todo").glob("*.md")) | set((root / "tasks.md/done").glob("*.md"))


def rewrite_links(text, source, destination, moved_from=None, moved_to=None):
    def replace(match):
        target = match.group(1).strip().strip("<>")
        url = urlsplit(target)
        if not target or target.startswith("#") or url.scheme or url.netloc:
            return match.group(0)
        resolved = (source.parent / unquote(url.path)).resolve()
        if moved_from and resolved == moved_from:
            resolved = moved_to
        elif source.parent == destination.parent:
            return match.group(0)
        new_path = Path(os.path.relpath(resolved, destination.parent)).as_posix()
        if "%" in url.path:
            new_path = quote(new_path, safe="/.-_")
        new_target = urlunsplit(("", "", new_path, url.query, url.fragment))
        if match.group(1).startswith("<"):
            new_target = "<" + new_target + ">"
        return match.group(0).replace(match.group(1), new_target, 1)
    return tasks.LINK.sub(replace, text)


class ProjectFiles:
    """Shared loopback file access and native file actions for repository tools."""

    def __init__(self, root):
        self.root = root.resolve()
        self.token = secrets.token_urlsafe(24)
        self.origin = ""

    def file(self, relative):
        if not isinstance(relative, str) or not relative or Path(relative).is_absolute():
            raise Problem("请使用项目内的相对文件路径。")
        path = (self.root / relative).resolve()
        if not path.is_relative_to(self.root) or any(part in {".git", "node_modules"} for part in path.relative_to(self.root).parts):
            raise Problem("只能访问当前项目内的文件。", 403)
        if path.name.startswith(".env") or path.suffix.lower() in {".pem", ".key"}:
            raise Problem("此文件不通过任务看板打开。", 403)
        if not path.is_file():
            raise Problem("文件不存在；可能已被移动，请刷新任务。", 404)
        return path

    def action(self, action, relative):
        path = self.file(relative)
        if action == "open" and path.suffix.lower() not in OPEN_TYPES:
            raise Problem("此类型请使用“打开所在位置”，避免意外运行代码。")
        if action not in {"open", "reveal", "copy"}:
            raise Problem("不支持此操作。")
        if os.name == "nt":
            if action == "open":
                os.startfile(str(path))
            elif action == "reveal":
                subprocess.Popen(["explorer.exe", "/select," + str(path)], creationflags=subprocess.CREATE_NO_WINDOW)
            else:
                script = "Add-Type -AssemblyName System.Windows.Forms; $items = New-Object System.Collections.Specialized.StringCollection; [void]$items.Add($env:TASK_BOARD_FILE); [System.Windows.Forms.Clipboard]::SetFileDropList($items)"
                subprocess.run(["powershell.exe", "-NoProfile", "-STA", "-Command", script], check=True,
                               env={**os.environ, "TASK_BOARD_FILE": str(path)}, capture_output=True,
                               creationflags=subprocess.CREATE_NO_WINDOW, timeout=10)
        else:
            if action == "copy":
                raise Problem("当前系统不支持复制文件，请使用下载或复制路径。")
            subprocess.Popen(["open" if os.sys.platform == "darwin" else "xdg-open", str(path.parent if action == "reveal" else path)])
        return {"ok": True}


class Board(ProjectFiles):
    def __init__(self, root):
        super().__init__(root)
        if not (self.root / "tasks.md/README.md").is_file():
            raise Problem("找不到 tasks.md/README.md，请指定已有任务目录的项目。")
        self.lock = threading.RLock()

    def checked_paths(self):
        paths = task_paths(self.root)
        for path in paths | {self.root / "tasks.md/README.md"}:
            if not path.resolve().is_relative_to(self.root) or path.is_symlink():
                raise Problem("任务文件必须位于当前项目内，不能通过链接指向其他位置。", 403)
        return paths

    def listing(self):
        with self.lock:
            self.checked_paths()
            records, errors = tasks.read_tasks(self.root)
            output = []
            for record in records:
                path = record["path"]
                raw = path.read_bytes()
                text = decode(raw)
                body = re.sub(r"\A---\n.*?\n---\n", "", text, count=1, flags=re.DOTALL).lstrip("\n")
                output.append({**record, "path": path.relative_to(self.root).as_posix(),
                               "fullPath": str(path), "body": body, "version": digest(raw)})
            return {"service": "tasks-md-board", "project": self.root.name, "root": str(self.root), "tasks": output,
                    "errors": errors, "statuses": tasks.LABELS, "priorities": tasks.PRIORITIES}

    def markdown_paths(self):
        for directory, folders, files in os.walk(self.root, followlinks=False):
            folders[:] = [f for f in folders if f not in SKIP and not (Path(directory) / f).is_symlink()
                          and (Path(directory) / f).resolve().is_relative_to(self.root)
                          and not ((Path(directory) / f / ".git").exists())]
            for name in files:
                path = Path(directory) / name
                if path.suffix.lower() == ".md" and not path.is_symlink():
                    yield path

    def save(self, data):
        with self.lock:
            snapshot = {p: p.read_bytes() for p in self.checked_paths()}
            original_set = set(snapshot)
            readme = self.root / "tasks.md/README.md"
            snapshot[readme] = readme.read_bytes()
            records, _ = tasks.read_tasks(self.root)
            by_id = {r["id"]: r for r in records}
            task_id = data.get("id")
            old = by_id.get(task_id) if task_id else None
            if task_id and not old:
                raise Problem("此任务已移动、删除或格式发生变化，请刷新后重试。", 409)
            if old and data.get("version") != digest(snapshot[old["path"]]):
                raise Problem("任务已被其他会话修改。你的草稿仍保留，请载入最新内容后合并。", 409)
            title, status, priority, body = (data.get(k, "") for k in ("title", "status", "priority", "body"))
            if not all(isinstance(v, str) for v in (title, status, priority, body)):
                raise Problem("任务字段必须是文字。")
            title = title.strip()
            if not title or len(title) > 200 or "\n" in title or "\r" in title:
                raise Problem("请填写不超过 200 字的单行标题。")
            if status not in tasks.LABELS or priority not in tasks.PRIORITIES:
                raise Problem("请选择有效的状态和优先级。")
            if len(body) > 200000:
                raise Problem("任务正文过长，请把详细材料放在单独文件中。")
            if not old:
                numbers = [int(m.group(1)) for p in original_set if (m := re.match(r"T-(\d+)-", p.name))]
                task_id = f"T-{max(numbers, default=0) + 1:03d}"
            folder = "todo" if status in tasks.OPEN else "done"
            path = self.root / "tasks.md" / folder / (old["path"].name if old else task_id + "-task.md")
            if path not in snapshot:
                snapshot[path] = read_bytes(path)
            if (not old or path != old["path"]) and snapshot[path] is not None:
                raise Problem("目标文件已经存在，请刷新后重试。", 409)
            today = dt.date.today().isoformat()
            body = body.replace("\r\n", "\n").strip() + "\n"
            heading = f"# {task_id} {title}"
            if re.match(r"\A# [^\n]+", body):
                body = re.sub(r"\A# [^\n]+", lambda _: heading, body, count=1)
            else:
                body = heading + "\n\n" + body
            if status in {"cancelled", "superseded"} and (not old or old["status"] != status):
                reason = data.get("reason", "").strip()
                if not reason:
                    raise Problem("取消或替代任务时，请填写决定依据。")
                detail = f"- {today}：{tasks.LABELS[status]}。依据：{reason}"
                if status == "superseded":
                    replacement = by_id.get(data.get("replacement"))
                    if not replacement or replacement["id"] == task_id:
                        raise Problem("请填写实际替代此任务的另一任务编号。")
                    relative = Path(os.path.relpath(replacement["path"], path.parent)).as_posix()
                    detail += f"；替代任务：[{replacement['id']}]({relative})。"
                body = body.replace("## 进展与证据\n", "## 进展与证据\n\n" + detail + "\n", 1)
            header = {"id": task_id, "title": title, "status": status, "priority": priority,
                      "created": old["created"] if old else today, "updated": today}
            text = "---\n" + "\n".join(f"{k}: {json.dumps(v, ensure_ascii=False)}" for k, v in header.items()) + "\n---\n\n" + body
            changes = {path: text}
            moved = old and old["path"] != path
            if moved:
                changes[old["path"]] = None
                changes[path] = rewrite_links(text, old["path"], path, old["path"], path)
                # Read all candidate references before planning the transaction.
                for document in self.markdown_paths():
                    if document in {old["path"], path}:
                        continue
                    raw = document.read_bytes()
                    if old["path"].name.encode("utf-8") not in raw and quote(old["path"].name).encode() not in raw:
                        continue
                    snapshot[document] = raw
                    updated = rewrite_links(decode(raw), document, document, old["path"], path)
                    if updated != decode(raw):
                        changes[document] = updated
            new_records, errors = tasks.read_tasks(self.root, changes)
            readme_text = changes.get(readme, decode(snapshot[readme]))
            if readme_text.count(tasks.START) != 1 or readme_text.count(tasks.END) != 1 or readme_text.find(tasks.START) > readme_text.find(tasks.END):
                errors.append("任务入口的索引标记异常，请先修复 tasks.md/README.md。")
            else:
                before, rest = readme_text.split(tasks.START, 1)
                _, after = rest.split(tasks.END, 1)
                changes[readme] = before + tasks.START + "\n\n" + tasks.index_text(new_records) + "\n\n" + tasks.END + after
            for document in (self.root / "tasks.md").glob("*.md"):
                snapshot.setdefault(document, document.read_bytes())
                errors.extend(tasks.local_links(document, changes.get(document, decode(snapshot[document])), self.root, changes))
            if errors:
                raise Problem("保存前检查未通过：\n" + "\n".join(errors[:25]), 422)
            if original_set != task_paths(self.root) or any(read_bytes(p) != value for p, value in snapshot.items()):
                raise Problem("保存期间项目任务或关联文档发生变化，请重试；草稿仍保留。", 409)
            encoded = {}
            for destination, value in changes.items():
                prior = snapshot.get(destination)
                if moved and destination == path:
                    prior = snapshot[old["path"]]
                encoded[destination] = encode(value, prior) if value is not None else None
            encoded = {p: v for p, v in encoded.items() if v != snapshot.get(p)}
            backup = self.root / "Experiments" / ("tasks-backups-" + today) / (dt.datetime.now().strftime("%H%M%S-%f") + "-" + task_id)
            backup.mkdir(parents=True)
            manifest = {"task": task_id, "files": [], "state": "prepared"}
            for destination in encoded:
                relative = destination.relative_to(self.root).as_posix()
                original = snapshot.get(destination)
                manifest["files"].append({"path": relative, "existed": original is not None})
                if original is not None:
                    copy = backup / "before" / relative
                    copy.parent.mkdir(parents=True, exist_ok=True)
                    copy.write_bytes(original)
            manifest_path = backup / "transaction.json"
            manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
            applied = []
            try:
                # New destination first, old source last; each file replacement is atomic.
                for destination, value in sorted(encoded.items(), key=lambda item: item[1] is None):
                    if read_bytes(destination) != snapshot.get(destination):
                        raise Problem("关联文件刚被其他会话修改，本次保存已中止。", 409)
                    if value is None:
                        destination.unlink()
                    else:
                        tasks.atomic_write(destination, value)
                    applied.append(destination)
            except Exception as error:
                conflicts = []
                for destination in reversed(applied):
                    if read_bytes(destination) != encoded[destination]:
                        conflicts.append(str(destination))
                        continue
                    original = snapshot.get(destination)
                    try:
                        if original is None:
                            destination.unlink(missing_ok=True)
                        else:
                            tasks.atomic_write(destination, original)
                    except OSError:
                        conflicts.append(str(destination))
                manifest.update(state="needs-recovery" if conflicts else "rolled-back", conflicts=conflicts)
                manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
                raise Problem(f"保存未完成：{error}\n恢复副本：{backup}" + ("\n存在同时编辑的文件，请根据恢复副本手动合并。" if conflicts else "\n本次已写入的文件已恢复。"), getattr(error, "status", 500)) from error
            manifest["state"] = "committed"
            manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
            return {"id": task_id, "path": path.relative_to(self.root).as_posix(),
                    "changed": [p.relative_to(self.root).as_posix() for p in encoded],
                    "backup": str(backup)}

class Handler(BaseHTTPRequestHandler):
    server_version = "TaskBoard/1"

    def log_message(self, *_args):
        pass

    def reply(self, code, data, content_type="application/json; charset=utf-8", extra=None):
        if isinstance(data, (dict, list)):
            data = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def handle_request(self):
        try:
            board = self.server.board
            if self.headers.get("Host") != board.origin.removeprefix("http://") or self.headers.get("Origin", board.origin) != board.origin:
                raise Problem("请从本机任务看板访问。", 403)
            url = urlsplit(self.path)
            # Old bookmarks still open the board; the access token stays out of the URL.
            if self.command in {"GET", "HEAD"} and re.fullmatch(r"/[A-Za-z0-9_-]{32}/?", url.path):
                return self.reply(302, b"", extra={"Location": "/"})
            route = url.path.lstrip("/")
            query = parse_qs(url.query)
            if self.command == "POST":
                if self.headers.get("Origin") != board.origin or self.headers.get("X-Task-Token") != board.token:
                    raise Problem("请从任务看板提交更改。", 403)
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 1000000 or not self.headers.get("Content-Type", "").startswith("application/json"):
                    raise Problem("请求格式或大小不正确。")
                data = json.loads(self.rfile.read(size))
                if not isinstance(data, dict):
                    raise Problem("请求必须包含任务字段。")
                if route == "api/save":
                    return self.reply(200, board.save(data))
                if route == "api/action":
                    return self.reply(200, board.action(data.get("action"), data.get("path")))
                raise Problem("接口不存在。", 404)
            if self.command not in {"GET", "HEAD"}:
                raise Problem("不支持此方法。", 405)
            if route == "api/tasks":
                return self.reply(200, board.listing())
            if route in {"api/file", "api/document"}:
                path = board.file(query.get("path", [""])[0])
                if route == "api/document":
                    if path.suffix.lower() not in TEXT_TYPES or path.stat().st_size > 2000000:
                        raise Problem("此文件请使用打开原文件或下载。")
                    return self.reply(200, {"path": path.relative_to(board.root).as_posix(), "fullPath": str(path), "text": path.read_text(encoding="utf-8-sig")})
                kind = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
                if path.suffix.lower() in TEXT_TYPES or path.suffix.lower() == ".svg":
                    kind = "text/plain; charset=utf-8"
                disposition = "attachment" if "download" in query else "inline"
                self.send_response(200)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(path.stat().st_size))
                self.send_header("Content-Disposition", f"{disposition}; filename*=UTF-8''{quote(path.name)}")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("Content-Security-Policy", "sandbox; default-src 'none'")
                self.send_header("Referrer-Policy", "no-referrer")
                self.end_headers()
                if self.command != "HEAD":
                    with path.open("rb") as handle:
                        while chunk := handle.read(256 * 1024):
                            self.wfile.write(chunk)
                return
            static = {"": ("index.html", "text/html; charset=utf-8"), "app.js": ("app.js", "text/javascript; charset=utf-8"),
                      "markdown.js": ("markdown.js", "text/javascript; charset=utf-8"),
                      "style.css": ("style.css", "text/css; charset=utf-8")}
            if route not in static:
                raise Problem("页面不存在。", 404)
            name, kind = static[route]
            content = (WEB / name).read_bytes()
            if name == "index.html":
                content = content.replace(b"__TASK_BOARD_TOKEN__", board.token.encode("ascii"))
            self.reply(200, content, kind)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        except Exception as error:  # noqa: BLE001 - Return a sanitized error at the HTTP boundary.
            self.reply(getattr(error, "status", 400 if isinstance(error, (ValueError, UnicodeError)) else 500),
                       {"error": str(error) if isinstance(error, Problem) else "操作未完成，请检查文件是否被占用或格式是否正确。"})

    do_GET = handle_request
    do_HEAD = handle_request
    do_POST = handle_request
    do_PUT = handle_request
    do_DELETE = handle_request


class LocalServer(ThreadingHTTPServer):
    # A canvas and a standalone preview may request their local media simultaneously.
    request_queue_size = 96
    # Windows SO_REUSEADDR can allow a second listener on the same port.
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def make_server(root, port=0):
    board = Board(root)
    server = LocalServer(("127.0.0.1", port), Handler)
    server.daemon_threads = True
    server.board = board
    board.origin = f"http://127.0.0.1:{server.server_port}"
    return server


def existing_board(root, port):
    """Reuse only this project's already running board, never an unrelated service."""
    if not port:
        return None
    url = f"http://127.0.0.1:{port}/"
    try:
        with build_opener(ProxyHandler({})).open(url + "api/tasks", timeout=2) as response:
            data = json.load(response)
        if data.get("service") == "tasks-md-board" and Path(data.get("root", "")).resolve() == root.resolve():
            return url
    except (OSError, ValueError):
        pass
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[4])
    parser.add_argument("--port", type=int, default=60087)
    parser.add_argument("--open", action="store_true", help="Open the board in the default browser")
    args = parser.parse_args()
    url = existing_board(args.root, args.port)
    if url:
        print(f"任务看板已在运行：{url}", flush=True)
        if args.open:
            webbrowser.open(url)
        return
    try:
        server = make_server(args.root, args.port)
    except OSError as error:
        if error.errno not in {errno.EADDRINUSE, 10048}:
            raise
        url = existing_board(args.root, args.port)
        if not url:
            parser.exit(1, f"端口 {args.port} 已被其他服务占用，请使用 --port 指定另一个端口。\n")
        print(f"任务看板已在运行：{url}", flush=True)
        if args.open:
            webbrowser.open(url)
        return
    url = server.board.origin + "/"
    print(f"任务看板：{url}\n项目：{args.root.resolve()}\n按 Ctrl+C 停止。", flush=True)
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
