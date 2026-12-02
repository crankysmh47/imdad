"""Serve the frontend with the fixture API or the live backend."""

import argparse
import os
from pathlib import Path

import uvicorn
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent


def create_app(live: bool = False, api_only: bool = False) -> FastAPI:
    if live:
        from backend.api import router
        from backend.config import load_env_once

        load_env_once()
    else:
        from mock.api import router

    app = FastAPI(title="Imdad")
    origins = [
        value.strip().rstrip("/")
        for value in os.getenv("IMDAD_FRONTEND_ORIGINS", "").split(",")
        if live and value.strip()
    ]
    app.state.frontend_origins = origins
    if origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=origins,
            allow_methods=["GET", "POST"],
            allow_headers=["Authorization", "Content-Type"],
        )

    @app.middleware("http")
    async def api_cache_policy(request: Request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/api/v1/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    app.include_router(router)
    if not (api_only or (live and os.getenv("IMDAD_API_ONLY") == "1")):
        app.mount("/", StaticFiles(directory=ROOT / "web", html=True))
    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="Use backend/api.py")
    parser.add_argument("--api-only", action="store_true", help="Skip static frontend hosting")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    if args.host not in {"127.0.0.1", "localhost", "::1"} and not args.live:
        parser.error("The fixture runs on loopback because it uses stock credentials.")
    uvicorn.run(
        create_app(args.live, args.api_only),
        host=args.host,
        port=args.port,
        access_log=not args.live,
    )

