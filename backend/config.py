"""Environment loading and automatic LLM/ASR provider resolution."""

from __future__ import annotations

import importlib.util
import os
import re
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]
GROQ_BASE = "https://api.groq.com/openai/v1"
GROQ_PRIMARY_LLM_MODEL = "qwen/qwen3.8-27b"
GROQ_FALLBACK_LLM_MODEL = "openai/gpt-oss-120b"
GROQ_PRIMARY_ASR_MODEL = "whisper-large-v3"
GROQ_PARTIAL_ASR_MODEL = "whisper-large-v3-turbo"
PROVIDER_USER_AGENT = "Imdad/1.0"
_ENV_LOADED = False


def _current_env_key(key: str) -> str:
    hosted_keys = {
        "NIDA_GRID_GROQ_API_KEY": "GROQ_API_KEY",
        "NIDA_GRID_GROQ_API_KEYS": "GROQ_API_KEYS",
        "NIDA_GRID_STAFF_PASSCODE": "IMDAD_PASSCODE",
    }
    return hosted_keys.get(key, "IMDAD_" + key[5:] if key.startswith("NIDA_") else key)


def load_env_once() -> None:
    """Populate os.environ from repo .env without overriding existing env vars."""
    global _ENV_LOADED
    if _ENV_LOADED:
        return
    _ENV_LOADED = True
    for key, value in list(os.environ.items()):
        if key.startswith("NIDA_"):
            os.environ.setdefault(_current_env_key(key), value)
    env_path = ROOT_DIR / ".env"
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = _current_env_key(key.strip())
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


def groq_keys() -> list[str]:
    load_env_once()
    values = re.split(r"[,\s]+", os.getenv("GROQ_API_KEYS", "").strip())
    values.append(os.getenv("GROQ_API_KEY", "").strip())
    return list(dict.fromkeys(value for value in values if value))


def _has_pkg(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


def resolve_llm_mode() -> tuple[str, str, str, str]:
    """Return (provider, base_url, model, api_key) for incident assessment."""
    load_env_once()
    explicit = os.getenv("IMDAD_LLM_PROVIDER", "auto").strip().lower()
    groq_key = next(iter(groq_keys()), "")
    compat_key = os.getenv("IMDAD_LLM_API_KEY", "").strip()
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()

    if explicit in ("stub", "none", "off"):
        return ("stub", "", "", "")
    if explicit == "groq" or (explicit == "auto" and groq_key):
        if groq_key:
            return (
                "openai_compat",
                GROQ_BASE,
                os.getenv("IMDAD_LLM_MODEL", GROQ_PRIMARY_LLM_MODEL),
                groq_key,
            )
    if explicit == "openai_compat" or (explicit == "auto" and compat_key):
        if compat_key:
            return (
                "openai_compat",
                os.getenv("IMDAD_LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/"),
                os.getenv("IMDAD_LLM_MODEL", "gpt-4o-mini"),
                compat_key,
            )
    if explicit == "gemini" or (explicit == "auto" and gemini_key):
        if gemini_key:
            return ("gemini", "", os.getenv("IMDAD_GEMINI_MODEL", "gemini-2.5-flash"), gemini_key)
    if explicit == "local_hf" or (explicit == "auto" and _has_pkg("transformers") and _has_pkg("torch")):
        return ("local_hf", "", os.getenv("IMDAD_LOCAL_LLM_MODEL", "Qwen/Qwen2.5-Coder-1.5B-Instruct"), "")
    return ("stub", "", "", "")


def resolve_asr_mode() -> tuple[str, str, str, str]:
    """Return (provider, base_url, model, api_key) for Urdu speech recognition."""
    load_env_once()
    explicit = os.getenv("IMDAD_ASR_PROVIDER", "auto").strip().lower()
    groq_key = next(iter(groq_keys()), "")
    compat_key = (os.getenv("IMDAD_ASR_API_KEY") or os.getenv("IMDAD_LLM_API_KEY") or "").strip()
    google_key = os.getenv("IMDAD_GOOGLE_SPEECH_KEY", "").strip()

    if explicit in ("stub", "none", "off"):
        return ("stub", "", "", "")
    if explicit == "groq" or (explicit == "auto" and groq_key):
        if groq_key:
            return (
                "openai_compat",
                GROQ_BASE,
                os.getenv("IMDAD_ASR_MODEL", GROQ_PRIMARY_ASR_MODEL),
                groq_key,
            )
    if explicit == "openai_compat" or (explicit == "auto" and compat_key):
        if compat_key:
            return (
                "openai_compat",
                os.getenv("IMDAD_ASR_BASE_URL", "https://api.openai.com/v1").rstrip("/"),
                os.getenv("IMDAD_ASR_MODEL", "whisper-1"),
                compat_key,
            )
    if explicit == "google" or (explicit == "auto" and google_key):
        if google_key:
            return ("google", "", os.getenv("IMDAD_GOOGLE_SPEECH_MODEL", "latest_short"), google_key)
    if explicit == "faster_whisper" or (explicit == "auto" and _has_pkg("faster_whisper")):
        return ("faster_whisper", "", os.getenv("IMDAD_WHISPER_MODEL", "small"), "")
    return ("stub", "", "", "")


def resolve_groq_partial_asr_model(primary_model: str) -> str:
    """Return Groq's fast partial ASR model so partials use a separate rate-limit bucket."""
    load_env_once()
    return os.getenv("IMDAD_ASR_PARTIAL_MODEL", GROQ_PARTIAL_ASR_MODEL).strip() or primary_model
