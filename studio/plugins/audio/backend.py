"""Audio inventory and engine-use alignment for the active project."""
from __future__ import annotations

import json
import os
import re
import time
import webbrowser
from pathlib import Path
from urllib.parse import quote

from serve import Problem

AUDIO_EXTS = {".ogg", ".wav", ".mp3", ".flac", ".aif", ".aiff", ".m4a", ".opus"}
SKIP = {".git", "library", "temp", "logs", "obj", "build", "builds", "node_modules", "__pycache__"}

def _scan_roots(root: Path):
    candidates = [root / x for x in ("Assets", "assets", "Incremental/Assets", "Roguelite/Assets", "Experiments", "experiments", "Docs", ".workbench")]
    found = [p for p in candidates if p.is_dir()]
    return found or [root]

def _texts(root: Path):
    for scan_root in _scan_roots(root):
      for current, dirs, names in os.walk(scan_root):
        dirs[:] = [d for d in dirs if d.lower() not in SKIP and not d.startswith(".")]
        for name in names:
            path = Path(current) / name
            if path.suffix.lower() not in {".json", ".asset", ".meta", ".unity", ".prefab", ".mat", ".controller", ".tscn", ".tres"}:
                continue
            try:
                yield path, path.read_text(encoding="utf-8-sig", errors="ignore")
            except OSError:
                continue

def _references(root: Path):
    refs = set()
    candidates = [root / "EncodedMusic" / "manifest.json", root / "StreamingAssets" / "EncodedMusic" / "manifest.json", root / "Incremental/Assets/StreamingAssets/EncodedMusic/manifest.json", root / "Roguelite/Assets/StreamingAssets/EncodedMusic/manifest.json", root / "ProjectSettings/EditorBuildSettings.asset"]
    for path in candidates:
        if not path.is_file(): continue
        try: text = path.read_text(encoding="utf-8-sig", errors="ignore")
        except OSError: continue
        for match in re.findall(r"[A-Za-z0-9_./\\-]+\.(?:ogg|wav|mp3|flac|aif|aiff|m4a|opus)", text, re.I):
            refs.add(match.replace("\\", "/").lower())
    return refs

def _status(rel: str, refs: set[str]):
    low = rel.lower()
    name = Path(rel).name.lower()
    if low in refs or name in refs or any(low.endswith("/" + ref) for ref in refs):
        return "engine-used"
    if "/experiments/" in "/" + low or low.startswith("experiments/"):
        return "experiment-candidate"
    return "unreferenced"

def _meta_info(path: Path):
    meta = path.with_name(path.name + ".meta")
    if not meta.is_file():
        return {"meta": False}
    try:
        text = meta.read_text(encoding="utf-8-sig", errors="ignore")
    except OSError:
        return {"meta": False}
    info = {"meta": True}
    guid = re.search(r"^guid:\s*([0-9a-f]+)", text, re.I | re.M)
    if guid:
        info["guid"] = guid.group(1)
    for key in ("loadType", "compressionQuality", "preloadAudioData", "loadInBackground", "ambisonic", "compressionFormat"):
        match = re.search(rf"^\s*{re.escape(key)}:\s*(.+?)\s*$", text, re.M)
        if match:
            info[key] = match.group(1).strip()
    return info

def _registry_refs(root: Path):
    for rel in ("Docs/Shared/canonical-registry.json", ".workbench/canonical-registry.json", "canonical-registry.json"):
        path = root / rel
        if path.is_file():
            try:
                return json.dumps(json.loads(path.read_text(encoding="utf-8-sig")), ensure_ascii=False).lower()
            except (OSError, ValueError):
                pass
    return ""

def scan(board):
    root = Path(board.root).resolve()
    refs = _references(root)
    registry = _registry_refs(root)
    result = []
    seen = set()
    for scan_root in _scan_roots(root):
      for current, dirs, names in os.walk(scan_root):
        dirs[:] = [d for d in dirs if d.lower() not in SKIP and not d.startswith(".")]
        for name in names:
            path = Path(current) / name
            if path.suffix.lower() not in AUDIO_EXTS | {".odb"}: continue
            rel = path.relative_to(root).as_posix()
            key = rel.lower()
            if key in seen: continue
            seen.add(key)
            try: stat = path.stat()
            except OSError: continue
            is_odb = path.suffix.lower() == ".odb"
            state = "project" if is_odb else _status(rel, refs)
            if not is_odb and rel.lower() in registry: state = "engine-used"
            result.append({"name": path.name, "path": rel, "extension": path.suffix.lower(), "category": "openDAW" if is_odb else "audio", "bytes": stat.st_size, "modified": stat.st_mtime, "engineStatus": state, "meta": {} if is_odb else _meta_info(path)})
    result.sort(key=lambda item: (item["category"] != "openDAW", item["path"].lower()))
    return result[:3000]

def request(board, route, query, payload):
    if route in {"assets", "list"} and payload is None:
        assets = scan(board)
        return {"assets": assets, "total": len(assets), "used": sum(x["engineStatus"] == "engine-used" for x in assets), "candidates": sum(x["engineStatus"] == "experiment-candidate" for x in assets)}
    if route == "engine" and payload is None:
        root = Path(board.root)
        manifest = root / "EncodedMusic" / "manifest.json"
        if not manifest.is_file():
            manifest = root / "Assets" / "StreamingAssets" / "EncodedMusic" / "manifest.json"
        return {"manifest": manifest.relative_to(root).as_posix() if manifest.is_file() else None, "manifestExists": manifest.is_file(), "assetCount": len(scan(board))}
    if route == "open-odb" and payload is not None:
        path = board.file(payload.get("path", ""))
        if path.suffix.lower() != ".odb":
            raise Problem("只能打开 .odb openDAW 工程。", 400)
        rel = path.relative_to(board.root).as_posix()
        file_url = f"{board.origin}/api/file?path={quote(rel)}"
        url = "http://127.0.0.1:8791/?odb=" + quote(file_url, safe="")
        opened = False
        try:
            opened = bool(webbrowser.open(url, new=2))
        except OSError:
            pass
        return {"opened": opened, "url": url, "path": rel}
    if route == "badge" and payload is None:
        return {"count": len(scan(board))}
    raise Problem("音频接口不存在。", 404)
