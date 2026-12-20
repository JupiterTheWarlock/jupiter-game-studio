"""Audio inventory and engine-use alignment for the active project.

Walking happens in ``inventory.py``; this module classifies the snapshot,
filters and pages it. Playback is a single shared player in the view, so the
list never creates one media element per file.
"""
from __future__ import annotations

import json
import re
import threading
import webbrowser
from pathlib import Path
from urllib.parse import quote

import inventory
from serve import Problem

AUDIO_EXTS = inventory.AUDIO_EXTS
LIST_EXTS = AUDIO_EXTS | {".odb"}
MANIFESTS = (
    "EncodedMusic/manifest.json",
    "StreamingAssets/EncodedMusic/manifest.json",
    "Assets/StreamingAssets/EncodedMusic/manifest.json",
    "Incremental/Assets/StreamingAssets/EncodedMusic/manifest.json",
    "Roguelite/Assets/StreamingAssets/EncodedMusic/manifest.json",
    "ProjectSettings/EditorBuildSettings.asset",
)
_VIEW = {"key": None, "value": None}
_VIEW_LOCK = threading.Lock()


def _references(root: Path):
    refs = set()
    for rel in MANIFESTS:
        path = root / rel
        if not path.is_file():
            continue
        try:
            text = path.read_text(encoding="utf-8-sig", errors="ignore")
        except OSError:
            continue
        for match in re.findall(r"[A-Za-z0-9_./\\-]+\.(?:ogg|wav|mp3|flac|aif|aiff|m4a|opus)", text, re.I):
            refs.add(match.replace("\\", "/").lower())
    return refs


def _registry_refs(root: Path):
    for rel in ("Docs/Shared/canonical-registry.json", ".workbench/canonical-registry.json", "canonical-registry.json"):
        path = root / rel
        if path.is_file():
            try:
                return json.dumps(json.loads(path.read_text(encoding="utf-8-sig")), ensure_ascii=False).lower()
            except (OSError, ValueError):
                pass
    return ""


def _status(rel: str, refs: set, registry: str):
    low = rel.lower()
    if low in refs or low.rsplit("/", 1)[-1] in refs or any(low.endswith("/" + ref) for ref in refs):
        return "engine-used"
    if low in registry:
        return "engine-used"
    if "/experiments/" in "/" + low:
        return "experiment-candidate"
    return "unreferenced"


def _view(board):
    index = inventory.get(board)
    version, entries, meta, _, _ = index.snapshot()
    key = (str(index.root), version)
    with _VIEW_LOCK:
        if _VIEW["key"] == key:
            return _VIEW["value"]
    refs = _references(index.root)
    registry = _registry_refs(index.root)
    rows = []
    for rel, (ext, size, mtime_ns, scope, kind, meta_mtime) in entries.items():
        if ext not in LIST_EXTS:
            continue
        is_odb = ext == ".odb"
        info = (meta.get(rel) or [None, {}])[1] if meta_mtime is not None else {}
        rows.append({
            "name": rel.rsplit("/", 1)[-1], "path": rel, "extension": ext,
            "category": "openDAW" if is_odb else "audio", "bytes": size, "modified": mtime_ns / 1e9,
            "scope": scope, "kind": kind,
            "engineStatus": "project" if is_odb else _status(rel, refs, registry),
            "meta": {} if is_odb else {"meta": meta_mtime is not None, **info},
        })
    rows.sort(key=lambda item: (item["category"] != "openDAW", item["path"].lower()))
    value = {"rows": rows, "entries": entries}
    with _VIEW_LOCK:
        _VIEW["key"], _VIEW["value"] = key, value
    return value


def _filter(view, query):
    scope = query.get("scope", "@all")
    state = query.get("state") or ""
    term = (query.get("q") or "").strip().lower()
    out = [
        row for row in view["rows"]
        if inventory.match_scope(view["entries"][row["path"]], scope)
        and (not state or row["engineStatus"] == state)
        and (not term or term in row["path"].lower())
    ]
    sort = query.get("sort") or "path"
    if sort == "modified":
        out.sort(key=lambda r: -r["modified"])
    elif sort == "size":
        out.sort(key=lambda r: -r["bytes"])
    return out


def list_assets(board, query):
    index = inventory.get(board)
    index.ensure()
    view = _view(board)
    rows = view["rows"]
    matched = _filter(view, query)
    page, offset, limit = inventory.paginate(matched, query, default_limit=100)
    scope = query.get("scope", "@all")
    in_scope = [r for r in rows if inventory.match_scope(view["entries"][r["path"]], scope)]
    states = {}
    for row in in_scope:
        states[row["engineStatus"]] = states.get(row["engineStatus"], 0) + 1
    return {
        "scan": index.status(), "total": len(rows),
        "used": sum(x["engineStatus"] == "engine-used" for x in rows),
        "candidates": sum(x["engineStatus"] == "experiment-candidate" for x in rows),
        "matched": len(matched), "offset": offset, "limit": limit, "assets": page,
        "facets": {"scopes": inventory.scope_facets(view["entries"], LIST_EXTS), "states": states, "inScope": len(in_scope)},
    }


def request(board, route, query, payload):
    if route in {"assets", "list"} and payload is None:
        return list_assets(board, query)
    if route == "status" and payload is None:
        return inventory.get(board).status()
    if route in {"collect", "scan"} and payload is not None:
        inventory.get(board).refresh()
        return inventory.get(board).status()
    if route == "engine" and payload is None:
        root = Path(board.root)
        manifest = next((root / rel for rel in MANIFESTS[:-1] if (root / rel).is_file()), None)
        return {"manifest": manifest.relative_to(root).as_posix() if manifest else None, "manifestExists": manifest is not None, "assetCount": len(_view(board)["rows"])}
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
        return {"count": len(_view(board)["rows"])}
    raise Problem("音频接口不存在。", 404)
