"""Small, case-scoped scene photos and recorded voice playback."""

import base64
import binascii
import io
import warnings
import wave
from hashlib import sha256

from fastapi import HTTPException, Request

MAX_IMAGE = 4 * 1024 * 1024
MAX_PHOTOS = 4
MAX_VOICE_BYTES = 1_920_000


async def read_voice_note(request: Request) -> bytes:
    payload = bytearray()
    async for chunk in request.stream():
        payload.extend(chunk)
        if len(payload) > MAX_VOICE_BYTES + 44:
            raise HTTPException(413, "Keep recordings under one minute.")
    try:
        with wave.open(io.BytesIO(payload)) as clip:
            if (clip.getnchannels(), clip.getsampwidth(), clip.getframerate()) != (1, 2, 16000):
                raise ValueError("Unexpected audio format")
            pcm = clip.readframes(clip.getnframes())
            if not pcm or len(pcm) > MAX_VOICE_BYTES or len(pcm) % 2:
                raise ValueError("Invalid sample count")
            return pcm
    except (ValueError, wave.Error, EOFError) as error:
        raise HTTPException(422, "Record a message before sending it.") from error


def scene_photo(data):
    from PIL import Image, ImageOps, UnidentifiedImageError

    encoded = data.get("image")
    if not isinstance(encoded, str) or len(encoded) > ((MAX_IMAGE + 2) // 3) * 4:
        raise HTTPException(413, "Choose an image up to 4 MB.")
    try:
        raw = base64.b64decode(encoded, validate=True)
        if len(raw) > MAX_IMAGE:
            raise HTTPException(413, "Choose an image up to 4 MB.")
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as source:
                if source.width * source.height > 25_000_000:
                    raise HTTPException(413, "Choose a smaller scene image.")
                photo = ImageOps.exif_transpose(source)
                photo.thumbnail((1600, 1600))
                output = io.BytesIO()
                photo.convert("RGB").save(output, "JPEG", quality=84)
    except (binascii.Error, UnidentifiedImageError, OSError, ValueError,
            Image.DecompressionBombWarning, Image.DecompressionBombError) as error:
        raise HTTPException(422, "Choose a valid JPEG, PNG or WebP image.") from error
    content = output.getvalue()
    return sha256(content).hexdigest()[:32], content


def encode_media(content, mime):
    return {"mime": mime, "content": base64.b64encode(content).decode("ascii")}
