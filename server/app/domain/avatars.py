# Author:      Wajid Ali Saleem Chaudhry
# Description: Profile picture rules — the size limits, the real file
#              type, and a fresh re-encode that drops EXIF/GPS and any
#              bytes hidden after the image. Only PNG, JPEG and WebP in.

from io import BytesIO

from PIL import Image, ImageOps

from app.domain.errors import DomainError

# The browser shrinks pictures to 256x256 first, so this is generous;
# it also stays under the API's 100 KB body limit (S13)
MAX_AVATAR_BYTES = 96 * 1024

# Largest width or height accepted, read from the header before any
# pixels are decoded, so a tiny file can't unpack into a huge bitmap
MAX_AVATAR_SIDE = 512

# Stored pictures are shrunk to fit this square, like the browser does
AVATAR_SIDE = 256
STORED_TYPE = "image/webp"
WEBP_QUALITY = 85

# Magic numbers at the start of each allowed format
_PNG = b"\x89PNG\r\n\x1a\n"
_JPEG = b"\xff\xd8\xff"

# Pillow decoders allowed to open an upload; nothing else is tried
_FORMATS = ("PNG", "JPEG", "WEBP")


# The image type the bytes really are, or None if not an allowed one
def sniff_image(data: bytes) -> str | None:
    if data.startswith(_PNG):
        return "image/png"
    if data.startswith(_JPEG):
        return "image/jpeg"
    # RIFF....WEBP
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


# Width and height from a WebP's first chunk header (VP8X canvas, lossy
# VP8 or lossless VP8L), or None when it isn't one of those. Read here
# because Pillow's WebP decoder allocates the canvas when it opens it.
def _webp_size(data: bytes) -> tuple[int, int] | None:
    kind, body = data[12:16], data[20:30]
    if len(body) < 10:
        return None
    if kind == b"VP8X":
        width = int.from_bytes(body[4:7], "little") + 1
        return width, int.from_bytes(body[7:10], "little") + 1
    if kind == b"VP8 " and body[3:6] == b"\x9d\x01\x2a":
        width = int.from_bytes(body[6:8], "little") & 0x3FFF
        return width, int.from_bytes(body[8:10], "little") & 0x3FFF
    if kind == b"VP8L" and body[0] == 0x2F:
        bits = int.from_bytes(body[1:5], "little")
        return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    return None


# Refuse a picture whose header says it is too many pixels
def _check_side(size: tuple[int, int]) -> None:
    if max(size) > MAX_AVATAR_SIDE:
        raise DomainError("IMAGE_TOO_LARGE", "The picture is too many pixels")


# Decode the picture and write it out again as a small WebP; returns
# the new bytes. Raises when it won't decode or is too many pixels.
def _reencode(data: bytes, content_type: str) -> bytes:
    if content_type == "image/webp":
        size = _webp_size(data)
        if size is None:
            raise DomainError("INVALID_IMAGE", "The picture can't be read")
        _check_side(size)
    try:
        with Image.open(BytesIO(data), formats=_FORMATS) as img:
            _check_side(img.size)
            # Turn phone photos upright before the EXIF tag is dropped
            upright = ImageOps.exif_transpose(img)
            mode = "RGBA" if upright.has_transparency_data else "RGB"
            pixels = upright.convert(mode)
        pixels.thumbnail((AVATAR_SIDE, AVATAR_SIDE))
        out = BytesIO()
        # A new file from bare pixels: no EXIF, ICC, XMP or trailing bytes
        pixels.save(out, "WEBP", quality=WEBP_QUALITY)
    except DomainError:
        raise
    except Image.DecompressionBombError as err:
        raise DomainError(
            "IMAGE_TOO_LARGE", "The picture is too many pixels"
        ) from err
    # Untrusted bytes: Pillow raises many types (OSError, SyntaxError,
    # EOFError, ValueError...), and any of them means a bad file
    except Exception as err:
        raise DomainError("INVALID_IMAGE", "The picture can't be read") from err
    return out.getvalue()


# The stored type and bytes for a picture; raises when it is empty,
# too big, or not really a PNG, JPEG or WebP
def check_avatar(data: bytes) -> tuple[str, bytes]:
    if not data:
        raise DomainError("INVALID_IMAGE", "The picture is empty")
    if len(data) > MAX_AVATAR_BYTES:
        raise DomainError("IMAGE_TOO_LARGE", "The picture is too large")
    content_type = sniff_image(data)
    if content_type is None:
        raise DomainError("INVALID_IMAGE", "Use a PNG, JPEG or WebP picture")
    return STORED_TYPE, _reencode(data, content_type)
