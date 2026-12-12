"""Launch the ECO-DC local server: python -m backend [--port 8000] [--no-browser]"""
from __future__ import annotations

import argparse
import os
import threading
import webbrowser

import uvicorn


def main() -> None:
    parser = argparse.ArgumentParser(description="ECO-DC local server")
    parser.add_argument("--host", default=os.environ.get("ECO_DC_HOST", "127.0.0.1"),
                        help="Bind address. Keep 127.0.0.1 unless you understand the risk.")
    parser.add_argument("--port", type=int, default=int(os.environ.get("ECO_DC_PORT", "8000")))
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    url = f"http://{args.host}:{args.port}"
    if not args.no_browser:
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    print(f"ECO-DC is starting at {url}  (press Ctrl+C to stop)")
    # One worker only: a second process would open a second serial connection.
    uvicorn.run("backend.main:app", host=args.host, port=args.port, workers=1, log_level="info")


if __name__ == "__main__":
    main()
