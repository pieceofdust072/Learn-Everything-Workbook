#!/usr/bin/env python3
"""
Learn-Everything PC LAN Sync Server (Zero-Dependency Python 3 Stdlib)

Serves offline HTML workbooks securely over Tailscale (or optional LAN) so the
native Android Workbook App can sync updates, progress, and stylus ink with one tap.

Endpoints:
  GET  /                         -> Human-friendly LAN sync dashboard & PC web bookshelf
  GET  /web/<id>.html            -> PC web workbook with injected LAN progress sync bar
  GET  /assets/lan-progress-sync.js -> Client script for PC web progress & ink sync
  GET  /runtime/<asset>          -> Shared hot-patch runtime assets (studio.js/css, theme css)
  GET  /api/manifest.json        -> Dynamic JSON manifest with live SHA-256 & contentSha256 hashes
  GET  /files/<id>.html          -> Raw UTF-8 HTML workbook bytes (Cache-Control: no-store)
  GET  /api/state                -> Synced progress & ink summary for all workbooks
  GET  /api/state/<id>           -> Latest canonical state JSON for a workbook
  POST /api/state/<id>/sync      -> Smart merge / push / pull progress, wrongMeta & ink
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import gzip
import hashlib
import html
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import threading
import time
from typing import Any
from urllib.parse import urlparse

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from lan_state_store import MAX_SYNC_PAYLOAD_BYTES, StateStore, compute_stats, sanitize_book_id

SCHEMA_VERSION = "learn_everything_lan_sync_v1"
DEFAULT_PORT = 8765

# Canonical workbook definitions (stable IDs guarantee permanent storage paths on Android)
CANONICAL_WORKBOOKS: list[dict[str, str]] = [
    {
        "id": "analog-mastery",
        "rel_path": "analog-electronics/模电A-专家刷题本.html",
        "subject": "模拟电子线路 A",
    },
    {
        "id": "analog-crash",
        "rel_path": "analog-electronics/模电A-速通刷题本.html",
        "subject": "模拟电子线路 A · 速通",
    },
    {
        "id": "signals-mastery",
        "rel_path": "signals-and-systems/信号与系统A-专家刷题本.html",
        "subject": "信号与系统 A",
    },
    {
        "id": "signals-crash",
        "rel_path": "signals-and-systems/信号与系统A-速通刷题本.html",
        "subject": "信号与系统 A · 速通",
    },
    {
        "id": "physics2-mastery",
        "rel_path": "university-physics-2/大学物理下-专家刷题本.html",
        "subject": "大学物理（下）",
    },
    {
        "id": "physics2-crash",
        "rel_path": "university-physics-2/大学物理下-速通刷题本.html",
        "subject": "大学物理（下）· 速通",
    },
    {
        "id": "physics-exp2-crash",
        "rel_path": "physics-experiment-2/物理实验下-速通刷题本.html",
        "subject": "大学物理实验（下）· 速通",
    },
    {
        "id": "ee-exp-a-crash",
        "rel_path": "ee-experiment-a/电工电子实验A-速通刷题本.html",
        "subject": "电工电子基础实验 A · 速通",
    },
]

EXCLUDED_SCAN_DIRS: set[str] = {
    "android-app",
    "pwa-site",
    "dist",
    "sync_state",
    "node_modules",
    "__pycache__",
}

RE_TITLE = re.compile(r"<title>(.*?)</title>", re.IGNORECASE | re.DOTALL)
RE_H1 = re.compile(r"<h1[^>]*>(.*?)</h1>", re.IGNORECASE | re.DOTALL)
RE_META_DIV = re.compile(
    r'<div[^>]*class=["\'][^"\']*\bmeta\b[^"\']*["\'][^>]*>(.*?)</div>',
    re.IGNORECASE | re.DOTALL,
)
RE_SUBTITLE_P = re.compile(
    r'<p[^>]*class=["\'][^"\']*\bsubtitle\b[^"\']*["\'][^>]*>(.*?)</p>',
    re.IGNORECASE | re.DOTALL,
)
RE_STORAGE_KEY = re.compile(
    r"""(?:const|let|var)\s+KEY\s*=\s*['"]([^'"]+)['"]"""
)
RE_DATA_QID = re.compile(r"""data-qid\s*=\s*['"]([^'"]+)['"]""")
RE_TAGS = re.compile(r"<[^>]+>")

STUDIO_CSS_START = "/* === LEARN-EVERYTHING STUDIO UI START === */"
STUDIO_CSS_END = "/* === LEARN-EVERYTHING STUDIO UI END === */"
STUDIO_JS_START = "<!-- === LEARN-EVERYTHING STUDIO ENGINE START === -->"
STUDIO_JS_END = "<!-- === LEARN-EVERYTHING STUDIO ENGINE END === -->"

RUNTIME_ASSET_SPECS: dict[str, tuple[Path, str]] = {
    "studio.js": (SCRIPT_DIR / "studio" / "studio.js", "application/javascript; charset=utf-8"),
    "studio.css": (SCRIPT_DIR / "studio" / "studio.css", "text/css; charset=utf-8"),
    "glass_workbook_theme.css": (SCRIPT_DIR / "glass_workbook_theme.css", "text/css; charset=utf-8"),
}

_RUNTIME_CACHE_LOCK = threading.Lock()
# Maps asset name -> (mtime_ns, size, meta_dict, raw_bytes, gz_bytes, content_type)
_RUNTIME_CACHE: dict[str, tuple[int, int, dict[str, Any], bytes, bytes, str]] = {}


def strip_marked_block(text: str, start_marker: str, end_marker: str) -> str:
    """Remove all marker-delimited blocks along with immediately adjacent ASCII whitespace."""
    while True:
        start_idx = text.find(start_marker)
        if start_idx == -1:
            break
        end_idx = text.find(end_marker, start_idx + len(start_marker))
        if end_idx == -1:
            break
        after_end = end_idx + len(end_marker)
        while start_idx > 0 and text[start_idx - 1] in " \t\r\n":
            start_idx -= 1
        while after_end < len(text) and text[after_end] in " \t\r\n":
            after_end += 1
        text = text[:start_idx] + text[after_end:]
    return text


def compute_content_sha256(html_text: str) -> str:
    """Compute deterministic SHA-256 of workbook HTML excluding injected studio CSS/JS blocks."""
    stripped = strip_marked_block(html_text, STUDIO_CSS_START, STUDIO_CSS_END)
    stripped = strip_marked_block(stripped, STUDIO_JS_START, STUDIO_JS_END)
    normalized = stripped.replace("\r\n", "\n")
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def get_cached_runtime_asset(
    asset_name: str,
) -> tuple[dict[str, Any], bytes, bytes, str] | None:
    """Return cached (meta, raw_bytes, gz_bytes, content_type) for a shared hot-patch asset."""
    spec = RUNTIME_ASSET_SPECS.get(asset_name)
    if spec is None:
        return None
    asset_path, content_type = spec
    try:
        stat = asset_path.stat()
    except OSError:
        return None
    if not asset_path.is_file():
        return None

    mtime_ns = stat.st_mtime_ns
    size = stat.st_size
    with _RUNTIME_CACHE_LOCK:
        cached = _RUNTIME_CACHE.get(asset_name)
        if cached is not None and cached[0] == mtime_ns and cached[1] == size:
            return dict(cached[2]), cached[3], cached[4], cached[5]

    raw_bytes = asset_path.read_bytes()
    sha256_hex = hashlib.sha256(raw_bytes).hexdigest()
    gz_bytes = gzip.compress(raw_bytes, compresslevel=6)
    meta: dict[str, Any] = {
        "sha256": sha256_hex,
        "size": len(raw_bytes),
        "gzipSize": len(gz_bytes),
        "url": f"/runtime/{asset_name}",
    }

    with _RUNTIME_CACHE_LOCK:
        _RUNTIME_CACHE[asset_name] = (mtime_ns, size, meta, raw_bytes, gz_bytes, content_type)

    return dict(meta), raw_bytes, gz_bytes, content_type


def build_runtime_patch_manifest() -> dict[str, Any] | None:
    """Build manifest metadata for shared hot-patchable studio & theme runtime assets."""
    assets: dict[str, dict[str, Any]] = {}
    total_size = 0
    total_gzip_size = 0
    version_parts: list[str] = []

    for name in sorted(RUNTIME_ASSET_SPECS.keys()):
        loaded = get_cached_runtime_asset(name)
        if loaded is None:
            continue
        meta, _, _, _ = loaded
        assets[name] = meta
        total_size += int(meta["size"])
        total_gzip_size += int(meta["gzipSize"])
        version_parts.append(f"{name}:{meta['sha256']}")

    if not assets:
        return None

    combined_version = hashlib.sha256("\n".join(version_parts).encode("utf-8")).hexdigest()[:16]
    return {
        "version": combined_version,
        "totalSize": total_size,
        "totalGzipSize": total_gzip_size,
        "assets": assets,
    }


def default_repo_root() -> Path:
    """Resolve repository root from .agents/skills/learn-everything/scripts/serve_lan_sync.py."""
    script_path = Path(__file__).resolve()
    for parent in script_path.parents:
        if (parent / "DESIGN.md").is_file() or (parent / ".agents").is_dir():
            return parent
    return Path.cwd()


def _is_rfc1918_lan(ip: str) -> bool:
    parts = ip.split(".")
    if len(parts) != 4:
        return False
    try:
        a, b = int(parts[0]), int(parts[1])
    except ValueError:
        return False
    return (
        a == 192 and b == 168
        or a == 10
        or (a == 172 and 16 <= b <= 31)
    )


def _is_tailscale_ip(ip: str) -> bool:
    """Return True if IPv4 falls inside Tailscale's CGNAT range 100.64.0.0/10."""
    parts = ip.split(".")
    if len(parts) != 4:
        return False
    try:
        a, b = int(parts[0]), int(parts[1])
    except ValueError:
        return False
    return a == 100 and 64 <= b <= 127


def _is_loopback_ip(ip: str) -> bool:
    return ip.startswith("127.") or ip in ("::1", "::ffff:127.0.0.1")


def detect_tailscale_ips() -> list[str]:
    """Detect local Tailscale IPv4 addresses (100.64.0.0/10)."""
    found: list[str] = []
    try:
        proc = subprocess.run(
            ["tailscale", "ip", "-4"],
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )
        if proc.returncode == 0:
            for line in proc.stdout.splitlines():
                ip = line.strip()
                if ip and _is_tailscale_ip(ip) and ip not in found:
                    found.append(ip)
    except (OSError, subprocess.SubprocessError):
        pass

    try:
        infos = socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
        for info in infos:
            ip = info[4][0]
            if ip and _is_tailscale_ip(ip) and ip not in found:
                found.append(ip)
    except OSError:
        pass
    return found


def _is_virtual_or_local(ip: str) -> bool:
    return (
        ip.startswith("127.")
        or ip.startswith("169.254.")
        or ip.startswith("198.18.")
        or ip.startswith("198.19.")
        or ip == "0.0.0.0"
    )


def detect_lan_ips() -> list[str]:
    """Return prioritized LAN IPv4 addresses, avoiding proxy TUN (198.18.x.x) when real LAN exists."""
    candidates: list[str] = []

    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.settimeout(1.0)
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
        if ip and not _is_virtual_or_local(ip):
            candidates.append(ip)
    except OSError:
        pass
    finally:
        sock.close()

    try:
        infos = socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
        for info in infos:
            ip = info[4][0]
            if ip and not _is_virtual_or_local(ip) and ip not in candidates:
                candidates.append(ip)
    except OSError:
        pass

    # Prefer 192.168.x.x (home/campus Wi-Fi), then 10.x.x.x, then 172.16-31.x.x, then others
    def rank(ip: str) -> tuple[int, str]:
        if ip.startswith("192.168."):
            return (0, ip)
        if ip.startswith("10."):
            return (1, ip)
        if _is_rfc1918_lan(ip):
            return (2, ip)
        return (3, ip)

    candidates.sort(key=rank)
    return candidates or ["127.0.0.1"]


def detect_lan_ip() -> str:
    """Auto-detect the PC's primary LAN IPv4 address."""
    return detect_lan_ips()[0]


def _strip_html(raw: str) -> str:
    text = raw.replace("<br/>", " · ").replace("<br>", " · ").replace("<br />", " · ")
    text = RE_TAGS.sub("", text)
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def _format_size(num_bytes: int) -> str:
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.2f} MB"
    if num_bytes >= 1024:
        return f"{num_bytes / 1024:.1f} KB"
    return f"{num_bytes} B"


_WORKBOOK_CACHE_LOCK = threading.Lock()
# Maps resolved Path -> (mtime_ns, size, entry_dict, raw_bytes, gz_bytes)
_WORKBOOK_CACHE: dict[Path, tuple[int, int, dict[str, Any], bytes, bytes]] = {}
CANONICAL_SPECS_BY_ID: dict[str, dict[str, str]] = {
    spec["id"]: spec for spec in CANONICAL_WORKBOOKS
}


def get_cached_workbook(
    spec: dict[str, str], repo_root: Path
) -> tuple[dict[str, Any], Path, bytes, bytes] | None:
    """Return cached (entry, path, raw_bytes, gz_bytes), refreshing only when mtime or size changes."""
    file_path = (repo_root / spec["rel_path"]).resolve()
    try:
        stat = file_path.stat()
    except OSError:
        return None
    if not file_path.is_file():
        return None

    mtime_ns = stat.st_mtime_ns
    size = stat.st_size
    with _WORKBOOK_CACHE_LOCK:
        cached = _WORKBOOK_CACHE.get(file_path)
        if cached is not None and cached[0] == mtime_ns and cached[1] == size:
            return dict(cached[2]), file_path, cached[3], cached[4]

    raw_bytes = file_path.read_bytes()
    sha256_hex = hashlib.sha256(raw_bytes).hexdigest()
    gz_bytes = gzip.compress(raw_bytes, compresslevel=6)
    updated_at = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )

    text = raw_bytes.decode("utf-8", errors="replace")
    content_sha256_hex = compute_content_sha256(text)

    h1_match = RE_H1.search(text)
    title_match = RE_TITLE.search(text)
    title = (
        _strip_html(h1_match.group(1))
        if h1_match
        else (_strip_html(title_match.group(1)) if title_match else file_path.stem)
    )

    subtitle = ""
    meta_match = RE_META_DIV.search(text) or RE_SUBTITLE_P.search(text)
    if meta_match:
        subtitle = _strip_html(meta_match.group(1))
        if len(subtitle) > 130:
            subtitle = subtitle[:127].rstrip(" ·") + "..."

    key_match = RE_STORAGE_KEY.search(text)
    storage_key = key_match.group(1) if key_match else ""
    cards = len(set(RE_DATA_QID.findall(text)))

    book_id = spec["id"]
    entry: dict[str, Any] = {
        "id": book_id,
        "title": title,
        "subject": spec["subject"],
        "subtitle": subtitle,
        "filename": file_path.name,
        "sha256": sha256_hex,
        "contentSha256": content_sha256_hex,
        "size": len(raw_bytes),
        "gzipSize": len(gz_bytes),
        "cards": cards,
        "storageKey": storage_key,
        "updatedAt": updated_at,
        "downloadUrl": f"/files/{book_id}.html",
    }

    with _WORKBOOK_CACHE_LOCK:
        _WORKBOOK_CACHE[file_path] = (mtime_ns, size, entry, raw_bytes, gz_bytes)

    return dict(entry), file_path, raw_bytes, gz_bytes


def _is_crash_stem(stem: str) -> bool:
    low = stem.lower()
    return ("速通" in stem) or ("crash" in low)


def _is_mastery_stem(stem: str) -> bool:
    low = stem.lower()
    return ("专家" in stem) or ("mastery" in low) or ("expert" in low)


def _infer_auto_spec(repo_root: Path, html_path: Path, used_ids: set[str]) -> dict[str, str] | None:
    """Auto-build a workbook spec for any course HTML discovered outside CANONICAL_WORKBOOKS."""
    try:
        raw_text = html_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    if not RE_DATA_QID.search(raw_text):
        return None

    folder_slug = sanitize_book_id(html_path.parent.name)
    stem = html_path.stem
    is_crash = _is_crash_stem(stem)
    is_mastery = _is_mastery_stem(stem)

    if is_mastery:
        base_id = f"{folder_slug}-mastery"
    elif is_crash:
        base_id = f"{folder_slug}-crash"
    else:
        ascii_stem = re.sub(r"[^a-zA-Z0-9_-]+", "-", stem).strip("-").lower()
        base_id = sanitize_book_id(f"{folder_slug}-{ascii_stem}" if ascii_stem else folder_slug)

    book_id = base_id
    if book_id in used_ids:
        short_hash = hashlib.sha256(html_path.relative_to(repo_root).as_posix().encode("utf-8")).hexdigest()[:6]
        book_id = sanitize_book_id(f"{base_id}-{short_hash}")

    clean_base = re.sub(
        r"[-_·\s]*(专家刷题本|速通刷题本|刷题本|mastery|expert|crash)$",
        "",
        stem,
        flags=re.IGNORECASE,
    ).strip() or html_path.parent.name
    subject = f"{clean_base} · 速通" if is_crash else clean_base

    return {
        "id": book_id,
        "rel_path": html_path.relative_to(repo_root).as_posix(),
        "subject": subject,
    }


def discover_workbook_specs(repo_root: Path) -> list[dict[str, str]]:
    """Return canonical workbooks (if present) plus any auto-discovered course workbooks."""
    specs: list[dict[str, str]] = []
    seen_paths: set[Path] = set()
    used_ids: set[str] = set()

    for spec in CANONICAL_WORKBOOKS:
        file_path = (repo_root / spec["rel_path"]).resolve()
        if file_path.is_file():
            specs.append(spec)
            seen_paths.add(file_path)
            used_ids.add(spec["id"])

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
                0 if _is_mastery_stem(p.stem) else (1 if _is_crash_stem(p.stem) else 2),
                p.name.lower(),
            ),
        )
        for html_path in html_files:
            resolved = html_path.resolve()
            if resolved in seen_paths:
                continue
            auto_spec = _infer_auto_spec(repo_root, resolved, used_ids)
            if auto_spec is None:
                continue
            specs.append(auto_spec)
            seen_paths.add(resolved)
            used_ids.add(auto_spec["id"])

    return specs


def get_workbook_payload(
    book_id: str, repo_root: Path
) -> tuple[dict[str, Any], bytes, bytes] | None:
    """Fast O(1) lookup for a canonical workbook, falling back to auto-discovered workbooks."""
    spec = CANONICAL_SPECS_BY_ID.get(book_id)
    if spec is None:
        for discovered in discover_workbook_specs(repo_root):
            if discovered["id"] == book_id:
                spec = discovered
                break
    if spec is None:
        return None
    cached = get_cached_workbook(spec, repo_root)
    if cached is None:
        return None
    entry, _, raw_bytes, gz_bytes = cached
    return entry, raw_bytes, gz_bytes


def inspect_workbook(spec: dict[str, str], repo_root: Path) -> tuple[dict[str, Any], Path] | None:
    """Read a workbook HTML file from disk (with mtime/size cache) and extract metadata + SHA-256."""
    cached = get_cached_workbook(spec, repo_root)
    if cached is None:
        return None
    entry, file_path, _, _ = cached
    return entry, file_path


def build_manifest(repo_root: Path, lan_ip: str = "", port: int = DEFAULT_PORT) -> tuple[dict[str, Any], dict[str, Path]]:
    """Dynamically compute manifest JSON and id -> Path map from current disk state."""
    books: list[dict[str, Any]] = []
    file_map: dict[str, Path] = {}

    for spec in discover_workbook_specs(repo_root):
        result = inspect_workbook(spec, repo_root)
        if result is None:
            continue
        entry, path = result
        books.append(entry)
        file_map[entry["id"]] = path

    manifest: dict[str, Any] = {
        "schema": SCHEMA_VERSION,
        "generatedAt": datetime.now(tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "books": books,
    }
    runtime_patch = build_runtime_patch_manifest()
    if runtime_patch is not None:
        manifest["runtimePatch"] = runtime_patch
    if lan_ip:
        manifest["server"] = {
            "host": lan_ip,
            "port": port,
            "url": f"http://{lan_ip}:{port}",
        }
    return manifest, file_map


def render_status_page(
    manifest: dict[str, Any],
    lan_url: str,
    state_summaries: dict[str, dict[str, Any]] | None = None,
) -> str:
    """Render a Precision Engineering Lab Notebook status page for browser checks."""
    summaries = state_summaries or {}
    rows_html: list[str] = []
    for book in manifest.get("books", []):
        is_crash = "速通" in book.get("subject", "")
        badge_cls = "badge badge-ochre" if is_crash else "badge"
        short_sha = book.get("sha256", "")[:10]
        book_id = book["id"]
        st = summaries.get(book_id, {})
        if st.get("exists"):
            sync_chip = (
                f'<span class="sync-pill">☁️ 已同步：{st.get("doneCount", 0)} 题 · '
                f'{st.get("inkLayerCount", 0)} 处手写 · rev {st.get("revision", 1)}</span>'
            )
        else:
            sync_chip = '<span class="sync-pill muted">尚未同步进度</span>'
        card_cls = "card card-ochre" if is_crash else "card"
        rows_html.append(
            f"""
            <article class="{card_cls}">
              <div class="card-top">
                <span class="{badge_cls}">{html.escape(book['subject'])}</span>
                <span class="mono">{html.escape(book_id)}.html</span>
              </div>
              <h2>{html.escape(book['title'])}</h2>
              <p class="sub">{html.escape(book.get('subtitle', ''))}</p>
              <div class="meta-row">
                <span><strong>{book['cards']}</strong> 题</span>
                <span>{_format_size(int(book['size']))}</span>
                <span class="mono">SHA256: {short_sha}</span>
                {sync_chip}
              </div>
              <div class="card-actions">
                <a class="btn btn-primary" href="/web/{html.escape(book_id)}.html">电脑端刷题（支持云同步）</a>
                <a class="btn btn-soft" href="{html.escape(book['downloadUrl'])}" download="{html.escape(book['filename'])}">下载原始 HTML</a>
              </div>
            </article>
            """
        )

    cards_markup = "\n".join(rows_html) if rows_html else '<p class="empty">未检测到刷题本 HTML 文件。</p>'
    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Learn-Everything 局域网同步服务</title>
  <style>
    :root {{
      --paper-bg: #EDE5D6;
      --paper-dot: rgba(123, 109, 87, 0.15);
      --surface: #FBF8F1;
      --surface-soft: #F2EBDC;
      --border: #DCD2BF;
      --border-strong: #C5B79E;
      --ink: #221E18;
      --ink-muted: #6E6557;
      --primary: #145349;
      --primary-soft: #E3EFEA;
      --secondary: #A85A18;
      --secondary-soft: #F7EBDA;
      --spine: #145349;
      --spine-ochre: #9C5418;
      --page-edge-1: #EFE7D6;
      --page-edge-2: #E2D6BF;
      --shelf-wood: linear-gradient(180deg, #DFD1B8 0%, #C9B696 35%, #AD9775 100%);
    }}
    @media (prefers-color-scheme: dark) {{
      :root {{
        --paper-bg: #121513;
        --paper-dot: rgba(234, 228, 215, 0.08);
        --surface: #1C211E;
        --surface-soft: #242B27;
        --border: #2F3833;
        --border-strong: #414D46;
        --ink: #EAE4D7;
        --ink-muted: #989284;
        --primary: #2E9E89;
        --primary-soft: #1A332D;
        --secondary: #D99438;
        --secondary-soft: #332615;
        --spine: #1B5E52;
        --spine-ochre: #8A4E1A;
        --page-edge-1: #161A18;
        --page-edge-2: #111513;
        --shelf-wood: linear-gradient(180deg, #3C342A 0%, #27211B 40%, #191511 100%);
      }}
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      padding: 24px 16px 52px;
      background-color: var(--paper-bg);
      background-image: radial-gradient(var(--paper-dot) 0.75px, transparent 0.75px);
      background-size: 18px 18px;
      color: var(--ink);
      font-family: "OPPO Sans", "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei UI", sans-serif;
      line-height: 1.65;
    }}
    .wrap {{ max-width: 920px; margin: 0 auto; }}
    .hero {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-left: 4px solid var(--primary);
      border-radius: 10px;
      padding: 22px 24px;
      box-shadow: 0 2px 0 var(--page-edge-1), 0 4px 0 var(--page-edge-2), 0 8px 18px rgba(34, 30, 24, 0.09);
      margin-bottom: 22px;
    }}
    h1 {{
      margin: 0 0 8px;
      font-family: "Noto Serif SC", "Songti SC", "STSong", Georgia, serif;
      font-size: 24px;
      color: var(--ink);
    }}
    .url-box {{
      display: inline-block;
      margin: 10px 0 8px;
      padding: 8px 14px;
      background: var(--primary-soft);
      color: var(--primary);
      border: 1px solid var(--border-strong);
      border-radius: 8px;
      font-family: "JetBrains Mono", Consolas, monospace;
      font-size: 16px;
      font-weight: 700;
    }}
    .steps {{
      margin: 10px 0 0;
      padding-left: 20px;
      color: var(--ink-muted);
      font-size: 14px;
    }}
    .grid {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
      gap: 20px 18px;
      padding-bottom: 18px;
      position: relative;
    }}
    .grid::after {{
      content: "";
      display: block;
      grid-column: 1 / -1;
      height: 12px;
      border-radius: 4px;
      background: var(--shelf-wood);
      box-shadow: 0 6px 14px rgba(0, 0, 0, 0.22);
    }}
    .card {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-left: 14px solid var(--spine);
      border-radius: 6px 10px 10px 6px;
      padding: 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      box-shadow: 3px 0 0 var(--page-edge-1), 6px 0 0 var(--page-edge-2), 0 6px 16px rgba(34, 30, 24, 0.10);
      transition: transform 0.2s cubic-bezier(0.22, 1.4, 0.36, 1), box-shadow 0.2s ease;
    }}
    .card:hover {{
      transform: translateY(-8px) scale(1.015);
      box-shadow: 4px 0 0 var(--page-edge-1), 8px 0 0 var(--page-edge-2), 0 14px 28px rgba(20, 35, 30, 0.20);
    }}
    .card.card-ochre {{
      border-left-color: var(--spine-ochre);
    }}
    .card-top {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }}
    .badge {{
      display: inline-block;
      padding: 3px 10px;
      border-radius: 999px;
      background: var(--primary-soft);
      color: var(--primary);
      font-size: 12px;
      font-weight: 600;
    }}
    .badge-ochre {{
      background: var(--secondary-soft);
      color: var(--secondary);
    }}
    .card h2 {{
      margin: 0;
      font-family: "Songti SC", "Noto Serif SC", "STSong", Georgia, serif;
      font-size: 17px;
      line-height: 1.4;
    }}
    .sub {{
      margin: 0;
      font-size: 13.5px;
      color: var(--ink-muted);
      flex: 1;
    }}
    .meta-row {{
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      font-size: 12.5px;
      color: var(--ink-muted);
      border-top: 1px solid var(--border);
      padding-top: 10px;
    }}
    .mono {{
      font-family: "JetBrains Mono", Consolas, monospace;
      font-size: 12px;
      color: var(--ink-muted);
    }}
    .sync-pill {{
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--primary-soft);
      color: var(--primary);
      font-weight: 600;
    }}
    .sync-pill.muted {{
      background: var(--surface-soft);
      color: var(--ink-muted);
      font-weight: 500;
    }}
    .card-actions {{
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }}
    .btn {{
      text-decoration: none;
      padding: 7px 14px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      display: inline-block;
    }}
    .btn-primary {{
      background: var(--primary);
      color: #FFFDF9;
    }}
    .btn-soft {{
      background: var(--surface-soft);
      color: var(--ink);
      border: 1px solid var(--border);
    }}
    .footer {{
      margin-top: 22px;
      font-size: 12.5px;
      color: var(--ink-muted);
      text-align: center;
    }}
    .footer a {{ color: var(--primary); }}
  </style>
</head>
<body>
  <main class="wrap">
    <section class="hero">
      <h1>Learn-Everything 私网同步枢纽</h1>
      <div>平板 App 同步地址（🔒 仅监听 Tailscale 加密私网与本机，不暴露给校园网/局域网）：</div>
      <div class="url-box">{html.escape(lan_url)}</div>
      <ol class="steps">
        <li>确保电脑与 Android 平板均已开启 <strong>Tailscale</strong>（同一账号，跨 Wi-Fi 也能同步）。</li>
        <li>在平板「刷题本管家」右上角 <strong>⚙</strong> 中填入上方地址，点 <strong>↻ 同步</strong> 即可增量更新。</li>
        <li>点击下方书本卡片可在电脑浏览器直接刷题，并与平板双向合并进度与手写笔迹。</li>
      </ol>
    </section>
    <section class="grid">
      {cards_markup}
    </section>
    <footer class="footer">
      JSON 清单：<a href="/api/manifest.json">/api/manifest.json</a> · 进度摘要：<a href="/api/state">/api/state</a> · Schema: {SCHEMA_VERSION}
    </footer>
  </main>
</body>
</html>
"""


def inject_web_sync_script(raw_html_bytes: bytes, book_id: str) -> bytes:
    """Inject Frame-0 theme sync, live runtime studio/theme patches, and PC progress sync on the fly."""
    text = raw_html_bytes.decode("utf-8", errors="replace")
    safe_id = html.escape(sanitize_book_id(book_id), quote=True)

    studio_css_asset = get_cached_runtime_asset("studio.css")
    studio_js_asset = get_cached_runtime_asset("studio.js")
    theme_css_asset = get_cached_runtime_asset("glass_workbook_theme.css")

    studio_css_tag = ""
    if studio_css_asset is not None and STUDIO_CSS_START in text and STUDIO_CSS_END in text:
        text = strip_marked_block(text, STUDIO_CSS_START, STUDIO_CSS_END)
        css_ver = str(studio_css_asset[0]["sha256"])[:12]
        studio_css_tag = f'\n<link rel="stylesheet" href="/runtime/studio.css?v={css_ver}">'

    studio_js_tag = ""
    if studio_js_asset is not None and STUDIO_JS_START in text and STUDIO_JS_END in text:
        text = strip_marked_block(text, STUDIO_JS_START, STUDIO_JS_END)
        js_ver = str(studio_js_asset[0]["sha256"])[:12]
        studio_js_tag = f'\n<script src="/runtime/studio.js?v={js_ver}"></script>'

    early_boot = (
        '\n<script>(function(){var d=window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches;'
        'var t=d?"dark":"light";document.documentElement.setAttribute("data-theme",t);'
        'try{var k="learn_everything_studio_prefs_v2";var p=JSON.parse(localStorage.getItem(k)||"{}")||{};'
        'p.dark=d;localStorage.setItem(k,JSON.stringify(p));}catch(e){}'
        'document.documentElement.style.background=d?"#121513":"#ede5d6";})();</script>\n'
    )
    head_open = re.search(r"<head\b[^>]*>", text, re.IGNORECASE)
    if head_open:
        pos = head_open.end()
        text = text[:pos] + early_boot + text[pos:]

    if theme_css_asset is not None:
        theme_ver = str(theme_css_asset[0]["sha256"])[:12]
        css_tag = f'{studio_css_tag}\n<link rel="stylesheet" href="/runtime/glass_workbook_theme.css?v={theme_ver}">\n'
    else:
        css_tag = f'{studio_css_tag}\n<link rel="stylesheet" href="/assets/glass-workbook-theme.css">\n'
    head_close = text.lower().find("</head>")
    if head_close != -1:
        text = text[:head_close] + css_tag + text[head_close:]

    tag = f'{studio_js_tag}\n<script src="/assets/lan-progress-sync.js" data-book-id="{safe_id}"></script>\n'
    idx = text.lower().rfind("</body>")
    if idx != -1:
        patched = text[:idx] + tag + text[idx:]
    else:
        patched = text + tag
    return patched.encode("utf-8")


class LanSyncHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = os.name != "nt"

    def __init__(
        self,
        server_address: tuple[str, int],
        handler_cls: type[BaseHTTPRequestHandler],
        repo_root: Path,
        lan_ip: str,
        port: int,
        state_store: StateStore | None = None,
        tailscale_only: bool = True,
    ) -> None:
        self.repo_root = repo_root
        self.lan_ip = lan_ip
        self.port = port
        self.state_store = state_store or StateStore(repo_root)
        self.tailscale_only = tailscale_only
        super().__init__(server_address, handler_cls)


class LanSyncHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server: LanSyncHTTPServer

    def setup(self) -> None:
        super().setup()
        try:
            self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except OSError:
            pass

    def _is_client_allowed(self) -> bool:
        if not self.server.tailscale_only:
            return True
        raw_ip = str(self.client_address[0] or "")
        ip = raw_ip[7:] if raw_ip.startswith("::ffff:") else raw_ip
        return _is_loopback_ip(ip) or _is_tailscale_ip(ip)

    def _reject_forbidden(self) -> None:
        self._send_json(
            403,
            {"ok": False, "error": "Forbidden: Tailscale-only mode rejects non-Tailscale clients"},
        )

    def _client_accepts_gzip(self) -> bool:
        enc = (self.headers.get("Accept-Encoding") or "").lower()
        return "gzip" in enc

    def _send_common_headers(
        self,
        content_type: str,
        content_length: int,
        etag: str | None = None,
        content_encoding: str | None = None,
    ) -> None:
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(content_length))
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Content-Encoding")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Vary", "Accept-Encoding")
        if content_encoding:
            self.send_header("Content-Encoding", content_encoding)
        if etag:
            self.send_header("ETag", f'"{etag}"')

    def _send_bytes(
        self,
        status_code: int,
        content_type: str,
        raw_bytes: bytes,
        send_body: bool = True,
        etag: str | None = None,
        precompressed_gz: bytes | None = None,
        allow_gzip: bool = True,
    ) -> None:
        body = raw_bytes
        encoding: str | None = None
        if allow_gzip and self._client_accepts_gzip():
            candidate: bytes | None = None
            if precompressed_gz is not None:
                candidate = precompressed_gz
            elif len(raw_bytes) >= 512:
                candidate = gzip.compress(raw_bytes, compresslevel=6)
            if candidate is not None and len(candidate) < len(raw_bytes):
                body = candidate
                encoding = "gzip"

        self.send_response(status_code)
        self._send_common_headers(
            content_type,
            len(body),
            etag=etag,
            content_encoding=encoding,
        )
        self.end_headers()
        if send_body:
            self.wfile.write(body)

    def _send_json(self, status_code: int, payload: dict[str, Any], send_body: bool = True) -> None:
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self._send_bytes(
            status_code,
            "application/json; charset=utf-8",
            body,
            send_body=send_body,
        )

    def _resolve_state_bucket(self, book_id: str) -> tuple[str, str]:
        """Map canonical books sharing a storageKey (e.g. analog-mastery & analog-crash) to one bucket."""
        manifest, _ = build_manifest(
            self.server.repo_root, self.server.lan_ip, self.server.port
        )
        books = manifest.get("books", [])
        target_key = ""
        for book in books:
            if book.get("id") == book_id:
                target_key = str(book.get("storageKey") or "")
                break
        if target_key:
            for book in books:
                if str(book.get("storageKey") or "") == target_key:
                    return sanitize_book_id(str(book["id"])), target_key
        return sanitize_book_id(book_id), target_key

    def _get_book_summaries(self, manifest: dict[str, Any]) -> dict[str, dict[str, Any]]:
        books = manifest.get("books", [])
        first_by_key: dict[str, str] = {}
        bucket_ids: list[str] = []
        book_to_bucket: dict[str, str] = {}
        for book in books:
            bid = sanitize_book_id(str(book["id"]))
            skey = str(book.get("storageKey") or "")
            bucket = first_by_key.setdefault(skey, bid) if skey else bid
            book_to_bucket[bid] = bucket
            if bucket not in bucket_ids:
                bucket_ids.append(bucket)
        raw_summaries = self.server.state_store.get_all_summaries(bucket_ids)
        return {bid: raw_summaries[bucket] for bid, bucket in book_to_bucket.items()}

    def do_OPTIONS(self) -> None:  # noqa: N802
        if not self._is_client_allowed():
            self._reject_forbidden()
            return
        self.send_response(204)
        self._send_common_headers("text/plain; charset=utf-8", 0)
        self.end_headers()

    def _handle_request(self, send_body: bool) -> None:
        if not self._is_client_allowed():
            self._reject_forbidden()
            return
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/" or path == "/index.html":
            manifest, _ = build_manifest(
                self.server.repo_root, self.server.lan_ip, self.server.port
            )
            summaries = self._get_book_summaries(manifest)
            lan_url = f"http://{self.server.lan_ip}:{self.server.port}"
            body = render_status_page(manifest, lan_url, summaries).encode("utf-8")
            self._send_bytes(200, "text/html; charset=utf-8", body, send_body=send_body)
            return

        if path == "/assets/lan-progress-sync.js":
            js_path = SCRIPT_DIR / "lan_progress_sync.js"
            if not js_path.is_file():
                self.send_error(404, "Sync script not found")
                return
            raw_js = js_path.read_bytes()
            self._send_bytes(200, "application/javascript; charset=utf-8", raw_js, send_body=send_body)
            return

        if path == "/assets/glass-workbook-theme.css":
            css_path = SCRIPT_DIR / "glass_workbook_theme.css"
            if not css_path.is_file():
                self.send_error(404, "Theme CSS not found")
                return
            raw_css = css_path.read_bytes()
            self._send_bytes(200, "text/css; charset=utf-8", raw_css, send_body=send_body)
            return

        if path.startswith("/runtime/"):
            asset_name = path[len("/runtime/") :]
            if "/" in asset_name or "\\" in asset_name or ".." in asset_name:
                self.send_error(400, "Invalid runtime asset")
                return
            loaded = get_cached_runtime_asset(asset_name)
            if loaded is None:
                self.send_error(404, f"Runtime asset not found: {asset_name}")
                return
            meta, raw_bytes, gz_bytes, content_type = loaded
            self._send_bytes(
                200,
                content_type,
                raw_bytes,
                send_body=send_body,
                etag=str(meta.get("sha256") or ""),
                precompressed_gz=gz_bytes,
            )
            return

        if path == "/api/manifest.json":
            manifest, _ = build_manifest(
                self.server.repo_root, self.server.lan_ip, self.server.port
            )
            body = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            self._send_bytes(200, "application/json; charset=utf-8", body, send_body=send_body)
            return

        if path == "/api/state":
            manifest, _ = build_manifest(
                self.server.repo_root, self.server.lan_ip, self.server.port
            )
            summaries = self._get_book_summaries(manifest)
            self._send_json(200, {"ok": True, "books": summaries}, send_body=send_body)
            return

        if path.startswith("/api/state/") and not path.endswith("/sync"):
            raw_book_id = path[len("/api/state/") :].strip("/")
            if not raw_book_id or "/" in raw_book_id or "\\" in raw_book_id or ".." in raw_book_id:
                self._send_json(400, {"ok": False, "error": "Invalid workbook ID"}, send_body=send_body)
                return
            bucket_id, _ = self._resolve_state_bucket(raw_book_id)
            state = self.server.state_store.get_state(bucket_id)
            if state is None:
                self._send_json(
                    200,
                    {"ok": True, "exists": False, "bookId": bucket_id, "state": None, "stats": compute_stats({})},
                    send_body=send_body,
                )
            else:
                self._send_json(
                    200,
                    {"ok": True, "exists": True, "bookId": bucket_id, "state": state, "stats": compute_stats(state)},
                    send_body=send_body,
                )
            return

        if path.startswith("/web/") and path.endswith(".html"):
            book_id = path[len("/web/") : -len(".html")]
            if "/" in book_id or "\\" in book_id or ".." in book_id:
                self.send_error(400, "Invalid workbook ID")
                return
            payload = get_workbook_payload(book_id, self.server.repo_root)
            if payload is None:
                self.send_error(404, f"Workbook not found: {book_id}")
                return
            _, raw_bytes, _ = payload
            injected = inject_web_sync_script(raw_bytes, book_id)
            self._send_bytes(200, "text/html; charset=utf-8", injected, send_body=send_body)
            return

        if path.startswith("/files/") and path.endswith(".html"):
            book_id = path[len("/files/") : -len(".html")]
            if "/" in book_id or "\\" in book_id or ".." in book_id:
                self.send_error(400, "Invalid workbook ID")
                return

            payload = get_workbook_payload(book_id, self.server.repo_root)
            if payload is None:
                self.send_error(404, f"Workbook not found: {book_id}")
                return

            entry, raw_bytes, gz_bytes = payload
            self._send_bytes(
                200,
                "text/html; charset=utf-8",
                raw_bytes,
                send_body=send_body,
                etag=str(entry.get("sha256") or ""),
                precompressed_gz=gz_bytes,
            )
            return

        self.send_error(404, "Not Found")

    def do_POST(self) -> None:  # noqa: N802
        if not self._is_client_allowed():
            self._reject_forbidden()
            return
        parsed = urlparse(self.path)
        path = parsed.path

        if not (path.startswith("/api/state/") and path.endswith("/sync")):
            self._send_json(404, {"ok": False, "error": "Not Found"})
            return

        raw_book_id = path[len("/api/state/") : -len("/sync")].strip("/")
        if not raw_book_id or "/" in raw_book_id or "\\" in raw_book_id or ".." in raw_book_id:
            self._send_json(400, {"ok": False, "error": "Invalid workbook ID"})
            return

        try:
            content_length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            self._send_json(400, {"ok": False, "error": "Invalid Content-Length"})
            return

        if content_length <= 0:
            self._send_json(400, {"ok": False, "error": "Empty request body"})
            return
        if content_length > MAX_SYNC_PAYLOAD_BYTES:
            self._send_json(413, {"ok": False, "error": "Sync payload exceeds 64 MB limit"})
            return

        try:
            raw_body = self.rfile.read(content_length)
            req_encoding = (self.headers.get("Content-Encoding") or "").strip().lower()
            if req_encoding == "gzip":
                with gzip.GzipFile(fileobj=io.BytesIO(raw_body), mode="rb") as gz_in:
                    chunks: list[bytes] = []
                    total_uncompressed = 0
                    while True:
                        chunk = gz_in.read(65536)
                        if not chunk:
                            break
                        total_uncompressed += len(chunk)
                        if total_uncompressed > MAX_SYNC_PAYLOAD_BYTES:
                            self._send_json(413, {"ok": False, "error": "Decompressed sync payload exceeds 64 MB limit"})
                            return
                        chunks.append(chunk)
                    raw_body = b"".join(chunks)
            elif req_encoding not in ("", "identity"):
                self._send_json(415, {"ok": False, "error": f"Unsupported Content-Encoding: {req_encoding}"})
                return
            body_obj = json.loads(raw_body.decode("utf-8"))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError, EOFError) as exc:
            self._send_json(400, {"ok": False, "error": f"Invalid JSON payload: {exc}"})
            return

        if not isinstance(body_obj, dict):
            self._send_json(400, {"ok": False, "error": "Request body must be a JSON object"})
            return

        mode = str(body_obj.get("mode") or "merge")
        client_name = str(body_obj.get("client") or "unknown")[:40]
        client_payload = body_obj.get("payload")
        if client_payload is not None and not isinstance(client_payload, dict):
            self._send_json(400, {"ok": False, "error": "payload must be an object"})
            return

        bucket_id, expected_key = self._resolve_state_bucket(raw_book_id)
        try:
            result = self.server.state_store.sync_book(
                book_id=bucket_id,
                mode=mode,
                client_payload=client_payload,
                client_name=client_name,
                expected_key=expected_key,
            )
            self._send_json(200, result)
        except ValueError as exc:
            msg = str(exc)
            code = 409 if "mismatch" in msg.lower() else 400
            self._send_json(code, {"ok": False, "error": msg})
        except Exception as exc:
            self._send_json(500, {"ok": False, "error": f"State sync failed: {exc}"})

    def do_GET(self) -> None:  # noqa: N802
        self._handle_request(send_body=True)

    def do_HEAD(self) -> None:  # noqa: N802
        self._handle_request(send_body=False)

    def log_message(self, format: str, *args: Any) -> None:
        timestamp = datetime.now().strftime("%H:%M:%S")
        sys.stdout.write(f"[{timestamp}] {self.address_string()} - {format % args}\n")
        sys.stdout.flush()


def print_banner(
    bind_hosts: list[str],
    primary_ip: str,
    port: int,
    manifest: dict[str, Any],
    tailscale_only: bool,
) -> None:
    url = f"http://{primary_ip}:{port}"
    books = manifest.get("books", [])
    line = "=" * 66
    mode_label = (
        "🔒 Tailscale 独占私网模式（已屏蔽校园网/公共局域网）"
        if tailscale_only
        else "⚠️ 局域网兼容模式（--allow-lan）"
    )
    print(line)
    print("  Learn-Everything 私网刷题本同步服务 (Tailscale Sync Server)")
    print(line)
    print(f"  安全模式          :  {mode_label}")
    print(f"  实际监听网卡      :  {', '.join(f'{h}:{port}' for h in bind_hosts)}")
    print(f"  电脑浏览器刷题    :  http://127.0.0.1:{port}/")
    print(f"  平板 App 同步地址 :  {url}")
    print(f"  已发现刷题本数量  :  {len(books)} 本")
    runtime_patch = manifest.get("runtimePatch")
    if isinstance(runtime_patch, dict):
        rt_assets = runtime_patch.get("assets") or {}
        rt_raw = int(runtime_patch.get("totalSize") or 0)
        rt_gz = int(runtime_patch.get("totalGzipSize") or 0)
        rt_ver = str(runtime_patch.get("version") or "")[:8]
        print(
            f"  共享运行时热更包  :  {len(rt_assets)} 项 "
            f"({_format_size(rt_raw)} -> gz {_format_size(rt_gz)}, ver={rt_ver})"
        )
    print("-" * 66)
    for idx, b in enumerate(books, start=1):
        gz_label = (
            f" -> gz {_format_size(int(b['gzipSize']))}"
            if b.get("gzipSize")
            else ""
        )
        print(
            f"  {idx}. [{b['id']}] {b['filename']} "
            f"({b['cards']} 题, {_format_size(int(b['size']))}{gz_label}, sha={b['sha256'][:8]})"
        )
    print("-" * 66)
    if tailscale_only and not any(_is_tailscale_ip(h) for h in bind_hosts):
        print("  ⚠️ 未检测到 Tailscale 网卡！当前仅本机 127.0.0.1 可访问，请启动 Tailscale 后重启服务。")
    else:
        print("  使用提示：")
        print("  1. 确保电脑与 Android 平板均已连接 Tailscale（无需同一 Wi-Fi，校园网零暴露）")
        print(f"  2. 在平板「刷题本管家」⚙ 设置填入 {url} 并点同步")
        print("  3. 按 Ctrl+C 停止服务")
    print(line)
    sys.stdout.flush()


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Serve Learn-Everything offline HTML workbooks securely over Tailscale."
    )
    parser.add_argument(
        "--host",
        default=None,
        help="Explicit bind IP (overrides auto Tailscale-only dual bind)",
    )
    parser.add_argument(
        "--allow-lan",
        action="store_true",
        help="Allow binding 0.0.0.0 on local LAN (disabled by default for privacy)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=DEFAULT_PORT,
        help=f"TCP port to listen on (default: {DEFAULT_PORT})",
    )
    parser.add_argument(
        "--root",
        type=Path,
        default=None,
        help="Repository root directory (auto-detected by default)",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

    args = parse_args(argv)
    repo_root = args.root.resolve() if args.root else default_repo_root()
    tailscale_only = not args.allow_lan
    ts_ips = detect_tailscale_ips()

    if args.host:
        bind_hosts = [args.host]
        primary_ip = args.host if args.host != "0.0.0.0" else (ts_ips[0] if ts_ips else detect_lan_ip())
        tailscale_only = tailscale_only and (_is_tailscale_ip(args.host) or _is_loopback_ip(args.host))
    elif args.allow_lan:
        bind_hosts = ["0.0.0.0"]
        primary_ip = ts_ips[0] if ts_ips else detect_lan_ip()
    else:
        bind_hosts = ["127.0.0.1"]
        for tip in ts_ips:
            if tip not in bind_hosts:
                bind_hosts.append(tip)
        primary_ip = ts_ips[0] if ts_ips else "127.0.0.1"

    manifest, _ = build_manifest(repo_root, primary_ip, args.port)
    shared_store = StateStore(repo_root)
    servers: list[LanSyncHTTPServer] = []
    threads: list[threading.Thread] = []

    try:
        for host in bind_hosts:
            srv = LanSyncHTTPServer(
                (host, args.port),
                LanSyncHandler,
                repo_root=repo_root,
                lan_ip=primary_ip,
                port=args.port,
                state_store=shared_store,
                tailscale_only=tailscale_only,
            )
            servers.append(srv)

        print_banner(bind_hosts, primary_ip, args.port, manifest, tailscale_only)

        for srv in servers:
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            threads.append(t)

        while True:
            time.sleep(0.5)
    except KeyboardInterrupt:
        print("\n已停止同步服务。")
    finally:
        for srv in servers:
            try:
                srv.shutdown()
            except Exception:
                pass
            try:
                srv.server_close()
            except Exception:
                pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
