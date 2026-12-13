"""Storage client and listing input rules that need no database.

The Supabase client is exercised against httpx.MockTransport: the right calls are made,
objects are never overwritten, and the service-role key never appears in errors, logs or
reprs. No network.
"""

from __future__ import annotations

import json
import logging

import httpx
import pytest
from pydantic import ValidationError

from src.core.config import Config
from src.schemas.marketplace import clean_description
from src.schemas.trade import ListingCreateIn, ListingUpdateIn
from src.services.photo_storage import StorageError, SupabasePhotoStorage

KEY = "service-role-key-must-stay-secret"
BASE = "https://abcd.supabase.co"


def make(handler) -> tuple[SupabasePhotoStorage, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    client = httpx.Client(transport=httpx.MockTransport(record))
    return SupabasePhotoStorage(BASE, KEY, "listing-photos", client=client), seen


def test_upload_delete_list_and_public_url():
    def handler(request):
        if request.url.path.startswith("/storage/v1/object/list/"):
            return httpx.Response(200, json=[
                {"name": "a.jpg", "id": "1", "created_at": "2026-12-01T10:00:00Z"},
                {"name": "sub", "id": None},
            ])
        return httpx.Response(200, json={})

    storage, seen = make(handler)
    storage.upload("listings/x/y.jpg", b"data", "image/jpeg")
    storage.delete(["listings/x/y.jpg"])
    listed = storage.list("listings/x")
    upload, delete, listing = seen
    assert (upload.method, str(upload.url)) == ("POST", f"{BASE}/storage/v1/object/listing-photos/listings/x/y.jpg")
    assert upload.headers["x-upsert"] == "false" and upload.headers["content-type"] == "image/jpeg"
    assert upload.headers["authorization"] == f"Bearer {KEY}" and upload.content == b"data"
    assert (delete.method, str(delete.url)) == ("DELETE", f"{BASE}/storage/v1/object/listing-photos")
    assert json.loads(delete.content) == {"prefixes": ["listings/x/y.jpg"]}
    assert listing.method == "POST" and json.loads(listing.content)["prefix"] == "listings/x"
    assert [(o.path, o.is_folder) for o in listed] == [("listings/x/a.jpg", False), ("listings/x/sub", True)]
    assert storage.public_url("listings/x/y.jpg") == f"{BASE}/storage/v1/object/public/listing-photos/listings/x/y.jpg"


def test_errors_never_reveal_the_key(caplog):
    storage, _ = make(lambda request: httpx.Response(403, text=f"denied for {KEY}"))
    caplog.set_level(logging.DEBUG)
    with pytest.raises(StorageError) as error:
        storage.upload("listings/x/y.jpg", b"data", "image/jpeg")
    assert KEY not in str(error.value) and KEY not in caplog.text and KEY not in repr(storage)

    def offline(request):
        raise httpx.ConnectError("no route", request=request)

    storage, _ = make(offline)
    with pytest.raises(StorageError, match="could not be reached") as error:
        storage.delete(["a"])
    assert KEY not in str(error.value) and error.value.__cause__ is None


def test_bad_configuration_is_refused():
    with pytest.raises(ValueError):
        SupabasePhotoStorage("http://evil.example", KEY, "listing-photos")
    with pytest.raises(ValueError):
        SupabasePhotoStorage(BASE, KEY, "../other")


def test_config_reads_storage_settings_without_showing_them(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("SUPABASE_URL", BASE + "/")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", KEY)
    monkeypatch.delenv("LISTING_PHOTOS_BUCKET", raising=False)
    config = Config()
    assert config.SUPABASE_URL == BASE and config.LISTING_PHOTOS_BUCKET == "listing-photos"
    assert config.photo_storage_configured and KEY not in repr(config)
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "")
    assert not Config().photo_storage_configured


def test_description_cleaning():
    assert clean_description(None) is None
    assert clean_description(" \n\t ") is None
    assert clean_description("a\r\nb\rc") == "a\nb\nc"
    assert clean_description("a\x00b‮c​d") == "abcd"  # control and invisible format characters
    assert clean_description("ক্‍ষ") == "ক্‍ষ"  # ZWJ kept: Bangla conjunct shaping
    assert clean_description("a\n\n\n\n\nb") == "a\n\n\nb"
    assert clean_description("পেয়ারা") == "পেয়ারা"  # NFC
    assert clean_description("line   \nnext") == "line\nnext"


def test_listing_inputs():
    base = {"crop_id": 56, "quantity_kg": "10", "asking_price_per_kg": "35"}
    assert ListingCreateIn(**base).selling_unit.value == "kg"
    assert ListingCreateIn(**base, selling_unit="piece").selling_unit.value == "piece"
    for bad in ({"selling_unit": "maund"}, {"description": "x" * 2001}, {"farmer_id": "x"}, {"photo_url": "x"}):
        with pytest.raises(ValidationError):
            ListingCreateIn(**base, **bad)
    for forbidden in ({"crop_id": 1}, {"selling_unit": "piece"}, {"photos": []}):
        with pytest.raises(ValidationError):
            ListingUpdateIn(**forbidden)
    assert ListingUpdateIn(description=None).model_fields_set == {"description"}
