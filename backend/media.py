"""Small, case-scoped scene photos and recorded voice playback."""

import base64
import binascii
import io
import warnings
from hashlib import sha256

from fastapi import HTTPException

MAX_IMAGE = 4 * 1024 * 1024
MAX_PHOTOS = 4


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
