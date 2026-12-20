"""Audio inventory and engine-use alignment for the active project.

Walking happens in ``inventory.py``; this module classifies the snapshot,
filters and pages it. Durations come from file headers (``audio_probe``) and
are cached per size/mtime, so music / sound is known for every row without
decoding. Waveforms are decoded lazily, one visible row at a time, through
``metrics``. Playback is a single shared player in the view.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import threading
import webbrowser
from array import array
from pathlib import Path
from urllib.parse import quote

import inventory
from audio_probe import quick_duration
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
MUSIC_SECONDS = 20.0  # files at least this long count as music, shorter as sound
WAVE_BUCKETS = 120
SYNC_PROBE_LIMIT = 300  # fewer missing durations than this are read inline, more go to a thread
_WAVE_VERSION = 2
USES = ("music", "sound", "daw")

_VIEW = {"key": None, "value": None}
_VIEW_LOCK = threading.Lock()
_CACHE_LOCK = threading.Lock()
_CACHES: dict[tuple, dict] = {}
_DECODE = threading.Semaphore(3)  # bound concurrent ffmpeg decodes


# ── persistent caches (per project, under ~/.jupiter-game-studio/cache) ──

def _cache(root, name):
    key = (str(Path(root).resolve()), name)
    with _CACHE_LOCK:
        if key not in _CACHES:
            try:
                _CACHES[key] = json.loads((inventory.cache_dir(root) / name).read_text(encoding="utf-8"))
            except (OSError, ValueError):
                _CACHES[key] = {}
        return _CACHES[key]


def _save(root, name):
    data = _cache(root, name)
    path = inventory.cache_dir(root) / name
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with _CACHE_LOCK:
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def _ffprobe_duration(path: Path):
    probe = shutil.which("ffprobe")
    if not probe:
        return None
    try:
        out = subprocess.run([probe, "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)],
                             capture_output=True, text=True, timeout=8).stdout
        value = float((out or "").strip())
        return value if value >= 0 else None
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


_PROBING: dict[str, dict] = {}  # root -> {"done": n, "total": n} while a probe thread runs


def _probe_missing(root: Path, missing: list):
    cache = _cache(root, "audio-durations.json")
    state = _PROBING[str(root)]
    try:
        for i, (rel, stamp) in enumerate(missing, 1):
            seconds = quick_duration(root / rel)
            with _CACHE_LOCK:
                cache[rel] = [*stamp, round(seconds, 2) if seconds is not None else None]
            state["done"] = i
            if i % 500 == 0:
                _save(root, "audio-durations.json")
        _save(root, "audio-durations.json")
    finally:
        with _VIEW_LOCK:
            _VIEW["key"] = None  # rebuild rows with the new durations
        _PROBING.pop(str(root), None)


def _durations(root: Path, entries: dict) -> dict:
    """rel -> seconds for audio files already probed. Missing ones are header-probed
    in a background thread (once per size/mtime) so listing never waits on disk."""
    cache = _cache(root, "audio-durations.json")
    out, missing = {}, []
    for rel, e in entries.items():
        if e[0] not in AUDIO_EXTS:
            continue
        stamp = [e[1], e[2]]
        hit = cache.get(rel)
        if isinstance(hit, list) and hit[:2] == stamp:
            out[rel] = hit[2]
        else:
            missing.append((rel, stamp))
    if missing and len(missing) <= SYNC_PROBE_LIMIT and str(root) not in _PROBING:
        # Small batches (a few new files after a rescan) are read inline.
        with _CACHE_LOCK:
            for rel, stamp in missing:
                seconds = quick_duration(root / rel)
                cache[rel] = [*stamp, round(seconds, 2) if seconds is not None else None]
                out[rel] = cache[rel][2]
        _save(root, "audio-durations.json")
    elif missing and str(root) not in _PROBING:
        _PROBING[str(root)] = {"done": 0, "total": len(missing)}
        threading.Thread(target=_probe_missing, args=(root, missing), daemon=True, name="audio-durations").start()
    return out


def probing(root) -> dict | None:
    state = _PROBING.get(str(Path(root)))
    return dict(state) if state else None


def audio_metrics(board, rel):
    """Duration and a WAVE_BUCKETS-long peak envelope for one file (cached)."""
    path = board.file(rel)
    if path.suffix.lower() == ".odb":
        return {"duration": None, "waveform": None, "use": "daw"}
    try:
        st = path.stat()
    except OSError:
        raise Problem("音频文件不存在", 404)
    rel = path.relative_to(board.root).as_posix()
    cache = _cache(board.root, "audio-metadata.json")
    stamp = [st.st_size, st.st_mtime_ns, _WAVE_VERSION]
    hit = cache.get(rel)
    if isinstance(hit, dict) and hit.get("stamp") == stamp:
        return hit["metrics"]
    duration = quick_duration(path)
    if duration is None:
        duration = _ffprobe_duration(path)
    waveform = None
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg:
        with _DECODE:
            try:
                raw = subprocess.run([ffmpeg, "-v", "error", "-i", str(path), "-f", "s16le", "-ac", "1", "-ar", "4000", "pipe:1"],
                                     capture_output=True, timeout=20, check=False).stdout
            except (OSError, subprocess.SubprocessError):
                raw = b""
        if len(raw) >= 4:
            samples = array("h", raw[: len(raw) - len(raw) % 2])
            step = max(1, len(samples) // WAVE_BUCKETS)
            peaks = [max(max(chunk), -min(chunk)) for chunk in (samples[i:i + step] for i in range(0, step * WAVE_BUCKETS, step)) if chunk]
            top = max(peaks) or 1
            waveform = [round(p / top, 3) for p in peaks]
    metrics = {"duration": round(duration, 2) if duration is not None else None, "waveform": waveform,
               "use": _use(".x", duration)}
    with _CACHE_LOCK:
        cache[rel] = {"stamp": stamp, "metrics": metrics}
    _save(board.root, "audio-metadata.json")
    return metrics


# ── engine use ──

def _manifest_refs(root: Path):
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


def _registry_text(root: Path):
    for rel in ("Docs/Shared/canonical-registry.json", ".workbench/canonical-registry.json", "canonical-registry.json"):
        path = root / rel
        if path.is_file():
            try:
                return json.dumps(json.loads(path.read_text(encoding="utf-8-sig")), ensure_ascii=False).lower()
            except (OSError, ValueError):
                pass
    return ""


def _status(rel, kind, guid, refs, registry, referrers):
    """engine-used: a scene/prefab/asset references the GUID, or a music manifest / registry names the file."""
    low = rel.lower()
    if guid and referrers.get(guid):
        return "engine-used"
    if low in refs or any(low.endswith("/" + ref) or low.rsplit("/", 1)[-1] == ref for ref in refs):
        return "engine-used"
    if registry and low in registry:
        return "engine-used"
    if kind == "engine":
        return "unreferenced"
    return "experiment-candidate"


def _use(ext, duration):
    if ext == ".odb":
        return "daw"
    if duration is None:
        return "unknown"
    return "music" if duration >= MUSIC_SECONDS else "sound"


def _view(board):
    index = inventory.get(board)
    version, entries, meta, refs, _ = index.snapshot()
    key = (str(index.root), version)
    with _VIEW_LOCK:
        if _VIEW["key"] == key:
            return _VIEW["value"]
    root = index.root
    manifest = _manifest_refs(root)
    registry = _registry_text(root)
    referrers = inventory.referrers(index, version, refs)
    durations = _durations(root, entries)
    rows = []
    for rel, (ext, size, mtime_ns, scope, kind, meta_mtime) in entries.items():
        if ext not in LIST_EXTS:
            continue
        is_odb = ext == ".odb"
        info = (meta.get(rel) or [None, {}])[1] if meta_mtime is not None else {}
        duration = None if is_odb else durations.get(rel)
        rows.append({
            "name": rel.rsplit("/", 1)[-1], "path": rel, "extension": ext,
            "bytes": size, "modified": mtime_ns / 1e9, "scope": scope, "kind": kind,
            "duration": duration, "use": _use(ext, duration),
            "engineStatus": "project" if is_odb else _status(rel, kind, info.get("guid"), manifest, registry, referrers),
            "meta": {} if is_odb else {"meta": meta_mtime is not None, **info},
        })
    rows.sort(key=lambda r: r["path"].lower())
    value = {"rows": rows, "entries": entries}
    with _VIEW_LOCK:
        _VIEW["key"], _VIEW["value"] = key, value
    return value


def _in_place(view, row, query):
    """Rail position: scope + folder prefix + the top-entry state (正式在用 / 工程内未引用)."""
    e = view["entries"].get(row["path"])
    if e is None or not inventory.match_scope(e, query.get("scope") or "@all"):
        return False
    if not inventory.match_prefix(row["path"], query.get("prefix") or ""):
        return False
    state = query.get("state") or ""
    return not state or row["engineStatus"] == state


def _filter(view, query):
    use = query.get("use") or ""
    term = (query.get("q") or "").strip().lower()
    out = [r for r in view["rows"] if _in_place(view, r, query) and (not use or r["use"] == use) and (not term or term in r["path"].lower())]
    sort = query.get("sort") or "path"
    if sort == "modified":
        out.sort(key=lambda r: -r["modified"])
    elif sort == "size":
        out.sort(key=lambda r: -r["bytes"])
    elif sort == "duration":
        out.sort(key=lambda r: -(r["duration"] or 0))
    return out


def _folder_counts(matched, page):
    counts = dict.fromkeys({r["path"].rsplit("/", 1)[0] for r in page}, 0)
    for r in matched:
        parent = r["path"].rsplit("/", 1)[0]
        if parent in counts:
            counts[parent] += 1
    return counts


def list_assets(board, query):
    index = inventory.get(board)
    index.ensure()
    view = _view(board)
    rows = view["rows"]
    matched = _filter(view, query)
    page, offset, limit = inventory.paginate(matched, query, default_limit=100)
    probe = probing(index.root)
    here = [r for r in rows if _in_place(view, r, query)]
    uses = {u: 0 for u in USES}
    for r in here:
        if r["use"] in uses:
            uses[r["use"]] += 1
    states = {}
    for r in rows:
        states[r["engineStatus"]] = states.get(r["engineStatus"], 0) + 1
    return {
        "scan": index.status(), "total": len(rows), "matched": len(matched), "offset": offset, "limit": limit,
        "assets": page, "folderCounts": _folder_counts(matched, page), "muted": inventory.muted_scopes(index.root),
        "facets": {"scopes": inventory.scope_facets(view["entries"], LIST_EXTS), "states": states, "uses": uses, "inPlace": len(here)},
        "durations": probe,  # {done,total} while durations are still being read, else None
    }


def folders(board, query):
    index = inventory.get(board)
    _, entries, _, _, _ = index.snapshot()
    result = inventory.children(entries, LIST_EXTS, query.get("prefix") or "")
    result["muted"] = inventory.muted_scopes(index.root)
    return result


def request(board, route, query, payload):
    if route == "metrics" and payload is None:
        return audio_metrics(board, query.get("path", ""))
    if route in {"assets", "list"} and payload is None:
        return list_assets(board, query)
    if route == "folders" and payload is None:
        return folders(board, query)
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
