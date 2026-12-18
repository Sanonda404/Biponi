"""Listing photos without Supabase Storage: the local photo folder (development).

Without SUPABASE_URL and the service-role key, while MEDIA_STORAGE is "local" (the default
then), listing photos are kept in MEDIA_LOCAL_DIR/listing-photos and served publicly by
GET /api/listing-photos/... (they are public in the Supabase bucket too). The photo API, its
checks and the listing_media rows are exactly the ones used with Supabase.

The first tests need no database; the API round trip needs PostgreSQL (BIPONI_PG_TEST_URL).
"""

from __future__ import annotations

import re

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from src.core import config as config_module
from src.main import app
from src.services import photo_storage
from src.services.photo_storage import (
    LocalPhotoStorage,
    StorageError,
    SupabasePhotoStorage,
    _local_origin,
    get_photo_storage,
)
from tests.pg_support import add_listing_reviewer, build_database, requires_postgres
from tests.photo_support import SECRET, jpeg, png, webp
from tests.test_listing_publishing import B, F, F2, FARMER, FARMER_2, BUYER, SEED, call, create, upload

LISTING = "40000000-0000-4000-8000-0000000000aa"
NAME = "0f8fad5b-d9cb-469f-a165-70867728950e"


@pytest.fixture
def local(monkeypatch, tmp_path):
    """Photo storage as on a developer machine: no Supabase, local media folder in tmp_path."""
    config = config_module.get_config()
    monkeypatch.setattr(config, "SUPABASE_URL", None)
    monkeypatch.setattr(config, "SUPABASE_SERVICE_ROLE_KEY", None)
    monkeypatch.setattr(config, "MEDIA_STORAGE", "local")
    monkeypatch.setattr(config, "MEDIA_LOCAL_DIR", str(tmp_path))
    monkeypatch.setattr(photo_storage, "_storage", None)
    return tmp_path / "listing-photos"


# ---------------------------------------------------------------------------
# the storage itself
# ---------------------------------------------------------------------------
def test_upload_list_url_and_delete(tmp_path):
    storage = LocalPhotoStorage(tmp_path, "http://127.0.0.1:8000/")
    path = f"listings/{LISTING}/{NAME}.jpg"
    storage.upload(path, b"jpeg-bytes", "image/jpeg")
    assert (tmp_path / path).read_bytes() == b"jpeg-bytes"
    assert storage.public_url(path) == f"http://127.0.0.1:8000/api/listing-photos/{path}"

    folder, = storage.list("listings")
    assert folder.path == f"listings/{LISTING}" and folder.is_folder
    item, = storage.list(folder.path)
    assert item.path == path and not item.is_folder and item.created_at is not None

    with pytest.raises(StorageError):  # a file is never overwritten (x-upsert: false)
        storage.upload(path, b"other", "image/jpeg")
    assert (tmp_path / path).read_bytes() == b"jpeg-bytes"
    assert not list((tmp_path / "listings" / LISTING).glob("*.part"))

    storage.delete([path])
    assert not (tmp_path / path).exists() and storage.list(folder.path) == []
    storage.delete([path])  # deleting twice is harmless


@pytest.mark.parametrize("path", [
    "../evil.jpg",
    f"listings/{LISTING}/../../../evil.jpg",
    f"listings/{LISTING}/{NAME}.php",
    f"listings/{LISTING}/{NAME}.JPG",
    f"other/{LISTING}/{NAME}.jpg",
    f"listings/not-a-uuid/{NAME}.jpg",
    f"listings/{LISTING}/{NAME}",
    f"/listings/{LISTING}/{NAME}.jpg",
])
def test_only_paths_the_services_make_are_used(tmp_path, path):
    storage = LocalPhotoStorage(tmp_path, "http://127.0.0.1:8000")
    with pytest.raises(StorageError):
        storage.upload(path, b"x", "image/jpeg")
    assert storage.local_file(path) is None
    assert not any(tmp_path.parent.glob("evil.jpg"))


def test_listing_prefixes_are_checked(tmp_path):
    storage = LocalPhotoStorage(tmp_path, "http://127.0.0.1:8000")
    for prefix in ("..", "listings/..", "/etc", f"listings/{LISTING}/{NAME}.jpg"):
        with pytest.raises(StorageError):
            storage.list(prefix)
    assert storage.list("reviews") == []  # nothing stored yet


@pytest.mark.parametrize(("host", "port", "expected"), [
    ("127.0.0.1", 8000, "http://127.0.0.1:8000"),
    ("localhost", 8001, "http://localhost:8001"),
    ("192.168.0.12", 8000, "http://192.168.0.12:8000"),  # a phone on the same Wi-Fi
    ("evil.example", 8000, "http://127.0.0.1:8000"),     # a forged Host header is not trusted
    ("8.8.8.8", 9000, "http://127.0.0.1:9000"),
])
def test_photo_urls_point_at_this_machine(host, port, expected):
    class BaseUrl:  # the parts of starlette's URL that are used
        def __init__(self):
            self.hostname, self.port = host, port

        def __str__(self):
            return f"http://{host}:{port}/"

    class FakeRequest:
        base_url = BaseUrl()

    assert _local_origin(FakeRequest()) == expected
    assert _local_origin(None) == "http://127.0.0.1:8000"


def test_which_storage_is_used(local, monkeypatch):
    config = config_module.get_config()
    assert isinstance(get_photo_storage(), LocalPhotoStorage)
    monkeypatch.setattr(config, "MEDIA_STORAGE", "off")
    assert get_photo_storage() is None  # MEDIA_STORAGE=off turns photo uploads off too
    monkeypatch.setattr(config, "SUPABASE_URL", "https://project.supabase.co")
    monkeypatch.setattr(config, "SUPABASE_SERVICE_ROLE_KEY", "service-role-key")
    assert isinstance(get_photo_storage(), SupabasePhotoStorage)  # Supabase always wins
    assert "service-role-key" not in repr(get_photo_storage())


# ---------------------------------------------------------------------------
# serving
# ---------------------------------------------------------------------------
def test_local_photos_are_served_publicly_with_safe_headers(local, monkeypatch):
    path = f"listings/{LISTING}/{NAME}.png"
    LocalPhotoStorage(local, "http://127.0.0.1:8000").upload(path, b"png-bytes", "image/png")
    client = TestClient(app)
    response = client.get(f"/api/listing-photos/{path}")  # no login: photos are public
    assert response.status_code == 200 and response.content == b"png-bytes"
    assert response.headers["content-type"] == "image/png"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in response.headers["content-security-policy"]
    assert "immutable" in response.headers["cache-control"]

    for bad in (f"listings/{LISTING}/{NAME}.php", f"listings/{LISTING}/{'1' * 8}.png",
                f"secrets/{LISTING}/{NAME}.png", f"listings/{LISTING}/..%2F..%2Fx.png"):
        assert client.get(f"/api/listing-photos/{bad}").status_code == 404, bad

    config = config_module.get_config()  # with Supabase configured, nothing is served from disk
    monkeypatch.setattr(config, "SUPABASE_URL", "https://project.supabase.co")
    monkeypatch.setattr(config, "SUPABASE_SERVICE_ROLE_KEY", "service-role-key")
    assert client.get(f"/api/listing-photos/{path}").status_code == 404


# ---------------------------------------------------------------------------
# the photo API end to end, with the real local folder (PostgreSQL)
# ---------------------------------------------------------------------------
@requires_postgres
def test_photos_upload_persist_serve_and_delete_through_the_api(local, pg_engine, pg_client_factory):
    build_database(pg_engine, SEED)
    with pg_engine.begin() as conn:  # the same users as test_listing_publishing
        conn.execute(text(f"UPDATE users SET firebase_uid = CASE user_id WHEN '{FARMER}' THEN 'uid-farmer'"
                          f" WHEN '{FARMER_2}' THEN 'uid-farmer-2' WHEN '{BUYER}' THEN 'uid-buyer' END"))
    add_listing_reviewer(pg_engine)
    client, _ = pg_client_factory(pg_engine)
    listing_id = create(client).json()["listing_id"]

    policy = call(client, "GET", f"/api/farmer/listings/{listing_id}/photos/upload-policy", F).json()
    assert policy["enabled"] and policy["can_upload"] and policy["reason"] is None
    assert policy["remaining"] == 6 and policy["accepted_types"] == ["image/jpeg", "image/png", "image/webp"]

    first = upload(client, listing_id, jpeg(1))
    assert first.status_code == 201, first.text
    second = upload(client, listing_id, png(2), name="b.png", ctype="image/png")
    third = upload(client, listing_id, webp(3), name="c.webp", ctype="image/webp")
    assert second.status_code == 201 and third.status_code == 201
    items = third.json()["items"]
    assert [p["content_type"] for p in items] == ["image/jpeg", "image/png", "image/webp"]
    assert third.json()["remaining"] == 3

    # The same picture again is not stored twice.
    again = upload(client, listing_id, jpeg(1))
    assert again.status_code == 200 and len(again.json()["items"]) == 3
    files = sorted(p.relative_to(local).as_posix() for p in local.rglob("*") if p.is_file())
    assert len(files) == 3 and all(f.startswith(f"listings/{listing_id}/") for f in files)

    # Every URL is absolute, served by this API, and the stored file has no private metadata.
    for photo in items:
        match = re.fullmatch(r"http://127\.0\.0\.1:8000(/api/listing-photos/listings/[0-9a-f-]+/[0-9a-f-]+\.(jpg|png|webp))",
                             photo["url"])
        assert match, photo["url"]
        served = client.get(match.group(1))
        assert served.status_code == 200 and served.headers["content-type"] == photo["content_type"]
        assert SECRET not in served.content

    # A later visit (a page refresh) gets the same photos, and buyers see them once approved.
    listed = call(client, "GET", f"/api/farmer/listings/{listing_id}/photos", F).json()
    assert [p["url"] for p in listed["items"]] == [p["url"] for p in items]
    detail = call(client, "GET", f"/api/listings/{listing_id}", B).json()
    assert [p["url"] for p in detail["photos"]] == [p["url"] for p in items]

    # Removing a photo removes its file too; the others keep their order.
    removed = call(client, "DELETE", f"/api/farmer/listings/{listing_id}/photos/{items[0]['media_id']}", F)
    assert removed.status_code == 200 and [p["media_id"] for p in removed.json()["items"]] == \
        [items[1]["media_id"], items[2]["media_id"]]
    assert len([p for p in local.rglob("*") if p.is_file()]) == 2
    assert client.get(re.sub(r"^http://[^/]+", "", items[0]["url"])).status_code == 404

    # The six-photo limit holds with local storage too.
    for seed in range(10, 14):
        assert upload(client, listing_id, jpeg(seed)).status_code == 201
    full = upload(client, listing_id, jpeg(20))
    assert full.status_code == 409 and "at most 6 photos" in full.json()["detail"]
    assert len([p for p in local.rglob("*") if p.is_file()]) == 6

    # Another farmer cannot add photos to this listing.
    assert upload(client, listing_id, jpeg(30), token=F2).status_code == 404
