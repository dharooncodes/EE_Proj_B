# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for profile picture checks — real file type
#              from the first bytes, and the size limit.

import pytest

from app.domain.avatars import MAX_AVATAR_BYTES, check_avatar, sniff_image
from tests.domain.helpers import raises_domain

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 20
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 20
WEBP = b"RIFF\x10\x00\x00\x00WEBPVP8 " + b"\x00" * 20


# The three allowed formats are recognised from their bytes
@pytest.mark.parametrize(
    ("data", "kind"),
    [(PNG, "image/png"), (JPEG, "image/jpeg"), (WEBP, "image/webp")],
)
def test_sniffs_allowed_types(data, kind):
    assert sniff_image(data) == kind
    assert check_avatar(data) == kind


# SVG, HTML, GIF and a RIFF that isn't WebP are all refused
@pytest.mark.parametrize(
    "data",
    [
        b"<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>",
        b"<!doctype html><script>alert(1)</script>",
        b"GIF89a" + b"\x00" * 20,
        b"RIFF\x10\x00\x00\x00WAVEfmt ",
    ],
)
def test_refuses_other_types(data):
    assert sniff_image(data) is None
    with raises_domain("INVALID_IMAGE"):
        check_avatar(data)


# Empty and oversized pictures are refused
def test_size_limits():
    with raises_domain("INVALID_IMAGE"):
        check_avatar(b"")
    with raises_domain("IMAGE_TOO_LARGE"):
        check_avatar(PNG + b"\x00" * MAX_AVATAR_BYTES)
