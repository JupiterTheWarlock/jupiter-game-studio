"""Header-only audio duration probes (stdlib, a few KB read per file).

Used to classify thousands of files as music / sound without spawning
ffprobe per file. Returns ``None`` when the container is not understood;
callers fall back to ffprobe for those.
"""
from __future__ import annotations

import os
import struct
from pathlib import Path

_MP3_BITRATES = {
    (1, 1): [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    (1, 2): [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    (1, 3): [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    (2, 1): [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
    (2, 2): [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
}
_MP3_RATES = {1: [44100, 48000, 32000], 2: [22050, 24000, 16000], 25: [11025, 12000, 8000]}


def _wav(fh):
    if fh.read(4) != b"RIFF":
        return None
    fh.read(4)
    if fh.read(4) != b"WAVE":
        return None
    byte_rate = data = None
    while True:
        head = fh.read(8)
        if len(head) < 8:
            break
        name, size = head[:4], struct.unpack("<I", head[4:])[0]
        if name == b"fmt ":
            fmt = fh.read(size)
            if len(fmt) >= 12:
                byte_rate = struct.unpack("<I", fmt[8:12])[0]
        elif name == b"data":
            data = size
        else:
            fh.seek(size + (size & 1), 1)
            continue
        if name == b"data" and byte_rate is None:
            fh.seek(size + (size & 1), 1)
        if byte_rate and data is not None:
            return data / byte_rate
    return None


def _flac(fh):
    head = fh.read(42)
    if head[:4] != b"fLaC" or len(head) < 42:
        return None
    x = int.from_bytes(head[18:26], "big")
    rate, total = x >> 44, x & ((1 << 36) - 1)
    return total / rate if rate and total else None


def _ogg(fh, size):
    head = fh.read(4096)
    at = head.find(b"\x01vorbis")
    if at >= 0 and len(head) >= at + 16:
        rate, skip = struct.unpack("<I", head[at + 12:at + 16])[0], 0
    else:
        at = head.find(b"OpusHead")
        if at < 0 or len(head) < at + 12:
            return None
        rate, skip = 48000, struct.unpack("<H", head[at + 10:at + 12])[0]
    fh.seek(max(0, size - 65536))
    tail = fh.read()
    last = tail.rfind(b"OggS")
    if last < 0 or len(tail) < last + 14 or not rate:
        return None
    granule = struct.unpack("<q", tail[last + 6:last + 14])[0]
    return max(0, granule - skip) / rate if granule > 0 else None


def _mp3(fh, size):
    head = fh.read(10)
    start = 0
    if head[:3] == b"ID3":
        start = 10 + ((head[6] & 0x7F) << 21 | (head[7] & 0x7F) << 14 | (head[8] & 0x7F) << 7 | (head[9] & 0x7F))
    fh.seek(start)
    buf = fh.read(16384)
    for i in range(len(buf) - 4):
        if buf[i] != 0xFF or (buf[i + 1] & 0xE0) != 0xE0:
            continue
        b1, b2, b3 = buf[i + 1], buf[i + 2], buf[i + 3]
        ver = {3: 1, 2: 2, 0: 25}.get((b1 >> 3) & 3)
        layer = {3: 1, 2: 2, 1: 3}.get((b1 >> 1) & 3)
        bi, ri = b2 >> 4, (b2 >> 2) & 3
        if ver is None or layer is None or bi in (0, 15) or ri == 3:
            continue
        table = _MP3_BITRATES[(1, layer)] if ver == 1 else _MP3_BITRATES[(2, 1 if layer == 1 else 2)]
        bitrate, rate = table[bi] * 1000, _MP3_RATES[ver][ri]
        per_frame = 384 if layer == 1 else 1152 if ver == 1 or layer == 2 else 576
        mono = (b3 >> 6) == 3
        side = (17 if mono else 32) if ver == 1 else (9 if mono else 17)
        for off in (i + 4 + side, i + 36):
            tag = buf[off:off + 4]
            if tag in (b"Xing", b"Info") and len(buf) >= off + 12:
                flags = struct.unpack(">I", buf[off + 4:off + 8])[0]
                if flags & 1:
                    frames = struct.unpack(">I", buf[off + 8:off + 12])[0]
                    return frames * per_frame / rate
            if tag == b"VBRI" and len(buf) >= off + 18:
                frames = struct.unpack(">I", buf[off + 14:off + 18])[0]
                return frames * per_frame / rate
        return (size - start - i) * 8 / bitrate
    return None


def quick_duration(path: Path):
    """Seconds, or None if the header is not understood (m4a, aiff, odd files)."""
    ext = path.suffix.lower()
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as fh:
            if ext == ".wav":
                return _wav(fh)
            if ext == ".flac":
                return _flac(fh)
            if ext in (".ogg", ".opus"):
                return _ogg(fh, size)
            if ext == ".mp3":
                return _mp3(fh, size)
    except (OSError, struct.error, ValueError, IndexError, ZeroDivisionError):
        return None
    return None
