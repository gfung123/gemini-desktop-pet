from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

SIDECAR_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SIDECAR_DIR.parent
DIST_DIR = SIDECAR_DIR / "dist"
BUILD_DIR = SIDECAR_DIR / "build"
SPEC_DIR = SIDECAR_DIR / "build"


def main() -> None:
    for d in (DIST_DIR / "gemini-sidecar", BUILD_DIR):
        if d.exists():
            shutil.rmtree(d, ignore_errors=True)

    BUILD_DIR.mkdir(parents=True, exist_ok=True)

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onedir",
        "--noconsole",
        "--name",
        "gemini-sidecar",
        "--distpath",
        str(DIST_DIR),
        "--workpath",
        str(BUILD_DIR),
        "--specpath",
        str(SPEC_DIR),
        "--paths",
        str(PROJECT_ROOT),
        "--collect-all",
        "curl_cffi",
        "--collect-all",
        "certifi",
        "--collect-submodules",
        "gemini_webapi",
        "--collect-submodules",
        "uvicorn",
        "--collect-submodules",
        "fastapi",
        "--collect-submodules",
        "starlette",
        "--collect-submodules",
        "pydantic",
        "--hidden-import",
        "sidecar.app",
        "--hidden-import",
        "sidecar.chat_backend",
        "--hidden-import",
        "sidecar.cookies",
        "--hidden-import",
        "sidecar.emotion",
        "--exclude-module",
        "PIL",
        "--exclude-module",
        "numpy",
        "--exclude-module",
        "tkinter",
        "--exclude-module",
        "pytest",
        "--exclude-module",
        "browser_cookie3",
        "--exclude-module",
        "httpx",
        str(SIDECAR_DIR / "run_sidecar.py"),
    ]

    print("Running PyInstaller (--onedir):", " ".join(cmd))
    subprocess.run(cmd, cwd=str(PROJECT_ROOT), check=True)

    exe_path = DIST_DIR / "gemini-sidecar" / "gemini-sidecar.exe"
    if not exe_path.exists():
        raise SystemExit(f"Expected sidecar binary missing: {exe_path}")
    print(f"Built sidecar successfully: {exe_path}")


if __name__ == "__main__":
    main()
