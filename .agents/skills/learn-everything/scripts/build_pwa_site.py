#!/usr/bin/env python3
"""
Build the Learn-Everything offline PWA bookshelf site (`pwa-site/`).

Pure Python 3 stdlib only (zero pip dependencies), idempotent.
Reads the source HTML workbooks in read-only mode, generates real RGBA PNG & SVG
icons, copies workbooks to URL-safe ASCII slugs with a minimal non-invasive
back-to-bookshelf nav & SW update bridge, and emits manifest.json, sw.js,
index.html, and DEPLOY.md strictly following DESIGN.md tokens.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import math
import re
import shutil
import struct
import sys
import zlib
from pathlib import Path
from typing import Any


BUILD_SCRIPT_VERSION = "1.1.0"

EXCLUDED_SCAN_DIRS: set[str] = {
    "android-app",
    "pwa-site",
    "dist",
    "sync_state",
    "node_modules",
    "__pycache__",
}

DEFAULT_WORKBOOKS: list[dict[str, str]] = [
    {
        "rel_path": "analog-electronics/模电A-专家刷题本.html",
        "slug": "analog-expert.html",
        "subject": "模拟电子线路 A",
        "course_tag": "南邮 · 模电 A",
        "short_title": "模拟电子线路 A · 专家刷题本",
        "subtitle": "日常 95 题 + 原创双模拟卷 36 题 · 全考纲精讲与 76 张国标电路图",
        "badge": "Mastery 专家版",
        "accent_kind": "primary",
        "shared_note": "与《模电 A 速通本》共享进度与手写笔迹",
    },
    {
        "rel_path": "analog-electronics/模电A-速通刷题本.html",
        "slug": "analog-crash.html",
        "subject": "模拟电子线路 A",
        "course_tag": "南邮 · 模电 A",
        "short_title": "模拟电子线路 A · 10 小时速通本",
        "subtitle": "清华大阳哥 5P + 王文俊补盲 · 高频核心 79 题直击考场",
        "badge": "10h 考前速通",
        "accent_kind": "secondary",
        "shared_note": "与《模电 A 专家本》共享进度与手写笔迹",
    },
    {
        "rel_path": "signals-and-systems/信号与系统A-专家刷题本.html",
        "slug": "signals-expert.html",
        "subject": "信号与系统 A",
        "course_tag": "南邮 · 信号与系统 A",
        "short_title": "信号与系统 A · 专家刷题本",
        "subtitle": "全 7 章日常 140 卡 + 双模拟卷 44 题 · 郭宝龙 192P 网课精准对齐",
        "badge": "Mastery 专家版",
        "accent_kind": "primary",
        "shared_note": "与《信号与系统 A 速通本》共享进度与手写笔迹",
    },
    {
        "rel_path": "signals-and-systems/信号与系统A-速通刷题本.html",
        "slug": "signals-crash.html",
        "subject": "信号与系统 A",
        "course_tag": "南邮 · 信号与系统 A",
        "short_title": "信号与系统 A · 10 小时速通本",
        "subtitle": "清华信号哥 11P + 郭宝龙/水木补盲 · 高频核心 64 题 + 双模拟卷 44 题",
        "badge": "10h 考前速通",
        "accent_kind": "secondary",
        "shared_note": "与《信号与系统 A 专家本》共享进度与手写笔迹",
    },
    {
        "rel_path": "university-physics-2/大学物理下-专家刷题本.html",
        "slug": "physics2-expert.html",
        "subject": "大学物理（下）",
        "course_tag": "南邮 · 大学物理下",
        "short_title": "大学物理（下）· 专家刷题本",
        "subtitle": "42/42 考纲知识点 100% 覆盖 · 日常 189 题 + 原创双模拟卷 52 题",
        "badge": "Mastery 专家版",
        "accent_kind": "primary",
        "shared_note": "与《大学物理（下）速通本》共享进度与手写笔迹",
    },
    {
        "rel_path": "university-physics-2/大学物理下-速通刷题本.html",
        "slug": "physics2-crash.html",
        "subject": "大学物理（下）",
        "course_tag": "南邮 · 大学物理下",
        "short_title": "大学物理（下）· 考前速通本",
        "subtitle": "思维导图 + 张云翼 4P + 马文蔚补盲 · 高频核心 75 题 + 双模拟卷 52 题",
        "badge": "4h 考前速通",
        "accent_kind": "secondary",
        "shared_note": "与《大学物理（下）专家本》共享进度与手写笔迹",
    },
    {
        "rel_path": "physics-experiment-2/物理实验下-速通刷题本.html",
        "slug": "physics-exp2-crash.html",
        "subject": "大学物理实验（下）",
        "course_tag": "南邮 · 物理实验下",
        "short_title": "大学物理实验（下）· 考前速通本",
        "subtitle": "2026 GB/T 27418-2017 新版不确定度统一 · 高频 68 题 + 原创双模拟卷 50 题",
        "badge": "考前速通",
        "accent_kind": "secondary",
        "shared_note": "",
    },
    {
        "rel_path": "ee-experiment-a/电工电子实验A-速通刷题本.html",
        "slug": "ee-exp-a-crash.html",
        "subject": "电工电子基础实验 A",
        "course_tag": "南邮 · 电工电子实验A",
        "short_title": "电工电子基础实验 A · 考前速通本",
        "subtitle": "结合 12 份实做报告 + 40/60 笔试实操双线 · 高频 70 题 + 原创双模拟卷 30 题",
        "badge": "笔试+实操速通",
        "accent_kind": "secondary",
        "shared_note": "已预留与未来《电工电子实验A 专家本》共享进度与手写笔迹",
    },
]

CARD_TAG_RE = re.compile(r'<[a-zA-Z0-9]+\b[^>]*\bclass="[^"]*\bcard\b[^"]*"[^>]*>')
QID_ATTR_RE = re.compile(r'\bdata-qid=["\']([^"\']+)["\']')
KEY_RE = re.compile(r"""(?:const|let|var)\s+KEY\s*=\s*['"]([^'"]+)['"]""")
TITLE_RE = re.compile(r"<title>(.*?)</title>", re.DOTALL | re.IGNORECASE)
H1_RE = re.compile(r"<h1[^>]*>(.*?)</h1>", re.DOTALL | re.IGNORECASE)
CDN_RE = re.compile(
    r"https?://(?:cdn\.|fonts\.googleapis\.com|fonts\.gstatic\.com|unpkg\.com|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net)",
    re.IGNORECASE,
)


def extract_card_qids(html_text: str) -> list[str]:
    """Return ordered list of data-qid values on .card[data-qid] elements."""
    qids: list[str] = []
    for tag in CARD_TAG_RE.findall(html_text):
        match = QID_ATTR_RE.search(tag)
        if match:
            qids.append(match.group(1))
    return qids


def extract_storage_key(html_text: str) -> str:
    match = KEY_RE.search(html_text)
    if not match:
        raise ValueError("Could not locate localStorage KEY definition in workbook HTML.")
    return match.group(1)


def strip_tags(raw: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", raw)).strip()


def format_size(size_bytes: int) -> str:
    if size_bytes >= 1024 * 1024:
        return f"{size_bytes / (1024 * 1024):.2f} MB"
    return f"{size_bytes / 1024:.0f} KB"


def slugify_fallback(path: Path, index: int) -> str:
    stem = re.sub(r"[^a-zA-Z0-9_-]+", "-", path.stem).strip("-").lower()
    if not stem:
        digest = hashlib.sha256(path.name.encode("utf-8")).hexdigest()[:6]
        stem = f"workbook-{index + 1}-{digest}"
    return f"{stem}.html"


def scan_workbook(spec: dict[str, str], source_path: Path) -> dict[str, Any]:
    if not source_path.is_file():
        raise FileNotFoundError(f"Source workbook not found: {source_path}")

    raw_bytes = source_path.read_bytes()
    html_text = raw_bytes.decode("utf-8")

    if "desynchronized" in html_text:
        raise ValueError(f"Forbidden 'desynchronized' canvas option found in {source_path}")

    qids = extract_card_qids(html_text)
    if not qids:
        raise ValueError(f"No .card[data-qid] cards found in {source_path}")

    storage_key = extract_storage_key(html_text)
    title_m = TITLE_RE.search(html_text)
    h1_m = H1_RE.search(html_text)
    title_text = strip_tags(title_m.group(1)) if title_m else source_path.stem
    h1_text = strip_tags(h1_m.group(1)) if h1_m else title_text
    sha256_hex = hashlib.sha256(raw_bytes).hexdigest()

    return {
        "source_path": source_path,
        "slug": spec["slug"],
        "web_path": f"./workbooks/{spec['slug']}",
        "subject": spec["subject"],
        "course_tag": spec["course_tag"],
        "short_title": spec["short_title"] or h1_text,
        "subtitle": spec["subtitle"] or title_text,
        "badge": spec["badge"],
        "accent_kind": spec["accent_kind"],
        "shared_note": spec.get("shared_note", ""),
        "title": title_text,
        "storage_key": storage_key,
        "card_count": len(qids),
        "qid_list": qids,
        "size_bytes": len(raw_bytes),
        "size_human": format_size(len(raw_bytes)),
        "sha256": sha256_hex,
        "sha256_short": sha256_hex[:8],
        "html_text": html_text,
    }


# ---------------------------------------------------------------------------
# Pure Python RGBA PNG & SVG Icon Generator (zero third-party dependencies)
# ---------------------------------------------------------------------------

def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def encode_rgba_png(width: int, height: int, rgba: bytearray) -> bytes:
    """Encode an RGBA bytearray (len == width * height * 4) as a valid PNG."""
    stride = width * 4
    raw = bytearray((stride + 1) * height)
    for y in range(height):
        dst = y * (stride + 1)
        raw[dst] = 0  # Filter type 0 (None)
        src = y * stride
        raw[dst + 1 : dst + 1 + stride] = rgba[src : src + stride]

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=9)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", idat)
        + _png_chunk(b"IEND", b"")
    )


def _blend_px(buf: bytearray, idx: int, r: int, g: int, b: int, alpha: float) -> None:
    if alpha <= 0.0:
        return
    if alpha >= 1.0:
        buf[idx] = r
        buf[idx + 1] = g
        buf[idx + 2] = b
        buf[idx + 3] = 255
        return
    inv = 1.0 - alpha
    buf[idx] = int(r * alpha + buf[idx] * inv + 0.5)
    buf[idx + 1] = int(g * alpha + buf[idx + 1] * inv + 0.5)
    buf[idx + 2] = int(b * alpha + buf[idx + 2] * inv + 0.5)
    buf[idx + 3] = 255


def _draw_rounded_rect(
    buf: bytearray,
    w: int,
    h: int,
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    radius: float,
    color: tuple[int, int, int],
    opacity: float = 1.0,
) -> None:
    cx = (x0 + x1) * 0.5
    cy = (y0 + y1) * 0.5
    hx = (x1 - x0) * 0.5 - radius
    hy = (y1 - y0) * 0.5 - radius
    r_col, g_col, b_col = color

    ix0 = max(0, int(math.floor(x0 - 2)))
    iy0 = max(0, int(math.floor(y0 - 2)))
    ix1 = min(w - 1, int(math.ceil(x1 + 2)))
    iy1 = min(h - 1, int(math.ceil(y1 + 2)))

    for y in range(iy0, iy1 + 1):
        dy = abs((y + 0.5) - cy) - hy
        dy_pos = dy if dy > 0.0 else 0.0
        dy_sq = dy_pos * dy_pos
        row_off = y * w * 4
        for x in range(ix0, ix1 + 1):
            dx = abs((x + 0.5) - cx) - hx
            if dx <= 0.0 and dy <= 0.0:
                dist = (dx if dx > dy else dy) - radius
            else:
                dx_pos = dx if dx > 0.0 else 0.0
                dist = math.sqrt(dx_pos * dx_pos + dy_sq) - radius
            if dist < 1.0:
                cov = 1.0 if dist <= -0.5 else max(0.0, min(1.0, 0.5 - dist))
                _blend_px(buf, row_off + x * 4, r_col, g_col, b_col, cov * opacity)


def _draw_circle(
    buf: bytearray,
    w: int,
    h: int,
    cx: float,
    cy: float,
    radius: float,
    color: tuple[int, int, int],
    opacity: float = 1.0,
) -> None:
    r_col, g_col, b_col = color
    ix0 = max(0, int(math.floor(cx - radius - 2)))
    iy0 = max(0, int(math.floor(cy - radius - 2)))
    ix1 = min(w - 1, int(math.ceil(cx + radius + 2)))
    iy1 = min(h - 1, int(math.ceil(cy + radius + 2)))
    for y in range(iy0, iy1 + 1):
        dy = (y + 0.5) - cy
        row_off = y * w * 4
        for x in range(ix0, ix1 + 1):
            dx = (x + 0.5) - cx
            dist = math.sqrt(dx * dx + dy * dy) - radius
            if dist < 1.0:
                cov = 1.0 if dist <= -0.5 else max(0.0, min(1.0, 0.5 - dist))
                _blend_px(buf, row_off + x * 4, r_col, g_col, b_col, cov * opacity)


def _draw_capsule(
    buf: bytearray,
    w: int,
    h: int,
    ax: float,
    ay: float,
    bx: float,
    by: float,
    half_width: float,
    color: tuple[int, int, int],
    opacity: float = 1.0,
) -> None:
    r_col, g_col, b_col = color
    vx = bx - ax
    vy = by - ay
    len_sq = vx * vx + vy * vy
    if len_sq < 1e-6:
        _draw_circle(buf, w, h, ax, ay, half_width, color, opacity)
        return

    ix0 = max(0, int(math.floor(min(ax, bx) - half_width - 2)))
    iy0 = max(0, int(math.floor(min(ay, by) - half_width - 2)))
    ix1 = min(w - 1, int(math.ceil(max(ax, bx) + half_width + 2)))
    iy1 = min(h - 1, int(math.ceil(max(ay, by) + half_width + 2)))

    for y in range(iy0, iy1 + 1):
        py = (y + 0.5) - ay
        row_off = y * w * 4
        for x in range(ix0, ix1 + 1):
            px = (x + 0.5) - ax
            t = (px * vx + py * vy) / len_sq
            if t < 0.0:
                t = 0.0
            elif t > 1.0:
                t = 1.0
            dx = px - vx * t
            dy = py - vy * t
            dist = math.sqrt(dx * dx + dy * dy) - half_width
            if dist < 1.0:
                cov = 1.0 if dist <= -0.5 else max(0.0, min(1.0, 0.5 - dist))
                _blend_px(buf, row_off + x * 4, r_col, g_col, b_col, cov * opacity)


def render_app_icon_rgba(size: int) -> bytearray:
    """Render Precision Engineering Lab Notebook icon into an RGBA buffer."""
    # Background fill: Deep Pine (#145349)
    bg = bytes((0x14, 0x53, 0x49, 0xFF))
    buf = bytearray(bg * (size * size))
    s = float(size)

    # Subtle outer pine frame depth (#0E3F37)
    _draw_rounded_rect(buf, size, size, s * 0.055, s * 0.055, s * 0.945, s * 0.945, s * 0.16, (0x0E, 0x3F, 0x37), 0.42)
    _draw_rounded_rect(buf, size, size, s * 0.075, s * 0.075, s * 0.925, s * 0.925, s * 0.145, (0x14, 0x53, 0x49), 1.0)

    # Notebook page shadow (within Android maskable safe zone: ~18%..82%)
    _draw_rounded_rect(buf, size, size, s * 0.215, s * 0.205, s * 0.805, s * 0.835, s * 0.055, (0x0A, 0x2B, 0x26), 0.42)

    # Notebook cream sheet (#FFFDF9)
    _draw_rounded_rect(buf, size, size, s * 0.20, s * 0.18, s * 0.79, s * 0.81, s * 0.055, (0xFF, 0xFD, 0xF9), 1.0)

    # Left archival binding spine in Signal Ochre (#B45309)
    _draw_rounded_rect(buf, size, size, s * 0.20, s * 0.18, s * 0.285, s * 0.81, s * 0.04, (0xB4, 0x53, 0x09), 1.0)
    # Square off right side of spine cleanly
    _draw_rounded_rect(buf, size, size, s * 0.25, s * 0.18, s * 0.292, s * 0.81, 0.5, (0xB4, 0x53, 0x09), 1.0)
    # Subtle spine divider crease
    _draw_rounded_rect(buf, size, size, s * 0.292, s * 0.18, s * 0.302, s * 0.81, 0.5, (0xDD, 0xD5, 0xC7), 0.9)

    # Engineering dot-grid matrix inside the cream sheet
    for gy in range(4):
        cy = s * (0.28 + gy * 0.14)
        for gx in range(4):
            cx = s * (0.36 + gx * 0.115)
            _draw_circle(buf, size, size, cx, cy, max(1.0, s * 0.0085), (0xC9, 0xC0, 0xB1), 0.85)

    # Technical ruled lines representing study card header & notes
    _draw_capsule(buf, size, size, s * 0.36, s * 0.29, s * 0.63, s * 0.29, s * 0.017, (0x14, 0x53, 0x49), 0.95)
    _draw_capsule(buf, size, size, s * 0.36, s * 0.39, s * 0.70, s * 0.39, s * 0.011, (0x5E, 0x58, 0x4E), 0.42)
    _draw_capsule(buf, size, size, s * 0.36, s * 0.47, s * 0.60, s * 0.47, s * 0.011, (0x5E, 0x58, 0x4E), 0.38)

    # Engineering signal / checkmark ink stroke in Deep Pine (#145349)
    _draw_capsule(buf, size, size, s * 0.36, s * 0.65, s * 0.43, s * 0.71, s * 0.019, (0x1E, 0x6B, 0x42), 1.0)
    _draw_capsule(buf, size, size, s * 0.43, s * 0.71, s * 0.57, s * 0.56, s * 0.019, (0x1E, 0x6B, 0x42), 1.0)

    # Diagonal Stylus Pen (lower-right accent overlapping notebook edge cleanly)
    # Pen shadow
    _draw_capsule(buf, size, size, s * 0.625, s * 0.675, s * 0.805, s * 0.495, s * 0.036, (0x1F, 0x1D, 0x1A), 0.22)
    # Pen barrel (#1F1D1A warm charcoal)
    _draw_capsule(buf, size, size, s * 0.635, s * 0.645, s * 0.805, s * 0.475, s * 0.032, (0x1F, 0x1D, 0x1A), 1.0)
    # Pen ochre grip ring (#B45309)
    _draw_capsule(buf, size, size, s * 0.755, s * 0.525, s * 0.785, s * 0.495, s * 0.033, (0xB4, 0x53, 0x09), 1.0)
    # Pen fine tip (#FFFDF9 highlight + #145349 nib)
    _draw_capsule(buf, size, size, s * 0.598, s * 0.682, s * 0.628, s * 0.652, s * 0.016, (0xDD, 0xD5, 0xC7), 1.0)
    _draw_circle(buf, size, size, s * 0.588, s * 0.692, s * 0.012, (0x14, 0x53, 0x49), 1.0)

    return buf


def build_svg_icon() -> str:
    return """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Learn-Everything 离线刷题本总书架">
  <rect width="512" height="512" rx="96" fill="#145349"/>
  <rect x="28" y="28" width="456" height="456" rx="74" fill="none" stroke="#0E3F37" stroke-width="10" opacity="0.55"/>
  <rect x="110" y="104" width="302" height="322" rx="28" fill="#0A2B26" opacity="0.35"/>
  <rect x="102" y="92" width="302" height="322" rx="28" fill="#FFFDF9"/>
  <path d="M130 92h22v322h-22a28 28 0 0 1-28-28V120a28 28 0 0 1 28-28z" fill="#B45309"/>
  <line x1="152" y1="92" x2="152" y2="414" stroke="#DDD5C7" stroke-width="4"/>
  <g fill="#C9C0B1" opacity="0.85">
    <circle cx="184" cy="144" r="4.2"/><circle cx="242" cy="144" r="4.2"/><circle cx="300" cy="144" r="4.2"/><circle cx="358" cy="144" r="4.2"/>
    <circle cx="184" cy="214" r="4.2"/><circle cx="242" cy="214" r="4.2"/><circle cx="300" cy="214" r="4.2"/><circle cx="358" cy="214" r="4.2"/>
    <circle cx="184" cy="284" r="4.2"/><circle cx="242" cy="284" r="4.2"/><circle cx="300" cy="284" r="4.2"/><circle cx="358" cy="284" r="4.2"/>
    <circle cx="184" cy="354" r="4.2"/><circle cx="242" cy="354" r="4.2"/><circle cx="300" cy="354" r="4.2"/><circle cx="358" cy="354" r="4.2"/>
  </g>
  <line x1="184" y1="148" x2="322" y2="148" stroke="#145349" stroke-width="18" stroke-linecap="round"/>
  <line x1="184" y1="200" x2="358" y2="200" stroke="#5E584E" stroke-width="11" stroke-linecap="round" opacity="0.42"/>
  <line x1="184" y1="240" x2="306" y2="240" stroke="#5E584E" stroke-width="11" stroke-linecap="round" opacity="0.36"/>
  <path d="M184 332l36 32 72-78" fill="none" stroke="#1E6B42" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>
  <g stroke-linecap="round">
    <line x1="322" y1="342" x2="414" y2="250" stroke="#1F1D1A" stroke-width="34" opacity="0.2"/>
    <line x1="325" y1="330" x2="412" y2="243" stroke="#1F1D1A" stroke-width="32"/>
    <line x1="386" y1="269" x2="402" y2="253" stroke="#B45309" stroke-width="33"/>
    <line x1="306" y1="349" x2="321" y2="334" stroke="#DDD5C7" stroke-width="16"/>
    <circle cx="301" cy="354" r="6.5" fill="#145349"/>
  </g>
</svg>
"""


# ---------------------------------------------------------------------------
# Non-invasive Workbook Injection (copied files ONLY)
# ---------------------------------------------------------------------------

PWA_WORKBOOK_HEAD_SNIPPET = """<!-- LE-PWA-HEAD-START -->
<link rel="manifest" href="../manifest.json">
<link rel="icon" type="image/svg+xml" href="../icons/icon.svg">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#121513">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#EDE5D6">
<style id="le-pwa-nav-style">
.le-pwa-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:-4px 0 12px 0;padding-bottom:10px;border-bottom:1px solid var(--border,#dcd2bf);font-family:var(--font-sans,"OPPO Sans","PingFang SC","Microsoft YaHei UI",-apple-system,sans-serif)}
.le-pwa-back{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:0 14px;border-radius:8px;border:1px solid var(--border-strong,#c5b79e);background:var(--surface-soft,#f2ebdc);color:var(--text,#221e18);font-size:13px;font-weight:600;text-decoration:none;transition:transform .14s ease,opacity .14s ease}
.le-pwa-back:hover{opacity:.88;transform:translateX(-2px)}
.le-pwa-pill{display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:0 11px;border-radius:8px;background:var(--accent-soft,#e3efea);color:var(--accent-dark,#0e3e36);font-size:12px;font-weight:600}
.le-pwa-actions{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
.le-pwa-sync-btn{display:inline-flex;align-items:center;gap:4px;min-height:32px;padding:0 12px;border:1px solid var(--accent-dark,#0e3e36);border-radius:8px;background:var(--accent,#145349);color:#fbf8f1;font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap}
.le-pwa-sync-btn:disabled{opacity:.6;cursor:wait}
.le-pwa-sync-cfg{display:inline-flex;align-items:center;justify-content:center;min-width:32px;min-height:32px;padding:0 8px;border:1px solid var(--border-strong,#c5b79e);border-radius:8px;background:var(--surface-soft,#f2ebdc);color:var(--text,#221e18);font-size:12.5px;cursor:pointer}
.le-pwa-sync-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%) translateY(16px);opacity:0;pointer-events:none;z-index:9995;background:#221e18;color:#fbf8f1;padding:9px 16px;border-radius:10px;font-size:13px;font-weight:600;box-shadow:0 8px 22px rgba(0,0,0,.28);transition:opacity .2s ease,transform .2s ease;max-width:90vw;text-align:center;font-family:var(--font-sans,"OPPO Sans","PingFang SC",-apple-system,sans-serif)}
.le-pwa-sync-toast.error{background:#b42318}
.le-pwa-sync-toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
.le-pwa-update-toast{position:fixed;left:16px;bottom:16px;z-index:9990;display:none;align-items:center;gap:10px;max-width:min(420px,calc(100vw - 32px));padding:10px 14px;border-radius:12px;border:1px solid var(--accent,#145349);background:var(--surface,#fbf8f1);color:var(--text,#221e18);box-shadow:0 12px 30px rgba(0,0,0,.22);font-size:13.5px;font-weight:600;font-family:var(--font-sans,"OPPO Sans","PingFang SC",-apple-system,sans-serif)}
.le-pwa-update-toast.show{display:flex}
.le-pwa-update-btn{min-height:32px;padding:0 12px;border:none;border-radius:8px;background:var(--accent,#145349);color:#fbf8f1;font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap}
.le-pwa-dismiss-btn{min-width:28px;min-height:28px;border:none;border-radius:8px;background:transparent;color:var(--muted,#6e6557);font-size:16px;cursor:pointer;line-height:1}
@media print{.le-pwa-bar,.le-pwa-update-toast,.le-pwa-sync-toast{display:none!important}}
</style>
<!-- LE-PWA-HEAD-END -->"""

PWA_WORKBOOK_NAV_SNIPPET = """<!-- LE-PWA-NAV-START -->
<div class="le-pwa-bar" role="navigation" aria-label="总书架导航">
  <a class="le-pwa-back" href="../index.html">← 返回总书架</a>
  <div class="le-pwa-actions">
    <button type="button" class="le-pwa-sync-btn" id="le-pwa-lan-sync-btn" title="与电脑 serve_lan_sync.py / 平板原生 App 双向合并进度与手写">☁️ 同步进度</button>
    <button type="button" class="le-pwa-sync-cfg" id="le-pwa-lan-sync-cfg" title="设置电脑同步枢纽地址">⚙️</button>
    <span class="le-pwa-pill" id="le-pwa-status-pill">PWA 离线书架</span>
  </div>
</div>
<!-- LE-PWA-NAV-END -->"""

PWA_WORKBOOK_BRIDGE_SNIPPET = r"""<!-- LE-PWA-BRIDGE-START -->
<div class="le-pwa-update-toast" id="le-pwa-update-toast" role="status" aria-live="polite">
  <span>🆕 发现新版刷题本，点击立即更新</span>
  <button type="button" class="le-pwa-update-btn" id="le-pwa-apply-update">立即更新</button>
  <button type="button" class="le-pwa-dismiss-btn" id="le-pwa-dismiss-update" aria-label="稍后">×</button>
</div>
<script id="le-pwa-bridge">
(function () {
  'use strict';
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  var toast = document.getElementById('le-pwa-update-toast');
  var applyBtn = document.getElementById('le-pwa-apply-update');
  var dismissBtn = document.getElementById('le-pwa-dismiss-update');
  var pill = document.getElementById('le-pwa-status-pill');
  var waitingWorker = null;
  var refreshing = false;

  function showUpdate(worker) {
    waitingWorker = worker;
    if (toast) toast.classList.add('show');
  }

  if (applyBtn) {
    applyBtn.addEventListener('click', function () {
      if (waitingWorker) {
        applyBtn.textContent = '更新中...';
        applyBtn.disabled = true;
        waitingWorker.postMessage({ type: 'SKIP_WAITING' });
      }
    });
  }
  if (dismissBtn) {
    dismissBtn.addEventListener('click', function () {
      if (toast) toast.classList.remove('show');
    });
  }

  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (refreshing) return;
    refreshing = true;
    location.reload();
  });

  navigator.serviceWorker.register('../sw.js', { scope: '../' }).then(function (reg) {
    if (pill && navigator.serviceWorker.controller) {
      pill.textContent = '✅ 已离线缓存';
    }
    if (reg.waiting && navigator.serviceWorker.controller) {
      showUpdate(reg.waiting);
    }
    reg.addEventListener('updatefound', function () {
      var installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', function () {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          showUpdate(installing);
        }
      });
    });
  }).catch(function () {});
})();
(function () {
  'use strict';
  var SLUG_TO_BOOK_ID = {
    'analog-expert.html': 'analog-mastery',
    'analog-crash.html': 'analog-crash',
    'signals-expert.html': 'signals-mastery',
    'signals-crash.html': 'signals-crash',
    'physics2-expert.html': 'physics2-mastery',
    'physics2-crash.html': 'physics2-crash',
    'physics-exp2-crash.html': 'physics-exp2-crash'
  };
  var HUB_URL_KEY = 'le_lan_sync_hub_url';
  var IDB_NAME = 'learn_everything_ink_v1';
  var IDB_STORE = 'layers';

  /* 1. Android PWA: launch Bilibili App directly via Intent URI with browser fallback */
  if (/Android/i.test(navigator.userAgent || '')) {
    document.addEventListener('click', function (ev) {
      var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (!a) return;
      var href = a.getAttribute('href') || '';
      if (!/^https?:\/\/(?:www\.|m\.)?bilibili\.com\/video\//i.test(href)) return;
      try {
        var u = new URL(href);
        var mBv = u.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/i);
        var mAv = u.pathname.match(/\/video\/av([0-9]+)/i);
        var vid = (mBv && mBv[1]) || (mAv && mAv[1]);
        if (!vid) return;
        var q = [];
        var pNum = parseInt(u.searchParams.get('p') || '', 10);
        if (!isNaN(pNum) && pNum >= 1) {
          q.push('page=' + (pNum - 1));
          q.push('p=' + pNum);
        }
        var tNum = parseFloat(u.searchParams.get('t') || '');
        if (!isNaN(tNum) && tNum > 0) {
          q.push('start_progress=' + Math.round(tNum * 1000));
        }
        var qs = q.length ? ('?' + q.join('&')) : '';
        var intentUrl =
          'intent://video/' + vid + qs +
          '#Intent;scheme=bilibili;S.browser_fallback_url=' +
          encodeURIComponent(href) + ';end';
        ev.preventDefault();
        window.location.href = intentUrl;
      } catch (e) {}
    }, false);
  }

  /* 2. PWA <-> PC serve_lan_sync.py <-> Android App bidirectional progress & ink sync */
  var syncBtn = document.getElementById('le-pwa-lan-sync-btn');
  var cfgBtn = document.getElementById('le-pwa-lan-sync-cfg');
  if (!syncBtn) return;

  var fileName = (location.pathname.split('/').pop() || '').toLowerCase();
  var bookId = SLUG_TO_BOOK_ID[fileName] || fileName.replace(/\.html$/i, '');

  function detectWorkbookKey() {
    var scripts = document.querySelectorAll('script');
    for (var i = 0; i < scripts.length; i++) {
      var txt = scripts[i].textContent || '';
      var m = txt.match(/(?:const|let|var)\s+KEY\s*=\s*['"]([^'"]+)['"]/);
      if (m && m[1]) return m[1];
    }
    return 'learn_everything_workbook_v1';
  }

  function normalizeHubUrl(raw) {
    var s = String(raw || '').trim().replace(/\/+$/, '');
    if (!s) return '';
    return /^https?:\/\//i.test(s) ? s : ('http://' + s);
  }

  function getHubUrl() {
    var saved = '';
    try { saved = localStorage.getItem(HUB_URL_KEY) || ''; } catch (e) {}
    if (saved) return normalizeHubUrl(saved);
    return 'http://127.0.0.1:8765';
  }

  var toastEl = null;
  var toastTimer = null;
  function showSyncToast(msg, isError) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'le-pwa-sync-toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.className = 'le-pwa-sync-toast show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (toastEl) toastEl.classList.remove('show');
    }, 3600);
  }

  function openInkDB() {
    return new Promise(function (resolve) {
      if (!window.indexedDB) { resolve(null); return; }
      try {
        var req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = function (ev) {
          var db = ev.target.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
        };
        req.onsuccess = function (ev) { resolve(ev.target.result); };
        req.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }

  function readInk(wbKey) {
    return openInkDB().then(function (db) {
      if (!db) return {};
      return new Promise(function (resolve) {
        var layers = {};
        try {
          var tx = db.transaction(IDB_STORE, 'readonly');
          var store = tx.objectStore(IDB_STORE);
          var prefix = wbKey + '::';
          var req = store.openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
          req.onsuccess = function (ev) {
            var c = ev.target.result;
            if (c) { layers[c.key] = c.value; c.continue(); } else resolve(layers);
          };
          req.onerror = function () { resolve(layers); };
        } catch (e) { resolve(layers); }
      });
    });
  }

  function writeInk(inkLayers) {
    return openInkDB().then(function (db) {
      if (!db) return;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(IDB_STORE, 'readwrite');
          var store = tx.objectStore(IDB_STORE);
          var incoming = inkLayers && typeof inkLayers === 'object' ? inkLayers : {};
          Object.keys(incoming).forEach(function (k) {
            if (incoming[k] && typeof incoming[k] === 'object') store.put(incoming[k], k);
          });
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
          tx.onabort = function () { resolve(); };
        } catch (e) { resolve(); }
      });
    });
  }

  if (cfgBtn) {
    cfgBtn.addEventListener('click', function () {
      var cur = getHubUrl();
      var next = window.prompt('请输入电脑 serve_lan_sync.py 同步枢纽地址（电脑本机用 http://127.0.0.1:8765）：', cur);
      if (next === null) return;
      var norm = normalizeHubUrl(next) || 'http://127.0.0.1:8765';
      try { localStorage.setItem(HUB_URL_KEY, norm); } catch (e) {}
      showSyncToast('✅ 已保存同步地址：' + norm, false);
    });
  }

  var busy = false;
  syncBtn.addEventListener('click', function () {
    if (busy) return;
    var hub = getHubUrl();
    if (location.protocol === 'https:' && /^http:\/\/(?!127\.0\.0\.1|localhost)/i.test(hub)) {
      showSyncToast('⚠️ HTTPS 网页在浏览器下无法直连局域网 HTTP，请在电脑端用 http://127.0.0.1:8765 或平板原生 App 同步', true);
      return;
    }
    busy = true;
    syncBtn.disabled = true;
    syncBtn.textContent = '⏳ 同步中';
    var wbKey = detectWorkbookKey();
    var wmKey = wbKey + '__wrong_meta_v1';
    var prog = null;
    var wrongMeta = {};
    try { prog = JSON.parse(localStorage.getItem(wbKey) || 'null'); } catch (e) {}
    try { wrongMeta = JSON.parse(localStorage.getItem(wmKey) || '{}') || {}; } catch (e) {}

    readInk(wbKey)
      .then(function (inkLayers) {
        return fetch(hub + '/api/state/' + encodeURIComponent(bookId) + '/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'merge',
            client: 'pwa-web',
            payload: {
              schema: 'learn_everything_full_backup_v1',
              workbookKey: wbKey,
              exportedAt: new Date().toISOString(),
              progress: prog || { done: {}, wrong: {}, lastQid: '', path: '', filter: '' },
              wrongMeta: wrongMeta,
              inkLayers: inkLayers
            }
          })
        });
      })
      .then(function (resp) {
        return resp.json().then(function (data) {
          if (!resp.ok || !data.ok) throw new Error((data && data.error) || ('HTTP ' + resp.status));
          return data;
        });
      })
      .then(function (res) {
        var st = res.stats || {};
        var summary =
          '完成 ' + (st.doneCount || 0) + ' 题 · 错题 ' + (st.wrongCount || 0) +
          ' · 手写 ' + (st.inkLayerCount || 0) + ' 处 (rev ' + (st.revision || 1) + ')';
        if (res.clientNeedsUpdate && res.state) {
          if (res.state.progress) {
            try { localStorage.setItem(wbKey, JSON.stringify(res.state.progress)); } catch (e) {}
          }
          if (res.state.wrongMeta) {
            try { localStorage.setItem(wmKey, JSON.stringify(res.state.wrongMeta)); } catch (e) {}
          }
          return writeInk(res.state.inkLayers || {}).then(function () {
            showSyncToast('✅ 已合并最新进度：' + summary + '，正在刷新...', false);
            setTimeout(function () { location.reload(); }, 450);
          });
        }
        showSyncToast('✅ 已同步到电脑枢纽：' + summary, false);
      })
      .catch(function (err) {
        showSyncToast('❌ 同步失败：' + (err && err.message ? err.message : '请确认电脑已启动 serve_lan_sync.py'), true);
      })
      .finally(function () {
        busy = false;
        syncBtn.disabled = false;
        syncBtn.textContent = '☁️ 同步进度';
      });
  });
})();
</script>
<!-- LE-PWA-BRIDGE-END -->"""


def _load_shared_glass_css() -> str:
    css_file = Path(__file__).resolve().parent / "glass_workbook_theme.css"
    if css_file.is_file():
        return css_file.read_text(encoding="utf-8")
    return ""


PWA_FRAME0_THEME_BOOT = r"""<!-- LE-PWA-BOOT-START -->
<script>(function(){var d=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;var t=d?'dark':'light';document.documentElement.setAttribute('data-theme',t);try{var k='learn_everything_studio_prefs_v2';var p=JSON.parse(localStorage.getItem(k)||'{}')||{};p.dark=d;localStorage.setItem(k,JSON.stringify(p));}catch(e){}document.documentElement.style.background=d?'#121513':'#ede5d6';})();</script>
<!-- LE-PWA-BOOT-END -->"""


def inject_pwa_into_workbook(html_text: str, orig_meta: dict[str, Any]) -> str:
    """Inject non-invasive bookshelf back link, zero-flash glass theme, and SW update listener into a copy."""
    # Remove any prior injection if run on already-injected HTML
    cleaned = re.sub(r"<!-- LE-PWA-BOOT-START -->.*?<!-- LE-PWA-BOOT-END -->\s*", "", html_text, flags=re.DOTALL)
    cleaned = re.sub(r"<!-- LE-PWA-HEAD-START -->.*?<!-- LE-PWA-HEAD-END -->\s*", "", cleaned, flags=re.DOTALL)
    cleaned = re.sub(r"<!-- LE-PWA-NAV-START -->.*?<!-- LE-PWA-NAV-END -->\s*", "", cleaned, flags=re.DOTALL)
    cleaned = re.sub(r"<!-- LE-PWA-BRIDGE-START -->.*?<!-- LE-PWA-BRIDGE-END -->\s*", "", cleaned, flags=re.DOTALL)

    if "</head>" not in cleaned or "</body>" not in cleaned:
        raise ValueError(f"Workbook missing </head> or </body>: {orig_meta['slug']}")

    # 0. Inject Frame-0 theme sync right after <head> to prevent white flash in dark mode
    head_open = re.search(r"<head\b[^>]*>", cleaned, re.IGNORECASE)
    if head_open:
        pos = head_open.end()
        cleaned = cleaned[:pos] + "\n" + PWA_FRAME0_THEME_BOOT + "\n" + cleaned[pos:]

    # 1. Inject head metadata, nav CSS & shared ColorOS 17 glass workbook stylesheet
    shared_css = _load_shared_glass_css()
    glass_style_block = f"\n<style id=\"le-glass-theme\">\n{shared_css}\n</style>" if shared_css else ""
    head_payload = PWA_WORKBOOK_HEAD_SNIPPET.replace(
        "<!-- LE-PWA-HEAD-END -->",
        f"{glass_style_block}\n<!-- LE-PWA-HEAD-END -->",
    )
    injected = cleaned.replace("</head>", f"{head_payload}\n</head>", 1)

    # 2. Inject non-invasive top bar inside <header> (or right after <body> as fallback)
    header_match = re.search(r"<header\b[^>]*>", injected, re.IGNORECASE)
    if header_match:
        pos = header_match.end()
        injected = injected[:pos] + "\n" + PWA_WORKBOOK_NAV_SNIPPET + "\n" + injected[pos:]
    else:
        body_match = re.search(r"<body\b[^>]*>", injected, re.IGNORECASE)
        if not body_match:
            raise ValueError(f"Workbook missing <body>: {orig_meta['slug']}")
        pos = body_match.end()
        injected = injected[:pos] + "\n" + PWA_WORKBOOK_NAV_SNIPPET + "\n" + injected[pos:]

    # 3. Inject SW update bridge right before </body>
    body_close = injected.rfind("</body>")
    injected = injected[:body_close] + PWA_WORKBOOK_BRIDGE_SNIPPET + "\n" + injected[body_close:]

    # Strict post-injection assertions
    new_qids = extract_card_qids(injected)
    new_key = extract_storage_key(injected)
    if new_qids != orig_meta["qid_list"]:
        raise AssertionError(
            f"data-qid mismatch after injection in {orig_meta['slug']}: "
            f"{len(new_qids)} vs {len(orig_meta['qid_list'])}"
        )
    if new_key != orig_meta["storage_key"]:
        raise AssertionError(
            f"localStorage KEY mismatch after injection in {orig_meta['slug']}: "
            f"{new_key} vs {orig_meta['storage_key']}"
        )
    if "desynchronized" in injected:
        raise AssertionError(f"Forbidden 'desynchronized' found in {orig_meta['slug']}")
    if CDN_RE.search(injected):
        raise AssertionError(f"External CDN URL detected in {orig_meta['slug']}")

    return injected


# ---------------------------------------------------------------------------
# Manifest, Service Worker, Bookshelf HTML, and DEPLOY.md Generators
# ---------------------------------------------------------------------------

def build_manifest() -> dict[str, Any]:
    return {
        "name": "Learn-Everything 离线刷题本总书架",
        "short_name": "刷题本总书架",
        "description": "Precision Engineering Lab Notebook — 南邮工科离线自测刷题本与 120Hz 手写笔记总书架",
        "lang": "zh-CN",
        "start_url": "./index.html",
        "scope": "./",
        "display": "standalone",
        "orientation": "any",
        "theme_color": "#145349",
        "background_color": "#F4F1EA",
        "icons": [
            {
                "src": "./icons/icon-192.png",
                "sizes": "192x192",
                "type": "image/png",
                "purpose": "any",
            },
            {
                "src": "./icons/icon-512.png",
                "sizes": "512x512",
                "type": "image/png",
                "purpose": "any",
            },
            {
                "src": "./icons/icon-512.png",
                "sizes": "512x512",
                "type": "image/png",
                "purpose": "maskable",
            },
        ],
    }


def build_service_worker(cache_name: str, precache_urls: list[str]) -> str:
    urls_json = json.dumps(precache_urls, ensure_ascii=False, indent=2)
    return f"""/* Learn-Everything Offline Bookshelf Service Worker */
/* Deterministic build cache: {cache_name} */
'use strict';

const CACHE_PREFIX = 'learn-everything-pwa-';
const CACHE_NAME = '{cache_name}';
const PRECACHE_URLS = {urls_json};
const INDEX_URL = './index.html';
const NETWORK_TIMEOUT_MS = 3500;

function resolveUrl(rel) {{
  return new URL(rel, self.registration.scope).href;
}}

async function cleanResponse(res) {{
  if (!res || !res.redirected) return res;
  const body = await res.arrayBuffer();
  return new Response(body, {{
    status: res.status,
    statusText: res.statusText,
    headers: new Headers(res.headers),
  }});
}}

async function matchCachedAsset(cache, req, relPath) {{
  const direct = await cache.match(req, {{ ignoreSearch: true }});
  if (direct) return direct;
  if (relPath.startsWith('workbooks/') && !relPath.endsWith('.html')) {{
    return cache.match(resolveUrl('./' + relPath + '.html'));
  }}
  return null;
}}

self.addEventListener('install', (event) => {{
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {{
      for (const rel of PRECACHE_URLS) {{
        const req = new Request(resolveUrl(rel), {{ cache: 'reload' }});
        const res = await fetch(req);
        if (!res || !res.ok) {{
          throw new Error('Precache failed for ' + rel + ': ' + (res ? res.status : 'network'));
        }}
        await cache.put(resolveUrl(rel), await cleanResponse(res));
      }}
    }})
  );
}});

self.addEventListener('activate', (event) => {{
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
}});

self.addEventListener('message', (event) => {{
  const data = event.data || {{}};
  if (data.type === 'SKIP_WAITING') {{
    self.skipWaiting();
    return;
  }}
  if (data.type === 'GET_STATUS' && event.ports && event.ports[0]) {{
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all(PRECACHE_URLS.map((u) => cache.match(resolveUrl(u)))))
      .then((matches) => {{
        const cachedCount = matches.filter(Boolean).length;
        event.ports[0].postMessage({{
          cacheName: CACHE_NAME,
          total: PRECACHE_URLS.length,
          cached: cachedCount,
          ready: cachedCount === PRECACHE_URLS.length,
        }});
      }})
      .catch(() => {{
        event.ports[0].postMessage({{
          cacheName: CACHE_NAME,
          total: PRECACHE_URLS.length,
          cached: 0,
          ready: false,
        }});
      }});
  }}
}});

function fetchWithTimeout(request, ms) {{
  return new Promise((resolve, reject) => {{
    let settled = false;
    const timer = setTimeout(() => {{
      if (!settled) {{
        settled = true;
        reject(new Error('timeout'));
      }}
    }}, ms);
    fetch(request).then(
      (res) => {{
        if (!settled) {{
          settled = true;
          clearTimeout(timer);
          resolve(res);
        }}
      }},
      (err) => {{
        if (!settled) {{
          settled = true;
          clearTimeout(timer);
          reject(err);
        }}
      }}
    );
  }});
}}

self.addEventListener('fetch', (event) => {{
  const req = event.request;
  if (req.method !== 'GET') return;

  const reqUrl = new URL(req.url);
  if (reqUrl.origin !== self.location.origin) return;

  const scopeUrl = new URL(self.registration.scope);
  if (!reqUrl.pathname.startsWith(scopeUrl.pathname)) return;

  const relPath = reqUrl.pathname.slice(scopeUrl.pathname.length);
  const isHomeNavigation =
    relPath === '' || relPath === 'index.html' || (req.mode === 'navigate' && !relPath.startsWith('workbooks/'));

  if (isHomeNavigation) {{
    // Network-first with fast timeout & offline cache fallback for bookshelf index
    event.respondWith(
      fetchWithTimeout(req, NETWORK_TIMEOUT_MS)
        .then(async (res) => {{
          const clean = await cleanResponse(res);
          if (clean && clean.ok) {{
            const copy = clean.clone();
            caches.open(CACHE_NAME).then((c) => c.put(resolveUrl(INDEX_URL), copy)).catch(() => {{}});
          }}
          return clean;
        }})
        .catch(() =>
          caches.open(CACHE_NAME)
            .then((c) => c.match(resolveUrl(INDEX_URL)))
            .then((cached) => cached || caches.match(resolveUrl(INDEX_URL)))
        )
    );
    return;
  }}

  // Cache-first for offline workbooks, icons, and manifest
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {{
      const cached = await matchCachedAsset(cache, req, relPath);
      if (cached) return cached;
      const res = await fetch(req);
      const clean = await cleanResponse(res);
      if (clean && clean.ok) {{
        cache.put(req, clean.clone()).catch(() => {{}});
      }}
      return clean;
    }})
  );
}});
"""


def build_bookshelf_html(
    workbooks: list[dict[str, Any]],
    cache_name: str,
    build_hash: str,
    precache_urls: list[str],
) -> str:
    # Deduplicated unique question total across storage_key + qid pairs
    unique_pairs: set[tuple[str, str]] = set()
    for wb in workbooks:
        for qid in wb["qid_list"]:
            unique_pairs.add((wb["storage_key"], qid))
    total_unique_questions = len(unique_pairs)
    total_size_bytes = sum(wb["size_bytes"] for wb in workbooks)
    total_size_human = format_size(total_size_bytes)

    subjects = list(dict.fromkeys(wb["subject"] for wb in workbooks))

    # Build static fallback cards (fully functional with JS disabled)
    cards_html_parts: list[str] = []
    for idx, wb in enumerate(workbooks):
        accent_class = "card-accent-secondary" if wb["accent_kind"] == "secondary" else "card-accent-primary"
        badge_class = "badge-secondary" if wb["accent_kind"] == "secondary" else "badge-primary"
        shared_html = (
            f'<div class="wb-shared-note">{html.escape(wb["shared_note"])}</div>'
            if wb["shared_note"]
            else '<div class="wb-shared-note wb-last-qid" data-role="last-qid">独立进度与手写笔迹存储</div>'
        )
        cards_html_parts.append(
            f"""      <article class="wb-card {accent_class}" data-wb-idx="{idx}" data-slug="{html.escape(wb['slug'])}" data-subject="{html.escape(wb['subject'])}">
        <div class="wb-top-row">
          <div class="wb-tags">
            <span class="wb-course-tag">{html.escape(wb['course_tag'])}</span>
            <span class="wb-badge {badge_class}">{html.escape(wb['badge'])}</span>
          </div>
          <div class="wb-file-meta">
            <span class="wb-cache-dot" data-role="cache-state" title="离线缓存状态">待检测</span>
            <span class="wb-size">{html.escape(wb['size_human'])}</span>
          </div>
        </div>
        <h2 class="wb-title"><a href="{html.escape(wb['web_path'])}">{html.escape(wb['short_title'])}</a></h2>
        <p class="wb-subtitle">{html.escape(wb['subtitle'])}</p>
        <div class="wb-progress-block">
          <div class="wb-progress-head">
            <span data-role="progress-label">共 {wb['card_count']} 题 · 点击进入开始刷题</span>
            <strong class="wb-pct" data-role="progress-pct">0%</strong>
          </div>
          <div class="wb-track" aria-hidden="true">
            <div class="wb-fill" data-role="progress-fill" style="width: 0%"></div>
          </div>
        </div>
        <div class="wb-stats-row">
          <div class="wb-stat-chip">
            <span class="wb-stat-label">已刷题卡</span>
            <strong class="wb-stat-val" data-role="stat-done">0 / {wb['card_count']}</strong>
          </div>
          <div class="wb-stat-chip wb-stat-wrong">
            <span class="wb-stat-label">错题本</span>
            <strong class="wb-stat-val" data-role="stat-wrong">0 题</strong>
          </div>
          <div class="wb-stat-chip">
            <span class="wb-stat-label">手写批注</span>
            <strong class="wb-stat-val" data-role="stat-ink">0 层</strong>
          </div>
        </div>
        <div class="wb-footer">
          {shared_html}
          <a class="wb-open-btn" data-role="open-cta" href="{html.escape(wb['web_path'])}">开始刷题 →</a>
        </div>
      </article>"""
        )
    cards_html = "\n".join(cards_html_parts)

    filter_buttons = ['<button type="button" class="filter-pill active" data-subject="ALL">全部 (' + str(len(workbooks)) + ')</button>']
    for subj in subjects:
        cnt = sum(1 for wb in workbooks if wb["subject"] == subj)
        filter_buttons.append(
            f'<button type="button" class="filter-pill" data-subject="{html.escape(subj)}">{html.escape(subj)} ({cnt})</button>'
        )
    filters_html = "\n          ".join(filter_buttons)

    # Compact JS payload for real-time localStorage + IndexedDB stats
    js_payload = {
        "buildHash": build_hash,
        "cacheName": cache_name,
        "precacheUrls": precache_urls,
        "totalUniqueQuestions": total_unique_questions,
        "totalSizeHuman": total_size_human,
        "workbooks": [
            {
                "idx": idx,
                "slug": wb["slug"],
                "webPath": wb["web_path"],
                "subject": wb["subject"],
                "storageKey": wb["storage_key"],
                "cardCount": wb["card_count"],
                "sharedNote": wb["shared_note"],
                "qidList": wb["qid_list"],
            }
            for idx, wb in enumerate(workbooks)
        ],
    }
    payload_json = json.dumps(js_payload, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="theme-color" content="#145349">
  <meta name="description" content="Learn-Everything 南邮离线刷题本总书架 — 支持平板 120Hz 手写笔记与全量断网离线刷题">
  <title>Learn-Everything · 离线刷题本总书架</title>
  <link rel="manifest" href="./manifest.json">
  <link rel="icon" type="image/svg+xml" href="./icons/icon.svg">
  <link rel="apple-touch-icon" href="./icons/icon-192.png">
  <script>
    (function () {{
      try {{
        var raw = localStorage.getItem('learn_everything_studio_prefs_v2');
        if (raw) {{
          var p = JSON.parse(raw);
          if (p && p.dark === true) {{
            document.documentElement.setAttribute('data-theme', 'dark');
          }}
        }}
      }} catch (e) {{}}
    }})();
  </script>
  <style>
    :root {{
      --paper-bg: #F4F1EA;
      --paper-dot: rgba(130, 118, 100, 0.17);
      --surface: #FFFDF9;
      --surface-soft: #F7F3EB;
      --surface-elevated: #FFFFFF;
      --border: #DDD5C7;
      --border-strong: #C7BCA9;
      --ink: #1F1D1A;
      --ink-muted: #5E584E;
      --primary: #145349;
      --primary-hover: #0E3F37;
      --primary-soft: #E5F2EE;
      --secondary: #B45309;
      --secondary-soft: #FDF3E3;
      --done: #1E6B42;
      --done-soft: #E6F5EC;
      --danger: #B91C1C;
      --danger-soft: #FEF2F2;
      --shadow: 0 2px 10px rgba(35, 29, 20, 0.055);
      --shadow-lg: 0 12px 32px rgba(28, 23, 16, 0.14);
      --font-serif: "Songti SC", "Noto Serif SC", "Source Han Serif SC", "STSong", Georgia, serif;
      --font-sans: "PingFang SC", "HarmonyOS Sans SC", "OPPO Sans", "Microsoft YaHei UI", -apple-system, BlinkMacSystemFont, sans-serif;
      --font-mono: "JetBrains Mono", "Cascadia Code", Consolas, monospace;
    }}

    html[data-theme="dark"] {{
      --paper-bg: #141716;
      --paper-dot: rgba(190, 184, 170, 0.09);
      --surface: #1D2120;
      --surface-soft: #252A28;
      --surface-elevated: #272D2B;
      --border: #323835;
      --border-strong: #434B48;
      --ink: #EAE6DD;
      --ink-muted: #A39D91;
      --primary: #34A894;
      --primary-hover: #4CC0AC;
      --primary-soft: rgba(52, 168, 148, 0.16);
      --secondary: #E0912A;
      --secondary-soft: rgba(224, 145, 42, 0.16);
      --done: #34A86A;
      --done-soft: rgba(52, 168, 106, 0.16);
      --danger: #F06565;
      --danger-soft: rgba(240, 101, 101, 0.14);
      --shadow: 0 2px 12px rgba(0, 0, 0, 0.28);
      --shadow-lg: 0 16px 40px rgba(0, 0, 0, 0.56);
    }}

    *, *::before, *::after {{ box-sizing: border-box; }}

    html {{
      -webkit-tap-highlight-color: transparent;
      scroll-behavior: smooth;
    }}

    body {{
      margin: 0;
      min-height: 100vh;
      font-family: var(--font-sans);
      font-size: 15.5px;
      line-height: 1.65;
      font-variant-numeric: tabular-nums;
      color: var(--ink);
      background-color: var(--paper-bg);
      background-image: radial-gradient(var(--paper-dot) 1px, transparent 1px);
      background-size: 24px 24px;
      -webkit-font-smoothing: antialiased;
      text-rendering: optimizeLegibility;
    }}

    .shell {{
      max-width: 960px;
      margin: 0 auto;
      padding: 20px 16px 72px;
    }}

    /* Masthead */
    .masthead {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-top: 4px solid var(--primary);
      border-radius: 16px;
      padding: 20px 22px 18px;
      box-shadow: var(--shadow);
    }}

    .masthead-top {{
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }}

    .brand {{
      display: flex;
      align-items: center;
      gap: 14px;
      min-width: 0;
    }}

    .brand-icon {{
      width: 48px;
      height: 48px;
      border-radius: 12px;
      flex-shrink: 0;
      box-shadow: 0 2px 8px rgba(20, 83, 73, 0.18);
    }}

    .brand h1 {{
      margin: 0;
      font-family: var(--font-serif);
      font-size: 24px;
      font-weight: 700;
      line-height: 1.3;
      letter-spacing: -0.015em;
      color: var(--ink);
    }}

    .brand p {{
      margin: 4px 0 0;
      font-size: 13.5px;
      color: var(--ink-muted);
    }}

    .toolbar {{
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-top: 16px;
      padding-top: 14px;
      border-top: 1px dashed var(--border);
    }}

    .status-badge {{
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 36px;
      padding: 0 14px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 600;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      color: var(--ink-muted);
    }}

    .status-badge.ready {{
      background: var(--done-soft);
      border-color: transparent;
      color: var(--done);
    }}

    .status-badge.updating {{
      background: var(--secondary-soft);
      border-color: transparent;
      color: var(--secondary);
    }}

    .toolbar-spacer {{
      flex: 1 1 auto;
    }}

    .pill-btn {{
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-height: 36px;
      padding: 0 14px;
      border-radius: 999px;
      border: 1px solid var(--border-strong);
      background: var(--surface-soft);
      color: var(--ink);
      font-family: inherit;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: transform 0.14s ease, opacity 0.14s ease;
    }}

    .pill-btn:hover {{
      opacity: 0.88;
    }}

    .pill-btn:active {{
      transform: scale(0.98);
    }}

    .pill-btn:disabled {{
      opacity: 0.6;
      cursor: default;
    }}

    /* Collapsible install guide */
    .install-guide {{
      display: none;
      margin-top: 14px;
      padding: 14px 16px;
      border-radius: 12px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      font-size: 13.5px;
      color: var(--ink);
    }}

    .install-guide.open {{
      display: block;
    }}

    .install-guide strong {{
      color: var(--primary);
    }}

    .install-guide ol {{
      margin: 8px 0 0;
      padding-left: 20px;
    }}

    .install-guide li {{
      margin-bottom: 4px;
    }}

    /* Global Study Ledger KPI Strip */
    .kpi-grid {{
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
      margin-top: 18px;
    }}

    .kpi-card {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px 16px;
      box-shadow: var(--shadow);
    }}

    .kpi-label {{
      display: block;
      font-size: 12.5px;
      font-weight: 600;
      color: var(--ink-muted);
    }}

    .kpi-value {{
      display: block;
      margin-top: 4px;
      font-family: var(--font-serif);
      font-size: 22px;
      font-weight: 700;
      color: var(--ink);
      line-height: 1.25;
    }}

    .kpi-value.accent {{ color: var(--primary); }}
    .kpi-value.danger {{ color: var(--danger); }}
    .kpi-value.done {{ color: var(--done); }}

    .kpi-sub {{
      display: block;
      margin-top: 2px;
      font-size: 12px;
      color: var(--ink-muted);
    }}

    /* Filter Bar */
    .section-head {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin: 22px 0 14px;
    }}

    .section-title {{
      margin: 0;
      font-family: var(--font-serif);
      font-size: 18px;
      font-weight: 700;
      color: var(--ink);
    }}

    .filter-row {{
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }}

    .filter-pill {{
      min-height: 36px;
      padding: 0 14px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--ink-muted);
      font-family: inherit;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: transform 0.12s ease, opacity 0.12s ease;
    }}

    .filter-pill.active {{
      background: var(--primary);
      border-color: var(--primary);
      color: #FFFFFF;
    }}

    html[data-theme="dark"] .filter-pill.active {{
      color: #0D1917;
    }}

    /* Workbook Cards Grid */
    .wb-grid {{
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px;
    }}

    .wb-card {{
      display: flex;
      flex-direction: column;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 20px;
      box-shadow: var(--shadow);
      contain: layout style;
      transition: transform 0.16s ease;
    }}

    .wb-card:hover {{
      transform: translateY(-2px);
    }}

    .wb-card.hidden {{
      display: none;
    }}

    .card-accent-primary {{
      border-top: 4px solid var(--primary);
    }}

    .card-accent-secondary {{
      border-top: 4px solid var(--secondary);
    }}

    .wb-top-row {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }}

    .wb-tags {{
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }}

    .wb-course-tag {{
      display: inline-flex;
      align-items: center;
      height: 24px;
      padding: 0 9px;
      border-radius: 6px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      color: var(--ink-muted);
      font-size: 12px;
      font-weight: 600;
    }}

    .wb-badge {{
      display: inline-flex;
      align-items: center;
      height: 24px;
      padding: 0 9px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
    }}

    .badge-primary {{
      background: var(--primary-soft);
      color: var(--primary);
    }}

    .badge-secondary {{
      background: var(--secondary-soft);
      color: var(--secondary);
    }}

    .wb-file-meta {{
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--ink-muted);
    }}

    .wb-cache-dot {{
      font-family: var(--font-sans);
      font-size: 11.5px;
      font-weight: 600;
      color: var(--ink-muted);
    }}

    .wb-cache-dot.cached {{
      color: var(--done);
    }}

    .wb-title {{
      margin: 12px 0 6px;
      font-family: var(--font-serif);
      font-size: 19px;
      font-weight: 700;
      line-height: 1.38;
      color: var(--ink);
    }}

    .wb-title a {{
      color: inherit;
      text-decoration: none;
    }}

    .wb-title a:hover {{
      color: var(--primary);
    }}

    .wb-subtitle {{
      margin: 0 0 14px;
      font-size: 13.5px;
      color: var(--ink-muted);
      line-height: 1.55;
      flex: 1 1 auto;
    }}

    .wb-progress-block {{
      margin-bottom: 14px;
    }}

    .wb-progress-head {{
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      font-size: 12.5px;
      color: var(--ink-muted);
      margin-bottom: 6px;
    }}

    .wb-pct {{
      font-family: var(--font-mono);
      font-size: 13px;
      color: var(--primary);
    }}

    .wb-track {{
      height: 8px;
      border-radius: 999px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      overflow: hidden;
    }}

    .wb-fill {{
      height: 100%;
      border-radius: 999px;
      background: var(--primary);
      transition: width 0.28s ease;
    }}

    .card-accent-secondary .wb-fill {{
      background: var(--secondary);
    }}

    .wb-stats-row {{
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
      margin-bottom: 16px;
    }}

    .wb-stat-chip {{
      padding: 8px 10px;
      border-radius: 8px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
    }}

    .wb-stat-chip.has-wrong {{
      background: var(--danger-soft);
      border-color: rgba(185, 28, 28, 0.22);
    }}

    .wb-stat-label {{
      display: block;
      font-size: 11.5px;
      color: var(--ink-muted);
    }}

    .wb-stat-val {{
      display: block;
      margin-top: 2px;
      font-size: 13.5px;
      font-weight: 700;
      color: var(--ink);
    }}

    .wb-stat-chip.has-wrong .wb-stat-val {{
      color: var(--danger);
    }}

    .wb-footer {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-top: 12px;
      border-top: 1px dashed var(--border);
    }}

    .wb-shared-note {{
      font-size: 12px;
      color: var(--ink-muted);
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }}

    .wb-open-btn {{
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 38px;
      padding: 0 16px;
      border-radius: 8px;
      background: var(--primary);
      color: #FFFFFF;
      font-size: 13.5px;
      font-weight: 600;
      text-decoration: none;
      white-space: nowrap;
      flex-shrink: 0;
      transition: transform 0.14s ease, opacity 0.14s ease;
    }}

    .card-accent-secondary .wb-open-btn {{
      background: var(--secondary);
    }}

    html[data-theme="dark"] .wb-open-btn {{
      color: #0D1917;
    }}

    .wb-open-btn:hover {{
      opacity: 0.92;
      transform: translateX(2px);
    }}

    /* Footer */
    .ledger-footer {{
      margin-top: 28px;
      padding: 14px 18px;
      border-radius: 12px;
      background: var(--surface);
      border: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      font-size: 12.5px;
      color: var(--ink-muted);
    }}

    .ledger-footer code {{
      font-family: var(--font-mono);
      font-size: 12px;
      padding: 2px 6px;
      border-radius: 6px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      color: var(--ink);
    }}

    /* Update Toast Banner */
    .update-banner {{
      position: fixed;
      left: 50%;
      bottom: 20px;
      transform: translateX(-50%);
      z-index: 9999;
      display: none;
      align-items: center;
      gap: 12px;
      max-width: calc(100vw - 28px);
      padding: 12px 16px;
      border-radius: 14px;
      background: var(--surface);
      border: 1.5px solid var(--primary);
      box-shadow: var(--shadow-lg);
      font-size: 14px;
      font-weight: 600;
      color: var(--ink);
    }}

    .update-banner.show {{
      display: flex;
    }}

    .update-apply-btn {{
      min-height: 36px;
      padding: 0 14px;
      border: none;
      border-radius: 8px;
      background: var(--primary);
      color: #FFFFFF;
      font-family: inherit;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }}

    html[data-theme="dark"] .update-apply-btn {{
      color: #0D1917;
    }}

    .update-close-btn {{
      min-width: 30px;
      min-height: 30px;
      border: none;
      border-radius: 8px;
      background: transparent;
      color: var(--ink-muted);
      font-size: 18px;
      cursor: pointer;
      line-height: 1;
    }}

    /* Mini action toast */
    .mini-toast {{
      position: fixed;
      left: 50%;
      bottom: 24px;
      transform: translate(-50%, 16px);
      opacity: 0;
      pointer-events: none;
      z-index: 9998;
      padding: 9px 16px;
      border-radius: 999px;
      background: var(--ink);
      color: var(--surface);
      font-size: 13px;
      font-weight: 600;
      transition: opacity 0.2s ease, transform 0.2s ease;
    }}

    .mini-toast.show {{
      opacity: 1;
      transform: translate(-50%, 0);
    }}

    @media (max-width: 760px) {{
      .kpi-grid {{ grid-template-columns: repeat(2, minmax(0, 1fr)); }}
      .wb-grid {{ grid-template-columns: 1fr; }}
      .brand h1 {{ font-size: 20px; }}
      .masthead {{ padding: 16px; }}
    }}

    @media (prefers-reduced-motion: reduce) {{
      *, *::before, *::after {{
        transition: none !important;
        scroll-behavior: auto !important;
      }}
    }}
  </style>
</head>
<body>
  <div class="shell">
    <header class="masthead">
      <div class="masthead-top">
        <div class="brand">
          <img class="brand-icon" src="./icons/icon.svg" alt="Learn-Everything 图标" width="48" height="48">
          <div>
            <h1>Learn-Everything · 离线刷题本总书架</h1>
            <p>Precision Engineering Lab Notebook · 120Hz 手写笔迹与全量断网 PWA</p>
          </div>
        </div>
      </div>

      <div class="toolbar">
        <span class="status-badge" id="offline-status-badge" aria-live="polite">⏳ 正在检测离线缓存...</span>
        <span class="toolbar-spacer"></span>
        <button type="button" class="pill-btn" id="check-update-btn">🔄 检查更新</button>
        <button type="button" class="pill-btn" id="theme-toggle-btn">🌙 夜间纸面</button>
        <button type="button" class="pill-btn" id="install-guide-btn" aria-expanded="false">📲 平板安装</button>
      </div>

      <div class="install-guide" id="install-guide">
        <strong>Android 平板（Edge / Chrome，实测适配 OnePlus Pad 等）添加到桌面步骤：</strong>
        <ol>
          <li>在 Edge 浏览器打开本页，等待上方状态变为 <strong>✅ 已全量离线缓存 · 断网可用</strong>。</li>
          <li>点击 Edge 工具栏 <code>⋯</code> 菜单 → 选择 <strong>「添加到手机」</strong> 或 <strong>「安装应用」</strong>。</li>
          <li>从桌面独立全屏图标打开，彻底无地址栏、断网秒开，且 <code>localStorage</code> 进度与 <code>IndexedDB</code> 手写笔迹自动持久保存。</li>
        </ol>
      </div>
    </header>

    <section class="kpi-grid" aria-label="全局刷题统计">
      <div class="kpi-card">
        <span class="kpi-label">全库刷题进度（去重）</span>
        <strong class="kpi-value accent" id="kpi-done">0 / {total_unique_questions}</strong>
        <span class="kpi-sub" id="kpi-done-sub">覆盖 {len(subjects)} 门工科核心课</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">待攻克错题</span>
        <strong class="kpi-value danger" id="kpi-wrong">0 题</strong>
        <span class="kpi-sub" id="kpi-wrong-sub">自动汇总错题本与掌握度</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">本地手写笔迹图层</span>
        <strong class="kpi-value done" id="kpi-ink">0 层</strong>
        <span class="kpi-sub" id="kpi-ink-sub">IndexedDB 离线持久存储</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">离线包总容量</span>
        <strong class="kpi-value" id="kpi-size">{html.escape(total_size_human)}</strong>
        <span class="kpi-sub" id="kpi-cache-sub">{len(workbooks)} 本刷题本 · 零外链 CDN</span>
      </div>
    </section>

    <div class="section-head">
      <h2 class="section-title">全部刷题本</h2>
      <div class="filter-row" id="subject-filters" role="tablist" aria-label="按学科筛选">
          {filters_html}
      </div>
    </div>

    <main class="wb-grid" id="wb-grid">
{cards_html}
    </main>

    <footer class="ledger-footer">
      <span>本地数据安全：进度存于 <code>localStorage</code>，手写笔迹存于 <code>IndexedDB (learn_everything_ink_v1)</code>，升级版本不会清空本地记录。</span>
      <span>构建版本 <code>{html.escape(build_hash)}</code></span>
    </footer>
  </div>

  <div class="update-banner" id="update-banner" role="status" aria-live="polite">
    <span>🆕 发现新版刷题本，点击立即更新</span>
    <button type="button" class="update-apply-btn" id="update-apply-btn">立即更新</button>
    <button type="button" class="update-close-btn" id="update-close-btn" aria-label="关闭">×</button>
  </div>

  <div class="mini-toast" id="mini-toast" role="status" aria-live="polite"></div>

  <script>
    window.__LE_BOOKSHELF__ = {payload_json};
  </script>
  <script>
  (function () {{
    'use strict';

    var CFG = window.__LE_BOOKSHELF__;
    if (!CFG || !Array.isArray(CFG.workbooks)) return;

    var PREFS_KEY = 'learn_everything_studio_prefs_v2';
    var IDB_NAME = 'learn_everything_ink_v1';
    var IDB_STORE = 'layers';

    var statusBadge = document.getElementById('offline-status-badge');
    var checkUpdateBtn = document.getElementById('check-update-btn');
    var themeToggleBtn = document.getElementById('theme-toggle-btn');
    var installGuideBtn = document.getElementById('install-guide-btn');
    var installGuide = document.getElementById('install-guide');
    var updateBanner = document.getElementById('update-banner');
    var updateApplyBtn = document.getElementById('update-apply-btn');
    var updateCloseBtn = document.getElementById('update-close-btn');
    var miniToast = document.getElementById('mini-toast');

    var swReg = null;
    var waitingWorker = null;
    var refreshing = false;
    var toastTimer = null;

    function showMiniToast(msg) {{
      if (!miniToast) return;
      miniToast.textContent = msg;
      miniToast.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () {{
        miniToast.classList.remove('show');
      }}, 2200);
    }}

    /* 1. Theme toggle synced with learn_everything_studio_prefs_v2 */
    function isDark() {{
      return document.documentElement.getAttribute('data-theme') === 'dark';
    }}

    function syncThemeButton() {{
      if (!themeToggleBtn) return;
      themeToggleBtn.textContent = isDark() ? '☀️ 暖纸日间' : '🌙 夜间纸面';
    }}

    function setDarkTheme(dark) {{
      if (dark) document.documentElement.setAttribute('data-theme', 'dark');
      else document.documentElement.removeAttribute('data-theme');
      try {{
        var raw = localStorage.getItem(PREFS_KEY);
        var prefs = raw ? JSON.parse(raw) : {{}};
        if (!prefs || typeof prefs !== 'object') prefs = {{}};
        prefs.dark = !!dark;
        localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
      }} catch (e) {{}}
      syncThemeButton();
    }}

    syncThemeButton();
    if (themeToggleBtn) {{
      themeToggleBtn.addEventListener('click', function () {{
        setDarkTheme(!isDark());
      }});
    }}

    /* 2. Install guide toggle */
    if (installGuideBtn && installGuide) {{
      installGuideBtn.addEventListener('click', function () {{
        var open = installGuide.classList.toggle('open');
        installGuideBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      }});
    }}

    /* 3. Subject filters */
    var filterWrap = document.getElementById('subject-filters');
    if (filterWrap) {{
      filterWrap.addEventListener('click', function (ev) {{
        var btn = ev.target.closest('.filter-pill');
        if (!btn) return;
        var subj = btn.getAttribute('data-subject');
        var pills = filterWrap.querySelectorAll('.filter-pill');
        for (var i = 0; i < pills.length; i++) {{
          pills[i].classList.toggle('active', pills[i] === btn);
        }}
        var cards = document.querySelectorAll('.wb-card');
        for (var j = 0; j < cards.length; j++) {{
          var match = subj === 'ALL' || cards[j].getAttribute('data-subject') === subj;
          cards[j].classList.toggle('hidden', !match);
        }}
      }});
    }}

    /* 4. Read real-time localStorage + IndexedDB stats */
    function readJson(key) {{
      try {{
        var raw = localStorage.getItem(key);
        if (!raw) return null;
        var parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : null;
      }} catch (e) {{
        return null;
      }}
    }}

    function countInkLayersByKey(cb) {{
      var empty = {{}};
      if (!window.indexedDB) {{ cb(empty, 0); return; }}
      try {{
        var req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = function (ev) {{
          var db = ev.target.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {{
            db.createObjectStore(IDB_STORE);
          }}
        }};
        req.onsuccess = function (ev) {{
          var db = ev.target.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {{
            db.close();
            cb(empty, 0);
            return;
          }}
          var countsByPair = {{}};
          var totalNonEmpty = 0;
          try {{
            var tx = db.transaction(IDB_STORE, 'readonly');
            var store = tx.objectStore(IDB_STORE);
            var curReq = store.openCursor();
            curReq.onsuccess = function (cev) {{
              var cursor = cev.target.result;
              if (cursor) {{
                var val = cursor.value;
                if (val && Array.isArray(val.strokes) && val.strokes.length > 0) {{
                  totalNonEmpty++;
                  var keyStr = String(cursor.key || '');
                  var parts = keyStr.split('::');
                  if (parts.length >= 2) {{
                    var pair = parts[0] + '::' + parts[1];
                    countsByPair[pair] = (countsByPair[pair] || 0) + 1;
                  }}
                }}
                cursor.continue();
              }} else {{
                db.close();
                cb(countsByPair, totalNonEmpty);
              }}
            }};
            curReq.onerror = function () {{ db.close(); cb(empty, 0); }};
          }} catch (err) {{
            try {{ db.close(); }} catch (e2) {{}}
            cb(empty, 0);
          }}
        }};
        req.onerror = function () {{ cb(empty, 0); }};
      }} catch (e) {{
        cb(empty, 0);
      }}
    }}

    function refreshStats() {{
      var stateCache = {{}};
      var wrongMetaCache = {{}};
      var globalDoneSet = {{}};
      var globalWrongSet = {{}};
      var globalMasteredWrong = 0;

      CFG.workbooks.forEach(function (wb) {{
        if (!stateCache[wb.storageKey]) {{
          stateCache[wb.storageKey] = readJson(wb.storageKey) || {{ done: {{}}, wrong: {{}}, lastQid: '' }};
        }}
        if (!wrongMetaCache[wb.storageKey]) {{
          wrongMetaCache[wb.storageKey] = readJson(wb.storageKey + '__wrong_meta_v1') || {{}};
        }}
      }});

      countInkLayersByKey(function (inkCountsByPair, totalInkLayers) {{
        var globalInkPairsSeen = {{}};
        var globalWorkbookInk = 0;

        CFG.workbooks.forEach(function (wb) {{
          var st = stateCache[wb.storageKey];
          var wm = wrongMetaCache[wb.storageKey];
          var doneMap = st.done && typeof st.done === 'object' ? st.done : {{}};
          var wrongMap = st.wrong && typeof st.wrong === 'object' ? st.wrong : {{}};

          var doneCount = 0;
          var wrongCount = 0;
          var unmasteredCount = 0;
          var inkLayers = 0;
          var qidSet = {{}};

          for (var i = 0; i < wb.qidList.length; i++) {{
            var qid = wb.qidList[i];
            qidSet[qid] = true;
            var pair = wb.storageKey + '::' + qid;

            if (doneMap[qid]) {{
              doneCount++;
              globalDoneSet[pair] = true;
            }}
            if (wrongMap[qid]) {{
              wrongCount++;
              var entry = wm[qid];
              var mastery = entry && entry.mastery ? entry.mastery : 'unmastered';
              if (mastery !== 'mastered') unmasteredCount++;
              if (!globalWrongSet[pair]) {{
                globalWrongSet[pair] = mastery;
                if (mastery === 'mastered') globalMasteredWrong++;
              }}
            }}
            if (inkCountsByPair[pair]) {{
              inkLayers += inkCountsByPair[pair];
              if (!globalInkPairsSeen[pair]) {{
                globalInkPairsSeen[pair] = true;
                globalWorkbookInk += inkCountsByPair[pair];
              }}
            }}
          }}

          var card = document.querySelector('.wb-card[data-wb-idx="' + wb.idx + '"]');
          if (!card) return;

          var pct = wb.cardCount > 0 ? Math.round((doneCount / wb.cardCount) * 100) : 0;
          var elLabel = card.querySelector('[data-role="progress-label"]');
          var elPct = card.querySelector('[data-role="progress-pct"]');
          var elFill = card.querySelector('[data-role="progress-fill"]');
          var elDone = card.querySelector('[data-role="stat-done"]');
          var elWrong = card.querySelector('[data-role="stat-wrong"]');
          var elInk = card.querySelector('[data-role="stat-ink"]');
          var elCta = card.querySelector('[data-role="open-cta"]');
          var elLast = card.querySelector('[data-role="last-qid"]');

          if (elLabel) {{
            elLabel.textContent = doneCount > 0
              ? '已完成 ' + doneCount + ' / ' + wb.cardCount + ' 题'
              : '共 ' + wb.cardCount + ' 题 · 尚未开始';
          }}
          if (elPct) elPct.textContent = pct + '%';
          if (elFill) elFill.style.width = pct + '%';
          if (elDone) elDone.textContent = doneCount + ' / ' + wb.cardCount;
          if (elWrong) {{
            elWrong.textContent = wrongCount > 0
              ? (unmasteredCount > 0 && unmasteredCount !== wrongCount
                  ? wrongCount + ' 题（待攻克 ' + unmasteredCount + '）'
                  : wrongCount + ' 题')
              : '0 题';
            var wrongChip = elWrong.closest('.wb-stat-chip');
            if (wrongChip) wrongChip.classList.toggle('has-wrong', wrongCount > 0);
          }}
          if (elInk) elInk.textContent = inkLayers + ' 层';
          if (elCta) elCta.textContent = doneCount > 0 ? '继续刷题 →' : '开始刷题 →';
          if (elLast && st.lastQid && qidSet[st.lastQid]) {{
            elLast.textContent = '上次位置：' + st.lastQid;
          }}
        }});

        var totalDone = Object.keys(globalDoneSet).length;
        var totalWrong = Object.keys(globalWrongSet).length;
        var pendingWrong = Math.max(0, totalWrong - globalMasteredWrong);
        var overallPct = CFG.totalUniqueQuestions > 0
          ? Math.round((totalDone / CFG.totalUniqueQuestions) * 100)
          : 0;

        var kpiDone = document.getElementById('kpi-done');
        var kpiDoneSub = document.getElementById('kpi-done-sub');
        var kpiWrong = document.getElementById('kpi-wrong');
        var kpiWrongSub = document.getElementById('kpi-wrong-sub');
        var kpiInk = document.getElementById('kpi-ink');

        if (kpiDone) kpiDone.textContent = totalDone + ' / ' + CFG.totalUniqueQuestions;
        if (kpiDoneSub) kpiDoneSub.textContent = '总体完成率 ' + overallPct + '%';
        if (kpiWrong) kpiWrong.textContent = totalWrong + ' 题';
        if (kpiWrongSub) {{
          kpiWrongSub.textContent = totalWrong > 0
            ? '待攻克 ' + pendingWrong + ' 题 · 已攻克 ' + globalMasteredWrong + ' 题'
            : '当前无错题记录';
        }}
        if (kpiInk) kpiInk.textContent = Math.max(totalInkLayers, globalWorkbookInk) + ' 层';
      }});
    }}

    /* 5. Offline cache status & Service Worker registration / updates */
    function setBadge(state, text) {{
      if (!statusBadge) return;
      statusBadge.className = 'status-badge' + (state ? ' ' + state : '');
      statusBadge.textContent = text;
    }}

    function checkCacheCoverage() {{
      if (!('caches' in window)) return Promise.resolve(false);
      var base = new URL('./', location.href).href;
      return caches.open(CFG.cacheName).then(function (cache) {{
        return Promise.all(
          CFG.precacheUrls.map(function (rel) {{
            return cache.match(new URL(rel, base).href).then(function (m) {{
              return {{ rel: rel, ok: !!m }};
            }});
          }})
        );
      }}).then(function (results) {{
        var okCount = 0;
        var map = {{}};
        results.forEach(function (r) {{
          if (r.ok) okCount++;
          map[r.rel] = r.ok;
        }});
        CFG.workbooks.forEach(function (wb) {{
          var card = document.querySelector('.wb-card[data-wb-idx="' + wb.idx + '"]');
          if (!card) return;
          var dot = card.querySelector('[data-role="cache-state"]');
          if (!dot) return;
          if (map[wb.webPath]) {{
            dot.textContent = '● 已离线缓存';
            dot.classList.add('cached');
          }} else {{
            dot.textContent = '○ 缓存中';
            dot.classList.remove('cached');
          }}
        }});
        if (okCount === results.length && results.length > 0) {{
          setBadge('ready', '✅ 已全量离线缓存 · 断网可用');
          return true;
        }}
        setBadge('updating', '⏳ 正在离线缓存 (' + okCount + '/' + results.length + ')...');
        return false;
      }}).catch(function () {{
        return false;
      }});
    }}

    function showUpdateBanner(worker) {{
      waitingWorker = worker;
      if (updateBanner) updateBanner.classList.add('show');
    }}

    if (updateApplyBtn) {{
      updateApplyBtn.addEventListener('click', function () {{
        if (!waitingWorker) return;
        updateApplyBtn.disabled = true;
        updateApplyBtn.textContent = '正在更新...';
        waitingWorker.postMessage({{ type: 'SKIP_WAITING' }});
      }});
    }}

    if (updateCloseBtn) {{
      updateCloseBtn.addEventListener('click', function () {{
        if (updateBanner) updateBanner.classList.remove('show');
      }});
    }}

    var isSecureOrigin =
      location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1';

    if ('serviceWorker' in navigator && isSecureOrigin) {{
      navigator.serviceWorker.addEventListener('controllerchange', function () {{
        if (refreshing) return;
        refreshing = true;
        location.reload();
      }});

      navigator.serviceWorker.register('./sw.js', {{ scope: './' }}).then(function (reg) {{
        swReg = reg;
        checkCacheCoverage();

        if (reg.waiting && navigator.serviceWorker.controller) {{
          showUpdateBanner(reg.waiting);
        }}

        function trackInstalling(worker) {{
          if (!worker) return;
          setBadge('updating', '⏳ 正在离线缓存...');
          worker.addEventListener('statechange', function () {{
            if (worker.state === 'installed') {{
              if (navigator.serviceWorker.controller) {{
                showUpdateBanner(worker);
                checkCacheCoverage();
              }} else {{
                checkCacheCoverage();
              }}
            }} else if (worker.state === 'activated') {{
              checkCacheCoverage();
            }}
          }});
        }}

        if (reg.installing) trackInstalling(reg.installing);
        reg.addEventListener('updatefound', function () {{
          trackInstalling(reg.installing);
        }});
      }}).catch(function () {{
        setBadge('', '⚠️ 离线缓存初始化失败');
      }});

      if (checkUpdateBtn) {{
        checkUpdateBtn.addEventListener('click', function () {{
          if (!swReg) {{
            showMiniToast('Service Worker 尚未就绪');
            return;
          }}
          checkUpdateBtn.disabled = true;
          checkUpdateBtn.textContent = '🔄 检查中...';
          swReg.update().then(function () {{
            checkCacheCoverage();
            if (swReg.waiting && navigator.serviceWorker.controller) {{
              showUpdateBanner(swReg.waiting);
              showMiniToast('发现新版本，点击底部横幅即可更新');
            }} else if (swReg.installing) {{
              showMiniToast('正在后台下载新版离线刷题本...');
            }} else {{
              showMiniToast('✅ 当前已是最新版本');
            }}
          }}).catch(function () {{
            showMiniToast('当前离线，使用本地已缓存版本');
          }}).finally(function () {{
            checkUpdateBtn.disabled = false;
            checkUpdateBtn.textContent = '🔄 检查更新';
          }});
        }});
      }}
    }} else {{
      setBadge('', '📁 本地预览模式（HTTPS 部署后自动全量离线缓存）');
      if (checkUpdateBtn) {{
        checkUpdateBtn.addEventListener('click', function () {{
          showMiniToast('部署至 Cloudflare Pages 或 GitHub Pages 后即可启用在线更新');
        }});
      }}
    }}

    /* Refresh stats immediately and whenever returning from a workbook */
    refreshStats();
    window.addEventListener('pageshow', function () {{
      refreshStats();
      if (isSecureOrigin && 'caches' in window) checkCacheCoverage();
    }});
    document.addEventListener('visibilitychange', function () {{
      if (!document.hidden) refreshStats();
    }});
    window.addEventListener('storage', function (ev) {{
      if (ev.key === PREFS_KEY) {{
        try {{
          var p = ev.newValue ? JSON.parse(ev.newValue) : null;
          if (p && typeof p.dark === 'boolean') {{
            if (p.dark) document.documentElement.setAttribute('data-theme', 'dark');
            else document.documentElement.removeAttribute('data-theme');
            syncThemeButton();
          }}
        }} catch (e) {{}}
      }}
      refreshStats();
    }});
  }})();
  </script>
</body>
</html>
"""


def build_deploy_md(workbooks: list[dict[str, Any]], build_hash: str) -> str:
    wb_lines = "\n".join(
        f"- `{wb['slug']}` — {wb['short_title']}（{wb['card_count']} 题，{wb['size_human']}，KEY: `{wb['storage_key']}`）"
        for wb in workbooks
    )
    return f"""# Learn-Everything 离线刷题本 PWA 部署与平板安装指南

> 当前构建版本：`{build_hash}` · 零外链 CDN · 全量静态文件（`pwa-site/`）

## 已打包的刷题本

{wb_lines}

---

## 方案 A：Cloudflare Pages 5 秒极速部署（推荐，国内直连快）

在仓库根目录执行一行命令即可上线全球 HTTPS 离线 PWA：

```bash
npx wrangler pages deploy pwa-site --project-name learn-everything-studio
```

首次运行会自动提示登录 Cloudflare 账号，数秒后返回 `https://learn-everything-studio.pages.dev` 链接。

---

## 方案 B：GitHub Pages 全自动部署

仓库已内置工作流 `.github/workflows/deploy-pwa-pages.yml`：

1. 将仓库推送至 GitHub（默认分支 `main` 或 `master`）。
2. 打开 GitHub 仓库 → **Settings** → **Pages** → **Build and deployment** → Source 选择 **GitHub Actions**。
3. 每次更新刷题本 HTML 并推送，GitHub Actions 会自动运行 `python .agents/skills/learn-everything/scripts/build_pwa_site.py` 并部署最新的 `pwa-site/`。

---

## Android 平板（Edge / Chrome）添加到主屏幕

1. 在平板 **Microsoft Edge** 中打开部署好的 HTTPS 地址。
2. 等待首页顶部状态胶囊变为 **`✅ 已全量离线缓存 · 断网可用`**（所有 {len(workbooks)} 本刷题本已写入本地 Cache Storage）。
3. 点击 Edge 菜单 **`⋯`** → 选择 **「添加到手机」** 或 **「安装应用」**，确认添加到主屏幕。
4. 以后直接从桌面图标启动：
   - **彻底全屏无地址栏**，120Hz 手写流畅不误触；
   - **断网 / 飞行模式秒开**，即使 ColorOS 后台杀进程也能直接从离线缓存恢复；
   - **更新无痛不丢数据**：后续推送新版刷题本后，联网点击「检查更新」或底部 **`🆕 发现新版刷题本，点击立即更新`**，不会清空任何 `localStorage` 进度或 `IndexedDB (learn_everything_ink_v1)` 手写笔迹。

---

## 本地重新生成 `pwa-site/`

修改任意原版刷题本后，在仓库根目录运行：

```bash
python .agents/skills/learn-everything/scripts/build_pwa_site.py
```
"""


def _infer_auto_pwa_spec(repo_root: Path, html_path: Path, used_slugs: set[str]) -> dict[str, str] | None:
    """Infer PWA bookshelf metadata for any newly discovered course workbook HTML."""
    try:
        html_text = html_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    if not extract_card_qids(html_text) or not KEY_RE.search(html_text):
        return None

    stem = html_path.stem
    low = stem.lower()
    is_crash = ("速通" in stem) or ("crash" in low)
    is_expert = ("专家" in stem) or ("mastery" in low) or ("expert" in low)

    folder_slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", html_path.parent.name).strip("-").lower() or "course"
    if is_expert:
        base_slug = f"{folder_slug}-expert"
    elif is_crash:
        base_slug = f"{folder_slug}-crash"
    else:
        ascii_stem = re.sub(r"[^a-zA-Z0-9_-]+", "-", stem).strip("-").lower()
        base_slug = f"{folder_slug}-{ascii_stem}" if ascii_stem else folder_slug

    slug = f"{base_slug}.html"
    if slug in used_slugs:
        digest = hashlib.sha256(html_path.relative_to(repo_root).as_posix().encode("utf-8")).hexdigest()[:6]
        slug = f"{base_slug}-{digest}.html"

    clean_subject = re.sub(
        r"[-_·\s]*(专家刷题本|速通刷题本|刷题本|mastery|expert|crash)$",
        "",
        stem,
        flags=re.IGNORECASE,
    ).strip() or html_path.parent.name

    h1_m = H1_RE.search(html_text)
    title_m = TITLE_RE.search(html_text)
    short_title = strip_tags(h1_m.group(1)) if h1_m else (strip_tags(title_m.group(1)) if title_m else stem)
    meta_m = re.search(r'<div[^>]*class=["\'][^"\']*\bmeta\b[^"\']*["\'][^>]*>(.*?)</div>', html_text, re.DOTALL | re.IGNORECASE)
    subtitle = strip_tags(meta_m.group(1)) if meta_m else ""
    if len(subtitle) > 110:
        subtitle = subtitle[:107].rstrip(" ·") + "..."

    return {
        "rel_path": html_path.relative_to(repo_root).as_posix(),
        "slug": slug,
        "subject": clean_subject,
        "course_tag": f"南邮 · {clean_subject}",
        "short_title": short_title,
        "subtitle": subtitle,
        "badge": "考前速通" if is_crash else "Mastery 专家版",
        "accent_kind": "secondary" if is_crash else "primary",
        "shared_note": "",
    }


def discover_default_workbook_specs(repo_root: Path) -> list[tuple[dict[str, str], Path]]:
    """Collect existing DEFAULT_WORKBOOKS plus any auto-discovered course workbooks under repo_root."""
    resolved: list[tuple[dict[str, str], Path]] = []
    seen_paths: set[Path] = set()
    used_slugs: set[str] = set()

    for spec in DEFAULT_WORKBOOKS:
        src = (repo_root / spec["rel_path"]).resolve()
        if src.is_file():
            resolved.append((spec, src))
            seen_paths.add(src)
            used_slugs.add(spec["slug"])

    try:
        top_entries = sorted(repo_root.iterdir(), key=lambda p: p.name.lower())
    except OSError:
        top_entries = []

    for child in top_entries:
        if not child.is_dir():
            continue
        if child.name.startswith(".") or child.name in EXCLUDED_SCAN_DIRS:
            continue
        html_files = sorted(
            (p for p in child.glob("*.html") if p.is_file()),
            key=lambda p: (
                0 if ("专家" in p.stem or "mastery" in p.stem.lower() or "expert" in p.stem.lower())
                else (1 if ("速通" in p.stem or "crash" in p.stem.lower()) else 2),
                p.name.lower(),
            ),
        )
        for html_path in html_files:
            rp = html_path.resolve()
            if rp in seen_paths:
                continue
            auto_spec = _infer_auto_pwa_spec(repo_root, rp, used_slugs)
            if auto_spec is None:
                continue
            resolved.append((auto_spec, rp))
            seen_paths.add(rp)
            used_slugs.add(auto_spec["slug"])

    return resolved


def resolve_workbook_specs(repo_root: Path, cli_workbooks: list[str] | None) -> list[tuple[dict[str, str], Path]]:
    if not cli_workbooks:
        resolved = discover_default_workbook_specs(repo_root)
        if not resolved:
            raise RuntimeError(
                f"No workbook HTML files found under {repo_root}. "
                "Generate at least one course workbook (e.g. <course-slug>/<课程>-速通刷题本.html) "
                "or pass explicit paths via --workbooks."
            )
        return resolved

    known_by_path = {(repo_root / s["rel_path"]).resolve(): s for s in DEFAULT_WORKBOOKS}
    used_slugs: set[str] = set()
    resolved: list[tuple[dict[str, str], Path]] = []
    for idx, raw_path in enumerate(cli_workbooks):
        p = Path(raw_path)
        if not p.is_absolute():
            p = (repo_root / p).resolve()
        if p in known_by_path:
            spec = known_by_path[p]
            resolved.append((spec, p))
            used_slugs.add(spec["slug"])
        else:
            auto_spec = _infer_auto_pwa_spec(repo_root, p, used_slugs)
            if auto_spec is None:
                auto_spec = {
                    "rel_path": str(p),
                    "slug": slugify_fallback(p, idx),
                    "subject": p.parent.name,
                    "course_tag": p.parent.name,
                    "short_title": "",
                    "subtitle": "",
                    "badge": "离线刷题本",
                    "accent_kind": "primary",
                    "shared_note": "",
                }
            resolved.append((auto_spec, p))
            used_slugs.add(auto_spec["slug"])
    return resolved


def build_site(repo_root: Path, out_dir: Path, cli_workbooks: list[str] | None = None) -> dict[str, Any]:
    specs = resolve_workbook_specs(repo_root, cli_workbooks)
    workbooks = [scan_workbook(spec, src_path) for spec, src_path in specs]

    # Auto-populate shared_note when auto-discovered workbooks share the same localStorage KEY
    by_key: dict[str, list[dict[str, Any]]] = {}
    for wb in workbooks:
        by_key.setdefault(wb["storage_key"], []).append(wb)
    for group in by_key.values():
        if len(group) > 1:
            for wb in group:
                if not wb["shared_note"]:
                    peers = [other["short_title"] for other in group if other is not wb]
                    wb["shared_note"] = f"与《{peers[0]}》共享进度与手写笔迹"

    # Deterministic build hash from source workbook hashes + script version
    hasher = hashlib.sha256()
    hasher.update(BUILD_SCRIPT_VERSION.encode("utf-8"))
    for wb in workbooks:
        hasher.update(wb["slug"].encode("utf-8"))
        hasher.update(wb["sha256"].encode("utf-8"))
    build_hash = hasher.hexdigest()[:10]
    cache_name = f"learn-everything-pwa-{build_hash}"

    # Prepare clean output directories idempotently
    icons_dir = out_dir / "icons"
    workbooks_dir = out_dir / "workbooks"
    out_dir.mkdir(parents=True, exist_ok=True)
    icons_dir.mkdir(parents=True, exist_ok=True)
    if workbooks_dir.exists():
        shutil.rmtree(workbooks_dir)
    workbooks_dir.mkdir(parents=True, exist_ok=True)

    # 1. Generate SVG & real RGBA PNG icons
    (icons_dir / "icon.svg").write_text(build_svg_icon(), encoding="utf-8", newline="\n")
    for icon_size in (192, 512):
        rgba = render_app_icon_rgba(icon_size)
        png_bytes = encode_rgba_png(icon_size, icon_size, rgba)
        assert png_bytes[:8] == b"\x89PNG\r\n\x1a\n", f"Invalid PNG header for {icon_size}"
        (icons_dir / f"icon-{icon_size}.png").write_bytes(png_bytes)

    # 2. Copy & inject workbooks (strictly read-only on source files)
    for wb in workbooks:
        injected_html = inject_pwa_into_workbook(wb["html_text"], wb)
        out_wb = workbooks_dir / wb["slug"]
        out_wb.write_text(injected_html, encoding="utf-8", newline="\n")
        wb["output_size_bytes"] = out_wb.stat().st_size

    # 3. Precache list
    precache_urls = [
        "./index.html",
        "./manifest.json",
        "./icons/icon.svg",
        "./icons/icon-192.png",
        "./icons/icon-512.png",
    ] + [wb["web_path"] for wb in workbooks]

    # 4. Write manifest.json
    manifest_text = json.dumps(build_manifest(), ensure_ascii=False, indent=2) + "\n"
    (out_dir / "manifest.json").write_text(manifest_text, encoding="utf-8", newline="\n")

    # 5. Write sw.js
    sw_text = build_service_worker(cache_name, precache_urls)
    (out_dir / "sw.js").write_text(sw_text, encoding="utf-8", newline="\n")

    # 6. Write index.html
    index_html = build_bookshelf_html(workbooks, cache_name, build_hash, precache_urls)
    if CDN_RE.search(index_html):
        raise AssertionError("External CDN URL detected in generated index.html")
    (out_dir / "index.html").write_text(index_html, encoding="utf-8", newline="\n")

    # 7. Write DEPLOY.md
    deploy_md = build_deploy_md(workbooks, build_hash)
    (out_dir / "DEPLOY.md").write_text(deploy_md, encoding="utf-8", newline="\n")

    return {
        "build_hash": build_hash,
        "cache_name": cache_name,
        "out_dir": str(out_dir),
        "workbooks": [
            {
                "slug": wb["slug"],
                "cards": wb["card_count"],
                "key": wb["storage_key"],
                "size": wb["size_human"],
                "sha256": wb["sha256_short"],
            }
            for wb in workbooks
        ],
    }


def main(argv: list[str] | None = None) -> int:
    default_root = Path(__file__).resolve().parents[4]
    parser = argparse.ArgumentParser(description="Build Learn-Everything offline PWA bookshelf site.")
    parser.add_argument("--root", type=Path, default=default_root, help="Repository root directory")
    parser.add_argument("--out", type=Path, default=None, help="Output directory (defaults to <root>/pwa-site)")
    parser.add_argument("--workbooks", nargs="+", default=None, help="Optional explicit list of workbook HTML paths")
    args = parser.parse_args(argv)

    repo_root = args.root.resolve()
    out_dir = (args.out or (repo_root / "pwa-site")).resolve()

    summary = build_site(repo_root, out_dir, args.workbooks)
    print(f"[build_pwa_site] Built {summary['cache_name']} -> {summary['out_dir']}")
    for wb in summary["workbooks"]:
        print(
            f"  - {wb['slug']:22s} | {wb['cards']:3d} cards | {wb['size']:>8s} | key={wb['key']} | sha={wb['sha256']}"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
