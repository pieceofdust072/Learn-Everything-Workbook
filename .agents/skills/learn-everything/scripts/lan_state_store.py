#!/usr/bin/env python3
"""
Persistent multi-device state hub for Learn-Everything LAN Sync.

Stores per-workbook canonical progress, wrong-answer metadata, and handwritten
ink layers in `<repo_root>/sync_state/`, with atomic writes, smart per-question
merging, and automatic rolling snapshots before every mutation.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import threading
from typing import Any

STATE_SCHEMA = "learn_everything_full_backup_v1"
MAX_SNAPSHOTS_PER_BOOK = 15
MAX_SYNC_PAYLOAD_BYTES = 64 * 1024 * 1024  # 64 MB safety cap

_SAFE_ID_RE = re.compile(r"[^a-zA-Z0-9_-]")
_MASTERY_RANK = {
    "unmastered": 0,
    "reviewing": 1,
    "mastered": 2,
}


def sanitize_book_id(raw: str) -> str:
    cleaned = _SAFE_ID_RE.sub("_", raw.strip())
    return cleaned or "workbook"


def _utc_now_iso() -> str:
    return datetime.now(tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _as_dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _as_timestamp(value: Any) -> int:
    if isinstance(value, (int, float)):
        return int(value)
    return 0


def _normalize_progress(raw: Any) -> dict[str, Any]:
    src = _as_dict(raw)
    done = {str(k): True for k, v in _as_dict(src.get("done")).items() if v}
    wrong = {str(k): True for k, v in _as_dict(src.get("wrong")).items() if v}
    return {
        "done": done,
        "wrong": wrong,
        "lastQid": str(src.get("lastQid") or ""),
        "path": str(src.get("path") or ""),
        "filter": str(src.get("filter") or ""),
    }


def _normalize_wrong_meta(raw: Any) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    for qid, entry in _as_dict(raw).items():
        item = _as_dict(entry)
        tags_raw = item.get("tags")
        tags = (
            list(dict.fromkeys(str(t).strip() for t in tags_raw if str(t).strip()))
            if isinstance(tags_raw, list)
            else []
        )
        text = str(item.get("text") or "")
        mastery = str(item.get("mastery") or "unmastered")
        if mastery not in _MASTERY_RANK:
            mastery = "unmastered"
        norm: dict[str, Any] = {
            "tags": tags,
            "text": text,
            "mastery": mastery,
        }
        ts = _as_timestamp(item.get("updatedAt"))
        if ts > 0:
            norm["updatedAt"] = ts
        if tags or text or mastery != "unmastered":
            result[str(qid)] = norm
    return result


def _normalize_ink_layers(raw: Any) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    for key, layer in _as_dict(raw).items():
        if not isinstance(layer, dict):
            continue
        strokes = layer.get("strokes")
        strokes_list = strokes if isinstance(strokes, list) else []
        height = layer.get("height", 0)
        try:
            height_num = float(height) if height else 0
            if height_num.is_integer():
                height_num = int(height_num)
        except (TypeError, ValueError):
            height_num = 0
        if not strokes_list and not height_num:
            continue
        result[str(key)] = {
            "strokes": strokes_list,
            "height": height_num,
            "updatedAt": _as_timestamp(layer.get("updatedAt")),
        }
    return result


def normalize_payload(raw: Any, book_id: str, fallback_key: str = "") -> dict[str, Any]:
    src = _as_dict(raw)
    workbook_key = str(src.get("workbookKey") or fallback_key or "").strip()
    return {
        "schema": STATE_SCHEMA,
        "bookId": book_id,
        "workbookKey": workbook_key,
        "progress": _normalize_progress(src.get("progress")),
        "wrongMeta": _normalize_wrong_meta(src.get("wrongMeta")),
        "inkLayers": _normalize_ink_layers(src.get("inkLayers")),
    }


def _merge_wrong_meta_entry(
    server_item: dict[str, Any], client_item: dict[str, Any]
) -> dict[str, Any]:
    tags = list(dict.fromkeys(server_item.get("tags", []) + client_item.get("tags", [])))
    s_ts = _as_timestamp(server_item.get("updatedAt"))
    c_ts = _as_timestamp(client_item.get("updatedAt"))

    s_text = str(server_item.get("text") or "")
    c_text = str(client_item.get("text") or "")
    if not s_text:
        text = c_text
    elif not c_text or s_text == c_text:
        text = s_text
    elif c_ts != s_ts and (c_ts > 0 or s_ts > 0):
        text = c_text if c_ts >= s_ts else s_text
    elif s_text in c_text:
        text = c_text
    elif c_text in s_text:
        text = s_text
    else:
        text = c_text

    s_mastery = str(server_item.get("mastery") or "unmastered")
    c_mastery = str(client_item.get("mastery") or "unmastered")
    if c_ts != s_ts and (c_ts > 0 or s_ts > 0):
        mastery = c_mastery if c_ts >= s_ts else s_mastery
    else:
        mastery = (
            c_mastery
            if _MASTERY_RANK.get(c_mastery, 0) >= _MASTERY_RANK.get(s_mastery, 0)
            else s_mastery
        )

    merged: dict[str, Any] = {
        "tags": tags,
        "text": text,
        "mastery": mastery,
    }
    max_ts = max(s_ts, c_ts)
    if max_ts > 0:
        merged["updatedAt"] = max_ts
    return merged


def _pick_ink_layer(
    server_layer: dict[str, Any], client_layer: dict[str, Any]
) -> dict[str, Any]:
    s_ts = _as_timestamp(server_layer.get("updatedAt"))
    c_ts = _as_timestamp(client_layer.get("updatedAt"))
    if c_ts > s_ts:
        return client_layer
    if s_ts > c_ts:
        return server_layer
    s_len = len(server_layer.get("strokes", []))
    c_len = len(client_layer.get("strokes", []))
    return client_layer if c_len >= s_len else server_layer


def merge_canonical_states(
    server_norm: dict[str, Any], client_norm: dict[str, Any]
) -> dict[str, Any]:
    s_key = server_norm.get("workbookKey", "")
    c_key = client_norm.get("workbookKey", "")
    if s_key and c_key and s_key != c_key:
        raise ValueError(f"Workbook key mismatch: server={s_key}, client={c_key}")

    s_prog = server_norm["progress"]
    c_prog = client_norm["progress"]
    merged_progress = {
        "done": {**s_prog["done"], **c_prog["done"]},
        "wrong": {**s_prog["wrong"], **c_prog["wrong"]},
        "lastQid": c_prog["lastQid"] or s_prog["lastQid"],
        "path": c_prog["path"] or s_prog["path"],
        "filter": c_prog["filter"] or s_prog["filter"],
    }

    s_meta = server_norm["wrongMeta"]
    c_meta = client_norm["wrongMeta"]
    merged_meta: dict[str, dict[str, Any]] = {}
    for qid in set(s_meta.keys()) | set(c_meta.keys()):
        if qid in s_meta and qid in c_meta:
            merged_meta[qid] = _merge_wrong_meta_entry(s_meta[qid], c_meta[qid])
        elif qid in c_meta:
            merged_meta[qid] = c_meta[qid]
        else:
            merged_meta[qid] = s_meta[qid]

    s_ink = server_norm["inkLayers"]
    c_ink = client_norm["inkLayers"]
    merged_ink: dict[str, dict[str, Any]] = {}
    for key in set(s_ink.keys()) | set(c_ink.keys()):
        if key in s_ink and key in c_ink:
            merged_ink[key] = _pick_ink_layer(s_ink[key], c_ink[key])
        elif key in c_ink:
            merged_ink[key] = c_ink[key]
        else:
            merged_ink[key] = s_ink[key]

    return {
        "schema": STATE_SCHEMA,
        "bookId": server_norm["bookId"] or client_norm["bookId"],
        "workbookKey": c_key or s_key,
        "progress": merged_progress,
        "wrongMeta": merged_meta,
        "inkLayers": merged_ink,
    }


def _content_fingerprint(norm: dict[str, Any]) -> str:
    core = {
        "workbookKey": norm.get("workbookKey", ""),
        "progress": norm.get("progress", {}),
        "wrongMeta": norm.get("wrongMeta", {}),
        "inkLayers": norm.get("inkLayers", {}),
    }
    return json.dumps(core, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def compute_stats(state: dict[str, Any], snapshot_count: int = 0) -> dict[str, Any]:
    prog = _as_dict(state.get("progress"))
    done = _as_dict(prog.get("done"))
    wrong = _as_dict(prog.get("wrong"))
    wrong_meta = _as_dict(state.get("wrongMeta"))
    ink_layers = _as_dict(state.get("inkLayers"))
    return {
        "doneCount": sum(1 for v in done.values() if v),
        "wrongCount": sum(1 for v in wrong.values() if v),
        "wrongMetaCount": len(wrong_meta),
        "inkLayerCount": len(ink_layers),
        "revision": int(state.get("revision") or 0),
        "updatedAt": str(state.get("updatedAt") or ""),
        "lastClient": str(state.get("lastClient") or ""),
        "snapshotCount": snapshot_count,
    }


class StateStore:
    """Thread-safe local JSON state store with automatic rolling snapshots."""

    def __init__(self, repo_root: Path) -> None:
        self.root_dir = (repo_root / "sync_state").resolve()
        self.snapshots_dir = self.root_dir / "snapshots"
        self._lock = threading.Lock()

    def _state_file(self, book_id: str) -> Path:
        return self.root_dir / f"{sanitize_book_id(book_id)}.json"

    def _book_snapshot_dir(self, book_id: str) -> Path:
        return self.snapshots_dir / sanitize_book_id(book_id)

    def _atomic_write_json(self, target: Path, data: dict[str, Any]) -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.parent / f".{target.name}.{os.getpid()}.tmp"
        raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        try:
            tmp.write_bytes(raw)
            os.replace(tmp, target)
        finally:
            if tmp.exists():
                try:
                    tmp.unlink()
                except OSError:
                    pass

    def _read_state_unlocked(self, book_id: str) -> dict[str, Any] | None:
        path = self._state_file(book_id)
        if not path.is_file():
            return None
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else None
        except (OSError, json.JSONDecodeError):
            return None

    def _snapshot_count_unlocked(self, book_id: str) -> int:
        snap_dir = self._book_snapshot_dir(book_id)
        if not snap_dir.is_dir():
            return 0
        return sum(1 for p in snap_dir.iterdir() if p.is_file() and p.suffix == ".json")

    def _save_snapshot_unlocked(
        self, book_id: str, existing_state: dict[str, Any], reason: str
    ) -> None:
        snap_dir = self._book_snapshot_dir(book_id)
        snap_dir.mkdir(parents=True, exist_ok=True)
        rev = int(existing_state.get("revision") or 0)
        stamp = datetime.now(tz=timezone.utc).strftime("%Y%m%d_%H%M%S")
        safe_reason = sanitize_book_id(reason)[:24]
        snap_path = snap_dir / f"{stamp}_rev{rev}_{safe_reason}.json"
        self._atomic_write_json(snap_path, existing_state)

        snaps = sorted(
            (p for p in snap_dir.iterdir() if p.is_file() and p.suffix == ".json"),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        for stale in snaps[MAX_SNAPSHOTS_PER_BOOK:]:
            try:
                stale.unlink()
            except OSError:
                pass

    def get_state(self, book_id: str) -> dict[str, Any] | None:
        safe_id = sanitize_book_id(book_id)
        with self._lock:
            return self._read_state_unlocked(safe_id)

    def get_all_summaries(self, book_ids: list[str]) -> dict[str, dict[str, Any]]:
        summaries: dict[str, dict[str, Any]] = {}
        with self._lock:
            for raw_id in book_ids:
                safe_id = sanitize_book_id(raw_id)
                state = self._read_state_unlocked(safe_id)
                snap_count = self._snapshot_count_unlocked(safe_id)
                if state is None:
                    summaries[safe_id] = {
                        "exists": False,
                        "doneCount": 0,
                        "wrongCount": 0,
                        "wrongMetaCount": 0,
                        "inkLayerCount": 0,
                        "revision": 0,
                        "updatedAt": "",
                        "lastClient": "",
                        "snapshotCount": snap_count,
                    }
                else:
                    summaries[safe_id] = {
                        "exists": True,
                        **compute_stats(state, snapshot_count=snap_count),
                    }
        return summaries

    def sync_book(
        self,
        book_id: str,
        mode: str,
        client_payload: dict[str, Any] | None,
        client_name: str = "unknown",
        expected_key: str = "",
    ) -> dict[str, Any]:
        safe_id = sanitize_book_id(book_id)
        mode_clean = (mode or "merge").strip().lower()
        if mode_clean not in ("merge", "push", "pull"):
            raise ValueError(f"Unsupported sync mode: {mode}")

        with self._lock:
            existing = self._read_state_unlocked(safe_id)
            snap_count = self._snapshot_count_unlocked(safe_id)

            if mode_clean == "pull":
                if existing is None:
                    return {
                        "ok": True,
                        "exists": False,
                        "mode": "pull",
                        "serverChanged": False,
                        "clientNeedsUpdate": False,
                        "stats": compute_stats({}, snapshot_count=snap_count),
                        "state": None,
                    }
                client_norm = (
                    normalize_payload(client_payload, safe_id, expected_key)
                    if client_payload is not None
                    else None
                )
                existing_norm = normalize_payload(existing, safe_id, expected_key)
                needs_update = (
                    True
                    if client_norm is None
                    else _content_fingerprint(existing_norm)
                    != _content_fingerprint(client_norm)
                )
                return {
                    "ok": True,
                    "exists": True,
                    "mode": "pull",
                    "serverChanged": False,
                    "clientNeedsUpdate": needs_update,
                    "stats": compute_stats(existing, snapshot_count=snap_count),
                    "state": existing,
                }

            client_norm = normalize_payload(client_payload or {}, safe_id, expected_key)
            if expected_key and client_norm["workbookKey"] and client_norm["workbookKey"] != expected_key:
                raise ValueError(
                    f"Workbook key mismatch: expected={expected_key}, got={client_norm['workbookKey']}"
                )
            if expected_key and not client_norm["workbookKey"]:
                client_norm["workbookKey"] = expected_key

            if existing is None:
                now_iso = _utc_now_iso()
                saved = {
                    **client_norm,
                    "revision": 1,
                    "updatedAt": now_iso,
                    "exportedAt": now_iso,
                    "lastClient": client_name,
                }
                self._atomic_write_json(self._state_file(safe_id), saved)
                snap_count = self._snapshot_count_unlocked(safe_id)
                return {
                    "ok": True,
                    "exists": True,
                    "mode": mode_clean,
                    "serverChanged": True,
                    "clientNeedsUpdate": False,
                    "stats": compute_stats(saved, snapshot_count=snap_count),
                    "state": saved,
                }

            existing_norm = normalize_payload(existing, safe_id, expected_key)
            if mode_clean == "push":
                target_norm = client_norm
            else:
                target_norm = merge_canonical_states(existing_norm, client_norm)

            server_changed = _content_fingerprint(target_norm) != _content_fingerprint(
                existing_norm
            )
            client_needs_update = _content_fingerprint(
                target_norm
            ) != _content_fingerprint(client_norm)

            if server_changed:
                self._save_snapshot_unlocked(safe_id, existing, reason=f"before_{mode_clean}")
                now_iso = _utc_now_iso()
                next_rev = int(existing.get("revision") or 0) + 1
                saved = {
                    **target_norm,
                    "revision": next_rev,
                    "updatedAt": now_iso,
                    "exportedAt": now_iso,
                    "lastClient": client_name,
                }
                self._atomic_write_json(self._state_file(safe_id), saved)
                snap_count = self._snapshot_count_unlocked(safe_id)
            else:
                saved = existing

            return {
                "ok": True,
                "exists": True,
                "mode": mode_clean,
                "serverChanged": server_changed,
                "clientNeedsUpdate": client_needs_update,
                "stats": compute_stats(saved, snapshot_count=snap_count),
                "state": saved,
            }
