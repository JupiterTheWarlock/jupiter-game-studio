"""Persistent local multi-project registry for Jupiter Game Studio."""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import secrets
from pathlib import Path

CONFIG_DIR = Path.home() / ".jupiter-game-studio"
CONFIG_FILE = CONFIG_DIR / "projects.json"

IGNORED_DIRS = {
    ".git", ".svn", ".hg", "node_modules", "Library", "Temp", "Logs",
    "Obj", "obj", "bin", "Build", "Builds", ".vs", ".idea", ".vscode",
    "__pycache__", ".utmp",
}
SUGGESTED_FOLDERS = [
    "tasks.md", "Docs", "docs", "Experiments", "experiments",
    "Design", "design", "Assets", "assets", "src", "tools",
]
REGISTRY_CANDIDATES = (
    "Docs/Shared/canonical-registry.json",
    ".workbench/canonical-registry.json",
    "canonical-registry.json",
)
PUBLISHING_MANIFEST = "Docs/Shared/Publishing/publishing-manifest.json"
ICON_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".ico"}


def normalize_icon(root: Path, icon) -> str | None:
    """Return a project-relative image path for the project icon, or None to clear it.

    The icon is served through the active project's /api/file route, so it must stay
    inside the project root.
    """
    if icon is None or (isinstance(icon, str) and not icon.strip()):
        return None
    if not isinstance(icon, str):
        raise ValueError("项目图标路径无效。")
    raw = Path(icon.strip().replace("\\", "/"))
    path = (raw if raw.is_absolute() else root / raw).resolve()
    if not path.is_relative_to(root):
        raise ValueError("项目图标需要放在项目目录内。")
    if path.suffix.lower() not in ICON_SUFFIXES or not path.is_file():
        raise ValueError(f"找不到项目图标图片：{path}")
    return path.relative_to(root).as_posix()


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", str(name or "").lower()).strip("-")[:32]
    return slug or "project"


def normalize_root(root_path: str) -> Path:
    if not isinstance(root_path, str) or not root_path.strip():
        raise ValueError("请提供项目目录路径。")
    resolved = Path(root_path.strip()).expanduser().resolve()
    if not resolved.exists() or not resolved.is_dir():
        raise ValueError(f"目录不存在：{resolved}")
    return resolved


def normalize_folders(root: Path, folders) -> list[str]:
    if not isinstance(folders, list):
        return []
    result: list[str] = []
    seen: set[str] = set()
    for raw in folders:
        if not isinstance(raw, str):
            continue
        cleaned = raw.strip().replace("\\", "/").strip("/")
        if not cleaned or cleaned == "." or ".." in cleaned.split("/"):
            continue
        abs_path = (root / cleaned).resolve()
        if not abs_path.is_relative_to(root):
            continue
        if cleaned not in seen:
            seen.add(cleaned)
            result.append(cleaned)
    return result


def detect_capabilities(root: Path) -> dict:
    if not root.exists() or not root.is_dir():
        return {
            "exists": False,
            "hasTasks": False,
            "hasPublishing": False,
            "canonicalRegistryPath": None,
            "topFolders": [],
            "suggestedFolders": [],
        }

    top_folders: list[str] = []
    try:
        for entry in sorted(root.iterdir(), key=lambda p: p.name.lower()):
            if entry.is_dir() and entry.name not in IGNORED_DIRS and not entry.name.startswith("."):
                top_folders.append(entry.name)
    except OSError:
        top_folders = []

    has_tasks = (root / "tasks.md" / "todo").is_dir() or (root / "tasks.md" / "done").is_dir()
    has_publishing = (root / PUBLISHING_MANIFEST).is_file()
    canonical_rel = next((rel for rel in REGISTRY_CANDIDATES if (root / rel).is_file()), None)

    suggested = [name for name in SUGGESTED_FOLDERS if name in top_folders]
    if not suggested:
        suggested = top_folders[:6]

    return {
        "exists": True,
        "hasTasks": has_tasks,
        "hasPublishing": has_publishing,
        "canonicalRegistryPath": canonical_rel,
        "topFolders": top_folders,
        "suggestedFolders": suggested,
    }


def _read_state() -> dict:
    try:
        if not CONFIG_FILE.is_file():
            return {"version": 1, "activeProjectId": None, "projects": []}
        raw = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        projects = [
            p for p in (raw.get("projects") or [])
            if isinstance(p, dict) and isinstance(p.get("id"), str) and isinstance(p.get("name"), str) and isinstance(p.get("root"), str)
        ]
        active = raw.get("activeProjectId")
        if not isinstance(active, str) or not any(p["id"] == active for p in projects):
            active = projects[0]["id"] if projects else None
        return {"version": 1, "activeProjectId": active, "projects": projects}
    except (OSError, ValueError):
        return {"version": 1, "activeProjectId": None, "projects": []}


def _write_state(state: dict) -> None:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    tmp = CONFIG_FILE.with_suffix(f".tmp.{os.getpid()}")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(CONFIG_FILE)


def _enrich(project: dict) -> dict:
    root = Path(project["root"])
    caps = detect_capabilities(root)
    folders = project.get("inspectFolders")
    if not isinstance(folders, list) or not folders:
        folders = caps["suggestedFolders"]
    return {**project, "inspectFolders": folders, "capabilities": caps}


def list_projects() -> dict:
    state = _read_state()
    return {
        "activeProjectId": state["activeProjectId"],
        "configPath": str(CONFIG_FILE),
        "projects": [_enrich(p) for p in state["projects"]],
    }


def get_project(project_id: str | None = None) -> dict | None:
    state = _read_state()
    target_id = project_id or state["activeProjectId"]
    for p in state["projects"]:
        if p["id"] == target_id:
            return _enrich(p)
    return None


def register_project(name: str, root: str, inspect_folders=None, activate: bool = True, icon=None) -> dict:
    resolved = normalize_root(root)
    trimmed = str(name or resolved.name).strip()[:120]
    if not trimmed:
        raise ValueError("请填写项目名称。")
    state = _read_state()
    caps = detect_capabilities(resolved)
    folders = normalize_folders(resolved, inspect_folders) if inspect_folders is not None else caps["suggestedFolders"]
    icon_rel = normalize_icon(resolved, icon) if icon is not None else None

    now = dt.datetime.now(dt.timezone.utc).isoformat()
    existing_idx = next(
        (i for i, p in enumerate(state["projects"]) if str(Path(p["root"]).resolve()).lower() == str(resolved).lower()),
        None,
    )
    if existing_idx is not None:
        prev = state["projects"][existing_idx]
        saved = {
            **prev,
            "name": trimmed,
            "root": str(resolved),
            # Re-registering without inspectFolders keeps the saved selection.
            "inspectFolders": folders if inspect_folders is not None else prev.get("inspectFolders") or folders,
            "updatedAt": now,
        }
        if icon is not None:
            saved["icon"] = icon_rel
        state["projects"][existing_idx] = saved
    else:
        pid = _slugify(trimmed)
        if any(p["id"] == pid for p in state["projects"]):
            pid = f"{pid}-{secrets.token_hex(2)}"
        saved = {
            "id": pid,
            "name": trimmed,
            "root": str(resolved),
            "inspectFolders": folders,
            "createdAt": now,
            "updatedAt": now,
        }
        if icon_rel:
            saved["icon"] = icon_rel
        state["projects"].append(saved)

    if activate or not state["activeProjectId"]:
        state["activeProjectId"] = saved["id"]
    _write_state(state)
    return {
        "project": _enrich(saved),
        "activeProjectId": state["activeProjectId"],
        "projects": [_enrich(p) for p in state["projects"]],
    }


def update_project(project_id: str, name=None, root=None, inspect_folders=None, icon=None) -> dict:
    state = _read_state()
    idx = next((i for i, p in enumerate(state["projects"]) if p["id"] == project_id), None)
    if idx is None:
        raise ValueError(f"找不到项目：{project_id}")
    prev = state["projects"][idx]
    resolved = normalize_root(root) if root is not None else Path(prev["root"]).resolve()
    next_name = str(name if name is not None else prev["name"]).strip()[:120]
    if not next_name:
        raise ValueError("请填写项目名称。")
    folders = (
        normalize_folders(resolved, inspect_folders)
        if inspect_folders is not None
        else prev.get("inspectFolders", [])
    )
    saved = {
        **prev,
        "name": next_name,
        "root": str(resolved),
        "inspectFolders": folders,
        "updatedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
    }
    if icon is not None:
        saved["icon"] = normalize_icon(resolved, icon)
    state["projects"][idx] = saved
    _write_state(state)
    return {
        "project": _enrich(saved),
        "activeProjectId": state["activeProjectId"],
        "projects": [_enrich(p) for p in state["projects"]],
    }


def set_active(project_id: str) -> dict:
    state = _read_state()
    if not any(p["id"] == project_id for p in state["projects"]):
        raise ValueError(f"找不到项目：{project_id}")
    state["activeProjectId"] = project_id
    _write_state(state)
    return list_projects()


def remove_project(project_id: str) -> dict:
    state = _read_state()
    remaining = [p for p in state["projects"] if p["id"] != project_id]
    if len(remaining) == len(state["projects"]):
        raise ValueError(f"找不到项目：{project_id}")
    state["projects"] = remaining
    if state["activeProjectId"] == project_id:
        state["activeProjectId"] = remaining[0]["id"] if remaining else None
    _write_state(state)
    return list_projects()
