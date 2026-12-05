# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for profile picture checks — real file type
#              from the first bytes, size limits, and the re-encode that
#              strips metadata and hidden bytes.

from io import BytesIO

import pytest
from PIL import Image

from app.domain.avatars import (
    AVATAR_SIDE,
    MAX_AVATAR_BYTES,
    MAX_AVATAR_SIDE,
    check_avatar,
    sniff_image,
)
from tests.domain.helpers import raises_domain
from tests.images import (
    animated_webp,
    make_image,
    noisy_image,
    png_claiming,
    png_with_broken_chunk,
    with_webp_canvas,
)

PNG = make_image("PNG")
JPEG = make_image("JPEG")
WEBP = make_image("WEBP")

# EXIF tag ids: Orientation, and the pointer to the GPS block
ORIENTATION = 0x0112
GPS_IFD = 0x8825


# Open stored bytes back up as a Pillow image
def opened(data: bytes) -> Image.Image:
    img = Image.open(BytesIO(data))
    img.load()
    return img


# The three allowed formats are recognised from their bytes
@pytest.mark.parametrize(
    ("data", "kind"),
    [(PNG, "image/png"), (JPEG, "image/jpeg"), (WEBP, "image/webp")],
)
def test_sniffs_allowed_types(data, kind):
    assert sniff_image(data) == kind


# Every allowed format is stored as a fresh WebP
@pytest.mark.parametrize("data", [PNG, JPEG, WEBP])
def test_stores_webp(data):
    kind, clean = check_avatar(data)
    assert kind == "image/webp"
    assert opened(clean).format == "WEBP"


# SVG, HTML, GIF and a RIFF that isn't WebP are all refused
@pytest.mark.parametrize(
    "data",
    [
        b"<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>",
        b"<!doctype html><script>alert(1)</script>",
        make_image("GIF"),
        b"RIFF\x10\x00\x00\x00WAVEfmt ",
    ],
)
def test_refuses_other_types(data):
    assert sniff_image(data) is None
    with raises_domain("INVALID_IMAGE"):
        check_avatar(data)


# A WebP whose compressed data is garbage after its headers
def corrupt_webp() -> bytes:
    webp = noisy_image("WEBP", (64, 64))
    return webp[:40] + b"\xff" * (len(webp) - 40)


RIFF = b"RIFF\x10\x00\x00\x00WEBP"


# Right magic bytes but no real picture behind them, or a picture that
# breaks part-way through decoding, are refused (not a server error)
@pytest.mark.parametrize(
    "data",
    [
        b"\x89PNG\r\n\x1a\n" + b"\x00" * 20,
        RIFF + b"VP8 ",
        RIFF + b"VP8 " + b"\x00" * 20,
        RIFF + b"VP8L" + b"\x00" * 20,
        RIFF + b"ALPH" + b"\x00" * 20,
        PNG[: len(PNG) // 2],
        png_with_broken_chunk(),
        corrupt_webp(),
    ],
    ids=[
        "png-magic-only",
        "webp-short",
        "vp8-bad-start",
        "vp8l-bad-signature",
        "webp-unknown-chunk",
        "png-truncated",
        "png-broken-chunk",
        "webp-corrupt-data",
    ],
)
def test_refuses_fake_or_broken_images(data):
    with raises_domain("INVALID_IMAGE"):
        check_avatar(data)


# Empty and oversized files are refused
def test_size_limits():
    with raises_domain("INVALID_IMAGE"):
        check_avatar(b"")
    with raises_domain("IMAGE_TOO_LARGE"):
        check_avatar(PNG + b"\x00" * MAX_AVATAR_BYTES)


# A small file that unpacks into too many pixels is refused from its
# header (a decompression bomb), at the edge and past it
def test_pixel_cap():
    edge = make_image("PNG", (MAX_AVATAR_SIDE, 1))
    assert opened(check_avatar(edge)[1]).size == (AVATAR_SIDE, 1)
    for size in [(MAX_AVATAR_SIDE + 1, 1), (1, MAX_AVATAR_SIDE + 1)]:
        with raises_domain("IMAGE_TOO_LARGE"):
            check_avatar(make_image("PNG", size))


# Every WebP header kind is checked before Pillow opens it: lossy,
# lossless and animated (VP8X canvas), at the edge and past it
@pytest.mark.parametrize(
    "build",
    [
        lambda w, h: make_image("WEBP", (w, h)),
        lambda w, h: make_image("WEBP", (w, h), lossless=True),
        lambda w, h: with_webp_canvas(animated_webp((2, 2)), w, h),
    ],
    ids=["lossy", "lossless", "animated"],
)
def test_webp_pixel_cap(build):
    assert check_avatar(build(MAX_AVATAR_SIDE, 2))[0] == "image/webp"
    for size in [(MAX_AVATAR_SIDE + 1, 2), (2, MAX_AVATAR_SIDE + 1)]:
        with raises_domain("IMAGE_TOO_LARGE"):
            check_avatar(build(*size))


# A tiny animated WebP claiming a huge canvas is refused unopened
def test_webp_canvas_bomb():
    with raises_domain("IMAGE_TOO_LARGE"):
        check_avatar(with_webp_canvas(animated_webp(), 10_000, 10_000))


# A tiny PNG claiming hundreds of millions of pixels is a 413, not a
# server error (Pillow's own bomb check fires before ours)
def test_png_header_bomb():
    with raises_domain("IMAGE_TOO_LARGE"):
        check_avatar(png_claiming(20_000, 20_000))


# Only the first frame of an animation is kept
def test_animation_keeps_first_frame():
    stored = opened(check_avatar(animated_webp())[1])
    assert getattr(stored, "n_frames", 1) == 1
    red, green, blue = stored.getpixel((0, 0))[:3]
    assert red > 240 and green < 15 and blue < 15  # lossy: near red


# Pictures bigger than the stored square are shrunk, keeping the ratio
def test_shrinks_to_avatar_size():
    _, clean = check_avatar(make_image("JPEG", (400, 200)))
    assert opened(clean).size == (AVATAR_SIDE, AVATAR_SIDE // 2)


# EXIF (with GPS) is dropped, and the orientation it held is applied
def test_strips_exif_and_applies_orientation():
    exif = Image.Exif()
    exif[ORIENTATION] = 6  # rotate 90° clockwise to view
    exif.get_ifd(GPS_IFD)[2] = (51.0, 30.0, 0.0)  # GPSLatitude
    photo = make_image("JPEG", (40, 20), exif=exif)
    assert GPS_IFD in opened(photo).getexif()

    stored = opened(check_avatar(photo)[1])
    assert not stored.getexif()
    assert "exif" not in stored.info
    assert stored.size == (20, 40)


# Bytes hidden after the image (a polyglot) don't survive
def test_drops_trailing_payload():
    payload = b"<script>alert(1)</script>"
    _, clean = check_avatar(PNG + payload)
    assert payload not in clean


# Transparency in a PNG is kept, from an alpha channel or a tRNS chunk
def test_keeps_transparency():
    _, clean = check_avatar(make_image("PNG", mode="RGBA"))
    assert opened(clean).mode == "RGBA"
    grey = BytesIO()
    Image.new("L", (8, 8), 0).save(grey, "PNG", transparency=0)
    assert opened(check_avatar(grey.getvalue())[1]).mode == "RGBA"
