"""Generic project folder inspector backend for Jupiter Game Studio."""

from __future__ import annotations

import mimetypes
from pathlib import Path

from serve import Problem

SKIP_DIRS = {
    ".git", "node_modules", "Library", "Temp", "Logs", "Obj", "obj",
    "__pycache__", ".utmp", ".vs", ".idea",
}
TEXT_EXTS = {
    ".md", ".txt", ".json", ".yaml", ".yml", ".xml", ".csv", ".log",
    ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".css", ".html", ".htm",
    ".py", ".cs", ".shader", ".hlsl", ".glsl", ".gd", ".lua", ".toml", ".ini", ".sh", ".cmd", ".ps1",
}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}
VIDEO_EXTS = {".mp4", ".webm"}
AUDIO_EXTS = {".mp3", ".wav", ".ogg"}


def _classify(path: Path) -> str:
    ext = path.suffix.lower()
    if ext == ".md":
        return "markdown"
    if ext == ".json":
        return "json"
    if ext in IMAGE_EXTS:
        return "image"
    if ext in VIDEO_EXTS:
        return "video"
    if ext in AUDIO_EXTS:
        return "audio"
    if ext == ".pdf":
        return "pdf"
    if ext in TEXT_EXTS:
        return "text"
    return "binary"


def _resolve_dir(board, rel_dir: str) -> Path:
    if not rel_dir:
        return board.root
    target = (board.root / rel_dir).resolve()
    if not target.is_relative_to(board.root) or not target.is_dir():
        raise Problem("目录不存在或超出项目范围。", 404)
    if any(part in {".git", "node_modules"} for part in target.relative_to(board.root).parts):
        raise Problem("受保护目录不可访问。", 403)
    return target


def request(board, route: str, query: dict, payload):
    if payload is not None:
        raise Problem("接口不存在。", 404)

    if route == "list":
        rel_dir = (query.get("dir") or "").replace("\\", "/").strip("/")
        target = _resolve_dir(board, rel_dir)
        items = []
        for child in target.iterdir():
            if child.name in SKIP_DIRS or child.name.startswith(".env"):
                continue
            try:
                st = child.stat()
            except OSError:
                continue
            is_dir = child.is_dir()
            items.append(
                {
                    "name": child.name,
                    "path": child.relative_to(board.root).as_posix(),
                    "type": "dir" if is_dir else "file",
                    "kind": "dir" if is_dir else _classify(child),
                    "size": 0 if is_dir else st.st_size,
                }
            )
        items.sort(key=lambda x: (0 if x["type"] == "dir" else 1, x["name"].lower()))
        return {"dir": rel_dir, "items": items[:400], "truncated": len(items) > 400}

    if route == "search":
        q = (query.get("q") or "").strip().lower()
        if not q:
            return {"items": [], "truncated": False}
        folder = (query.get("folder") or "").replace("\\", "/").strip("/")
        roots = [folder] if folder else (getattr(board, "inspect_folders", None) or [""])
        matches = []
        visited = 0
        for rel in roots:
            try:
                base = _resolve_dir(board, rel)
            except Problem:
                continue
            for p in base.rglob("*"):
                visited += 1
                if visited > 6000 or len(matches) >= 120:
                    return {"items": matches, "truncated": True}
                if any(part in SKIP_DIRS for part in p.relative_to(board.root).parts):
                    continue
                if not p.is_file() or p.name.startswith(".env"):
                    continue
                rel_p = p.relative_to(board.root).as_posix()
                if q in rel_p.lower():
                    try:
                        size = p.stat().st_size
                    except OSError:
                        size = 0
                    matches.append(
                        {
                            "name": p.name,
                            "path": rel_p,
                            "type": "file",
                            "kind": _classify(p),
                            "size": size,
                        }
                    )
        return {"items": matches, "truncated": False}

    if route == "preview":
        path = board.file(query.get("path"))
        kind = _classify(path)
        st = path.stat()
        result = {
            "path": path.relative_to(board.root).as_posix(),
            "name": path.name,
            "kind": kind,
            "mime": mimetypes.guess_type(path.name)[0] or "application/octet-stream",
            "size": st.st_size,
        }
        if kind in {"markdown", "json", "text"}:
            max_bytes = 512 * 1024
            raw = path.read_bytes()[:max_bytes]
            result["truncated"] = st.st_size > max_bytes
            result["content"] = raw.decode("utf-8-sig", errors="replace").replace("\r\n", "\n")
        return result

    raise Problem("接口不存在。", 404)
