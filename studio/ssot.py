"""Generic local canonical-registry verification and optional OpenViking health check."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

from serve import Problem

REGISTRY_CANDIDATES = (
    "Docs/Shared/canonical-registry.json",
    ".workbench/canonical-registry.json",
    "canonical-registry.json",
)
IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp"}
_NO_PROXY_OPENER = build_opener(ProxyHandler({}))
_REGISTRY_CACHE: dict[str, object] = {"key": None, "value": None}


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(262144):
            digest.update(chunk)
    return digest.hexdigest()


def _find_registry(root: Path) -> Path | None:
    for rel in REGISTRY_CANDIDATES:
        candidate = root / rel
        if candidate.is_file():
            return candidate
    return None


def _verify_variants(root: Path, variants: list[dict], local_only: bool) -> tuple[bool, str | None]:
    for var in variants:
        vpath_str = str(var.get("path") or "")
        if not vpath_str or "/Archive/" in f"/{vpath_str}/":
            return False, "变体路径非法"
        vtarget = root / vpath_str
        if not vtarget.exists():
            if local_only:
                continue
            return False, "变体缺失"
        if vtarget.is_file() and var.get("sha256"):
            if _sha256_file(vtarget) != var["sha256"]:
                return False, "变体哈希漂移"
    return True, None


def inspect_registry(root: Path) -> dict:
    reg_path = _find_registry(root)
    if not reg_path:
        return {
            "exists": False,
            "ok": False,
            "total": 0,
            "ok_count": 0,
            "errors": ["缺少 canonical-registry.json"],
            "slots": [],
        }

    stat = reg_path.stat()
    cache_key = (str(reg_path), stat.st_mtime_ns, stat.st_size)
    if _REGISTRY_CACHE["key"] == cache_key and isinstance(_REGISTRY_CACHE["value"], dict):
        return _REGISTRY_CACHE["value"]

    data = json.loads(reg_path.read_text(encoding="utf-8"))
    raw_slots = data.get("slots") if isinstance(data.get("slots"), list) else []
    checked = []
    errors = []
    ok_count = 0

    for item in raw_slots:
        sid = str(item.get("id") or "")
        rel = str(item.get("active_path") or "")
        kind = str(item.get("kind") or "file")
        local_only = bool(item.get("local_machine_only"))
        variants = item.get("variants") if isinstance(item.get("variants"), list) else []
        target = root / rel if rel else None
        exists = bool(target and target.exists())
        slot_ok = True
        status = "完好"

        if not rel or "/Archive/" in f"/{rel}/":
            slot_ok = False
            status = "路径非法"
        elif not exists:
            if local_only:
                status = "本机留档未检出"
            else:
                slot_ok = False
                status = "文件缺失"
        elif kind == "file":
            if not target.is_file():
                slot_ok = False
                status = "类型不符"
            elif item.get("sha256") and _sha256_file(target) != item["sha256"]:
                slot_ok = False
                status = "哈希漂移"
        elif kind == "directory" and not target.is_dir():
            slot_ok = False
            status = "类型不符"

        if slot_ok and variants:
            v_ok, v_err = _verify_variants(root, variants, local_only)
            if not v_ok:
                slot_ok = False
                status = v_err or "变体异常"

        if slot_ok:
            ok_count += 1
        else:
            errors.append(f"{sid or rel}: {status}")

        preview_image = None
        if kind == "file" and exists and target and target.suffix.lower() in IMAGE_SUFFIXES:
            preview_image = rel

        checked.append(
            {
                "id": sid,
                "title": str(item.get("title") or item.get("label") or sid or rel),
                "group": str(item.get("domain") or "正式资产"),
                "active_path": rel,
                "kind": kind,
                "sha256": item.get("sha256") or "",
                "exists": exists,
                "ok": slot_ok,
                "status": status,
                "preview_image": preview_image,
                "variant_count": len(variants),
            }
        )

    result = {
        "exists": True,
        "ok": len(errors) == 0,
        "total": len(checked),
        "ok_count": ok_count,
        "errors": errors,
        "slots": checked,
    }
    _REGISTRY_CACHE["key"] = cache_key
    _REGISTRY_CACHE["value"] = result
    return result


def check_openviking() -> dict | None:
    raw = os.environ.get("OPENVIKING_URLS", "").strip()
    if not raw:
        return None
    bases = [b.strip().rstrip("/") for b in raw.split(",") if b.strip()]
    api_key = os.environ.get("OPENVIKING_API_KEY", "").strip()
    headers = {"X-API-Key": api_key} if api_key else {}
    for base in bases:
        try:
            req = Request(f"{base}/health", headers=headers)
            with _NO_PROXY_OPENER.open(req, timeout=1.5) as resp:
                info = json.loads(resp.read().decode("utf-8"))
                return {
                    "online": True,
                    "authenticated": True,
                    "base": base,
                    "version": info.get("version"),
                }
        except HTTPError as exc:
            return {"online": True, "authenticated": False, "base": base, "error": f"HTTP {exc.code}"}
        except (URLError, OSError, ValueError):
            continue
    return {"online": False, "authenticated": False, "base": bases[0]}


def request(board, route: str, query: dict, payload):
    if route != "status" or payload is not None:
        raise Problem("接口不存在。", 404)
    reg = inspect_registry(board.root)
    ov = check_openviking()
    state = "ok" if reg["ok"] else ("warn" if reg["exists"] and reg["ok_count"] > 0 else "missing")
    return {"state": state, "registry": reg, "openviking": ov}
