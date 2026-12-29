"""Read the locked publishing slots and social outreach materials. This module has no remote or upload API."""

import hashlib
import csv
import html
import json
import os
import re
import struct
import subprocess
import sys
import tempfile
from datetime import datetime, timezone, timedelta
import webbrowser
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from serve import Problem

MANIFEST = "Docs/Shared/Publishing/publishing-manifest.json"
LOCALES = dict(
    zip(
        "english schinese tchinese japanese koreana russian german french spanish latam brazilian polish turkish thai italian".split(),
        "en zh-Hans zh-Hant ja ko ru de fr es es pt-BR pl tr th it".split(),
        strict=True,
    )
)
COPY_SECTIONS = {
    "main": ("02", "03"),
    "demo": ("04", "05"),
}

KEY_FIELD_ALIASES = {
    "number": ("编号", "number", "id", "key_id"),
    "type": ("序列号类型与标签", "type", "kind"),
    "steamKey": ("Steam序列号", "steamKey", "key", "serial"),
    "status": ("当前状态", "status", "state"),
    "channel": ("分配活动/渠道", "channel", "campaign"),
    "recipient": ("领取人昵称", "recipient", "recipientName", "winner"),
    "profile": ("主页链接", "profile", "profileUrl", "url"),
    "contact": ("联系方式与互动状态", "contact", "contactStatus"),
    "method": ("派发方式", "method", "deliveryMethod"),
    "sentAt": ("实际发送时间", "sentAt", "sent_at", "sent"),
    "notes": ("备注", "notes", "note", "remark"),
    "activationStatus": ("激活状态", "activationStatus", "activation_status"),
    "activationTime": ("激活时间", "activationTime", "activation_time"),
    "checkedAt": ("最近核查时间", "checkedAt", "checked_at"),
}
KEY_EDITABLE = ("status", "recipient", "channel", "profile", "contact", "method", "sentAt", "notes")
KEY_ISSUEABLE = ("recipient", "profile", "channel", "contact", "method", "sentAt", "notes")
KEY_STATUS_VALUES = {"sent": "已发", "reserved": "预留", "unissued": "未发"}
FOLLOWUP_SENT_DAYS = 3
FOLLOWUP_RESERVED_DAYS = 7


def _key_value(row, name):
    for field in KEY_FIELD_ALIASES[name]:
        if field in row:
            return str(row.get(field) or "")
    return ""


def _key_type(row):
    value = _key_value(row, "type")
    match = re.search(r"\b(Giveaway|Press)\b", value, re.I)
    return match.group(1).title() if match else (value or "Other")


def _key_status(value):
    value = str(value or "").strip()
    if "已发" in value or "已发送" in value or "sent" in value.lower():
        return "sent"
    if "预留" in value or "待发" in value or "锁定" in value or "reserved" in value.lower():
        return "reserved"
    return "unissued"


def _key_status_label(value):
    return {"sent": "已发", "reserved": "预留", "unissued": "未发"}[_key_status(value)]


def _key_activation_status(value):
    value = str(value or "").strip().lower()
    if "未激活" in value or "not_activated" in value or "not activated" in value:
        return "not_activated"
    if "已激活" in value or "activated" in value:
        return "activated"
    return "unknown"


def _key_activation_label(value):
    return {"activated": "已激活", "not_activated": "未激活", "unknown": "未核查"}[_key_activation_status(value)]


def _key_ledger_path(root, manifest=None):
    root = Path(root).resolve()
    configured = ((manifest or {}).get("keys") or {}).get("ledger")
    candidates = []
    if isinstance(configured, str) and configured.strip():
        candidates.append(root / configured)
    workbench = root / ".workbench"
    if workbench.is_dir():
        candidates.extend(sorted(workbench.rglob("*keys*.csv")))
        candidates.extend(sorted(workbench.rglob("*keys*.json")))
    experiments = root / "Experiments" / "Publishing"
    if experiments.is_dir():
        candidates.extend(sorted(experiments.rglob("steam-keys-master*.csv")))
        candidates.extend(sorted(experiments.rglob("*keys*.csv")))
        candidates.extend(sorted(experiments.rglob("*keys*.json")))
    seen = set()
    for path in candidates:
        try:
            path = path.resolve()
            if path in seen or not path.is_file() or not path.is_relative_to(root):
                continue
            seen.add(path)
            if path.suffix.lower() in {".csv", ".json"}:
                return path
        except OSError:
            continue
    return None


def _read_key_ledger(path):
    if path.suffix.lower() == ".json":
        data = json.loads(path.read_text("utf-8-sig"))
        if isinstance(data, dict):
            rows = data.get("keys") if isinstance(data.get("keys"), list) else data.get("rows")
        else:
            rows = data
        if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
            raise Problem("Key 台账格式无效")
        return rows, list(rows[0]) if rows else []
    with path.open("r", encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file)
        fields = list(reader.fieldnames or [])
        if not fields:
            raise Problem("Key 台账缺少列名")
        return list(reader), fields


def _key_row(row, index):
    raw_key = _key_value(row, "steamKey")
    number = _key_value(row, "number") or str(index + 1)
    status = _key_status(_key_value(row, "status"))
    activation = _key_activation_status(_key_value(row, "activationStatus"))
    lifecycle = "activated" if activation == "activated" else status
    return {
        "id": number,
        "number": number,
        "type": _key_type(row),
        "steamKey": raw_key,
        "maskedKey": _mask_key(raw_key),
        "status": status,
        "lifecycle": lifecycle,
        "statusLabel": _key_status_label(status),
        "recipient": _key_value(row, "recipient"),
        "profile": _key_value(row, "profile"),
        "channel": _key_value(row, "channel"),
        "contact": _key_value(row, "contact"),
        "method": _key_value(row, "method"),
        "sentAt": _key_value(row, "sentAt"),
        "notes": _key_value(row, "notes"),
        "activationStatus": activation,
        "activationStatusLabel": _key_activation_label(_key_value(row, "activationStatus")),
        "activationTime": _key_value(row, "activationTime"),
        "checkedAt": _key_value(row, "checkedAt"),
    }


def _mask_key(value):
    value = str(value or "")
    if len(value) <= 10:
        return "•" * len(value)
    parts = value.split("-")
    if len(parts) >= 3:
        return f"{parts[0]}-•••••-{parts[-1]}"
    return value[:5] + "-•••••-" + value[-5:]


def _key_revision(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _key_summary(rows):
    summary = {"total": len(rows), "sent": 0, "reserved": 0, "unissued": 0, "activated": 0, "byType": {}}
    for row in rows:
        status = row["status"]
        summary[status] += 1
        if row.get("activationStatus") == "activated":
            summary["activated"] += 1
        kind = row["type"]
        item = summary["byType"].setdefault(kind, {"total": 0, "sent": 0, "reserved": 0, "unissued": 0, "activated": 0})
        item["total"] += 1
        item[status] += 1
        if row.get("activationStatus") == "activated":
            item["activated"] += 1
    now = datetime.now(timezone.utc)
    followup = {"sentOverdue": 0, "reservedOverdue": 0, "missingContact": 0, "total": 0}
    for row in rows:
        if row["status"] in {"sent", "reserved"}:
            value = row.get("sentAt") or ""
            parsed = _parse_key_date(value)
            if parsed is not None:
                age = now - parsed
                if row["status"] == "sent" and age >= timedelta(days=FOLLOWUP_SENT_DAYS):
                    followup["sentOverdue"] += 1
                if row["status"] == "reserved" and age >= timedelta(days=FOLLOWUP_RESERVED_DAYS):
                    followup["reservedOverdue"] += 1
            if not row.get("contact", "").strip():
                followup["missingContact"] += 1
    followup["total"] = followup["sentOverdue"] + followup["reservedOverdue"] + followup["missingContact"]
    summary["followup"] = followup
    return summary


def _parse_key_date(value):
    """Parse common ledger date values. Unknown formats are intentionally ignored."""
    text = str(value or "").strip()
    if not text:
        return None
    for candidate in (text, text.replace("/", "-")):
        try:
            parsed = datetime.fromisoformat(candidate.replace("Z", "+00:00"))
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            return parsed.astimezone(timezone.utc)
        except ValueError:
            pass
    for fmt in ("%Y-%m-%d", "%Y-%m-%d %H:%M:%S", "%Y/%m/%d", "%Y/%m/%d %H:%M:%S"):
        try:
            return datetime.strptime(text, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return None


def key_activation_check(board):
    manifest_path = board.root / MANIFEST
    manifest = {}
    if manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text("utf-8-sig"))
        except (OSError, ValueError):
            manifest = {}
    ledger = _key_ledger_path(board.root, manifest)
    if ledger is None:
        raise Problem("找不到 Key 台账")
    script = ledger.parent / "check_issued_keys_activation.py"
    if not script.is_file() or not script.resolve().is_relative_to(board.root.resolve()):
        raise Problem("当前项目未配置激活核查脚本")
    command = [
        sys.executable,
        str(script),
        "--ledger",
        str(ledger),
        "--profile",
        "main",
        "--session",
        "steam-key-check",
        "--min-interval",
        "1.5",
    ]
    try:
        result = subprocess.run(
            command,
            cwd=str(script.parent),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=900,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise Problem("激活核查未完成，请确认 Steamworks 页面已登录") from exc
    try:
        payload = json.loads((result.stdout or "").strip().splitlines()[-1])
    except (IndexError, json.JSONDecodeError) as exc:
        raise Problem("激活核查返回结果无效，请确认 Steamworks 页面已登录") from exc
    if result.returncode != 0 or payload.get("error"):
        raise Problem(str(payload.get("error") or "激活核查未完成，请确认 Steamworks 页面已登录"))
    return {"checked": int(payload.get("checked") or 0), "results": payload.get("results") or [], "ledger": key_ledger(board)}


def _write_key_ledger(path, raw_rows, fields):
    if path.suffix.lower() == ".json":
        try:
            previous = json.loads(path.read_text("utf-8-sig"))
        except (OSError, ValueError):
            previous = None
        if isinstance(previous, dict) and isinstance(previous.get("keys"), list):
            data = {**previous, "keys": raw_rows}
        elif isinstance(previous, dict) and isinstance(previous.get("rows"), list):
            data = {**previous, "rows": raw_rows}
        else:
            data = raw_rows
        payload = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
        encoding = "utf-8"
    else:
        handle = tempfile.NamedTemporaryFile("w", encoding="utf-8-sig", newline="", dir=path.parent, delete=False)
        try:
            writer = csv.DictWriter(handle, fieldnames=fields, extrasaction="ignore", lineterminator="\n")
            writer.writeheader()
            writer.writerows(raw_rows)
            handle.flush()
            os.fsync(handle.fileno())
        finally:
            handle.close()
        Path(handle.name).replace(path)
        return
    with tempfile.NamedTemporaryFile("w", encoding=encoding, dir=path.parent, delete=False) as handle:
        handle.write(payload)
        handle.flush()
        os.fsync(handle.fileno())
    Path(handle.name).replace(path)


def key_ledger(board, payload=None):
    manifest_path = board.root / MANIFEST
    manifest = {}
    if manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text("utf-8-sig"))
        except (OSError, ValueError):
            manifest = {}
    path = _key_ledger_path(board.root, manifest)
    if path is None:
        return {"state": "missing", "rows": [], "summary": _key_summary([])}
    if payload is None:
        raw_rows, fields = _read_key_ledger(path)
        rows = [_key_row(row, idx) for idx, row in enumerate(raw_rows)]
        return {"state": "ready", "path": path.relative_to(board.root).as_posix(), "revision": _key_revision(path), "fields": fields, "rows": rows, "summary": _key_summary(rows)}
    revision = payload.get("revision")
    if not isinstance(revision, str) or revision != _key_revision(path):
        raise Problem("Key 台账已变化，请刷新后再保存", 409)
    updates = payload.get("updates")
    if not isinstance(updates, list) or len(updates) > 1500:
        raise Problem("Key 更新内容无效")
    raw_rows, fields = _read_key_ledger(path)
    by_number = {_key_value(row, "number") or str(i + 1): (i, row) for i, row in enumerate(raw_rows)}
    for update in updates:
        if not isinstance(update, dict) or not isinstance(update.get("id"), str) or not isinstance(update.get("fields"), dict):
            raise Problem("Key 更新内容无效")
        item = by_number.get(update["id"])
        if item is None:
            raise Problem("找不到要更新的 Key")
        _, row = item
        for logical, value in update["fields"].items():
            if logical not in KEY_EDITABLE or not isinstance(value, str) or len(value) > 2000:
                raise Problem("Key 字段无效")
            field = next((name for name in KEY_FIELD_ALIASES[logical] if name in row), None)
            if field is None:
                continue
            row[field] = KEY_STATUS_VALUES.get(value, value) if logical == "status" else value
    with getattr(board, "lock", _NullLock()):
        _write_key_ledger(path, raw_rows, fields)
    return key_ledger(board)


def issue_keys(board, payload):
    """Reserve or send the next available keys in one revision-checked write."""
    if not isinstance(payload, dict):
        raise Problem("Key 发放参数无效")
    manifest_path = board.root / MANIFEST
    manifest = {}
    if manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text("utf-8-sig"))
        except (OSError, ValueError):
            pass
    path = _key_ledger_path(board.root, manifest)
    if path is None:
        raise Problem("找不到 Key 台账", 404)
    revision = payload.get("revision")
    if not isinstance(revision, str) or revision != _key_revision(path):
        raise Problem("Key 台账已变化，请刷新后再发放", 409)
    kind = str(payload.get("type") or "").strip()
    if not kind:
        raise Problem("请选择 Key 类型")
    mode = str(payload.get("mode") or "send").lower()
    if mode not in {"send", "reserve"}:
        raise Problem("发放方式无效")
    # Batch issuing sends [{recipient, contact}] so each pasted line keeps its own contact.
    recipients = payload.get("recipients")
    per_row = []
    if isinstance(recipients, list):
        for item in recipients[:500]:
            if isinstance(item, dict):
                per_row.append({k: str(item.get(k) or "").strip()[:2000] for k in ("recipient", "contact")})
        payload = {**payload, "names": [item["recipient"] for item in per_row]}
    names = payload.get("names")
    if names is None:
        try:
            count = max(1, min(500, int(payload.get("count") or 1)))
        except (TypeError, ValueError):
            count = 1
        names = [str(payload.get("recipient") or "").strip()] * count
    if not isinstance(names, list) or not names or len(names) > 500:
        raise Problem("领取人列表无效")
    names = [str(name or "").strip() for name in names]
    sent_at = str(payload.get("sentAt") or datetime.now().date().isoformat())
    fields_payload = payload.get("fields") if isinstance(payload.get("fields"), dict) else {}
    raw_rows, fields = _read_key_ledger(path)
    available = []
    for index, row in enumerate(raw_rows):
        number = _key_value(row, "number") or str(index + 1)
        if _key_type(row).lower() == kind.lower() and _key_status(_key_value(row, "status")) == "unissued":
            available.append((number, row))
    if len(available) < len(names):
        raise Problem(f"{kind} 可发库存不足", 409)
    updates = []
    for index, ((number, row), recipient) in enumerate(zip(available, names)):
        updates.append({"id": number, "key": _key_value(row, "steamKey"), "recipient": recipient})
        status_field = next((name for name in KEY_FIELD_ALIASES["status"] if name in row), None)
        if status_field:
            row[status_field] = KEY_STATUS_VALUES["sent" if mode == "send" else "reserved"]
        values = {**fields_payload, "recipient": recipient}
        if index < len(per_row) and per_row[index]["contact"]:
            values["contact"] = per_row[index]["contact"]
        if mode == "send":
            values["sentAt"] = sent_at
        for logical, value in values.items():
            if logical not in KEY_ISSUEABLE or not isinstance(value, str) or len(value) > 2000:
                continue
            field = next((name for name in KEY_FIELD_ALIASES[logical] if name in row), None)
            if field:
                row[field] = value
    with getattr(board, "lock", _NullLock()):
        if revision != _key_revision(path):
            raise Problem("Key 台账已变化，请刷新后再发放", 409)
        _write_key_ledger(path, raw_rows, fields)
    result = key_ledger(board)
    chosen = {item["id"]: item for item in result["rows"]}
    for item in updates:
        item.update({"maskedKey": chosen[item["id"]]["maskedKey"], "status": chosen[item["id"]]["status"]})
    result["issued"] = updates
    return result


class _NullLock:
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False


def _copy_section(document, number):
    chunks = re.split(r"(?m)^### .*?\bS-(\d{2})\b.*$", document)
    sections = dict(zip(chunks[1::2], chunks[2::2]))
    blocks = re.findall(
        r"(?ms)^```(?:text|markdown)[ \t]*\n(.*?)^```[ \t]*$", sections[number]
    )
    if len(blocks) != 1:
        raise ValueError(f"S-{number} 需要一个正文块")
    return blocks[0].strip()


def _copy_bbcode(markdown, images):
    lines = []
    paragraph = []
    count = 0
    in_list = False
    # A final blank line closes the last paragraph or list.
    for line in markdown.splitlines() + [""]:
        bullet = line.startswith("- ")
        marker = re.fullmatch(r"\[.*?GIF\s*(\d+).*\]", line, re.I)
        if paragraph and (not line.strip() or bullet or marker or line.startswith("## ")):
            lines.append("[p]" + " ".join(paragraph) + "[/p]")
            paragraph.clear()
        if bullet != in_list:
            lines.append("[list]\n" if bullet else "[/list]")
            in_list = bullet
        if not line.strip():
            continue
        if marker:
            count += 1
            if int(marker[1]) != count or count > len(images):
                raise ValueError("动图编号与商店资产不一致")
            lines.append(
                f'[p][img src="{{STEAM_APP_IMAGE}}/extras/{images[count - 1]}"][/img][/p]'
            )
            continue
        line = re.sub(r"\*\*(.+?)\*\*", r"[b]\1[/b]", line)
        if line.startswith("## "):
            lines.append("[h2]" + line[3:] + "[/h2]")
        elif bullet:
            lines.append("[*]" + line[2:] + "\n")
        else:
            paragraph.append(line)
    if images and count != len(images):
        raise ValueError("正文动图数量与商店资产不一致")
    return "".join(lines)


def _loop_image_names(chosen, target_meta):
    if isinstance(target_meta.get("loopImages"), list) and target_meta["loopImages"]:
        return [str(v) for v in target_meta["loopImages"]]
    by_index = {}
    for s in chosen:
        key = str(s.get("key", ""))
        m = re.fullmatch(r"loop-(\d+)(?:-(gif|mp4|webm))?", key)
        if not m or not s.get("path"):
            continue
        idx = int(m.group(1))
        kind = m.group(2) or "gif"
        if idx not in by_index or kind == "gif":
            stem = Path(s["path"]).stem
            lang = str(s.get("language") or "")
            if lang and stem.endswith("_" + lang):
                stem = stem[: -(len(lang) + 1)]
            by_index[idx] = stem
    return [by_index[i] for i in sorted(by_index)]


def dimensions(file):
    head = file.read(24)
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return list(struct.unpack(">II", head[16:24]))
    if head[:6] in (b"GIF87a", b"GIF89a"):
        return list(struct.unpack("<HH", head[6:10]))
    if head[:2] == b"\xff\xd8":
        file.seek(2)
        while file.read(1) == b"\xff":
            marker = file.read(1)
            while marker == b"\xff":
                marker = file.read(1)
            length = int.from_bytes(file.read(2), "big")
            if length < 2:
                break
            if marker in (b"\xc0", b"\xc1", b"\xc2"):
                height, width = struct.unpack(">HH", file.read(5)[1:])
                return [width, height]
            file.seek(length - 2, 1)
    if head[4:8] == b"ftyp":
        file.seek(0)
        while box := file.read(8):
            if len(box) < 8:
                break
            size, kind = struct.unpack(">I4s", box)
            if size < 8:
                break
            if kind == b"moov" and size <= 16000000:
                movie = file.read(size - 8)
                for match in re.finditer(b"tkhd", movie):
                    start = match.start() - 4
                    length = int.from_bytes(movie[start : start + 4], "big")
                    if 0 < length <= len(movie) - start:
                        width, height = struct.unpack(
                            ">II", movie[start + length - 8 : start + length]
                        )
                        if width and height:
                            return [width >> 16, height >> 16]
                break
            file.seek(size - 8, 1)
    if head.startswith(b"\x1a\x45\xdf\xa3"):
        file.seek(0)
        data = file.read(65536)
        match = re.search(b"\xb0\x82(..)\xba\x82(..)", data, re.DOTALL)
        if match:
            return [int.from_bytes(v, "big") for v in match.groups()]
    return None


@lru_cache(maxsize=640)
def inspect(path, mtime, length):
    with path.open("rb") as file:
        size = dimensions(file)
        file.seek(0)
        digest = hashlib.sha256()
        cdn = hashlib.sha1()
        while chunk := file.read(1048576):
            digest.update(chunk)
            cdn.update(chunk)
    return size, digest.hexdigest(), cdn.hexdigest()


def check_slot(root, slot):
    result = dict(slot)
    if not slot.get("path"):
        return {**result, "status": "待补占位"}
    base = Path(root).resolve()
    path = (base / slot["path"]).resolve()
    if not path.is_relative_to(base) or not path.is_file():
        return {**result, "status": "文件缺失"}
    stat = path.stat()
    size, digest, cdn = inspect(path, stat.st_mtime_ns, stat.st_size)
    result.update(
        actualSize=size, actualHash=digest, actualSHA1=cdn, bytes=stat.st_size
    )
    if slot.get("size") and size != slot["size"]:
        result["status"] = "尺寸不符" if size else "尺寸未核实"
    elif slot.get("sha256") and slot["sha256"] != digest:
        result["status"] = "哈希变化"
    elif (
        slot.get("localApproval")
        and slot.get("sha256") == digest
        and slot.get("cdnSourceSHA1")
        and cdn != slot["cdnSourceSHA1"]
    ):
        result["status"] = "本地已定稿 · 与公开版不同"
    elif slot.get("cdnSourceSHA1"):
        result["status"] = (
            (
                "已对齐公开页"
                if slot.get("sourceTarget", slot["target"]) == "main"
                else "已对齐草稿"
            )
            if cdn == slot["cdnSourceSHA1"]
            else "CDN 回执不符"
        )
    elif slot.get("sha256"):
        result["status"] = "回执一致" if slot.get("receipt") else "基线一致"
    else:
        result["status"] = "文件存在"
    return result


def asset_health(slot):
    if not slot.get("path") or slot["status"] == "文件缺失":
        return "missing"
    if (
        slot.get("key", "").startswith("loop-")
        and (slot.get("actualSize") or [0])[0] < 780
    ):
        return "warn"
    return (
        "ok"
        if slot["status"] in {"已对齐公开页", "已对齐草稿", "回执一致", "公开正文一致"}
        else "warn"
    )


def social_video_health(slot):
    if not slot.get("path") or slot["status"] == "文件缺失":
        return "missing"
    return (
        "ok"
        if slot["status"] in {"已对齐公开页", "已对齐草稿", "回执一致", "基线一致", "文件存在"}
        else "warn"
    )


def _targets_summary(manifest):
    return {
        key: {
            "appid": val.get("appid"),
            "state": val.get("state"),
            "label": val.get("label"),
            "enabled": val.get("enabled", True) is not False,
        }
        for key, val in (manifest.get("targets") or {}).items()
        if isinstance(val, dict)
    }


def _slice_markdown_section(document, heading_prefix):
    if not heading_prefix:
        return document
    needle = heading_prefix.strip()
    lines = document.splitlines()
    start_idx = None
    level = 0
    in_fence = False
    for idx, line in enumerate(lines):
        stripped = line.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        if stripped.startswith(needle):
            m = re.match(r"^(#+)\s+", stripped)
            level = len(m.group(1)) if m else 0
            start_idx = idx + 1
            break
    if start_idx is None:
        return ""
    collected = []
    in_fence = False
    for line in lines[start_idx:]:
        stripped = line.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
            collected.append(line)
            continue
        if not in_fence and level > 0:
            m = re.match(r"^(#+)\s+", stripped)
            if m and len(m.group(1)) <= level:
                break
        collected.append(line)
    return "\n".join(collected).strip()


def _extract_fenced_blocks(section_text):
    return [
        m.strip()
        for m in re.findall(
            r"(?ms)^```[^\n]*\n(.*?)^```[ \t]*$", section_text or ""
        )
    ]


def resolve_social(board, manifest):
    meta = manifest.get("metadata") or {}
    social = meta.get("social") or manifest.get("social") or {}
    utm_channels = social.get("utmChannels") or meta.get("utmChannels") or []
    base = Path(board.root).resolve()
    doc_cache = {}

    def read_doc(rel):
        if rel in doc_cache:
            return doc_cache[rel]
        target = (base / rel).resolve()
        if not target.is_relative_to(base) or not target.is_file():
            doc_cache[rel] = None
        else:
            doc_cache[rel] = target.read_text("utf-8-sig")
        return doc_cache[rel]

    posts = []
    for raw_post in social.get("posts") or []:
        if not isinstance(raw_post, dict):
            continue
        post = dict(raw_post)
        body = post.get("body")
        reply = post.get("reply")
        rel_path = post.get("path")
        if isinstance(rel_path, str) and rel_path:
            doc = read_doc(rel_path)
            if doc is None:
                post["fileStatus"] = "文件缺失"
            else:
                post["fileStatus"] = "文件存在"
                section_text = _slice_markdown_section(doc, post.get("section"))
                blocks = _extract_fenced_blocks(section_text)
                roles = post.get("blockRoles") or ["body", "reply"]
                for idx, role in enumerate(roles):
                    if idx < len(blocks):
                        if role == "body" and body is None:
                            body = blocks[idx]
                        elif role == "reply" and reply is None:
                            reply = blocks[idx]
                if body is None and reply is None and not blocks and section_text:
                    body = section_text
        post["body"] = body or ""
        post["reply"] = reply or ""
        if isinstance(post.get("video"), str) and post["video"]:
            v_checked = check_slot(board.root, {"path": post["video"]})
            v_checked["health"] = social_video_health(v_checked)
            post["videoInfo"] = v_checked
        if isinstance(post.get("cover"), str) and post["cover"]:
            c_checked = check_slot(board.root, {"path": post["cover"]})
            c_checked["health"] = social_video_health(c_checked)
            post["coverInfo"] = c_checked
        posts.append(post)

    videos = []
    for raw_vid in social.get("videos") or []:
        if not isinstance(raw_vid, dict):
            continue
        checked = check_slot(board.root, raw_vid)
        checked["key"] = checked.get("id") or checked.get("key") or checked.get("path", "")
        checked["health"] = social_video_health(checked)
        if isinstance(raw_vid.get("cover"), str) and raw_vid["cover"]:
            c_checked = check_slot(board.root, {"path": raw_vid["cover"]})
            c_checked["health"] = social_video_health(c_checked)
            checked["coverInfo"] = c_checked
        videos.append(checked)

    return {
        "targets": _targets_summary(manifest),
        "community": meta.get("community") or {},
        "posts": posts,
        "videos": videos,
        "utmChannels": utm_channels,
    }


def preview_snapshot(board, query, payload):
    # A default browser may use a different profile from the embedded workbench.
    project = hashlib.sha256(str(board.root).encode()).hexdigest()[:16]
    cache = Path(tempfile.gettempdir()) / "JupiterGameStudio" / project
    if payload is None:
        key = query.get("id", "")
        if not re.fullmatch(r"[0-9a-f]{64}", key) or not (cache / key).is_file():
            raise Problem("找不到这份替换预览记录。", 404)
        return json.loads((cache / key).read_text("utf-8"))
    paths = payload.get("paths")
    if not isinstance(paths, dict) or len(paths) > 200:
        raise Problem("替换预览记录无效。")
    for slot, value in paths.items():
        if not re.fullmatch(
            r"(?:main|demo|taptap)/[a-zA-Z0-9_*.-]+/[a-z0-9-]+", slot
        ) or not isinstance(value, str):
            raise Problem("替换槽位无效。")
        board.file(value)
    raw = json.dumps(paths, sort_keys=True, ensure_ascii=False).encode()
    key = hashlib.sha256(raw).hexdigest()
    cache.mkdir(parents=True, exist_ok=True)
    if not (cache / key).is_file():
        with tempfile.NamedTemporaryFile(dir=cache, delete=False) as temp:
            temp.write(raw)
        pending = Path(temp.name)
        try:
            pending.replace(cache / key)
        finally:
            pending.unlink(missing_ok=True)
    return {"id": key}


def locate_dropped_file(board, payload):
    name = payload.get("name", "")
    if (
        not isinstance(name, str)
        or Path(name).name != name
        or not re.fullmatch(r"[0-9a-f]{64}", str(payload.get("sha256", "")))
    ):
        raise Problem("拖入的文件无效。")
    roots = [board.root / "Docs", board.root / "Experiments" / "Publishing"]
    matches = []
    for root in roots:
        for directory, dirs, files in os.walk(root):
            dirs[:] = [d for d in dirs if not (Path(directory) / d).is_symlink()]
            if name not in files:
                continue
            path = Path(directory) / name
            relative = path.relative_to(board.root).as_posix()
            checked = board.file(relative)
            stat = checked.stat()
            if (
                stat.st_size == payload.get("size")
                and inspect(checked, stat.st_mtime_ns, stat.st_size)[1]
                == payload["sha256"]
            ):
                matches.append(relative)
    return {"paths": matches}


def target_slots(manifest, target):
    own = [s for s in manifest["slots"] if s["target"] == target]
    source = manifest["targets"][target].get("capsuleSource")
    if not source:
        return own
    overrides = {(s["key"], s["language"]) for s in own if s.get("path")}
    inherited = []
    for slot in manifest["slots"]:
        if slot["target"] != source["target"] or slot["key"] not in source["keys"]:
            continue
        if (slot["key"], slot["language"]) not in overrides and (
            slot["key"],
            "*",
        ) not in overrides:
            inherited.append(
                {**slot, "target": target, "sourceTarget": source["target"]}
            )
    return [
        s for s in own if s.get("path") or s["key"] not in source["keys"]
    ] + inherited


def request(board, route, query, payload):
    if route == "keys":
        return key_ledger(board, payload)
    if route == "keys-issue" and payload is not None:
        return issue_keys(board, payload)
    if route == "keys-check" and payload is not None:
        return key_activation_check(board)
    if route == "locate" and payload is not None:
        return locate_dropped_file(board, payload)
    if route == "snapshot":
        return preview_snapshot(board, query, payload)
    if route == "open-preview" and payload is not None:
        url = payload.get("url")
        if not isinstance(url, str) or len(url) > 65000:
            raise Problem("预览地址无效。")
        expected = board.origin + "/plugins/publishing/preview.html"
        parts = urlsplit(url)
        if (
            url.partition("?")[0] != expected
            or parts.fragment
            or not parts.query
            or any(ord(c) <= 32 or c == "\\" for c in url)
        ):
            raise Problem("仅允许本机工作台预览地址。", 403)
        return {"opened": webbrowser.open(url, new=2)}
    if route == "badge" and payload is None:
        manifest_path = board.root / MANIFEST
        if not manifest_path.exists():
            return {"state": "missing"}
        manifest = json.loads(manifest_path.read_text("utf-8"))
        enabled = {
            k
            for k, v in _targets_summary(manifest).items()
            if v.get("enabled", True)
        }
        states = {
            asset_health(check_slot(board.root, slot))
            for slot in manifest["slots"]
            if slot.get("target") in enabled
        }
        return {
            "state": "missing"
            if "missing" in states
            else "warn"
            if "warn" in states
            else "ok"
        }
    if route == "social" and payload is None:
        manifest = json.loads(board.file(MANIFEST).read_text("utf-8"))
        return resolve_social(board, manifest)
    if route == "replacement" and payload is not None:
        path = board.file(payload.get("path"))
        if path.suffix.lower() not in {
            ".png",
            ".jpg",
            ".jpeg",
            ".gif",
            ".mp4",
            ".webm",
            ".md",
            ".txt",
            ".json",
        }:
            raise Problem("请选择项目内的图片、视频或文本。")
        return check_slot(
            board.root,
            {
                "path": path.relative_to(board.root).as_posix(),
                "size": payload.get("size"),
            },
        )
    if route != "catalog" or payload is not None:
        raise Problem("接口不存在。", 404)
    manifest = json.loads(board.file(MANIFEST).read_text("utf-8"))
    target = query.get("target", "main")
    lang = query.get("lang", "schinese")
    if target not in manifest["targets"] or lang not in LOCALES:
        raise Problem("未知的目标或语种。")
    media = "schinese" if lang in ("tchinese", "schinese") else "english"
    capsule = lang if lang in ("japanese", "koreana") else media
    locale = LOCALES[lang]
    selected = {}
    for slot in target_slots(manifest, target):
        expected = (
            locale
            if slot["key"] == "copy"
            else media
            if slot["key"].startswith(("shot-", "loop-", "trailer"))
            else capsule
        )
        if slot["language"] == expected or (
            slot["language"] == "*" and slot["key"] not in selected
        ):
            selected[slot["key"]] = slot
    chosen = [check_slot(board.root, slot) for slot in selected.values()]
    result = {
        "slots": chosen,
        "metadata": manifest["metadata"],
        "target": manifest["targets"][target],
        "targets": _targets_summary(manifest),
    }
    for slot in chosen:
        if (
            slot["key"] in ("event-copy", "achievement-copy")
            and slot.get("path")
            and slot["status"] != "文件缺失"
        ):
            slot["previewText"] = board.file(slot["path"]).read_text("utf-8-sig")
    source = next(
        (s for s in chosen if s["key"] == "copy" and s["status"] != "文件缺失"), None
    )
    if source:
        raw = board.file(source["path"]).read_text("utf-8-sig")
        if target == "taptap":
            result["copy"] = json.loads(raw)
            for item in chosen:
                item["health"] = asset_health(item)
            return result
        target_meta = manifest["targets"][target]
        sections = target_meta.get("copySections") or COPY_SECTIONS.get(target, ("02", "03"))
        short_id, about_id = sections[0], sections[1]
        images = _loop_image_names(chosen, target_meta)
        short = _copy_section(raw, short_id)
        names = re.findall(
            r"[:：]\s*\x60([^\x60\n]+)\x60",
            re.split(
                r"\bS-02\b", re.split(r"\bS-01\b", raw, maxsplit=1)[-1], maxsplit=1
            )[0],
        )
        fallback_name = getattr(board, "active_project", {}).get("name") or board.root.name
        result["copy"] = {
            "name": names[int(target == "demo")]
            if len(names) >= 2
            else fallback_name + (" Demo" if target == "demo" else ""),
            "short": short,
            "bbcode": _copy_bbcode(_copy_section(raw, about_id), images),
            "requirementsNote": _copy_section(raw, "06"),
        }
        source["characters"] = len(short)
        expected = result["target"].get("publicTextSHA256", {}).get(lang)
        if expected:
            plain = re.sub(r"\[[^\]]*\]", " ", result["copy"]["bbcode"])
            text = "\n".join(
                re.sub(r"\s+", "", html.unescape(v)) for v in (short, plain)
            )
            if hashlib.sha256(text.encode()).hexdigest() == expected:
                if source["status"] != "哈希变化":
                    source["status"] = "公开正文一致"
            else:
                source["status"] = "公开正文有差异"
        if len(short) > 300:
            source["status"] = "字数超限"
    if target != "taptap" and manifest["metadata"].get("source"):
        ledger_path = (Path(board.root).resolve() / manifest["metadata"]["source"]).resolve()
        if ledger_path.is_relative_to(Path(board.root).resolve()) and ledger_path.is_file():
            ledger = ledger_path.read_text("utf-8")
            result["tags"] = [
                {"id": tag, "zh": zh.strip(), "en": en.strip()}
                for tag, zh, en in re.findall(
                    r"^\| \d+ \| .(\d+). \| ([^|]+) \| ([^|]+) \|", ledger, re.MULTILINE
                )
            ]
        else:
            result["tags"] = []
    for item in chosen:
        item["health"] = asset_health(item)
    return result
