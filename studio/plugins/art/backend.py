"""Engine-independent art inventory with Unity metadata and GUID references.

The file walk lives in ``inventory.py`` (background thread + disk cache). This
module only joins the snapshot into art rows, filters and pages them, and
serves cached thumbnails so the grid never downloads full-size originals.
"""
from __future__ import annotations

import hashlib
import io
import re
import threading
from pathlib import Path

import inventory
from serve import Problem

ART_EXTS = inventory.ART_EXTS
TYPE_GROUPS = {
    "image": {".png", ".jpg", ".jpeg", ".webp", ".tga", ".psd", ".svg"},
    "material": {".mat"},
    "shader": {".shader", ".shadergraph"},
    "prefab": {".prefab"},
    "model": {".fbx", ".obj", ".glb"},
}
THUMB_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".tga", ".psd", ".gif"}
THUMB_SIZES = (160, 320, 640)
_THUMB_SLOTS = threading.Semaphore(4)
_VIEW = {"key": None, "value": None}
_VIEW_LOCK = threading.Lock()


def _engine(root: Path):
    version = next((p for p in (root / "ProjectSettings" / "ProjectVersion.txt", root / "Incremental/ProjectSettings/ProjectVersion.txt", root / "Roguelite/ProjectSettings/ProjectVersion.txt") if p.is_file()), None)
    godot = next((p for p in (root / "project.godot", root / "Incremental/project.godot") if p.is_file()), None)
    if version:
        text = version.read_text(encoding="utf-8-sig", errors="ignore")
        vm = re.search(r"m_EditorVersion:\s*(.+)", text)
        scenes = []
        build = version.parent / "EditorBuildSettings.asset"
        if build.is_file():
            scenes = re.findall(r"path:\s*(.+)", build.read_text(encoding="utf-8-sig", errors="ignore"))
        return {"kind": "Unity", "version": vm.group(1).strip() if vm else None, "scenes": scenes}
    if godot:
        text = godot.read_text(encoding="utf-8-sig", errors="ignore")
        vm = re.search(r"config/version=\"([^\"]+)", text)
        return {"kind": "Godot", "version": vm.group(1) if vm else None}
    return {"kind": "Unknown", "version": None}


def _canonical(root: Path):
    for rel in ("Docs/Shared/canonical-registry.json", ".workbench/canonical-registry.json", "canonical-registry.json"):
        if (root / rel).is_file():
            return rel
    return None


def _view(board):
    """Join the index snapshot into art rows; memoized per index version."""
    index = inventory.get(board)
    version, entries, meta, refs, dims = index.snapshot()
    key = (str(index.root), version)
    with _VIEW_LOCK:
        if _VIEW["key"] == key:
            return _VIEW["value"]
    root = index.root
    engine = _engine(root)
    referrers = inventory.referrers(index, version, refs)
    rows = []
    for rel, (ext, size, mtime_ns, scope, kind, meta_mtime) in entries.items():
        if ext not in ART_EXTS:
            continue
        info = (meta.get(rel) or [None, {}])[1] if meta_mtime is not None else {}
        guid = info.get("guid")
        users = referrers.get(guid.lower(), []) if guid else []
        users = [u for u in users if u != rel]
        if kind != "engine":
            state = "outside"
        else:
            state = "engine-referenced" if users else "orphan"
        anomalies = ["missing-meta"] if kind == "engine" and engine["kind"] == "Unity" and meta_mtime is None else []
        d = dims.get(rel)
        dimensions = d[2] if d and d[0] == size and d[1] == mtime_ns else None
        if dimensions and info:
            try: max_size = int(info.get("maxTextureSize") or 2048)
            except (TypeError, ValueError): max_size = 2048
            if max(dimensions) > max_size: anomalies.append("oversized")
        rows.append({
            "path": rel, "name": rel.rsplit("/", 1)[-1], "extension": ext, "bytes": size,
            "modified": mtime_ns / 1e9, "scope": scope, "kind": kind,
            "dimensions": dimensions,
            "guid": guid, "referenceCount": len(users), "engineStatus": state, "anomalies": anomalies,
            "_meta": info, "_refs": users,
        })
    rows.sort(key=lambda r: r["path"].lower())
    value = {"rows": rows, "by_path": {r["path"]: r for r in rows}, "engine": engine, "canonical": _canonical(root), "entries": entries}
    with _VIEW_LOCK:
        _VIEW["key"], _VIEW["value"] = key, value
    return value


def _public(row):
    return {k: v for k, v in row.items() if not k.startswith("_")}


def _in_view(view, row, query):
    e = view["entries"].get(row["path"])
    return e is not None and inventory.match_scope(e, query.get("scope", "@engine")) and inventory.match_prefix(row["path"], query.get("prefix") or "")


def _filter(view, query):
    group = TYPE_GROUPS.get(query.get("type") or "")
    state = query.get("state") or ""
    term = (query.get("q") or "").strip().lower()
    out = []
    for row in view["rows"]:
        if not _in_view(view, row, query):
            continue
        if group and row["extension"] not in group:
            continue
        if state == "missing-meta":
            if "missing-meta" not in row["anomalies"]:
                continue
        elif state == "oversized":
            if "oversized" not in row["anomalies"]:
                continue
        elif state and row["engineStatus"] != state:
            continue
        if term and term not in row["path"].lower():
            continue
        out.append(row)
    sort = query.get("sort") or "path"
    if sort == "modified":
        out.sort(key=lambda r: -r["modified"])
    elif sort == "size":
        out.sort(key=lambda r: -r["bytes"])
    return out


def _facets(view, query):
    in_scope = [r for r in view["rows"] if _in_view(view, r, query)]
    group = TYPE_GROUPS.get(query.get("type") or "")
    typed = [r for r in in_scope if not group or r["extension"] in group]
    types = {name: sum(r["extension"] in exts for r in in_scope) for name, exts in TYPE_GROUPS.items()}
    # Issue counts follow the selected type so the chips match what the grid will show.
    states = {
        "all": len(typed),
        "engine-referenced": sum(r["engineStatus"] == "engine-referenced" for r in typed),
        "orphan": sum(r["engineStatus"] == "orphan" for r in typed),
        "outside": sum(r["engineStatus"] == "outside" for r in typed),
        "missing-meta": sum("missing-meta" in r["anomalies"] for r in typed),
        "oversized": sum("oversized" in r["anomalies"] for r in typed),
    }
    return {"scopes": inventory.scope_facets(view["entries"], ART_EXTS), "types": types, "states": states, "inScope": len(in_scope)}


def _folder_counts(matched, page):
    wanted = {r["path"].rsplit("/", 1)[0] for r in page}
    counts = dict.fromkeys(wanted, 0)
    for r in matched:
        parent = r["path"].rsplit("/", 1)[0]
        if parent in counts:
            counts[parent] += 1
    return counts


def list_assets(board, query):
    index = inventory.get(board)
    index.ensure()
    view = _view(board)
    matched = _filter(view, query)
    page, offset, limit = inventory.paginate(matched, query)
    rows = view["rows"]
    return {
        "engine": view["engine"], "canonicalRegistry": view["canonical"], "scan": index.status(),
        "total": len(rows), "referenced": sum(r["engineStatus"] == "engine-referenced" for r in rows),
        "orphans": sum(r["engineStatus"] == "orphan" for r in rows),
        "matched": len(matched), "offset": offset, "limit": limit,
        "items": [_public(r) for r in page], "facets": _facets(view, query),
        "folderCounts": _folder_counts(matched, page), "muted": inventory.muted_scopes(index.root),
    }


def _ref_kind(rel):
    ext = rel.rsplit(".", 1)[-1].lower()
    return {"unity": "scene", "tscn": "scene", "prefab": "prefab"}.get(ext, "other")


def detail(board, rel):
    view = _view(board)
    row = view["by_path"].get(rel)
    if row is None:
        raise Problem("资产不在索引中，请重新扫描。", 404)
    dims = row["dimensions"] or inventory.get(board).dimensions(rel)
    groups = {"scene": [], "prefab": [], "other": []}
    for ref in row["_refs"]:
        groups[_ref_kind(ref)].append(ref)
    return {**_public(row), "dimensions": dims, "meta": row["_meta"], "references": row["_refs"], "referenceGroups": groups}


def folders(board, query):
    index = inventory.get(board)
    _, entries, _, _, _ = index.snapshot()
    result = inventory.children(entries, ART_EXTS, query.get("prefix") or "")
    result["muted"] = inventory.muted_scopes(index.root)
    return result


def thumbnail(board, rel, width):
    path = board.file(rel)
    ext = path.suffix.lower()
    if ext == ".svg":
        return path.read_bytes(), "image/svg+xml"
    if ext not in THUMB_EXTS:
        raise Problem("此类型没有缩略图。", 415)
    size = min(THUMB_SIZES, key=lambda s: abs(s - width))
    st = path.stat()
    digest = hashlib.sha1(f"{rel}:{st.st_size}:{st.st_mtime_ns}:{size}".encode()).hexdigest()
    target = inventory.cache_dir(board.root) / "thumbs" / digest[:2] / (digest + ".webp")
    if target.is_file():
        return target.read_bytes(), "image/webp"
    try:
        from PIL import Image
    except ImportError:
        return path.read_bytes(), {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif"}.get(ext, "image/png")
    with _THUMB_SLOTS:
        with Image.open(path) as image:
            image.draft("RGB", (size, size))
            image.thumbnail((size, size))
            if image.mode not in ("RGB", "RGBA"):
                image = image.convert("RGBA")
            buffer = io.BytesIO()
            image.save(buffer, "WEBP", quality=82, method=4)
    data = buffer.getvalue()
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".tmp")
    tmp.write_bytes(data)
    tmp.replace(target)
    return data, "image/webp"


def request(board, route, query, payload):
    if route == "assets" and payload is None:
        return list_assets(board, query)
    if route == "status" and payload is None:
        return inventory.get(board).status()
    if route == "detail" and payload is None:
        return detail(board, query.get("path", ""))
    if route == "folders" and payload is None:
        return folders(board, query)
    if route == "thumb" and payload is None:
        try:
            width = int(query.get("w") or 160)
        except ValueError:
            width = 160
        return thumbnail(board, query.get("path", ""), width)
    if route in {"collect", "scan"} and payload is not None:
        inventory.get(board).refresh()
        return inventory.get(board).status()
    if route == "badge" and payload is None:
        return {"count": len(_view(board)["rows"])}
    raise Problem("美术接口不存在。", 404)
