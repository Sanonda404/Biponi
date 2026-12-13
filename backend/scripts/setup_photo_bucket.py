"""Create or check the Supabase Storage bucket for listing photos.

    python scripts/setup_photo_bucket.py            # check only: prints what it would do
    python scripts/setup_photo_bucket.py --apply    # create the bucket / fix its settings

Reads SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and LISTING_PHOTOS_BUCKET from the environment
or backend/.env. Prints no secrets. The bucket it makes:
  * public = true            -> anyone can READ a photo by its URL (buyers, no login);
  * file_size_limit = 5 MB   -> Storage itself refuses larger objects;
  * allowed_mime_types       -> image/jpeg, image/png, image/webp only.
It creates NO storage.objects policies: without a policy the anon and authenticated roles
cannot upload, change or delete objects, so only the backend (service role) can write.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import httpx
from dotenv import load_dotenv

BACKEND = Path(__file__).resolve().parents[1]
WANTED = {
    "public": True,
    "file_size_limit": 5 * 1024 * 1024,
    "allowed_mime_types": ["image/jpeg", "image/png", "image/webp"],
}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="create or update the bucket (default: check only)")
    args = parser.parse_args(argv)

    load_dotenv(BACKEND / ".env")
    url = (os.getenv("SUPABASE_URL") or "").strip().rstrip("/")
    key = (os.getenv("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    bucket = (os.getenv("LISTING_PHOTOS_BUCKET") or "").strip() or "listing-photos"
    if not url or not key:
        print("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (backend/.env). Nothing done.")
        return 2
    headers = {"Authorization": f"Bearer {key}", "apikey": key}

    with httpx.Client(timeout=20) as client:
        found = client.get(f"{url}/storage/v1/bucket/{bucket}", headers=headers)
        if found.status_code == 200:
            current = found.json()
            diff = {k: v for k, v in WANTED.items() if current.get(k) != v}
            if not diff:
                print(f"Bucket '{bucket}' exists with the right settings. Nothing to do.")
                return 0
            print(f"Bucket '{bucket}' exists; settings to change: {sorted(diff)}")
            if not args.apply:
                print("Check only. Re-run with --apply to change them.")
                return 1
            response = client.put(f"{url}/storage/v1/bucket/{bucket}", headers=headers, json={"id": bucket, **WANTED})
        elif found.status_code in (400, 404):
            print(f"Bucket '{bucket}' does not exist; it would be created public, 5 MB, JPEG/PNG/WebP.")
            if not args.apply:
                print("Check only. Re-run with --apply to create it.")
                return 1
            response = client.post(f"{url}/storage/v1/bucket", headers=headers,
                                   json={"id": bucket, "name": bucket, **WANTED})
        else:
            print(f"Could not read the bucket (HTTP {found.status_code}). Nothing done.")
            return 2
    if response.status_code >= 300:
        print(f"Supabase refused the change (HTTP {response.status_code}).")
        return 2
    print("Done.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
