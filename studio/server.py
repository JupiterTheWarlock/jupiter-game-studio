"""Run the unified Jupiter Game Studio multi-project workbench on loopback."""

from __future__ import annotations

import argparse
import importlib.util
import json
import mimetypes
import re
import sys
import threading
import webbrowser
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import registry
import serve
import ssot


def _load_plugin(manifest: Path, source_kind="builtin"):
    config = json.loads(manifest.read_text(encoding="utf-8"))
    key = manifest.parent.name
    if not re.fullmatch(r"[a-z][a-z0-9_-]*", key):
        raise ValueError(f"Invalid plugin id: {key}")
    backend_path = manifest.parent / str(config.get("backend", "backend.py"))
    backend = None
    if backend_path.is_file():
        spec = importlib.util.spec_from_file_location(f"studio_plugin_{source_kind}_{key}", backend_path)
        if spec is None or spec.loader is None:
            raise ValueError(f"Unable to load plugin backend: {key}")
        backend = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(backend)
    config = {"label": key, "order": 100, "entry": "view.js", **config}
    entry = Path(str(config["entry"]))
    if entry.is_absolute() or ".." in entry.parts or not re.fullmatch(r"[A-Za-z0-9_.-]+", entry.name):
        raise ValueError(f"Invalid plugin entry: {key}")
    config["projectOwned"] = source_kind == "project"
    return config, backend, manifest.parent


def discover(directory: Path):
    modules = {}
    for manifest in sorted(directory.glob("*/plugin.json")):
        config, backend, source = _load_plugin(manifest)
        key = manifest.parent.name
        if key in modules:
            raise ValueError(f"Invalid plugin id: {key}")
        modules[key] = (config, backend, source)
    return modules


def discover_project_plugins(root: Path, builtin: dict):
    """Load project-owned plugins under <root>/.workbench/plugins."""
    result = {}
    base = (root / ".workbench" / "plugins").resolve()
    if not base.is_dir() or not base.is_relative_to(root.resolve()):
        return result
    for manifest in sorted(base.glob("*/plugin.json")):
        try:
            plugin_dir = manifest.parent.resolve()
            if not plugin_dir.is_relative_to(base) or not manifest.is_file():
                continue
            key = plugin_dir.name
            if key in builtin or key in result:
                continue
            config, backend, source = _load_plugin(manifest, "project")
            result[key] = (config, backend, source)
        except (OSError, ValueError, json.JSONDecodeError, ImportError, AttributeError):
            continue
    return result


def build_board_for_project(project: dict | None, origin: str, modules: dict):
    if not project or not project.get("capabilities", {}).get("exists"):
        board = serve.ProjectFiles(HERE)
        board.origin = origin
        board.active_project = None
        board.inspect_folders = []
        return board
    root = Path(project["root"])
    board = serve.ProjectFiles(root)
    board.origin = origin
    board.active_project = project
    board.inspect_folders = project.get("inspectFolders") or []
    for _, module, _ in modules.values():
        if hasattr(module, "initialize"):
            try:
                module.initialize(board)
            except Exception:
                pass
    return board


def read_publishing_targets(root: Path) -> dict | None:
    manifest_path = root / registry.PUBLISHING_MANIFEST
    if not manifest_path.is_file():
        return None
    try:
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
        targets = data.get("targets")
        if isinstance(targets, dict):
            return {
                key: {
                    "appid": val.get("appid"),
                    "state": val.get("state"),
                    "label": val.get("label"),
                    "enabled": val.get("enabled", True) is not False,
                }
                for key, val in targets.items()
                if isinstance(val, dict)
            }
    except (OSError, ValueError):
        pass
    return None


class Handler(serve.Handler):
    def send_payload(self, content, media="application/json", status=200, policy=None, cache="no-cache"):
        if not isinstance(content, bytes):
            content = json.dumps(content, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", media)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", cache)
        # Loopback-only server; omit frame-ancestors so Cindy desktop Electron webview can embed directly.
        self.send_header(
            "Content-Security-Policy",
            policy
            or "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
        )
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)

    def _read_json_body(self) -> dict:
        size = int(self.headers.get("Content-Length", "0"))
        if not 0 < size <= 2_000_000:
            raise serve.Problem("请求大小不正确。")
        payload = json.loads(self.rfile.read(size))
        if not isinstance(payload, dict):
            raise serve.Problem("请求必须是 JSON 对象。")
        return payload

    def dispatch(self):
        board = self.server.board
        expected_host = board.origin[7:]
        if self.headers.get("Host") != expected_host:
            raise serve.Problem("请从本机工作台访问。", 403)

        parts = urlsplit(self.path)
        route = parts.path.strip("/").split("/")
        query = {key: vals[-1] for key, vals in parse_qs(parts.query).items()}

        # Health endpoint
        if route == ["api", "health"] and self.command in {"GET", "HEAD"}:
            proj = getattr(board, "active_project", None)
            return self.send_payload(
                {
                    "ok": True,
                    "service": "jupiter-game-studio",
                    "origin": board.origin,
                    "activeProjectId": proj["id"] if proj else None,
                }
            )

        # Multi-project registry APIs (/api/studio/projects* and /__studio/api/projects*)
        if route[:2] == ["__studio", "api"] or route[:2] == ["api", "studio"]:
            sub = route[2:]
            return self._handle_studio_api(sub, query)

        if route == ["__studio", "switcher.js"] and self.command in {"GET", "HEAD"}:
            return self.send_payload(
                (HERE / "web" / "switcher.js").read_bytes(),
                "text/javascript; charset=utf-8",
            )

        # Shared project file & native actions
        if route in (["api", "action"], ["api", "document"], ["api", "file"]):
            if not getattr(board, "active_project", None):
                raise serve.Problem("请先注册或选择一个项目。", 404)
            if (
                route == ["api", "file"]
                and "Range" in self.headers
                and self.command in {"GET", "HEAD"}
            ):
                return self.range_file(
                    board.file(query.get("path")), self.headers["Range"]
                )
            return super().handle_request()

        payload = None
        if self.command == "POST":
            if (
                self.headers.get("Origin", board.origin) != board.origin
                or self.headers.get("X-Task-Token") != board.token
            ):
                raise serve.Problem("请求来源无效。", 403)
            payload = self._read_json_body()
        elif self.command not in {"GET", "HEAD"}:
            raise serve.Problem("不支持此方法。", 405)

        modules = self.server.active_modules
        if len(route) == 3 and route[0] == "api" and route[1] == "ssot":
            if not getattr(board, "active_project", None):
                return self.send_payload({"state": "missing", "registry": {"exists": False, "ok": False, "total": 0, "ok_count": 0, "errors": [], "slots": []}, "openviking": None})
            return self.send_payload(ssot.request(board, route[2], query, payload))

        if len(route) == 3 and route[0] == "api" and route[1] in modules:
            if not getattr(board, "active_project", None):
                raise serve.Problem("请先注册或选择一个项目。", 404)
            backend = modules[route[1]][1]
            if backend is None or not hasattr(backend, "request"):
                raise serve.Problem("此项目插件没有后端接口。", 404)
            result = backend.request(board, route[2], query, payload)
            # Backends may return (bytes, media type) for binary results such as thumbnails.
            if isinstance(result, tuple) and len(result) == 2 and isinstance(result[0], bytes):
                return self.send_payload(result[0], result[1], cache="private, max-age=600")
            return self.send_payload(result)

        if payload is not None:
            raise serve.Problem("接口不存在。", 404)

        if route == ["api", "plugins"]:
            proj = getattr(board, "active_project", None)
            caps = proj["capabilities"] if proj else {}
            visible_plugins = []
            for key, (cfg, _, _) in sorted(modules.items(), key=lambda item: item[1][0].get("order", 100)):
                if not proj:
                    continue
                if key == "task" and not caps.get("hasTasks"):
                    continue
                if key == "publishing" and not caps.get("hasPublishing"):
                    continue
                visible_plugins.append(
                    {
                        "id": key,
                        "label": cfg["label"],
                        "entry": cfg["entry"],
                        "icon": cfg.get("icon"),
                        "badge": cfg.get("badge", False),
                        "projectOwned": bool(cfg.get("projectOwned")),
                    }
                )
            pub_targets = read_publishing_targets(board.root) if proj and caps.get("hasPublishing") else None
            return self.send_payload(
                {
                    "service": "jupiter-game-studio",
                    "project": proj["name"] if proj else "Jupiter Studio",
                    "projectId": proj["id"] if proj else None,
                    "projectIcon": proj.get("icon") if proj else None,
                    "root": str(board.root) if proj else "",
                    "token": board.token,
                    "hasCanonicalRegistry": bool(caps.get("canonicalRegistryPath")),
                    "inspectFolders": proj.get("inspectFolders", []) if proj else [],
                    "publishingTargets": pub_targets,
                    "plugins": visible_plugins,
                }
            )

        # Serve project-owned benchmark JSON dynamically for Publishing discover/search
        if (
            len(route) == 4
            and route[:3] == ["plugins", "publishing", "benchmarks"]
            and re.fullmatch(r"[a-z]+\.json", route[3])
        ):
            if getattr(board, "active_project", None):
                directories = (
                    board.root / "Docs" / "Shared" / "Publishing" / "benchmarks",
                    board.root / "tools" / "workbench" / "plugins" / "publishing" / "web" / "benchmarks",
                )
                filenames = (route[3], "english.json") if route[3] == "italian.json" else (route[3],)
                for filename in filenames:
                    for directory in directories:
                        candidate = directory / filename
                        if candidate.is_file():
                            return self.send_payload(candidate.read_bytes(), "application/json; charset=utf-8")
            return self.send_payload({})

        directory = HERE / "web"
        if len(route) >= 3 and route[0] == "plugins" and route[1] in modules:
            plugin_id = route[1]
            directory = modules[plugin_id][2] / "web"
            route = route[2:]

        path = (
            directory.joinpath(*route).resolve()
            if route != [""]
            else directory / "index.html"
        )
        if not path.is_relative_to(directory) or not path.is_file():
            raise serve.Problem("页面不存在。", 404)
        media = (
            {".js": "text/javascript", ".css": "text/css", ".html": "text/html"}.get(
                path.suffix
            )
            or mimetypes.guess_type(path.name)[0]
            or "application/octet-stream"
        )
        return self.send_payload(
            path.read_bytes(),
            media + ("; charset=utf-8" if media.startswith("text/") else ""),
        )

    def _handle_studio_api(self, sub: list[str], query: dict | None = None):
        if sub == ["projects"] and self.command == "GET":
            return self.send_payload(registry.list_projects())
        if sub == ["projects", "icon"] and self.command in {"GET", "HEAD"}:
            # Icons of every registered project (not only the active one) for the switcher.
            project = registry.get_project((query or {}).get("id") or None)
            if not project or not project.get("icon"):
                raise serve.Problem("项目没有图标。", 404)
            root = Path(project["root"]).resolve()
            path = (root / project["icon"]).resolve()
            if not path.is_relative_to(root) or not path.is_file() or path.suffix.lower() not in registry.ICON_SUFFIXES:
                raise serve.Problem("项目图标不存在。", 404)
            media = "image/svg+xml" if path.suffix.lower() == ".svg" else mimetypes.guess_type(path.name)[0] or "application/octet-stream"
            return self.send_payload(path.read_bytes(), media, cache="private, max-age=300")
        if self.command != "POST":
            raise serve.Problem("不支持此方法。", 405)
        body = self._read_json_body()
        if sub == ["projects", "probe"]:
            root = registry.normalize_root(body.get("root", ""))
            return self.send_payload(
                {
                    "root": str(root),
                    "defaultName": root.name,
                    "capabilities": registry.detect_capabilities(root),
                }
            )
        if sub == ["projects"]:
            res = registry.register_project(
                name=body.get("name", ""),
                root=body.get("root", ""),
                inspect_folders=body.get("inspectFolders"),
                activate=body.get("activate", True) is not False,
                icon=body.get("icon"),
            )
            self.server.reload_active_project()
            return self.send_payload(res)
        if sub == ["projects", "active"]:
            res = registry.set_active(body.get("id", ""))
            self.server.reload_active_project()
            return self.send_payload(res)
        if sub == ["projects", "update"]:
            res = registry.update_project(
                body.get("id", ""),
                name=body.get("name"),
                root=body.get("root"),
                inspect_folders=body.get("inspectFolders"),
                icon=body.get("icon"),
            )
            self.server.reload_active_project()
            return self.send_payload(res)
        if sub == ["projects", "remove"]:
            res = registry.remove_project(body.get("id", ""))
            self.server.reload_active_project()
            return self.send_payload(res)
        raise serve.Problem("接口不存在。", 404)

    def range_file(self, path, header):
        size = path.stat().st_size
        m = re.fullmatch(r"bytes=(\d*)-(\d*)", header)
        if not m or not any(m.groups()):
            raise serve.Problem("无效的文件读取范围。", 416)
        start = int(m[1]) if m[1] else max(0, size - int(m[2]))
        end = min(int(m[2]), size - 1) if all(m.groups()) else size - 1
        if not 0 <= start <= end < size:
            raise serve.Problem("超出文件读取范围。", 416)
        self.send_response(206)
        self.send_header(
            "Content-Type",
            mimetypes.guess_type(path.name)[0] or "application/octet-stream",
        )
        self.send_header(
            "Content-Disposition", "inline; filename*=UTF-8''" + quote(path.name)
        )
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Content-Security-Policy", "sandbox; default-src 'none'")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            with path.open("rb") as file:
                file.seek(start)
                remaining = end - start + 1
                while remaining and (chunk := file.read(min(remaining, 262144))):
                    self.wfile.write(chunk)
                    remaining -= len(chunk)

    def handle_workbench(self):
        try:
            self.dispatch()
        except (ConnectionError, BrokenPipeError):
            pass
        except (ValueError, KeyError, serve.Problem, OSError) as error:
            self.send_payload(
                {"error": str(error)}, status=getattr(error, "status", 400)
            )

    do_GET = do_POST = do_HEAD = do_DELETE = do_PUT = handle_workbench


def make_server(port: int = 60188):
    server = serve.LocalServer(("127.0.0.1", port), Handler)
    origin = f"http://127.0.0.1:{server.server_port}"
    server.modules = discover(HERE / "plugins")
    server.active_modules = server.modules
    server._switch_lock = threading.Lock()

    def reload_active_project():
        with server._switch_lock:
            active = registry.get_project()
            project_modules = discover_project_plugins(Path(active["root"]), server.modules) if active else {}
            server.active_modules = {**server.modules, **project_modules}
            server.board = build_board_for_project(active, origin, server.active_modules)

    server.reload_active_project = reload_active_project
    reload_active_project()
    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=60188)
    parser.add_argument("--open", action="store_true")
    args = parser.parse_args()
    try:
        local_server = make_server(args.port)
    except OSError as exc:
        parser.exit(1, f"工作台启动失败，请检查端口 {args.port}。{exc}\n")
    with local_server as server:
        print(server.board.origin + "/", flush=True)
        if args.open:
            webbrowser.open(server.board.origin)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
