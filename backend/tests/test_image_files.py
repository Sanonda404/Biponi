"""Photo file checks: the real type comes from the bytes, private metadata is removed."""

from __future__ import annotations

import struct

import pytest

from src.services.image_files import (
    E_BROKEN,
    E_EMPTY,
    E_TOO_LARGE,
    E_TYPE,
    MAX_PHOTO_BYTES,
    ImageRejected,
    _exif_orientation,
    clean_image,
    sniff_type,
)
from tests.photo_support import SECRET, jpeg, png, webp


def test_type_comes_from_the_bytes():
    assert sniff_type(jpeg()) == "image/jpeg"
    assert sniff_type(png()) == "image/png"
    assert sniff_type(webp()) == "image/webp"
    for data in (b"GIF89a....", b"<html><script>alert(1)</script>", b"%PDF-1.7", b"RIFF\x00\x00\x00\x00WAVE"):
        assert sniff_type(data) is None
        with pytest.raises(ImageRejected, match=E_TYPE):
            clean_image(data)


def test_jpeg_metadata_is_removed_but_orientation_kept():
    original = jpeg(orientation=6)
    cleaned = clean_image(original)
    assert cleaned.content_type == "image/jpeg" and cleaned.extension == "jpg"
    assert SECRET not in cleaned.data  # EXIF, XMP, IPTC, comment and the appended trailer
    assert b"MOTION-PHOTO" not in cleaned.data
    assert cleaned.data.startswith(b"\xff\xd8") and cleaned.data.endswith(b"\xff\xd9")
    # exactly one EXIF block, holding only the orientation
    assert cleaned.data.count(b"Exif\x00\x00") == 1
    start = cleaned.data.index(b"Exif\x00\x00") + 6
    assert _exif_orientation(cleaned.data[start:start + 26]) == 6
    # image data is unchanged
    scan = original[original.index(b"\xff\xda"):original.index(b"\xff\xd9") + 2]
    assert cleaned.data.endswith(scan)
    assert clean_image(cleaned.data).data == cleaned.data  # cleaning is stable


def test_jpeg_without_rotation_gets_no_exif():
    cleaned = clean_image(jpeg(orientation=1))
    assert b"Exif" not in cleaned.data
    assert b"Exif" not in clean_image(jpeg(orientation=None)).data


def test_png_and_webp_metadata_is_removed():
    cleaned_png = clean_image(png())
    assert cleaned_png.content_type == "image/png" and SECRET not in cleaned_png.data
    assert b"tEXt" not in cleaned_png.data and b"eXIf" not in cleaned_png.data
    assert b"IDAT" in cleaned_png.data and cleaned_png.data.endswith(b"IEND\x00\x00\x00\x00")

    cleaned_webp = clean_image(webp())
    data = cleaned_webp.data
    assert cleaned_webp.content_type == "image/webp" and SECRET not in data
    assert b"EXIF" not in data and b"XMP " not in data
    assert struct.unpack("<I", data[4:8])[0] == len(data) - 8  # RIFF size rewritten
    assert data[20] & 0x0C == 0  # VP8X flags for EXIF / XMP cleared


@pytest.mark.parametrize("broken", [
    jpeg()[:40],  # cut inside the headers
    jpeg(trailer=b"")[:-2],  # no end-of-image marker
    b"\xff\xd8\xff\xe0\x00\x01",  # impossible segment length
    png()[:30],  # no IEND
    b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\x00IEND\x00\x00\x00\x00",  # no IHDR
    b"RIFF\xff\xff\xff\x7fWEBPVP8 ",  # size beyond the file
    b"RIFF\x0c\x00\x00\x00WEBPEXIF\x00\x00\x00\x00",  # no image chunk
])
def test_broken_files_are_refused(broken):
    with pytest.raises(ImageRejected, match=E_BROKEN):
        clean_image(broken)


def test_empty_and_too_large():
    with pytest.raises(ImageRejected, match=E_EMPTY):
        clean_image(b"")
    with pytest.raises(ImageRejected, match=E_TOO_LARGE):
        clean_image(jpeg(scan_size=MAX_PHOTO_BYTES + 10))
