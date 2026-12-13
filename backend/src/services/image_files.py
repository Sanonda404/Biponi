"""Listing photo files: decide what a file really is and remove private metadata.

No image library is needed: the type comes from the file's own signature (never from the
file name or the browser's Content-Type), and metadata is removed by rewriting the file's
container structure. Pixel data is never decoded or changed.

Removed, because phones put the farm's GPS position, the device and the time in them:
  * JPEG: APP1 (EXIF / XMP), APP13 (IPTC / Photoshop) and COM segments, and anything after
    the end-of-image marker. The EXIF Orientation value is kept in a tiny new EXIF block, so
    photos are not shown sideways.
  * PNG: eXIf, tEXt, iTXt, zTXt and tIME chunks.
  * WebP: EXIF and XMP chunks (and their flags in VP8X).
A file whose structure does not parse is refused.
"""

from __future__ import annotations

import struct
from dataclasses import dataclass

MAX_PHOTO_BYTES = 5 * 1024 * 1024  # after metadata removal; matches migration 003
ACCEPTED_TYPES = ("image/jpeg", "image/png", "image/webp")
EXTENSIONS = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}

E_TYPE = "Use a JPEG, PNG or WebP photo."
E_BROKEN = "This photo could not be read. Try another one."
E_TOO_LARGE = "Each photo can be at most 5 MB."
E_EMPTY = "The photo is empty."


class ImageRejected(ValueError):
    """The file is not an acceptable photo; str(exc) is a user-facing message."""


@dataclass(frozen=True)
class CleanImage:
    data: bytes
    content_type: str
    extension: str


def sniff_type(data: bytes) -> str | None:
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def clean_image(data: bytes) -> CleanImage:
    if not data:
        raise ImageRejected(E_EMPTY)
    content_type = sniff_type(data)
    if content_type is None:
        raise ImageRejected(E_TYPE)
    try:
        if content_type == "image/jpeg":
            cleaned = _clean_jpeg(data)
        elif content_type == "image/png":
            cleaned = _clean_png(data)
        else:
            cleaned = _clean_webp(data)
    except (IndexError, struct.error, ValueError) as exc:
        if isinstance(exc, ImageRejected):
            raise
        raise ImageRejected(E_BROKEN) from None
    if len(cleaned) > MAX_PHOTO_BYTES:
        raise ImageRejected(E_TOO_LARGE)
    return CleanImage(cleaned, content_type, EXTENSIONS[content_type])


# ---------------------------------------------------------------------------
# JPEG
# ---------------------------------------------------------------------------
_JPEG_DROP = {0xE1, 0xED, 0xFE}  # APP1 (EXIF, XMP), APP13 (IPTC), COM
_STANDALONE = set(range(0xD0, 0xD8)) | {0x01}  # RSTn, TEM: no length


def _clean_jpeg(data: bytes) -> bytes:
    out = bytearray(b"\xff\xd8")
    pos = 2
    orientation = None
    inserted = False
    while True:
        if data[pos] != 0xFF:
            raise ValueError("bad marker")
        while data[pos] == 0xFF:  # fill bytes
            pos += 1
        marker = data[pos]
        pos += 1
        if marker in _STANDALONE:
            out += bytes((0xFF, marker))
            continue
        if marker == 0xD9:  # EOI before any image data
            raise ValueError("no image data")
        (length,) = struct.unpack(">H", data[pos:pos + 2])
        if length < 2 or pos + length > len(data):
            raise ValueError("bad segment length")
        segment = data[pos + 2:pos + length]
        if marker == 0xE1 and segment.startswith(b"Exif\x00\x00") and orientation is None:
            orientation = _exif_orientation(segment[6:])
        keep = marker not in _JPEG_DROP
        if not inserted and orientation not in (None, 1) and marker not in (0xE0,):
            # right after SOI/APP0, before the first kept non-APP0 segment
            out += _orientation_app1(orientation)
            inserted = True
        if keep:
            out += bytes((0xFF, marker)) + data[pos:pos + length]
        pos += length
        if marker == 0xDA:
            # Start of scan: image data up to the end-of-image marker is copied as is.
            # (Inside scan data 0xFF is always followed by 0x00 or a restart marker, so the
            # first FF D9 is the real end.) Anything after it is dropped: some phones append
            # extra data there, such as a "motion photo" video or a maker trailer.
            end = data.find(b"\xff\xd9", pos)
            if end < 0:
                raise ValueError("truncated")
            out += data[pos:end + 2]
            return bytes(out)


def _exif_orientation(tiff: bytes) -> int | None:
    try:
        order = {b"II": "<", b"MM": ">"}[tiff[:2]]
        (ifd,) = struct.unpack(order + "I", tiff[4:8])
        (count,) = struct.unpack(order + "H", tiff[ifd:ifd + 2])
        for i in range(min(count, 512)):
            entry = ifd + 2 + 12 * i
            tag, kind, _n = struct.unpack(order + "HHI", tiff[entry:entry + 8])
            if tag == 0x0112 and kind == 3:
                (value,) = struct.unpack(order + "H", tiff[entry + 8:entry + 10])
                return value if 1 <= value <= 8 else None
    except (KeyError, IndexError, struct.error):
        return None
    return None


def _orientation_app1(orientation: int) -> bytes:
    """A minimal EXIF block holding only the Orientation tag (no GPS, device or time)."""
    tiff = b"MM\x00\x2a" + struct.pack(">I", 8) + struct.pack(">H", 1)
    tiff += struct.pack(">HHIHH", 0x0112, 3, 1, orientation, 0) + struct.pack(">I", 0)
    payload = b"Exif\x00\x00" + tiff
    return b"\xff\xe1" + struct.pack(">H", len(payload) + 2) + payload


# ---------------------------------------------------------------------------
# PNG
# ---------------------------------------------------------------------------
_PNG_DROP = {b"eXIf", b"tEXt", b"iTXt", b"zTXt", b"tIME"}


def _clean_png(data: bytes) -> bytes:
    out = bytearray(data[:8])
    pos = 8
    seen_ihdr = False
    while pos < len(data):
        (length,) = struct.unpack(">I", data[pos:pos + 4])
        kind = data[pos + 4:pos + 8]
        end = pos + 12 + length
        if end > len(data) or not kind.isalpha():
            raise ValueError("bad chunk")
        if not seen_ihdr and kind != b"IHDR":
            raise ValueError("IHDR first")
        seen_ihdr = True
        if kind not in _PNG_DROP:
            out += data[pos:end]
        pos = end
        if kind == b"IEND":
            return bytes(out)
    raise ValueError("no IEND")


# ---------------------------------------------------------------------------
# WebP
# ---------------------------------------------------------------------------
_WEBP_DROP = {b"EXIF", b"XMP "}


def _clean_webp(data: bytes) -> bytes:
    (riff_size,) = struct.unpack("<I", data[4:8])
    total = riff_size + 8
    if total > len(data) or riff_size < 4:
        raise ValueError("bad RIFF size")
    body = bytearray()
    pos = 12
    has_image = False
    while pos + 8 <= total:
        kind = data[pos:pos + 4]
        (size,) = struct.unpack("<I", data[pos + 4:pos + 8])
        end = pos + 8 + size + (size & 1)
        if pos + 8 + size > total:
            raise ValueError("bad chunk")
        chunk = bytearray(data[pos:min(end, total)])
        if kind == b"VP8X" and size >= 1:
            chunk[8] &= ~0x0C & 0xFF  # clear the EXIF (0x08) and XMP (0x04) flags
        if kind in (b"VP8 ", b"VP8L", b"ANMF"):
            has_image = True
        if kind not in _WEBP_DROP:
            body += chunk
        pos = end
    if not has_image:
        raise ValueError("no image data")
    return b"RIFF" + struct.pack("<I", len(body) + 4) + b"WEBP" + bytes(body)
