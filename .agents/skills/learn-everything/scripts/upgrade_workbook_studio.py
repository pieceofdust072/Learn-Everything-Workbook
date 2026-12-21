#!/usr/bin/env python3
"""
Idempotent Flagship Tablet Note-Studio & Visual Injector
for Learn-Everything offline HTML workbooks.

Reads modular source assets from:
  - studio/studio.css
  - studio/studio.js
and injects them cleanly inside idempotent marker blocks, keeping every workbook
100% single-file self-contained offline HTML with zero external dependencies.
"""

from __future__ import annotations

import pathlib
import re
import sys

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
STUDIO_CSS_PATH = SCRIPT_DIR / "studio" / "studio.css"
STUDIO_JS_PATH = SCRIPT_DIR / "studio" / "studio.js"

CSS_START = "/* === LEARN-EVERYTHING STUDIO UI START === */"
CSS_END = "/* === LEARN-EVERYTHING STUDIO UI END === */"
JS_START = "<!-- === LEARN-EVERYTHING STUDIO ENGINE START === -->"
JS_END = "<!-- === LEARN-EVERYTHING STUDIO ENGINE END === -->"


def load_studio_assets() -> tuple[str, str]:
    css = STUDIO_CSS_PATH.read_text(encoding="utf-8").strip()
    js_body = STUDIO_JS_PATH.read_text(encoding="utf-8").strip()
    assert CSS_START in css and CSS_END in css, "studio.css missing marker comments"
    assert "desynchronized" not in js_body, "FORBIDDEN: desynchronized:true causes black canvas on Android!"
    js_block = f"{JS_START}\n<script>\n{js_body}\n</script>\n{JS_END}"
    return css, js_block


def inject_studio(html_path: pathlib.Path, css_block: str, js_block: str) -> tuple[int, str]:
    text = html_path.read_text(encoding="utf-8")

    orig_qids = re.findall(r'data-qid="([^"]+)"', text)
    orig_keys = re.findall(r"var KEY = '([^']+)'", text)

    css_pattern = re.compile(
        re.escape(CSS_START) + r"[\s\S]*?" + re.escape(CSS_END) + r"\s*",
        re.MULTILINE,
    )
    js_pattern = re.compile(
        re.escape(JS_START) + r"[\s\S]*?" + re.escape(JS_END) + r"\s*",
        re.MULTILINE,
    )
    text = css_pattern.sub("", text)
    text = js_pattern.sub("", text)

    head_end = text.find("</head>")
    if head_end == -1:
        raise RuntimeError(f"Missing </head> in {html_path}")
    last_style_close = text.rfind("</style>", 0, head_end)
    if last_style_close == -1:
        raise RuntimeError(f"Missing </style> before </head> in {html_path}")
    text = text[:last_style_close] + "\n" + css_block + "\n" + text[last_style_close:]

    body_end = text.rfind("</body>")
    if body_end == -1:
        raise RuntimeError(f"Missing </body> in {html_path}")
    text = text[:body_end] + "\n" + js_block + "\n" + text[body_end:]

    new_qids = re.findall(r'data-qid="([^"]+)"', text)
    new_keys = re.findall(r"var KEY = '([^']+)'", text)
    assert new_qids == orig_qids, f"data-qid mismatch in {html_path.name}"
    assert new_keys == orig_keys, f"localStorage KEY mismatch in {html_path.name}"

    html_path.write_text(text, encoding="utf-8")
    card_cnt = len(re.findall(r'<article[^>]*class="[^"]*\bcard\b[^"]*"[^>]*data-qid="', text))
    return card_cnt, (orig_keys[0] if orig_keys else "")


EXCLUDED_SCAN_DIRS = {
    "android-app",
    "pwa-site",
    "dist",
    "sync_state",
    "node_modules",
    "__pycache__",
}


def discover_workbooks(repo_root: pathlib.Path) -> list[pathlib.Path]:
    found: list[pathlib.Path] = []
    for child in sorted(repo_root.iterdir(), key=lambda p: p.name.lower()):
        if not child.is_dir() or child.name.startswith(".") or child.name in EXCLUDED_SCAN_DIRS:
            continue
        for html_path in sorted(child.glob("*.html"), key=lambda p: p.name.lower()):
            if not html_path.is_file():
                continue
            try:
                head_text = html_path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            if 'data-qid="' in head_text or "data-qid='" in head_text:
                found.append(html_path)
    return found


def main() -> None:
    css_block, js_block = load_studio_assets()
    repo_root = pathlib.Path(__file__).resolve().parents[4]
    targets = [pathlib.Path(p) for p in sys.argv[1:]] if len(sys.argv) > 1 else discover_workbooks(repo_root)
    if not targets:
        print(
            "No workbook HTML files found. Pass explicit paths, e.g.: "
            "python upgrade_workbook_studio.py <course-slug>/<workbook>.html",
            file=sys.stderr,
        )
        sys.exit(1)
    for path in targets:
        if not path.exists():
            print(f"MISSING: {path}", file=sys.stderr)
            sys.exit(1)
        card_count, key = inject_studio(path, css_block, js_block)
        print(f"OK: {path.name} | cards={card_count} | KEY={key} | size={path.stat().st_size:,} B")


if __name__ == "__main__":
    main()
