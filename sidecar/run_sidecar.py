from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import uvicorn

# Ensure project root is importable both in source and frozen runs
ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from sidecar.app import create_app
from sidecar.chat_backend import GeminiChatBackend


def main() -> None:
    parser = argparse.ArgumentParser(description="Gemini Pet Firefox-cookie Sidecar")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18996)
    parser.add_argument("--cache-dir", default="")
    args = parser.parse_args()

    token = os.environ.get("SIDECAR_TOKEN", "").strip()
    cache_dir = Path(args.cache_dir) if args.cache_dir else None
    backend = GeminiChatBackend(cookie_cache_dir=cache_dir)
    app = create_app(token=token, backend=backend)

    uvicorn.run(
        app,
        host="127.0.0.1",
        port=args.port,
        log_level="warning",
        access_log=False,
    )


if __name__ == "__main__":
    main()
