"""Engine-independent art inventory with Unity metadata and GUID references."""
from __future__ import annotations
import hashlib
import json
import os
import re
import struct
from pathlib import Path
from serve import Problem

ART_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".tga", ".psd", ".svg", ".shader", ".shadergraph", ".mat", ".fbx", ".obj", ".glb", ".prefab"}
SKIP = {".git", "library", "temp", "logs", "obj", "build", "builds", "node_modules", "__pycache__", ".vs"}

def _scan_roots(root: Path):
    candidates=[root/x for x in ("Assets","assets","Incremental/Assets","Roguelite/Assets","res","Experiments","experiments",".workbench")]
    found=[p for p in candidates if p.is_dir()]
    return found or [root]

def _size(path):
    try:
        with path.open("rb") as f:
            head=f.read(32)
        if head.startswith(b"\x89PNG") and len(head)>=24: return [struct.unpack(">II",head[16:24])[0],struct.unpack(">II",head[16:24])[1]]
        if head.startswith(b"GIF") and len(head)>=10: return [int.from_bytes(head[6:8],"little"),int.from_bytes(head[8:10],"little")]
        if head.startswith(b"\xff\xd8"):
            with path.open("rb") as f:
                f.read(2)
                while True:
                    marker=f.read(2)
                    if len(marker)<2: break
                    if marker[0]!=0xff: continue
                    length=int.from_bytes(f.read(2),"big")
                    if marker[1] in range(0xc0,0xc4) or marker[1] in range(0xc5,0xc8) or marker[1] in range(0xc9,0xcc) or marker[1] in range(0xcd,0xd0):
                        f.read(1); return [int.from_bytes(f.read(2),"big"),int.from_bytes(f.read(2),"big")]
                    f.seek(max(0,length-2),1)
    except OSError: pass
    return None

def _meta(path):
    meta=path.with_name(path.name+".meta")
    if not meta.is_file(): return {"hasMeta":False}
    try: text=meta.read_text(encoding="utf-8-sig",errors="ignore")
    except OSError: return {"hasMeta":False}
    out={"hasMeta":True}
    m=re.search(r"^guid:\s*([0-9a-f]+)",text,re.I|re.M)
    if m: out["guid"]=m.group(1)
    for key in ("textureType","spriteMode","spritePixelsToUnits","maxTextureSize","filterMode","textureCompression","alphaIsTransparency"):
        m=re.search(rf"^\s*{re.escape(key)}:\s*(.+?)\s*$",text,re.M)
        if m: out[key]=m.group(1).strip()
    return out

def _engine(root):
    version=next((p for p in (root/"ProjectSettings"/"ProjectVersion.txt", root/"Incremental/ProjectSettings/ProjectVersion.txt", root/"Roguelite/ProjectSettings/ProjectVersion.txt") if p.is_file()), root/"ProjectSettings"/"ProjectVersion.txt")
    godot=next((p for p in (root/"project.godot", root/"Incremental/project.godot") if p.is_file()), root/"project.godot")
    if version.is_file():
        text=version.read_text(encoding="utf-8-sig",errors="ignore")
        vm=re.search(r"m_EditorVersion:\s*(.+)",text)
        scenes=[]; build=version.parent/"EditorBuildSettings.asset"
        if build.is_file(): scenes=re.findall(r"path:\s*(.+)",build.read_text(encoding="utf-8-sig",errors="ignore"))
        return {"kind":"Unity","version":vm.group(1).strip() if vm else None,"scenes":scenes}
    if godot.is_file():
        text=godot.read_text(encoding="utf-8-sig",errors="ignore")
        vm=re.search(r"config/version=\"([^\"]+)",text)
        return {"kind":"Godot","version":vm.group(1) if vm else None}
    return {"kind":"Unknown","version":None}

def _collect(board):
    root=Path(board.root).resolve(); assets=[]; guid_by_path={}; files=[]; fingerprint=hashlib.sha256()
    seen=set(); visited=0
    for scan_root in _scan_roots(root):
      for current, dirs, names in os.walk(scan_root):
        dirs[:] = [d for d in dirs if d.lower() not in SKIP and not d.startswith(".")]
        for name in names:
            p=Path(current)/name
            rel=p.relative_to(root).as_posix()
            if rel in seen: continue
            seen.add(rel); visited += 1
            if visited > 50000: break
            try: st=p.stat()
            except OSError: continue
            if p.suffix.lower() in ART_EXTS:
                info=_meta(p); guid=info.get("guid")
                if guid: guid_by_path[guid]=rel
                item={"path":rel,"name":p.name,"extension":p.suffix.lower(),"bytes":st.st_size,"modified":st.st_mtime,"dimensions":_size(p),"meta":info,"references":[]}
                assets.append(item)
            if p.suffix.lower() in {".unity",".prefab",".asset",".mat",".controller",".tscn",".tres"}: files.append((rel,p))
            fingerprint.update(f"{rel}:{st.st_size}:{st.st_mtime_ns}\n".encode())
        if visited > 50000: break
      if visited > 50000: break
    for rel,p in files:
        try: text=p.read_text(encoding="utf-8-sig",errors="ignore")
        except OSError: continue
        for guid in set(re.findall(r"guid:\s*([0-9a-f]{32})",text,re.I)):
            target=guid_by_path.get(guid)
            if target:
                next(x for x in assets if x["path"]==target)["references"].append(rel)
    canonical=None
    for rel in ("Docs/Shared/canonical-registry.json",".workbench/canonical-registry.json","canonical-registry.json"):
        if (root/rel).is_file(): canonical=rel; break
    for item in assets:
        refs=item["references"]; item["referenceCount"]=len(refs); item["engineStatus"]="engine-referenced" if refs else "orphan"
        if not item["meta"].get("hasMeta") and _engine(root)["kind"]=="Unity": item["anomalies"]=["missing-meta"]
        else: item["anomalies"]=[]
    assets.sort(key=lambda x:x["path"].lower())
    return {"engine":_engine(root),"assets":assets[:10000],"total":len(assets),"referenced":sum(bool(a["references"]) for a in assets),"orphans":sum(not a["references"] for a in assets),"canonicalRegistry":canonical,"fingerprint":fingerprint.hexdigest()}

def _cache(board):
    key=hashlib.sha256(str(Path(board.root).resolve()).encode()).hexdigest()[:20]
    return Path.home()/".jupiter-game-studio"/"cache"/key/"art.json"

def collect(board, force=False):
    path=_cache(board); path.parent.mkdir(parents=True,exist_ok=True)
    if not force and path.is_file():
        try:
            saved=json.loads(path.read_text(encoding="utf-8")); current=_collect(board)
            if saved.get("fingerprint")==current.get("fingerprint"): return saved
        except (OSError,ValueError): pass
    result=_collect(board); path.write_text(json.dumps(result,ensure_ascii=False),encoding="utf-8"); return result

def request(board, route, query, payload):
    if route in {"assets","status"} and payload is None: return collect(board,False)
    if route in {"collect","scan"} and payload is not None: return collect(board,True)
    if route=="badge" and payload is None: return {"count":collect(board,False).get("total",0)}
    raise Problem("美术接口不存在。",404)
