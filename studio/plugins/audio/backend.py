"""Audio inventory and engine-use alignment for the active project.

Walking happens in ``inventory.py``; this module classifies the snapshot,
filters and pages it. Playback is a single shared player in the view, so the
list never creates one media element per file.
"""
from __future__ import annotations

import json
import re
import shutil
import struct
import subprocess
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
_AUDIO_CACHE_LOCK = threading.Lock()
_AUDIO_CACHE = {}
MUSIC_SECONDS = 20.0
_WAVE_BUCKETS = 48


def _audio_cache_path(board):
    return inventory.cache_dir(board.root) / "audio-metadata.json"


def _load_audio_cache(board):
    key = str(Path(board.root).resolve())
    with _AUDIO_CACHE_LOCK:
        if key in _AUDIO_CACHE: return _AUDIO_CACHE[key]
        path = _audio_cache_path(board)
        try: data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError): data = {}
        _AUDIO_CACHE[key] = data
        return data


def _save_audio_cache(board, data):
    path = _audio_cache_path(board); path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(path)


def _wav_metrics(path):
    try:
        with path.open("rb") as fh:
            if fh.read(4) != b"RIFF" or fh.read(4) is None or fh.read(4) != b"WAVE": return None
            rate = channels = bits = data_size = None
            while True:
                chunk = fh.read(8)
                if len(chunk) < 8: break
                name, size = chunk[:4], struct.unpack("<I", chunk[4:])[0]
                if name == b"fmt ":
                    fmt = fh.read(size); channels = struct.unpack("<H", fmt[2:4])[0]; rate = struct.unpack("<I", fmt[4:8])[0]; bits = struct.unpack("<H", fmt[14:16])[0]
                elif name == b"data": data_size = size; fh.seek(size, 1)
                else: fh.seek(size, 1)
                if rate and channels and bits and data_size is not None: break
            if not rate or not channels or not bits or data_size is None: return None
            duration = data_size / max(1, rate * channels * bits / 8)
            return {"duration": duration, "waveform": None}
    except (OSError, struct.error): return None


def audio_metrics(board, rel):
    path = board.file(rel)
    if path.suffix.lower() == ".odb": return {"duration": None, "waveform": None, "category": "openDAW"}
    try: st = path.stat()
    except OSError: raise Problem("音频文件不存在", 404)
    cache = _load_audio_cache(board); key = rel.replace("\\", "/")
    stamp = [st.st_size, st.st_mtime_ns]
    item = cache.get(key)
    if isinstance(item, dict) and item.get("stamp") == stamp: return item.get("metrics", {})
    metrics = None
    probe = shutil.which("ffprobe")
    if probe:
        try:
            result = subprocess.run([probe, "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(path)], capture_output=True, text=True, timeout=8)
            value = float((result.stdout or "").strip())
            if value >= 0: metrics = {"duration": value, "waveform": None}
        except (OSError, ValueError, subprocess.SubprocessError): pass
    ffmpeg = shutil.which("ffmpeg")
    if metrics is not None and ffmpeg:
        try:
            raw = subprocess.run([ffmpeg, "-v", "error", "-i", str(path), "-f", "s16le", "-ac", "1", "-ar", "8000", "pipe:1"], capture_output=True, timeout=15, check=False).stdout
            if raw:
                samples = [abs(struct.unpack_from("<h", raw, i)[0]) / 32768 for i in range(0, len(raw) - 1, 2)]
                step = max(1, len(samples) // _WAVE_BUCKETS)
                metrics["waveform"] = [round(max(samples[i:i + step]), 3) for i in range(0, len(samples), step)][: _WAVE_BUCKETS]
        except (OSError, struct.error, subprocess.SubprocessError): pass
    if metrics is None and path.suffix.lower() == ".wav": metrics = _wav_metrics(path)
    metrics = metrics or {"duration": None, "waveform": None}
    metrics["category"] = "music" if metrics.get("duration") is not None and metrics["duration"] >= MUSIC_SECONDS else "sound" if metrics.get("duration") is not None else "unknown"
    with _AUDIO_CACHE_LOCK: cache[key] = {"stamp": stamp, "metrics": metrics}; _save_audio_cache(board, cache)
    return metrics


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
    if route == "metrics" and payload is None:
        return audio_metrics(board, query.get("path", ""))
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
