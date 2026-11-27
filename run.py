"""Serve the frontend with the fixture API or the live backend."""

import argparse
from pathlib import Path

import uvicorn
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent


def create_app(live: bool = False) -> FastAPI:
    if live:
        from backend.api import router
    else:
        from mock.api import router

    app = FastAPI(title="Nida-Grid")
    app.include_router(router)
    app.mount("/", StaticFiles(directory=ROOT / "web", html=True))
    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="Use backend/api.py")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    if args.host not in {"127.0.0.1", "localhost", "::1"} and not args.live:
        parser.error("The fixture runs on loopback because it uses stock credentials.")
    uvicorn.run(create_app(args.live), host=args.host, port=args.port)

