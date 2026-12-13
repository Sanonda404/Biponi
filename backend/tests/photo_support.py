"""Test helpers for listing photos: tiny image files with private metadata, and a fake Storage.

The image builders produce structurally valid containers (what image_files parses); the
pixel data is filler, which is fine because nothing decodes it.
"""

from __future__ import annotations

import struct
from datetime import datetime, timezone

from src.services.photo_storage import StorageError, StoredObject

SECRET = b"GPS 23.81N 90.41E Pixel-8 2026:01:02"  # stands in for EXIF/XMP/text metadata


def _segment(marker: int, payload: bytes) -> bytes:
    return bytes((0xFF, marker)) + struct.pack(">H", len(payload) + 2) + payload


def exif_payload(orientation: int | None = 6) -> bytes:
    entries = []
    if orientation is not None:
        entries.append(struct.pack("<HHIHH", 0x0112, 3, 1, orientation, 0))
    entries.append(struct.pack("<HHII", 0x010F, 2, len(SECRET), 0))  # Make (value elsewhere)
    ifd = struct.pack("<H", len(entries)) + b"".join(entries) + struct.pack("<I", 0)
    return b"Exif\x00\x00" + b"II*\x00" + struct.pack("<I", 8) + ifd + SECRET


def jpeg(seed: int = 0, *, orientation: int | None = 6, trailer: bytes = b"MOTION-PHOTO-VIDEO" + SECRET,
         scan_size: int = 64) -> bytes:
    scan = bytes((seed + i) % 251 for i in range(scan_size)).replace(b"\xff", b"\xfe")
    return (
        b"\xff\xd8"
        + _segment(0xE0, b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00")
        + _segment(0xE1, exif_payload(orientation))
        + _segment(0xE1, b"http://ns.adobe.com/xap/1.0/\x00<x:xmpmeta>" + SECRET + b"</x:xmpmeta>")
        + _segment(0xED, b"Photoshop 3.0\x00" + SECRET)
        + _segment(0xFE, b"comment " + SECRET)
        + _segment(0xDB, b"\x00" + bytes(64))
        + _segment(0xC0, b"\x08\x00\x10\x00\x10\x01\x01\x11\x00")
        + _segment(0xDA, b"\x01\x01\x00\x00\x3f\x00")
        + scan
        + b"\xff\xd9"
        + trailer
    )


def _png_chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + b"\x00\x00\x00\x00"


def png(seed: int = 0) -> bytes:
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", struct.pack(">IIBBBBB", 16, 16, 8, 2, 0, 0, 0))
        + _png_chunk(b"tEXt", b"Comment\x00" + SECRET)
        + _png_chunk(b"eXIf", exif_payload()[6:])
        + _png_chunk(b"IDAT", bytes((seed + i) % 256 for i in range(40)))
        + _png_chunk(b"IEND", b"")
    )


def _riff_chunk(kind: bytes, data: bytes) -> bytes:
    return kind + struct.pack("<I", len(data)) + data + (b"\x00" if len(data) % 2 else b"")


def webp(seed: int = 0) -> bytes:
    body = (
        _riff_chunk(b"VP8X", bytes((0x0C, 0, 0, 0)) + b"\x0f\x00\x00\x0f\x00\x00")
        + _riff_chunk(b"VP8 ", bytes((seed + i) % 256 for i in range(31)))
        + _riff_chunk(b"EXIF", exif_payload()[6:])
        + _riff_chunk(b"XMP ", b"<x:xmpmeta>" + SECRET + b"</x:xmpmeta>")
    )
    return b"RIFF" + struct.pack("<I", len(body) + 4) + b"WEBP" + body


class FakeStorage:
    """In-memory stand-in for SupabasePhotoStorage."""

    def __init__(self):
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.deleted: list[str] = []
        self.fail_upload = False
        self.fail_delete = False
        self.during_upload = None  # callable run after a successful upload (to simulate races)

    def upload(self, path: str, data: bytes, content_type: str) -> None:
        if self.fail_upload:
            raise StorageError("Photo storage upload failed (HTTP 500).")
        assert path not in self.objects, "objects are never overwritten"
        self.objects[path] = (data, content_type)
        if self.during_upload is not None:
            hook, self.during_upload = self.during_upload, None
            hook()

    def delete(self, paths: list[str]) -> None:
        if self.fail_delete:
            raise StorageError("Photo storage delete failed (HTTP 500).")
        for path in paths:
            self.objects.pop(path, None)
            self.deleted.append(path)

    def list(self, prefix: str) -> list[StoredObject]:
        now = datetime.now(timezone.utc)
        return [StoredObject(path, False, now) for path in self.objects if path.startswith(prefix)]

    def public_url(self, path: str) -> str:
        return f"https://storage.test/storage/v1/object/public/listing-photos/{path}"
