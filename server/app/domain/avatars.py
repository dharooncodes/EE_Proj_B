# Author:      Wajid Ali Saleem Chaudhry
# Description: Profile picture rules — the size limit and the real file
#              type, read from the file's first bytes. Only PNG, JPEG
#              and WebP pass; anything else (SVG, HTML, GIF...) doesn't.

from app.domain.errors import DomainError

# The browser shrinks pictures to 256x256 first, so this is generous;
# it also stays under the API's 100 KB body limit (S13)
MAX_AVATAR_BYTES = 96 * 1024

# Magic numbers at the start of each allowed format
_PNG = b"\x89PNG\r\n\x1a\n"
_JPEG = b"\xff\xd8\xff"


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


# The type to store a picture under; raises when it is empty, too big,
# or not really a PNG, JPEG or WebP
def check_avatar(data: bytes) -> str:
    if not data:
        raise DomainError("INVALID_IMAGE", "The picture is empty")
    if len(data) > MAX_AVATAR_BYTES:
        raise DomainError("IMAGE_TOO_LARGE", "The picture is too large")
    content_type = sniff_image(data)
    if content_type is None:
        raise DomainError("INVALID_IMAGE", "Use a PNG, JPEG or WebP picture")
    return content_type
