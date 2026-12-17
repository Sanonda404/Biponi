"""Photos, videos and voice messages (migration 013) against a REAL throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Storage is the real local
folder backend in a temporary directory (no network); Firebase is mocked (fake_verifier).
Covers: optional media on listings and buy requests, owner-only changes, file checks (type
from the bytes, size, length), chat photo / video / voice messages, private links, duplicate
sends, failed uploads leaving nothing behind, and deleting your own message.
"""

from __future__ import annotations

import re
from datetime import date, timedelta
from urllib.parse import parse_qs, urlparse

import pytest
from sqlalchemy import text

from src.main import app
from src.services import media_storage
from src.services.media_storage import LocalMediaStorage, MediaStorageError, get_media_storage
from tests.photo_support import jpeg, png
from tests.pg_support import requires_postgres
from tests.test_trade_postgres import B, B2, BUYER, CANCELLED, F, F2, POTATO, call, start
from tests.test_trade_postgres import trade  # noqa: F401  (fixture)

pytestmark = requires_postgres

MP4 = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom" + b"\x00" * 200
WEBM_AUDIO = b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\x82\x84webm" + b"\x00" * 200
EXE = b"MZ\x90\x00" + b"\x00" * 300  # a Windows program, whatever its name says
HTML = b"<html><script>alert(1)</script></html>"
REQUEST = "30000000-0000-4000-8000-000000000001"


@pytest.fixture
def media(trade, tmp_path):  # noqa: F811
    client, Session = trade
    storage = LocalMediaStorage(str(tmp_path / "store"))
    app.dependency_overrides[get_media_storage] = lambda: storage
    with Session() as db:
        db.execute(text(
            "INSERT INTO buy_requests (request_id, buyer_id, crop_id, quantity_kg, price_low, price_high,"
            " delivery_union_id, delivery_address, needed_by, bids_close_at, catchment_level)"
            f" VALUES ('{REQUEST}', '{BUYER}', 1, 500, 20, 26, 1001, 'Dhanmondi, Dhaka',"
            f" '{date.today() + timedelta(days=10)}', now() + interval '5 days', 'country')"))
        db.commit()
    try:
        yield client, Session, storage, tmp_path / "store"
    finally:
        app.dependency_overrides.pop(get_media_storage, None)


def upload(client, path, token, kind, data, *, name="file.bin", ctype="application/octet-stream",
           poster=None, duration=None, **fields):
    files = {"file": (name, data, ctype)}
    if poster is not None:
        files["poster"] = ("poster.jpg", poster, "image/jpeg")
    form = {k: str(v) for k, v in fields.items()}
    if duration is not None:
        form["duration"] = str(duration)
    return call(client, "POST", f"{path}?kind={kind}", token, files=files, data=form)


def stored_files(root):
    return sorted(p for p in root.rglob("*") if p.is_file()) if root.exists() else []


def fetch(client, path):
    return client.get(path)


# ---------------------------------------------------------------------------
# posts
# ---------------------------------------------------------------------------
def test_listings_and_requests_need_no_media(media):
    client, _, _, root = media
    listing = call(client, "GET", f"/api/listings/{POTATO}/media", B)
    assert listing.status_code == 200
    assert listing.json()["items"] == []
    request = call(client, "GET", f"/api/buy-requests/{REQUEST}/media", F)
    assert request.status_code == 200 and request.json()["items"] == []
    rules = call(client, "GET", f"/api/buy-requests/{REQUEST}/media", B).json()["rules"]
    assert rules["can_edit"] is True and rules["photos_left"] == 6 and rules["videos_left"] == 2
    assert stored_files(root) == []


def test_farmer_adds_a_listing_video_with_poster_and_anyone_can_watch(media):
    client, Session, _, root = media
    done = upload(client, f"/api/listings/{POTATO}/media", F, "video", MP4, name="harvest.mp4",
                  ctype="video/mp4", poster=jpeg(1), duration=12.5)
    assert done.status_code == 201, done.text
    item = done.json()["items"][0]
    assert item["kind"] == "video" and item["mime_type"] == "video/mp4" and item["duration_seconds"] == 12.5
    assert item["poster_url"] and item["can_delete"] is True
    assert len(stored_files(root)) == 2  # the video and its poster

    seen = call(client, "GET", f"/api/listings/{POTATO}/media", B).json()["items"][0]
    assert seen["can_delete"] is False
    body = fetch(client, seen["url"])
    assert body.status_code == 200 and body.content == MP4
    assert body.headers["content-type"] == "video/mp4"
    assert body.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in body.headers["content-security-policy"]
    part = client.get(seen["url"], headers={"Range": "bytes=0-9"})
    assert part.status_code == 206 and part.content == MP4[:10]
    assert fetch(client, seen["poster_url"]).headers["content-type"] == "image/jpeg"
    assert "attachment" in fetch(client, seen["download_url"]).headers["content-disposition"]

    # Listing photos keep their own flow: a photo here is refused.
    photo = upload(client, f"/api/listings/{POTATO}/media", F, "image", jpeg(2), ctype="image/jpeg")
    assert photo.status_code == 422


def test_only_the_owner_changes_post_media(media):
    client, _, _, root = media
    path = f"/api/listings/{POTATO}/media"
    assert upload(client, path, F2, "video", MP4).status_code == 403   # another farmer
    assert upload(client, path, B, "video", MP4).status_code == 403    # a buyer (not a farmer)
    assert upload(client, path, None, "video", MP4).status_code == 401
    assert stored_files(root) == []
    added = upload(client, path, F, "video", MP4).json()["items"][0]
    assert call(client, "DELETE", f"{path}/{added['asset_id']}", F2).status_code == 403
    assert call(client, "PUT", f"{path}/order", F2, json={"asset_ids": [added["asset_id"]]}).status_code == 403
    # A request belongs to its buyer only.
    req = f"/api/buy-requests/{REQUEST}/media"
    assert upload(client, req, B2, "image", jpeg(3), ctype="image/jpeg").status_code == 403
    assert upload(client, req, F, "image", jpeg(3), ctype="image/jpeg").status_code == 403
    # A closed listing cannot change.
    assert upload(client, f"/api/listings/{CANCELLED}/media", F, "video", MP4).status_code == 409


def test_buyer_request_photos_videos_reorder_and_delete(media):
    client, Session, _, root = media
    path = f"/api/buy-requests/{REQUEST}/media"
    first = upload(client, path, B, "image", jpeg(4), name="ref.jpg", ctype="image/jpeg")
    assert first.status_code == 201, first.text
    second = upload(client, path, B, "image", png(5), name="ref.png", ctype="image/png")
    video = upload(client, path, B, "video", MP4, name="quality.mp4", ctype="video/mp4")
    items = video.json()["items"]
    assert [i["kind"] for i in items] == ["image", "image", "video"]
    assert second.json()["items"][1]["mime_type"] == "image/png"
    # Photo metadata (the farm's GPS position) is removed before storing.
    stored = fetch(client, items[0]["url"]).content
    assert b"GPS" not in stored and b"SECRET" not in stored

    ids = [i["asset_id"] for i in items]
    order = call(client, "PUT", f"{path}/order", B, json={"asset_ids": [ids[2], ids[0], ids[1]]})
    assert [i["asset_id"] for i in order.json()["items"]] == [ids[2], ids[0], ids[1]]
    assert call(client, "PUT", f"{path}/order", B, json={"asset_ids": [ids[0]]}).status_code == 422

    before = len(stored_files(root))
    gone = call(client, "DELETE", f"{path}/{ids[0]}", B)
    assert gone.status_code == 200 and len(gone.json()["items"]) == 2
    assert len(stored_files(root)) == before - 1
    assert fetch(client, items[0]["url"]).status_code == 404  # the link no longer serves it


def test_invalid_and_oversized_files_are_refused(media, monkeypatch):
    client, _, _, root = media
    path = f"/api/buy-requests/{REQUEST}/media"
    # The name and Content-Type say photo; the bytes say program / web page.
    assert upload(client, path, B, "image", EXE, name="crop.jpg", ctype="image/jpeg").status_code == 415
    assert upload(client, path, B, "video", HTML, name="clip.mp4", ctype="video/mp4").status_code == 415
    assert upload(client, path, B, "image", b"", name="x.jpg", ctype="image/jpeg").status_code == 422
    assert upload(client, path, B, "image", jpeg(6)[:40], ctype="image/jpeg").status_code == 422  # truncated
    assert upload(client, path, B, "video", MP4, duration=99999).status_code == 422
    assert upload(client, path, B, "music", MP4).status_code == 422
    from src.core import config as config_module
    limits = config_module.get_config().MEDIA_LIMITS
    monkeypatch.setattr(limits, "video_bytes", 100)
    big = upload(client, path, B, "video", MP4)
    assert big.status_code == 413 and "at most" in big.json()["detail"]
    assert stored_files(root) == []


def test_post_limits_are_enforced(media, monkeypatch):
    client, _, _, _ = media
    from src.core import config as config_module
    monkeypatch.setattr(config_module.get_config().MEDIA_LIMITS, "videos_per_post", 1)
    path = f"/api/buy-requests/{REQUEST}/media"
    assert upload(client, path, B, "video", MP4).status_code == 201
    second = upload(client, path, B, "video", MP4)
    assert second.status_code == 409 and "most videos" in second.json()["detail"]


def test_links_are_signed_and_expire(media):
    client, _, _, _ = media
    item = upload(client, f"/api/listings/{POTATO}/media", F, "video", MP4).json()["items"][0]
    url = urlparse(item["url"])
    query = parse_qs(url.query)
    # Another asset id with the same signature, or a changed expiry, is refused.
    other = url.path.replace(item["asset_id"], "00000000-0000-4000-8000-000000000000")
    assert client.get(f"{other}?{url.query}").status_code == 403
    later = int(query["exp"][0]) + 600
    assert client.get(f"{url.path}?exp={later}&sig={query['sig'][0]}").status_code == 403
    assert client.get(f"{url.path}?exp={query['exp'][0]}&sig={'0' * 40}").status_code == 403
    assert not media_storage.verify(item["asset_id"], "file", int(query["exp"][0]), query["sig"][0], False,
                                    now=int(query["exp"][0]) + 1)
    # The download link is a different signature (it cannot be turned into an inline one).
    assert client.get(f"{url.path}?{url.query}&download=1").status_code == 403


def test_storage_keys_cannot_leave_the_folder(tmp_path):
    storage = LocalMediaStorage(str(tmp_path))
    for key in ("../secret.txt", "media/2026/12/../../x.jpg", "/etc/passwd", "media/2026/12/abc.exe"):
        with pytest.raises(MediaStorageError):
            storage.put(key, b"x", "image/jpeg")


# ---------------------------------------------------------------------------
# chat
# ---------------------------------------------------------------------------
@pytest.fixture
def chat(media):
    client, Session, storage, root = media
    thread = start(client).json()["thread_id"]
    return client, Session, storage, root, thread


def messages(client, token, thread):
    response = call(client, "GET", f"/api/negotiations/{thread}/messages", token)
    assert response.status_code == 200, response.text
    return [m for m in response.json()["items"] if m["sender"] != "system"]


def test_text_messages_still_work_and_retries_do_not_duplicate(chat):
    client, _, _, _, thread = chat
    key = "6f1c3d2e-0000-4000-8000-000000000001"
    first = call(client, "POST", f"/api/negotiations/{thread}/messages", B, json={"body": "Hello", "client_message_id": key})
    again = call(client, "POST", f"/api/negotiations/{thread}/messages", B, json={"body": "Hello", "client_message_id": key})
    assert first.status_code == 201 and again.status_code == 201
    assert first.json()["message_id"] == again.json()["message_id"]
    plain = call(client, "POST", f"/api/negotiations/{thread}/messages", F, json={"body": "Hi"})
    assert plain.status_code == 201 and plain.json()["message_type"] == "text"
    texts = [m for m in messages(client, F, thread) if m["message_type"] == "text"]
    assert [m["body"] for m in texts] == ["Hello", "Hi"]


def test_photo_video_and_voice_messages(chat):
    client, _, _, root, thread = chat
    base = f"/api/negotiations/{thread}/messages/media"
    photo = upload(client, base, B, "image", jpeg(7), ctype="image/jpeg", caption="Like this quality")
    assert photo.status_code == 201, photo.text
    assert photo.json()["message_type"] == "image" and photo.json()["body"] == "Like this quality"
    video = upload(client, base, F, "video", MP4, poster=jpeg(8), duration=8)
    assert video.json()["message_type"] == "video" and video.json()["media"]["poster_url"]
    voice = upload(client, base, B, "audio", WEBM_AUDIO, name="voice.webm", ctype="audio/webm", duration=4.2)
    assert voice.status_code == 201, voice.text
    assert voice.json()["message_type"] == "voice"
    assert voice.json()["media"]["duration_seconds"] == 4.2 and voice.json()["media"]["mime_type"] == "audio/webm"

    seen = messages(client, F, thread)
    kinds = [m["message_type"] for m in seen]
    assert kinds[-3:] == ["image", "video", "voice"]
    assert client.get(seen[-1]["media"]["url"]).content == WEBM_AUDIO
    # A voice message needs its length; a voice "file" that is a photo is refused.
    assert upload(client, base, B, "audio", WEBM_AUDIO).status_code == 422
    assert upload(client, base, B, "audio", jpeg(9), duration=3).status_code == 415
    assert len(stored_files(root)) == 4  # photo, video, poster, voice


def test_only_participants_send_read_and_download(chat):
    client, _, _, root, thread = chat
    base = f"/api/negotiations/{thread}/messages/media"
    sent = upload(client, base, B, "image", jpeg(10), ctype="image/jpeg").json()
    # Buyer 2 is not in this negotiation: cannot send, list or get links.
    assert upload(client, base, B2, "image", jpeg(11), ctype="image/jpeg").status_code == 404
    assert call(client, "GET", f"/api/negotiations/{thread}/messages", B2).status_code == 404
    assert call(client, "DELETE", f"/api/negotiations/{thread}/messages/{sent['message_id']}", B2).status_code == 404
    assert len(stored_files(root)) == 1
    # Without the signed query a file cannot be fetched, even knowing its id.
    asset = re.search(r"/api/media/([0-9a-f-]+)/", sent["media"]["url"]).group(1)
    assert client.get(f"/api/media/{asset}/file").status_code == 422
    assert client.get(f"/api/media/{asset}/file?exp=9999999999&sig=abc").status_code == 403


def test_failed_upload_leaves_no_message_and_no_file(chat):
    client, Session, storage, root, thread = chat

    class Broken(LocalMediaStorage):
        def put(self, key, data, content_type):
            raise MediaStorageError("down")

    app.dependency_overrides[get_media_storage] = lambda: Broken(str(root))
    try:
        failed = upload(client, f"/api/negotiations/{thread}/messages/media", B, "image", jpeg(12), ctype="image/jpeg")
    finally:
        app.dependency_overrides[get_media_storage] = lambda: storage
    assert failed.status_code == 502
    with Session() as db:
        assert db.execute(text("SELECT count(*) FROM chat_messages WHERE media_asset_id IS NOT NULL")).scalar_one() == 0
        assert db.execute(text("SELECT count(*) FROM media_assets")).scalar_one() == 0
    assert stored_files(root) == []
    # And with storage switched off the API says so instead of failing silently.
    app.dependency_overrides[get_media_storage] = lambda: None
    try:
        off = upload(client, f"/api/negotiations/{thread}/messages/media", B, "image", jpeg(12), ctype="image/jpeg")
    finally:
        app.dependency_overrides[get_media_storage] = lambda: storage
    assert off.status_code == 503


def test_duplicate_media_send_returns_the_first_message(chat):
    client, Session, _, root, thread = chat
    key = "6f1c3d2e-0000-4000-8000-000000000002"
    base = f"/api/negotiations/{thread}/messages/media"
    first = upload(client, base, B, "audio", WEBM_AUDIO, duration=3, client_message_id=key)
    again = upload(client, base, B, "audio", WEBM_AUDIO, duration=3, client_message_id=key)
    assert first.status_code == 201 and again.status_code == 201
    assert first.json()["message_id"] == again.json()["message_id"]
    with Session() as db:
        assert db.execute(text("SELECT count(*) FROM media_assets")).scalar_one() == 1
    assert len(stored_files(root)) == 1


def test_people_delete_only_their_own_messages(chat):
    client, _, _, root, thread = chat
    sent = upload(client, f"/api/negotiations/{thread}/messages/media", B, "image", jpeg(13), ctype="image/jpeg").json()
    path = f"/api/negotiations/{thread}/messages/{sent['message_id']}"
    assert call(client, "DELETE", path, F).status_code == 403  # the farmer did not send it
    done = call(client, "DELETE", path, B)
    assert done.status_code == 200 and done.json()["deleted"] is True and done.json()["media"] is None
    assert stored_files(root) == []
    assert client.get(sent["media"]["url"]).status_code == 404
    shown = [m for m in messages(client, F, thread) if m["message_id"] == sent["message_id"]][0]
    assert shown["deleted"] is True and shown["media"] is None
    assert call(client, "DELETE", path, B).status_code == 200  # idempotent


def test_closed_negotiation_takes_no_new_media(chat):
    client, Session, _, root, thread = chat
    with Session() as db:
        db.execute(text("UPDATE negotiation_threads SET status = 'closed' WHERE thread_id = :t"), {"t": thread})
        db.commit()
    closed = upload(client, f"/api/negotiations/{thread}/messages/media", B, "image", jpeg(14), ctype="image/jpeg")
    assert closed.status_code == 409
    assert stored_files(root) == []
