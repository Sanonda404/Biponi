"""What an uploaded photo, video or voice recording really is (migration 013).

The type is decided from the file's own first bytes, never from its name or the browser's
Content-Type, and only these are accepted:

    image  JPEG, PNG, WebP      metadata (GPS, device, time) removed by image_files.clean_image,
                                orientation kept; pixels are not re-encoded (no image library)
    video  MP4, QuickTime, WebM played by the browser as uploaded; the poster image is made on
                                the uploader's device and checked like a photo
    audio  WebM/Opus, Ogg/Opus, what MediaRecorder produces: Chrome, Edge and Firefox record
           MP4/AAC, MP3         WebM or Ogg, Safari records MP4

Anything else (an executable renamed .jpg, an HTML page, a Matroska file, a truncated header)
is refused with a message the app shows as it is. Sizes are checked by the router while it
reads (it never reads more than the limit plus one byte).
"""

from __future__ import annotations

from dataclasses import dataclass

from src.services.image_files import ImageRejected, clean_image

KINDS = ("image", "video", "audio")

E_VIDEO_TYPE = "Use an MP4, MOV or WebM video."
E_AUDIO_TYPE = "This voice recording format is not supported. Please record again."
E_IMAGE_TOO_LARGE = "Each photo can be at most {mb} MB."
E_VIDEO_TOO_LARGE = "Each video can be at most {mb} MB."
E_AUDIO_TOO_LARGE = "A voice message can be at most {mb} MB."
E_EMPTY = "The file is empty."
E_DURATION = "The {what} must be between 1 second and {limit}."


class MediaRejected(ValueError):
    """The file is not acceptable; str(exc) is a user-facing message. unsupported=True means
    a wrong type (415), otherwise a bad or too large file (413/422)."""

    def __init__(self, message: str, *, unsupported: bool = False, too_large: bool = False):
        super().__init__(message)
        self.unsupported = unsupported
        self.too_large = too_large


@dataclass(frozen=True)
class CheckedFile:
    kind: str
    mime_type: str
    extension: str
    data: bytes


def _iso_brand(data: bytes) -> bytes | None:
    """The major brand of an ISO base media file (MP4, MOV, M4A), or None."""
    if len(data) >= 12 and data[4:8] == b"ftyp":
        return data[8:12]
    return None


def _ebml_doctype(data: bytes) -> bytes | None:
    """'webm' / 'matroska' for an EBML file, or None."""
    if data[:4] != b"\x1a\x45\xdf\xa3":
        return None
    head = data[:64]
    for doctype in (b"webm", b"matroska"):
        if doctype in head:
            return doctype
    return b""


def sniff_video(data: bytes) -> tuple[str, str] | None:
    brand = _iso_brand(data)
    if brand is not None:
        if brand == b"qt  ":
            return "video/quicktime", "mov"
        if brand in (b"M4A ", b"M4B ", b"M4P "):
            return None  # audio-only MP4
        return "video/mp4", "mp4"
    if _ebml_doctype(data) == b"webm":
        return "video/webm", "webm"
    return None


def sniff_audio(data: bytes) -> tuple[str, str] | None:
    if _ebml_doctype(data) == b"webm":
        return "audio/webm", "webm"
    if data[:4] == b"OggS":
        return "audio/ogg", "ogg"
    if _iso_brand(data) is not None and _iso_brand(data) != b"qt  ":
        return "audio/mp4", "m4a"
    if data[:3] == b"ID3" or (len(data) >= 2 and data[0] == 0xFF and data[1] & 0xE0 == 0xE0):
        return "audio/mpeg", "mp3"
    return None


def check_file(kind: str, data: bytes, *, max_bytes: int) -> CheckedFile:
    """The checked (and for photos, cleaned) file, or MediaRejected."""
    if not data:
        raise MediaRejected(E_EMPTY)
    mb = max_bytes // (1024 * 1024)
    if kind == "image":
        if len(data) > max_bytes:
            raise MediaRejected(E_IMAGE_TOO_LARGE.format(mb=mb), too_large=True)
        try:
            clean = clean_image(data)
        except ImageRejected as exc:
            message = str(exc)
            raise MediaRejected(message, unsupported=message.startswith("Use a")) from None
        if len(clean.data) > max_bytes:
            raise MediaRejected(E_IMAGE_TOO_LARGE.format(mb=mb), too_large=True)
        return CheckedFile("image", clean.content_type, clean.extension, clean.data)
    if kind == "video":
        if len(data) > max_bytes:
            raise MediaRejected(E_VIDEO_TOO_LARGE.format(mb=mb), too_large=True)
        found = sniff_video(data)
        if found is None:
            raise MediaRejected(E_VIDEO_TYPE, unsupported=True)
        return CheckedFile("video", found[0], found[1], data)
    if kind == "audio":
        if len(data) > max_bytes:
            raise MediaRejected(E_AUDIO_TOO_LARGE.format(mb=mb), too_large=True)
        found = sniff_audio(data)
        if found is None:
            raise MediaRejected(E_AUDIO_TYPE, unsupported=True)
        return CheckedFile("audio", found[0], found[1], data)
    raise MediaRejected("Unknown media kind.", unsupported=True)


def check_duration(kind: str, seconds: float | None, *, limit: int) -> float | None:
    """The reported length of a video or voice message (from the browser), within the limit.

    The length comes from the uploader's device (the server does not decode media); it is
    only used for display, and the file size limit is what actually bounds the upload."""
    if kind == "image":
        return None
    if seconds is None:
        if kind == "audio":
            raise MediaRejected(E_DURATION.format(what="voice message", limit=_limit_text(limit)))
        return None
    if not (0.5 <= seconds <= limit):
        what = "voice message" if kind == "audio" else "video"
        raise MediaRejected(E_DURATION.format(what=what, limit=_limit_text(limit)))
    return round(seconds, 2)


def _limit_text(seconds: int) -> str:
    if seconds % 60 == 0:
        minutes = seconds // 60
        return f"{minutes} minute" + ("s" if minutes != 1 else "")
    return f"{seconds} seconds"
