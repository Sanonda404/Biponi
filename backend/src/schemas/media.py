"""Photos, videos and voice messages (migration 013)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

MediaKind = Literal["image", "video", "audio"]
PostKind = Literal["listing", "buy_request"]


class _Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class MediaOut(_Out):
    """One file. url / poster_url / download_url are signed API paths that expire (prefix the
    API base URL); fetch the list again for fresh ones."""
    asset_id: UUID
    kind: MediaKind
    mime_type: str
    size_bytes: int
    duration_seconds: float | None = None
    url: str
    poster_url: str | None = None
    download_url: str
    position: int | None = None
    created_at: datetime
    can_delete: bool = False


class MediaRules(_Out):
    """What may be uploaded now (shown next to the picker, and enforced by the server)."""
    storage_available: bool
    accepts_images: bool
    accepts_videos: bool
    photos_left: int
    videos_left: int
    max_photos: int
    max_videos: int
    image_max_mb: int
    video_max_mb: int
    audio_max_mb: int
    video_max_seconds: int
    voice_max_seconds: int
    can_edit: bool
    reason: str | None = None


class PostMediaOut(_Out):
    items: list[MediaOut]
    rules: MediaRules


class MediaOrderIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    asset_ids: list[UUID] = Field(min_length=1, max_length=30)
