"""A model's own picture: a square PNG kept beside the model's data, in place of its letter."""

from __future__ import annotations

import io
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

from irodori_tts.desktop.messages import BusinessError, fmt, t

from .storage import identity

AVATAR_FILE = "avatar.png"
AVATAR_SIZE = 256
# The picture shown for cropping: large enough to crop from, small enough to send quickly.
PREVIEW_SIZE = 1024
IMAGE_FORMATS = {"PNG", "JPEG", "WEBP", "BMP"}


def avatar_version(folder: Path | None) -> str | None:
    """Changes whenever the picture in folder does, so a client knows to fetch it again; None
    without a picture."""
    if folder is None:
        return None
    try:
        return str((folder / AVATAR_FILE).stat().st_mtime_ns)
    except OSError:
        return None


def open_image(path: Path) -> Image.Image:
    """The image at path, upright (as its EXIF orientation says) and in RGBA."""
    try:
        with Image.open(path) as image:
            if image.format not in IMAGE_FORMATS:
                raise UnidentifiedImageError
            image.seek(0)
            upright = ImageOps.exif_transpose(image)
            return upright.convert("RGBA")
    except (OSError, UnidentifiedImageError, ValueError):
        raise BusinessError(t("avatars.not_an_image", name=fmt(path.name, "", -1))) from None


def preview_png(path: Path) -> bytes:
    """The image, at most PREVIEW_SIZE on its long side, as PNG bytes."""
    image = open_image(path)
    image.thumbnail((PREVIEW_SIZE, PREVIEW_SIZE), Image.Resampling.LANCZOS)
    stream = io.BytesIO()
    image.save(stream, "PNG")
    return stream.getvalue()


def write_avatar(source: Path, box: tuple[float, float, float, float], folder: Path) -> None:
    """Crop box (left, top, width, height, each a fraction of the upright image's width or
    height) out of source, scale it to AVATAR_SIZE square and save it as folder's picture."""
    left, top, width, height = box
    if not (0 <= left < 1 and 0 <= top < 1 and 0 < width and 0 < height):
        raise BusinessError(t("avatars.bad_crop"))
    image = open_image(source)
    pixels = (
        round(left * image.width),
        round(top * image.height),
        round(min(left + width, 1) * image.width),
        round(min(top + height, 1) * image.height),
    )
    if pixels[2] - pixels[0] < 1 or pixels[3] - pixels[1] < 1:
        raise BusinessError(t("avatars.bad_crop"))
    picture = image.crop(pixels).resize((AVATAR_SIZE, AVATAR_SIZE), Image.Resampling.LANCZOS)
    folder.mkdir(parents=True, exist_ok=True)
    temporary = folder / f".{AVATAR_FILE}.{identity()}.tmp"
    try:
        picture.save(temporary, "PNG")
        temporary.replace(folder / AVATAR_FILE)
    finally:
        temporary.unlink(missing_ok=True)


def remove_avatar(folder: Path) -> None:
    (folder / AVATAR_FILE).unlink(missing_ok=True)
