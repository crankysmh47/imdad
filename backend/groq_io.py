"""Shared Groq credential rollover and bounded organization cooldown."""

import random
from collections import Counter
from threading import Lock
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.request import urlopen

from backend.config import groq_keys, GROQ_BASE

_lock = Lock()
_cooldown = {}
_rejected = set()
_stats = Counter()
_asr_lock = Lock()


def open_inference(request, *, timeout, model, speech=False, partial=False):
    if not request.full_url.startswith(GROQ_BASE + "/"):
        return urlopen(request, timeout=timeout)
    if speech and not _asr_lock.acquire(blocking=not partial, **({} if partial else {"timeout": 1})):
        with _lock:
            _stats["skipped_partial" if partial else "speech_busy"] += 1
        raise OSError("Speech provider busy")
    try:
        return _open_groq(request, timeout, model, partial)
    finally:
        if speech:
            _asr_lock.release()


def _open_groq(request, timeout, model, partial):
    expires = monotonic() + timeout
    for key in groq_keys():
        with _lock:
            if key in _rejected:
                continue
        for attempt in range(2):
            with _lock:
                wait = _cooldown.get(model, 0) - monotonic()
            if wait > 0:
                delay = wait + random.uniform(0.02, 0.12)
                if partial or delay + 0.25 >= expires - monotonic():
                    raise OSError("Groq rate limit cooldown")
                sleep(delay)
            remaining = expires - monotonic()
            if remaining <= 0:
                raise OSError("Groq request expired")
            try:
                request.add_header("Authorization", f"Bearer {key}")
                return urlopen(request, timeout=remaining)
            except HTTPError as error:
                if error.code == 401:
                    with _lock:
                        _rejected.add(key)
                        _stats["rejected_credentials"] += 1
                    error.close()
                    break
                if error.code != 429:
                    raise
                try:
                    retry = max(0.1, float(error.headers.get("Retry-After", "2")))
                except ValueError:
                    retry = 2
                error.close()
                with _lock:
                    _cooldown[model] = max(_cooldown.get(model, 0), monotonic() + retry)
                    _stats["throttled"] += 1
                if partial or attempt == 1:
                    raise OSError("Groq throttled")
    raise OSError("No valid Groq credential")
