from __future__ import annotations

import os
import shutil
import sqlite3
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class CookieBundle:
    secure_1psid: str
    secure_1psidts: str
    source: str
    extra_cookies: tuple[tuple[str, str, str, str], ...] = ()


def _is_expired(expiry: int | float | None, now: float) -> bool:
    if not expiry or expiry <= 0:
        return False
    exp_sec = expiry / 1000.0 if expiry > 10_000_000_000 else float(expiry)
    return exp_sec < now


def _collect_firefox_profile_roots(
    appdata_dir: Path | None = None,
    localappdata_dir: Path | None = None,
) -> list[Path]:
    roots: list[Path] = []

    appdata = appdata_dir
    if appdata is None:
        env_appdata = os.environ.get("APPDATA")
        appdata = Path(env_appdata) if env_appdata else (Path.home() / ".mozilla")
    std_root = appdata / "Mozilla" / "Firefox" / "Profiles"
    if std_root.exists():
        roots.append(std_root)

    localappdata = localappdata_dir
    if localappdata is None:
        env_local = os.environ.get("LOCALAPPDATA")
        localappdata = Path(env_local) if env_local else None
    if localappdata is not None:
        packages_dir = localappdata / "Packages"
        if packages_dir.exists():
            try:
                for pkg in packages_dir.iterdir():
                    if pkg.is_dir() and pkg.name.startswith("Mozilla.Firefox_"):
                        ms_root = (
                            pkg / "LocalCache" / "Roaming" / "Mozilla" / "Firefox" / "Profiles"
                        )
                        if ms_root.exists():
                            roots.append(ms_root)
            except OSError:
                pass

    return roots


def _read_sqlite_cookies(
    db_path: Path,
) -> tuple[str, str, tuple[tuple[str, str, str, str], ...]]:
    with tempfile.TemporaryDirectory(prefix="gemini_pet_ff_") as tmp:
        tmp_dir = Path(tmp)
        dst_db = tmp_dir / "cookies.sqlite"
        shutil.copy2(db_path, dst_db)
        for suffix in ("-wal", "-shm"):
            sidecar = db_path.parent / f"cookies.sqlite{suffix}"
            if sidecar.exists():
                try:
                    shutil.copy2(sidecar, tmp_dir / f"cookies.sqlite{suffix}")
                except OSError:
                    pass

        conn = sqlite3.connect(str(dst_db))
        try:
            cur = conn.cursor()
            cols = {
                row[1] for row in cur.execute("PRAGMA table_info(moz_cookies)").fetchall()
            }
            path_expr = "path" if "path" in cols else "'/'"
            cur.execute(
                f"""
                SELECT name, value, host, {path_expr}, expiry
                FROM moz_cookies
                WHERE host IN ('.google.com', 'gemini.google.com')
                ORDER BY
                  CASE WHEN host = '.google.com' THEN 0 ELSE 1 END,
                  expiry DESC
                """
            )
            now = time.time()
            psid = ""
            psidts = ""
            seen_extras: set[tuple[str, str]] = set()
            extras: list[tuple[str, str, str, str]] = []
            for name, value, host, path, expiry in cur.fetchall():
                if not name or not value or _is_expired(expiry, now):
                    continue
                name_s = str(name)
                val_s = str(value)
                host_s = str(host)
                path_s = str(path or "/")
                if name_s == "__Secure-1PSID" and host_s == ".google.com" and not psid:
                    psid = val_s
                elif (
                    name_s == "__Secure-1PSIDTS"
                    and host_s == ".google.com"
                    and not psidts
                ):
                    psidts = val_s
                else:
                    key = (name_s, host_s)
                    if key not in seen_extras:
                        seen_extras.add(key)
                        extras.append((name_s, val_s, host_s, path_s))
            return psid, psidts, tuple(extras)
        finally:
            conn.close()


def find_firefox_cookie_status(
    appdata_dir: Path | None = None,
    localappdata_dir: Path | None = None,
) -> tuple[CookieBundle | None, str | None]:
    roots = _collect_firefox_profile_roots(
        appdata_dir=appdata_dir,
        localappdata_dir=localappdata_dir,
    )
    if not roots:
        return None, "missing_firefox"

    candidates: list[Path] = []
    for root in roots:
        try:
            for entry in root.iterdir():
                if entry.is_dir():
                    db = entry / "cookies.sqlite"
                    if db.exists():
                        candidates.append(db)
        except OSError:
            continue

    if not candidates:
        return None, "missing_firefox"

    def _profile_sort_key(db_path: Path) -> tuple[float, int]:
        mtime = 0.0
        try:
            mtime = db_path.stat().st_mtime
        except OSError:
            pass
        wal = db_path.parent / "cookies.sqlite-wal"
        try:
            if wal.exists():
                mtime = max(mtime, wal.stat().st_mtime)
        except OSError:
            pass
        return (mtime, 1 if "default-release" in db_path.parent.name else 0)

    candidates.sort(key=_profile_sort_key, reverse=True)

    for db in candidates:
        try:
            psid, psidts, extras = _read_sqlite_cookies(db)
            if psid:
                return (
                    CookieBundle(
                        secure_1psid=psid,
                        secure_1psidts=psidts,
                        source=f"firefox-sqlite:{db.parent.name}",
                        extra_cookies=extras,
                    ),
                    None,
                )
        except (OSError, sqlite3.Error):
            continue

    return None, "not_logged_in"


def load_firefox_cookies(
    appdata_dir: Path | None = None,
    localappdata_dir: Path | None = None,
) -> CookieBundle | None:
    bundle, _ = find_firefox_cookie_status(
        appdata_dir=appdata_dir,
        localappdata_dir=localappdata_dir,
    )
    return bundle
