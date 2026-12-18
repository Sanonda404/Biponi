"""Media storage on a serverless host (the API is deployed on Vercel).

A Vercel function has a read-only disk (apart from a /tmp that belongs to one short-lived
instance), so the "local" media folder can never work there: every chat photo and voice message
failed with "The file could not be saved". These tests pin the fix:

* on a serverless host, media is never stored locally: without a bucket, uploads are off and the
  startup log and the 503 message say why;
* per-file limits stay under Vercel's 4.5 MB request body limit;
* signed media links verify on every instance (a key derived from the service-role key when
  MEDIA_URL_SECRET is unset), so attachments still open after a refresh or a cold start;
* a refused Supabase upload logs Supabase's own reason ("Bucket not found"), never a secret.
"""

import logging

import httpx
import pytest

from src.core import config as config_module
from src.services import media_storage

MEDIA_ENV = ("MEDIA_STORAGE", "MEDIA_BUCKET", "MEDIA_URL_SECRET", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY",
             "VERCEL", "AWS_LAMBDA_FUNCTION_NAME", "MEDIA_MAX_IMAGE_MB", "MEDIA_MAX_VIDEO_MB", "MEDIA_MAX_AUDIO_MB")


@pytest.fixture
def make_config(monkeypatch):
    # The developer's own backend/.env must not decide these tests.
    monkeypatch.setattr(config_module, "load_dotenv", lambda *a, **k: None)
    for name in MEDIA_ENV:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("DATABASE_URL", "sqlite://")

    def make(**env: str) -> config_module.Config:
        for name, value in env.items():
            monkeypatch.setenv(name, value)
        return config_module.Config()

    return make


def test_a_serverless_host_never_stores_media_on_its_disk(make_config):
    vercel = make_config(VERCEL="1")
    assert vercel.MEDIA_STORAGE == "off"
    assert "MEDIA_BUCKET" in vercel.media_unavailable_reason
    # asked for explicitly, the local folder is still refused there
    assert make_config(VERCEL="1", MEDIA_STORAGE="local").MEDIA_STORAGE == "off"


def test_a_serverless_host_with_a_bucket_uses_it(make_config):
    cfg = make_config(VERCEL="1", MEDIA_BUCKET="biponi-media", SUPABASE_URL="https://example.supabase.co",
                      SUPABASE_SERVICE_ROLE_KEY="service-key")
    assert cfg.MEDIA_STORAGE == "supabase" and cfg.media_unavailable_reason is None


def test_development_keeps_the_local_folder_and_its_limits(make_config):
    cfg = make_config()
    assert cfg.MEDIA_STORAGE == "local" and cfg.media_unavailable_reason is None
    assert cfg.MEDIA_LIMITS.video_bytes == 50 * 1024 * 1024 and cfg.MEDIA_LIMITS.audio_bytes == 10 * 1024 * 1024


def test_serverless_upload_limits_stay_under_the_request_body_limit(make_config):
    limits = make_config(VERCEL="1", MEDIA_MAX_VIDEO_MB="100").MEDIA_LIMITS
    cap = config_module.SERVERLESS_UPLOAD_MB * 1024 * 1024
    assert cap < 4.5 * 1024 * 1024
    assert limits.image_bytes <= cap and limits.audio_bytes <= cap and limits.video_bytes <= cap


def test_links_verify_on_every_instance_without_a_configured_secret(make_config, monkeypatch):
    first = make_config(SUPABASE_URL="https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY="service-key")
    monkeypatch.setattr(media_storage, "get_config", lambda: first)
    path = media_storage.signed_path("4f9f6c1e-0000-4000-8000-000000000001", now=1_000_000)
    # another instance: a fresh process secret, the same service key
    monkeypatch.setattr(media_storage, "_process_secret", b"another-instance" * 2)
    second = make_config(SUPABASE_URL="https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY="service-key")
    monkeypatch.setattr(media_storage, "get_config", lambda: second)
    assert media_storage.signed_path("4f9f6c1e-0000-4000-8000-000000000001", now=1_000_000) == path
    # a configured MEDIA_URL_SECRET still wins
    third = make_config(MEDIA_URL_SECRET="a-long-random-secret")
    monkeypatch.setattr(media_storage, "get_config", lambda: third)
    assert media_storage.signed_path("4f9f6c1e-0000-4000-8000-000000000001", now=1_000_000) != path


def test_a_refused_upload_logs_supabases_reason_and_no_secret(caplog):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(400, json={"statusCode": "404", "error": "Bucket not found", "message": "Bucket not found"})

    storage = media_storage.SupabaseMediaStorage("https://example.supabase.co", "service-key-123", "biponi-media",
                                                 client=httpx.Client(transport=httpx.MockTransport(handler)))
    with caplog.at_level(logging.WARNING, logger="src.services.media_storage"):
        with pytest.raises(media_storage.MediaStorageError):
            storage.put(media_storage.new_key("jpg"), b"data", "image/jpeg")
    assert "Bucket not found" in caplog.text and "HTTP 400" in caplog.text
    assert "service-key-123" not in caplog.text
