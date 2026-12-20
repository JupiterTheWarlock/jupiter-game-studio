"""Shared background file index for the asset views (Art, Audio).

One walk per project feeds every asset plugin. The last finished index is kept on
disk, so reopening the studio shows the previous inventory at once while a
refresh runs in a worker thread and reports progress through ``status()``.

Conventions that are easy to get wrong:
* Paths are project-relative POSIX strings; callers must still resolve files
  through ``board.file`` before reading them.
* Junctions and symlinks are never followed. Some projects mirror category
  folders with junctions, which would otherwise double the walk.
* Unity ``.meta`` parsing and GUID reference extraction only run for engine
  roots; copies of a project inside Experiments must not count as engine use.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import struct
import threading
import time
from pathlib import Path

INDEX_VERSION = 3
SKIP_DIRS = {".git", "library", "temp", "logs", "obj", "build", "builds", "node_modules", "__pycache__", ".vs", "packagecache"}
ART_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".tga", ".psd", ".svg", ".shader", ".shadergraph", ".mat", ".fbx", ".obj", ".glb", ".prefab"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".tga", ".psd", ".gif"}
AUDIO_EXTS = {".ogg", ".wav", ".mp3", ".flac", ".aif", ".aiff", ".m4a", ".opus"}
REF_EXTS = {".unity", ".prefab", ".asset", ".mat", ".controller", ".tscn", ".tres"}
TRACKED_EXTS = ART_EXTS | AUDIO_EXTS | REF_EXTS | {".odb"}
ENGINE_ROOTS = ("Assets", "assets", "Incremental/Assets", "Roguelite/Assets", "res")
EXTRA_ROOTS = ("Docs", ".workbench", "Experiments", "experiments")
META_KEYS = (
    "textureType", "spriteMode", "spritePixelsToUnits", "maxTextureSize", "filterMode", "textureCompression", "alphaIsTransparency",
    "loadType", "compressionQuality", "preloadAudioData", "loadInBackground", "ambisonic", "compressionFormat",
)
GUID_RE = re.compile(rb"guid:\s*([0-9a-f]{32})", re.I)
REFRESH_AFTER_SECONDS = 600
CACHE_HOME = Path.home() / ".jupiter-game-studio" / "cache"


def cache_dir(root) -> Path:
    key = hashlib.sha256(str(Path(root).resolve()).encode()).hexdigest()[:20]
    return CACHE_HOME / key


def muted_scopes(root) -> list[str]:
    """Read optional weak-display scopes from project-local workbench config."""
    path = Path(root).resolve() / ".workbench" / "studio.json"
    try: data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError): return []
    values = ((data.get("inventory") or {}).get("muted") if isinstance(data, dict) else None)
    if not isinstance(values, list): return []
    out = []
    for value in values:
        if isinstance(value, str) and value.strip(): out.append(value.strip().replace("\\", "/").strip("/"))
    return out


def _is_link(entry) -> bool:
    try:
        if entry.is_symlink():
            return True
        junction = getattr(entry, "is_junction", None)
        return bool(junction and junction())
    except OSError:
        return True


def _roots(root: Path):
    """Return (scope, absolute path, kind) for every existing scan root."""
    out = []
    for kind, names in (("engine", ENGINE_ROOTS), ("extra", EXTRA_ROOTS)):
        for rel in names:
            path = root / rel
            # Windows folders are case-insensitive: "Assets" and "assets" are one root.
            if path.is_dir() and not any(r[1].samefile(path) for r in out):
                out.append((rel, path, kind))
    return out or [(".", root, "extra")]


def _scope_for(root_scope: str, kind: str, rel: str) -> str:
    """Engine roots stay whole; extra roots split by their first sub-folder."""
    if kind == "engine" or root_scope == ".":
        return root_scope
    rest = rel[len(root_scope) + 1:]
    head = rest.split("/", 1)[0] if "/" in rest else ""
    return f"{root_scope}/{head}" if head else root_scope


def _walk(base: Path):
    stack = [str(base)]
    while stack:
        current = stack.pop()
        try:
            iterator = os.scandir(current)
        except OSError:
            continue
        files = {}
        with iterator:
            for entry in iterator:
                try:
                    if entry.is_dir(follow_symlinks=False):
                        if _is_link(entry) or entry.name.lower() in SKIP_DIRS or entry.name.startswith("."):
                            continue
                        stack.append(entry.path)
                    elif not _is_link(entry):
                        files[entry.name] = entry
                except OSError:
                    continue
        yield current, files


def read_dimensions(path: Path):
    try:
        with path.open("rb") as f:
            head = f.read(32)
            if head.startswith(b"\x89PNG") and len(head) >= 24:
                return list(struct.unpack(">II", head[16:24]))
            if head.startswith(b"GIF") and len(head) >= 10:
                return [int.from_bytes(head[6:8], "little"), int.from_bytes(head[8:10], "little")]
            if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
                f.seek(12)
                chunk = f.read(30)
                if chunk[:4] == b"VP8X":
                    return [int.from_bytes(chunk[12:15], "little") + 1, int.from_bytes(chunk[15:18], "little") + 1]
                if chunk[:4] == b"VP8 ":
                    return [int.from_bytes(chunk[14:16], "little") & 0x3FFF, int.from_bytes(chunk[16:18], "little") & 0x3FFF]
                return None
            if head.startswith(b"\xff\xd8"):
                f.seek(2)
                while True:
                    marker = f.read(2)
                    if len(marker) < 2 or marker[0] != 0xFF:
                        return None
                    length = int.from_bytes(f.read(2), "big")
                    if 0xC0 <= marker[1] <= 0xCF and marker[1] not in (0xC4, 0xC8, 0xCC):
                        f.read(1)
                        h, w = int.from_bytes(f.read(2), "big"), int.from_bytes(f.read(2), "big")
                        return [w, h]
                    f.seek(max(0, length - 2), 1)
    except OSError:
        pass
    return None


def _parse_meta(path: str):
    try:
        with open(path, "r", encoding="utf-8-sig", errors="ignore") as f:
            text = f.read(65536)
    except OSError:
        return None
    info = {}
    m = re.search(r"^guid:\s*([0-9a-f]+)", text, re.I | re.M)
    if m:
        info["guid"] = m.group(1)
    for key in META_KEYS:
        m = re.search(rf"^\s*{key}:\s*(.+?)\s*$", text, re.M)
        if m:
            info[key] = m.group(1).strip()
    return info


class ProjectIndex:
    def __init__(self, root):
        self.root = Path(root).resolve()
        self.path = cache_dir(self.root) / "index.json"
        self.lock = threading.Lock()
        self.thread = None
        # rel -> [ext, size, mtime_ns, scope, kind, meta_mtime_ns|None]
        self.entries: dict[str, list] = {}
        self.meta: dict[str, list] = {}  # rel -> [meta_mtime_ns, info]
        self.refs: dict[str, list] = {}  # rel -> [size, mtime_ns, [guid...]]
        self.dims: dict[str, list] = {}  # rel -> [size, mtime_ns, [w, h] | None]
        self.version = 0
        self.state = "empty"
        self.scanned = 0
        self.last_scanned = 0
        self.current = ""
        self.started_at = None
        self.finished_at = None
        self.error = None
        self.session_scanned = False
        self._load()

    # ── persistence ──
    def _load(self):
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        if data.get("version") != INDEX_VERSION or data.get("root") != str(self.root):
            return
        self.entries = data.get("entries") or {}
        self.meta = data.get("meta") or {}
        self.refs = data.get("refs") or {}
        self.dims = data.get("dims") or {}
        self.last_scanned = int(data.get("scanned") or 0)
        self.finished_at = data.get("finishedAt")
        self.state = "cached"
        self.version = 1

    def _save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.lock:
            data = {
                "version": INDEX_VERSION, "root": str(self.root), "scanned": self.last_scanned,
                "finishedAt": self.finished_at, "entries": dict(self.entries), "meta": dict(self.meta),
                "refs": dict(self.refs), "dims": dict(self.dims),
            }
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        tmp = self.path.with_suffix(f".tmp.{os.getpid()}.{threading.get_ident()}")
        tmp.write_text(text, encoding="utf-8")
        tmp.replace(self.path)

    # ── public API ──
    def status(self) -> dict:
        with self.lock:
            scanning = self.state == "scanning"
            progress = None
            if scanning and self.last_scanned:
                progress = min(0.99, self.scanned / self.last_scanned)
            return {
                "state": self.state, "scanning": scanning, "scanned": self.scanned,
                "expected": self.last_scanned or None, "progress": progress, "current": self.current,
                "startedAt": self.started_at, "finishedAt": self.finished_at, "version": self.version,
                "error": self.error,
            }

    def ensure(self):
        """Start a refresh when this process has not scanned yet or the result is old."""
        with self.lock:
            alive = self.thread is not None and self.thread.is_alive()
            stale = not self.session_scanned or (self.finished_at or 0) < time.time() - REFRESH_AFTER_SECONDS
        if not alive and stale:
            self.refresh()

    def refresh(self, wait=False):
        with self.lock:
            if self.thread is None or not self.thread.is_alive():
                self.state = "scanning"
                self.scanned = 0
                self.started_at = time.time()
                self.error = None
                self.thread = threading.Thread(target=self._run, name="studio-index", daemon=True)
                self.thread.start()
            thread = self.thread
        if wait:
            thread.join()

    def snapshot(self):
        """Return (version, entries copy, meta copy, refs copy, dims copy)."""
        with self.lock:
            return self.version, dict(self.entries), dict(self.meta), dict(self.refs), dict(self.dims)

    def dimensions(self, rel: str):
        with self.lock:
            entry = self.entries.get(rel)
            cached = self.dims.get(rel)
        if not entry or entry[0] not in IMAGE_EXTS:
            return None
        if cached and cached[0] == entry[1] and cached[1] == entry[2]:
            return cached[2]
        value = read_dimensions(self.root / rel)
        with self.lock:
            self.dims[rel] = [entry[1], entry[2], value]
        return value

    # ── worker ──
    def _run(self):
        try:
            roots = _roots(self.root)
            seen_scopes = set()
            changed = False
            for root_scope, base, kind in roots:
                with self.lock:
                    self.current = root_scope
                found = self._scan_root(root_scope, base, kind)
                seen_scopes.add(root_scope)
                with self.lock:
                    previous = {rel: e for rel, e in self.entries.items() if self._root_of(rel, e) == root_scope}
                    # Only publish a new version when the root really changed, so open
                    # views do not reload (and re-fetch thumbnails) after a no-op rescan.
                    if previous != found:
                        for rel in previous:
                            if rel not in found:
                                del self.entries[rel]
                        self.entries.update(found)
                        self.version += 1
                        changed = True
            with self.lock:
                gone = [rel for rel, e in self.entries.items() if self._root_of(rel, e) not in seen_scopes]
                for rel in gone:
                    del self.entries[rel]
                for table in (self.meta, self.refs, self.dims):
                    for rel in [rel for rel in table if rel not in self.entries]:
                        del table[rel]
                self.last_scanned = self.scanned
                self.finished_at = time.time()
                self.state = "ready"
                self.current = ""
                self.session_scanned = True
                if gone:
                    self.version += 1
                    changed = True
            if changed or not self.path.is_file():
                self._save()
        except Exception as error:  # keep the previous snapshot visible on failure
            with self.lock:
                self.state = "error"
                self.error = str(error)
                self.session_scanned = True
                self.finished_at = time.time()

    @staticmethod
    def _root_of(rel: str, entry: list) -> str:
        scope, kind = entry[3], entry[4]
        if kind == "engine" or scope == ".":
            return scope
        return scope.split("/", 1)[0]

    def _scan_root(self, root_scope: str, base: Path, kind: str) -> dict:
        found = {}
        root_str = str(self.root)
        cut = len(root_str) + 1
        engine = kind == "engine"
        counter = 0
        for current, files in _walk(base):
            counter += len(files)
            for name, entry in files.items():
                ext = os.path.splitext(name)[1].lower()
                if ext not in TRACKED_EXTS:
                    continue
                try:
                    st = entry.stat()
                except OSError:
                    continue
                rel = entry.path[cut:].replace("\\", "/")
                meta_mtime = None
                if engine and ext in (ART_EXTS | AUDIO_EXTS):
                    meta_entry = files.get(name + ".meta")
                    if meta_entry is not None:
                        try:
                            meta_mtime = meta_entry.stat().st_mtime_ns
                        except OSError:
                            meta_mtime = None
                        if meta_mtime is not None:
                            with self.lock:
                                cached = self.meta.get(rel)
                            if not cached or cached[0] != meta_mtime:
                                info = _parse_meta(meta_entry.path)
                                if info is not None:
                                    with self.lock:
                                        self.meta[rel] = [meta_mtime, info]
                if engine and ext in REF_EXTS:
                    with self.lock:
                        cached = self.refs.get(rel)
                    if not cached or cached[0] != st.st_size or cached[1] != st.st_mtime_ns:
                        try:
                            with open(entry.path, "rb") as f:
                                guids = sorted({g.decode().lower() for g in GUID_RE.findall(f.read())})
                        except OSError:
                            guids = []
                        with self.lock:
                            self.refs[rel] = [st.st_size, st.st_mtime_ns, guids]
                if engine and ext in IMAGE_EXTS:
                    with self.lock:
                        cached = self.dims.get(rel)
                    if not cached or cached[0] != st.st_size or cached[1] != st.st_mtime_ns:
                        value = read_dimensions(Path(entry.path))
                        with self.lock:
                            self.dims[rel] = [st.st_size, st.st_mtime_ns, value]
                found[rel] = [ext, st.st_size, st.st_mtime_ns, _scope_for(root_scope, kind, rel), kind, meta_mtime]
            if counter >= 500:
                with self.lock:
                    self.scanned += counter
                counter = 0
        with self.lock:
            self.scanned += counter
        return found


_INDEXES: dict[str, ProjectIndex] = {}
_INDEXES_LOCK = threading.Lock()


def get(board) -> ProjectIndex:
    root = str(Path(board.root).resolve())
    with _INDEXES_LOCK:
        index = _INDEXES.get(root)
        if index is None:
            index = _INDEXES[root] = ProjectIndex(root)
        return index


def paginate(items: list, query: dict, default_limit=120, max_limit=500):
    try:
        offset = max(0, int(query.get("offset") or 0))
    except ValueError:
        offset = 0
    try:
        limit = min(max_limit, max(1, int(query.get("limit") or default_limit)))
    except ValueError:
        limit = default_limit
    return items[offset:offset + limit], offset, limit


def scope_facets(entries: dict, exts: set) -> list:
    counts: dict[tuple, int] = {}
    for rel, e in entries.items():
        if e[0] in exts:
            key = (e[3], e[4])
            counts[key] = counts.get(key, 0) + 1
    order = {"engine": 0, "extra": 1}
    return [
        {"id": scope, "kind": kind, "count": count}
        for (scope, kind), count in sorted(counts.items(), key=lambda kv: (order.get(kv[0][1], 2), kv[0][0].lower()))
    ]


def match_scope(entry: list, scope: str) -> bool:
    if not scope or scope == "@all":
        return True
    if scope == "@engine":
        return entry[4] == "engine"
    if scope == "@extra":
        return entry[4] != "engine"
    return entry[3] == scope or entry[3].startswith(scope + "/")


def match_prefix(rel: str, prefix: str) -> bool:
    """Folder filter shared by asset views; "" and "." mean the whole project."""
    return not prefix or prefix == "." or rel.startswith(prefix.rstrip("/") + "/")


def children(entries: dict, exts: set, prefix: str) -> dict:
    """Immediate sub-folders of ``prefix`` with file counts (lazy folder tree)."""
    base = "" if prefix in ("", ".") else prefix.rstrip("/") + "/"
    folders: dict[str, int] = {}
    files = 0
    for rel, e in entries.items():
        if e[0] not in exts or not rel.startswith(base):
            continue
        rest = rel[len(base):]
        if "/" in rest:
            head = rest.split("/", 1)[0]
            folders[head] = folders.get(head, 0) + 1
        else:
            files += 1
    return {
        "prefix": prefix,
        "files": files,
        "folders": [{"name": n, "path": base + n, "count": c} for n, c in sorted(folders.items(), key=lambda kv: (-kv[1], kv[0].lower()))],
    }


_REFERRERS = {"key": None, "value": None}
_REFERRERS_LOCK = threading.Lock()


def referrers(index: "ProjectIndex", version: int, refs: dict) -> dict:
    """GUID -> files that mention it, memoized per index version (Art and Audio share it)."""
    key = (str(index.root), version)
    with _REFERRERS_LOCK:
        if _REFERRERS["key"] == key:
            return _REFERRERS["value"]
    value: dict[str, list] = {}
    for rel, (_, _, guids) in refs.items():
        for guid in guids:
            value.setdefault(guid, []).append(rel)
    with _REFERRERS_LOCK:
        _REFERRERS["key"], _REFERRERS["value"] = key, value
    return value
