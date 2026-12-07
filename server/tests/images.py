# Author:      Wajid Ali Saleem Chaudhry
# Description: Test helper — builds small real PNG, JPEG and WebP files
#              in memory, and hand-crafted broken or oversized ones, for
#              the profile picture tests.

import struct
import zlib
from io import BytesIO

from PIL import Image

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


# A solid-colour picture of the given size, encoded in the given format
def make_image(
    fmt: str = "PNG",
    size: tuple[int, int] = (64, 64),
    mode: str = "RGB",
    **save_args,
) -> bytes:
    colour = (200, 30, 30, 128) if mode == "RGBA" else (200, 30, 30)
    out = BytesIO()
    Image.new(mode, size, colour).save(out, fmt, **save_args)
    return out.getvalue()


# A noisy picture, so its compressed data spans many bytes
def noisy_image(fmt: str, size: tuple[int, int] = (200, 200)) -> bytes:
    out = BytesIO()
    Image.effect_noise(size, 64).convert("RGB").save(out, fmt)
    return out.getvalue()


# A two-frame animated WebP, which Pillow writes with a VP8X header
def animated_webp(size: tuple[int, int] = (64, 64)) -> bytes:
    first, second = (Image.new("RGB", size, c) for c in ("red", "blue"))
    out = BytesIO()
    first.save(out, "WEBP", save_all=True, append_images=[second])
    return out.getvalue()


# The same file with its VP8X canvas size rewritten (frames unchanged)
def with_webp_canvas(webp: bytes, width: int, height: int) -> bytes:
    canvas = (width - 1).to_bytes(3, "little")
    return webp[:24] + canvas + (height - 1).to_bytes(3, "little") + webp[30:]


# A PNG's chunks as (type, data) pairs, in file order
def png_chunks(png: bytes) -> list[tuple[bytes, bytes]]:
    chunks, at = [], len(PNG_SIGNATURE)
    while at < len(png):
        (length,) = struct.unpack(">I", png[at : at + 4])
        chunks.append((png[at + 4 : at + 8], png[at + 8 : at + 8 + length]))
        at += 12 + length
    return chunks


# A PNG file from (type, data) chunks, with valid lengths and CRCs
def build_png(chunks: list[tuple[bytes, bytes]]) -> bytes:
    out = PNG_SIGNATURE
    for kind, data in chunks:
        crc = struct.pack(">I", zlib.crc32(kind + data))
        out += struct.pack(">I", len(data)) + kind + data + crc
    return out


# A 1x1 PNG whose header claims the given size (a decompression bomb)
def png_claiming(width: int, height: int) -> bytes:
    (_, ihdr), *rest = png_chunks(make_image("PNG", (1, 1)))
    return build_png(
        [(b"IHDR", struct.pack(">II", width, height) + ihdr[8:])] + rest
    )


# A PNG whose image data is split over two chunks, the second with a
# garbage type, so it opens but fails part-way through decoding
def png_with_broken_chunk() -> bytes:
    chunks = png_chunks(noisy_image("PNG", (100, 100)))
    data = b"".join(d for kind, d in chunks if kind == b"IDAT")
    head = [c for c in chunks if c[0] not in (b"IDAT", b"IEND")]
    half = len(data) // 2
    return build_png(
        [*head, (b"IDAT", data[:half]), (b"I\x00AT", data[half:])]
        + [(b"IEND", b"")]
    )
