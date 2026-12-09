"""Read the locked publishing slots. This module has no remote or upload API."""

import hashlib
import html
import json
import os
import re
import struct
import sys
import tempfile
import webbrowser
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from serve import Problem

MANIFEST = "Docs/Shared/Publishing/publishing-manifest.json"
LOCALES = dict(
    zip(
        "english schinese tchinese japanese koreana russian german french spanish latam brazilian polish turkish thai".split(),
        "en zh-Hans zh-Hant ja ko ru de fr es es pt-BR pl tr th".split(),
        strict=True,
    )
)
COPY_SECTIONS = {
    "main": ("02", "03"),
    "demo": ("04", "05"),
}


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
    count = 0
    in_list = False
    for line in markdown.splitlines():
        bullet = line.startswith("- ")
        if bullet != in_list:
            lines.append("[list]" if bullet else "[/list]")
            in_list = bullet
        marker = re.fullmatch(r"\[.*?GIF\s*(\d+).*\]", line, re.I)
        if marker:
            count += 1
            if int(marker[1]) != count or count > len(images):
                raise ValueError("动图编号与商店资产不一致")
            lines.append(
                f'[img src="{{STEAM_APP_IMAGE}}/extras/{images[count - 1]}"][/img]'
            )
            continue
        line = re.sub(r"\*\*(.+?)\*\*", r"[b]\1[/b]", line)
        if line.startswith("## "):
            line = "[h2]" + line[3:] + "[/h2]"
        if bullet:
            line = "[*]" + line[2:]
        lines.append(line)
    if in_list:
        lines.append("[/list]")
    if images and count != len(images):
        raise ValueError("正文动图数量与商店资产不一致")
    return "\n".join(lines)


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
        states = {
            asset_health(check_slot(board.root, slot)) for slot in manifest["slots"]
        }
        return {
            "state": "missing"
            if "missing" in states
            else "warn"
            if "warn" in states
            else "ok"
        }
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
    if target != "taptap":
        ledger = board.file(manifest["metadata"]["source"]).read_text("utf-8")
        result["tags"] = [
            {"id": tag, "zh": zh.strip(), "en": en.strip()}
            for tag, zh, en in re.findall(
                r"^\| \d+ \| .(\d+). \| ([^|]+) \| ([^|]+) \|", ledger, re.MULTILINE
            )
        ]
    for item in chosen:
        item["health"] = asset_health(item)
    return result
