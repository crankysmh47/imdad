"""The backend track implements the live API documented in contracts/v1.md."""

from fastapi import APIRouter

router = APIRouter(prefix="/api/v1")


@router.get("/health")
def health():
    return {"mode": "live", "ready": False}

