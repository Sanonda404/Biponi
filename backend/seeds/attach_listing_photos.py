#!/usr/bin/env python3
"""
attach_listing_photos.py
------------------------
Gives every listing that has NO photo yet 1-3 photos of its OWN crop.

  * crop-matched : photos are found by searching Pixabay for the listing's crop, and a photo is
                   only accepted if its tags name that crop and nothing else (no mixed baskets,
                   no cooked dishes, no illustrations, no people).
  * unique       : no photo is used twice. Duplicates are caught by Pixabay id, by file hash
                   (SHA-256) and by a visual hash, so near-identical copies are skipped as well.
  * 1-3 per post : a random 1, 2 or 3 per listing, never 0. If the pool of good photos for a crop
                   runs short, the extras shrink first; if there are not even enough for one photo
                   per listing, that crop is left untouched and reported (no reuse, no random fill).
  * safe to re-run: only listings without photos are touched, each listing is saved in its own
                   transaction, and files uploaded for a listing that fails are removed again.

SETUP
  pip install requests pillow "psycopg[binary]" supabase

  Environment variables (put them in a .env file and `export` them, or set them in your shell):
    DATABASE_URL                 postgresql://...   (the same connection string your backend uses)
    SUPABASE_URL                 https://<project>.supabase.co
    SUPABASE_SERVICE_ROLE_KEY    service_role key (needed to upload; keep it secret)
    PIXABAY_API_KEY              free key from https://pixabay.com/api/docs/  (sign in, key is shown there)
    STORAGE_BUCKET               optional, default "listing-media" (created as a public bucket if missing)

USAGE
  python attach_listing_photos.py --dry-run          # shows the plan + writes photo_plan.html to eyeball
  python attach_listing_photos.py --limit 5          # try it on 5 listings first
  python attach_listing_photos.py                    # do it for all listings without photos
  python attach_listing_photos.py --crop-ids 56,57   # only some crops
  python attach_listing_photos.py --seed 7           # reproducible randomness

Pixabay photos are free to use under the Pixabay Content License (no attribution required), but
check their terms for your use. Photos are DOWNLOADED and stored in your own Supabase Storage, as
their terms require (no hot-linking).
"""
import argparse
import hashlib
import html
import io
import json
import os
import random
import re
import sys
import time
from collections import defaultdict
from pathlib import Path

import requests
from PIL import Image

# ---------------------------------------------------------------------------------------------
# 1. WHICH PHOTOS COUNT AS "THIS CROP"
#    match   : regex on the crop's name in your crops table
#    queries : Pixabay searches, tried in this order
#    require : a photo's tags must contain at least one of these words
#    own     : words that belong to this crop (they never count as "another vegetable")
#    exclude : extra words that disqualify a photo for this crop
# ---------------------------------------------------------------------------------------------
CROP_RULES = [
    dict(name="Aman rice (paddy)", match=r"aman|aus\b|boro|paddy|rice",
         queries=["paddy rice harvest", "rice paddy grains", "unhusked rice", "rice field harvest",
                  "paddy rice sack", "golden rice paddy", "rice grain"],
         require=["paddy", "rice"], own=["paddy", "rice", "grain", "harvest", "field"],
         exclude=["sushi", "noodle", "flour", "porridge", "pudding", "bowl", "basmati"]),
    dict(name="Lentil", match=r"lentil|masur|masoor",
         queries=["lentils", "red lentils", "green lentils", "brown lentils", "lentil grains", "masoor dal"],
         require=["lentil", "masoor", "masur"], own=["lentil", "masoor", "masur", "dal", "dhal"],
         exclude=["soup", "stew"]),
    dict(name="Cauliflower", match=r"cauliflower",
         queries=["cauliflower", "fresh cauliflower", "white cauliflower", "cauliflower harvest",
                  "cauliflower field"],
         require=["cauliflower"], own=["cauliflower"],
         exclude=["romanesco", "purple", "orange", "roasted", "grilled"]),
    dict(name="Cabbage", match=r"cabbage",
         queries=["cabbage", "green cabbage", "fresh cabbage", "cabbage field", "cabbage harvest",
                  "white cabbage"],
         require=["cabbage"], own=["cabbage"],
         exclude=["red", "purple", "chinese", "napa", "kimchi", "coleslaw", "slaw", "sauerkraut",
                  "brussels", "kohlrabi"]),
    dict(name="Eggplant", match=r"eggplant|brinjal|aubergine",
         queries=["round eggplant", "eggplant", "purple eggplant", "aubergine", "brinjal",
                  "eggplant harvest", "eggplant field"],
         require=["eggplant", "aubergine", "brinjal"], own=["eggplant", "aubergine", "brinjal"],
         exclude=["grilled", "roasted", "baba", "ganoush", "parmigiana", "parmesan", "stuffed"]),
    dict(name="Tomato", match=r"tomato",
         queries=["tomato", "fresh tomato", "ripe tomatoes", "tomato harvest", "tomato field", "red tomatoes"],
         require=["tomato"], own=["tomato"],
         exclude=["ketchup", "sauce", "paste", "juice", "cherry", "dried", "sundried"]),
    dict(name="Amaranth Stem (Data)", match=r"amaranth|data\b",
         queries=["amaranth plant", "amaranth greens", "red amaranth", "green amaranth"],
         require=["amaranth"], own=["amaranth", "stem", "leaf", "greens"],
         exclude=["seed", "flour", "grain", "cooked"]),
    dict(name="Ash Gourd", match=r"ash gourd|winter melon|wax gourd",
         queries=["winter melon", "wax gourd", "ash gourd"],
         require=["gourd", "melon"], own=["ash", "wax", "winter", "gourd", "melon"],
         exclude=["soup", "tea", "drink", "candy", "watermelon"]),
    dict(name="Kohlrabi", match=r"kohlrabi",
         queries=["kohlrabi", "fresh kohlrabi", "kohlrabi harvest"],
         require=["kohlrabi"], own=["kohlrabi"],
         exclude=["soup", "salad", "slaw", "roasted"]),
]

# words that mean "a different vegetable/grain": a photo tagged with one of them (that is not
# this crop's own word) is probably a mixed basket and is skipped
OTHER_PRODUCE = {
    "broccoli", "carrot", "tomato", "potato", "onion", "pepper", "chili", "chilli", "cucumber", "zucchini",
    "pumpkin", "squash", "spinach", "lettuce", "kale", "beet", "beetroot", "radish", "garlic", "ginger",
    "corn", "maize", "wheat", "barley", "oat", "bean", "pea", "chickpea", "soybean", "lentil", "rice",
    "cabbage", "cauliflower", "eggplant", "aubergine", "brinjal", "okra", "apple", "banana", "orange",
    "lemon", "mango", "grape", "strawberry", "pineapple", "melon", "watermelon", "mushroom", "celery",
    "leek", "turnip", "sweetcorn", "peanut", "nut", "almond",
}

# words that make a photo unsuitable for a farm listing
BLACKLIST = {
    "cooked", "cooking", "recipe", "dish", "meal", "soup", "curry", "salad", "pizza", "plate", "restaurant",
    "cake", "bread", "pie", "smoothie", "dinner", "lunch", "breakfast", "cuisine", "kitchen", "chef",
    "illustration", "vector", "cartoon", "drawing", "clipart", "icon", "logo", "sketch", "painting",
    "render", "3d", "watercolor", "pattern", "background", "texture", "wallpaper",
    "woman", "man", "girl", "boy", "child", "children", "people", "person", "portrait", "face", "baby",
    "market", "stall", "supermarket", "store", "shop", "shelf",
}

MIN_WIDTH = 900            # skip small photos
MAX_SIDE = 1280            # photos are resized so the longest side is at most this
JPEG_QUALITY = 85
NEAR_DUPLICATE_DISTANCE = 5  # visual-hash distance (out of 64 bits) that counts as "the same photo"
API_PAUSE = 0.8            # seconds between Pixabay API calls (limit: 100 per minute)
CACHE_DIR = Path(".photo_cache")
STATE_FILE = Path(".photo_state.json")   # remembers which Pixabay photos were already used


# ---------------------------------------------------------------------------------------------
# 2. TAG LOGIC
# ---------------------------------------------------------------------------------------------
def _variants(word):
    out = {word}
    if word.endswith("ies") and len(word) > 4:
        out.add(word[:-3] + "y")
    if word.endswith("oes"):
        out.add(word[:-2])
    if word.endswith("es") and len(word) > 3:
        out.add(word[:-2])
    if word.endswith("s") and len(word) > 3:
        out.add(word[:-1])
    return out


def tag_tokens(tags):
    """'Cauliflower, vegetables, Food' -> {'cauliflower', 'vegetables', 'vegetable', 'food', ...}"""
    out = set()
    for word in re.findall(r"[a-z0-9]+", (tags or "").lower()):
        out |= _variants(word)
    return out


def rule_for(crop_name):
    for rule in CROP_RULES:
        if re.search(rule["match"], crop_name or "", re.I):
            return rule
    return None


def hit_ok(hit, rule, min_width=MIN_WIDTH):
    """Is this Pixabay result a clean photo of THIS crop?"""
    if hit.get("type") not in (None, "photo"):
        return False
    if hit.get("imageWidth", 0) < min_width:
        return False
    tokens = tag_tokens(hit.get("tags"))
    if not tokens & set(rule["require"]):
        return False
    if tokens & BLACKLIST:
        return False
    if tokens & set(rule["exclude"]):
        return False
    own = set()
    for w in rule["own"] + rule["require"]:
        own |= _variants(w)
    if (tokens & OTHER_PRODUCE) - own:
        return False
    return True


# ---------------------------------------------------------------------------------------------
# 3. NETWORK PARTS (replaced by stand-ins in the tests)
# ---------------------------------------------------------------------------------------------
def pixabay_search(query, page, api_key, min_width=MIN_WIDTH):
    """One Pixabay API call, cached on disk so re-runs do not use up the daily limit."""
    CACHE_DIR.mkdir(exist_ok=True)
    key = hashlib.md5(f"{query}|{page}|{min_width}".encode()).hexdigest()
    cache = CACHE_DIR / f"search_{key}.json"
    if cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))
    params = dict(key=api_key, q=query, image_type="photo", safesearch="true", per_page=200,
                  page=page, min_width=min_width)
    for attempt in range(4):
        r = requests.get("https://pixabay.com/api/", params=params, timeout=30)
        if r.status_code == 429:           # rate limit: wait a minute and try again
            print("   (Pixabay rate limit, waiting 60 s)")
            time.sleep(60)
            continue
        r.raise_for_status()
        data = r.json()
        cache.write_text(json.dumps(data), encoding="utf-8")
        time.sleep(API_PAUSE)
        return data
    raise RuntimeError("Pixabay keeps answering 429 (rate limit); try again in a few minutes")


def download(url):
    r = requests.get(url, timeout=60)
    r.raise_for_status()
    return r.content


class Storage:
    """Supabase Storage bucket. Created as a public bucket if it does not exist."""

    def __init__(self, url, service_key, bucket):
        from supabase import create_client
        self.api = create_client(url, service_key).storage
        self.bucket = bucket
        try:
            self.api.get_bucket(bucket)
        except Exception:
            self.api.create_bucket(bucket, options={"public": True, "file_size_limit": 5 * 1024 * 1024,
                                                    "allowed_mime_types": ["image/jpeg", "image/png", "image/webp"]})

    def upload(self, path, data):
        b = self.api.from_(self.bucket)
        b.upload(path, data, {"content-type": "image/jpeg", "cache-control": "31536000", "upsert": "false"})
        url = b.get_public_url(path)
        if isinstance(url, dict):
            url = url.get("publicURL") or url.get("publicUrl")
        return url

    def remove(self, paths):
        try:
            self.api.from_(self.bucket).remove(list(paths))
        except Exception as e:
            print("   (could not remove uploaded files:", e, ")")


def make_storage(cfg):
    return Storage(cfg["SUPABASE_URL"], cfg["SUPABASE_SERVICE_ROLE_KEY"], cfg["STORAGE_BUCKET"])


# ---------------------------------------------------------------------------------------------
# 4. IMAGE PROCESSING
# ---------------------------------------------------------------------------------------------
def dhash(img, size=8):
    """A small visual fingerprint: photos that look the same get (nearly) the same number."""
    g = img.convert("L").resize((size + 1, size), Image.LANCZOS)
    px = list(g.getdata())
    bits = 0
    for row in range(size):
        for col in range(size):
            bits = (bits << 1) | (1 if px[row * (size + 1) + col] > px[row * (size + 1) + col + 1] else 0)
    return bits


def hamming(a, b):
    return bin(a ^ b).count("1")


def process_image(raw):
    """Download bytes -> (jpeg bytes, sha256, visual hash, width, height), or None if unusable."""
    try:
        img = Image.open(io.BytesIO(raw))
        img.verify()
        img = Image.open(io.BytesIO(raw))
        img.load()
    except Exception:
        return None
    if img.width < MIN_WIDTH // 2 or img.height < 300:
        return None
    img = img.convert("RGB")
    img.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=JPEG_QUALITY, optimize=True)
    data = buf.getvalue()
    if not (0 < len(data) <= 5 * 1024 * 1024):
        return None
    return data, hashlib.sha256(data).hexdigest(), dhash(img), img.width, img.height


# ---------------------------------------------------------------------------------------------
# 5. BUILDING A POOL OF PHOTOS FOR ONE CROP
# ---------------------------------------------------------------------------------------------
def candidate_pool(rule, wanted, api_key, used_ids, stats):
    """Pixabay hits that look right for the crop; about 2.5x what is needed (some get rejected later)."""
    target = int(wanted * 2.5) + 10
    pool, seen = [], set()
    for query in rule["queries"]:
        for page in (1, 2, 3):
            data = pixabay_search(query, page, api_key)
            hits = data.get("hits", [])
            for hit in hits:
                hid = hit["id"]
                if hid in seen:
                    continue
                seen.add(hid)
                if hid in used_ids:
                    stats["already used"] += 1
                elif hit_ok(hit, rule):
                    pool.append(hit)
                else:
                    stats["rejected by tags/size"] += 1
            if len(pool) >= target or page * 200 >= data.get("totalHits", 0) or not hits:
                break
        if len(pool) >= target:
            break
    random.shuffle(pool)
    return pool


def collect_images(rule, wanted, pool, known_sha, known_hashes, stats):
    """Download pool photos one by one until `wanted` clean, unique ones are collected."""
    images = []
    for hit in pool:
        if len(images) >= wanted:
            break
        try:
            raw = download(hit.get("largeImageURL") or hit["webformatURL"])
        except Exception as e:
            stats["download failed"] += 1
            print(f"   download failed for photo {hit['id']}: {e}")
            continue
        result = process_image(raw)
        if result is None:
            stats["unreadable/too small"] += 1
            continue
        data, sha, vh, w, h = result
        if sha in known_sha:
            stats["identical file"] += 1
            continue
        if any(hamming(vh, other) <= NEAR_DUPLICATE_DISTANCE for other in known_hashes):
            stats["near duplicate"] += 1
            continue
        known_sha.add(sha)
        known_hashes.append(vh)
        images.append(dict(data=data, sha=sha, hash=vh, width=w, height=h, pixabay_id=hit["id"],
                           tags=hit.get("tags", ""), page=hit.get("pageURL", "")))
    return images


# ---------------------------------------------------------------------------------------------
# 6. PLANNING: who gets how many photos
# ---------------------------------------------------------------------------------------------
def split_images(n_listings, n_images, lo, hi):
    """Random count per listing in [lo, hi]; cut back the extras if there are too few images.
    Every listing keeps at least `lo` (callers make sure n_images >= n_listings * lo)."""
    counts = [random.randint(lo, hi) for _ in range(n_listings)]
    while sum(counts) > n_images:
        candidates = [i for i, c in enumerate(counts) if c > lo]
        counts[random.choice(candidates)] -= 1
    return counts


# ---------------------------------------------------------------------------------------------
# 7. WRITING TO STORAGE + DATABASE (one transaction per listing)
# ---------------------------------------------------------------------------------------------
INSERT_SQL = """
INSERT INTO listing_media (listing_id, storage_url, media_type, storage_path, content_type,
                           byte_size, content_sha256, position)
VALUES (%s, %s, 'photo', %s, 'image/jpeg', %s, %s, %s)
"""


def attach(conn, storage, listing_id, images):
    uploaded = []
    try:
        with conn.transaction():
            for position, img in enumerate(images):
                path = f"listings/{listing_id}/{position}-{img['sha'][:12]}.jpg"
                url = storage.upload(path, img["data"])
                uploaded.append(path)
                conn.execute(INSERT_SQL, (listing_id, url, path, len(img["data"]), img["sha"], position))
    except Exception:
        if uploaded:
            storage.remove(uploaded)
        raise


# ---------------------------------------------------------------------------------------------
# 8. THE PLAN PAGE (open it in a browser to check the photos before uploading anything)
# ---------------------------------------------------------------------------------------------
def write_plan_html(plan, path="photo_plan.html"):
    parts = ["<meta charset='utf-8'><title>Listing photo plan</title>",
             "<style>body{font-family:sans-serif;margin:20px}img{height:110px;margin:2px;border-radius:4px}"
             "h2{margin-top:28px}small{color:#666}</style><h1>Listing photo plan</h1>",
             "<p>These are the Pixabay photos that passed the crop filter (previews). "
             "If a crop shows a wrong photo, add the offending word to that crop's <code>exclude</code> list.</p>"]
    for item in plan:
        parts.append(f"<h2>{html.escape(item['crop'])} <small>{item['listings']} listings, "
                     f"{item['wanted']} photos wanted, {len(item['pool'])} candidates</small></h2>")
        for hit in item["pool"][: max(item["wanted"], 40)]:
            tip = html.escape(hit.get("tags", ""))
            parts.append(f"<a href='{html.escape(hit.get('pageURL', ''))}' target='_blank'>"
                         f"<img src='{html.escape(hit.get('previewURL', ''))}' title='{tip}'></a>")
    Path(path).write_text("\n".join(parts), encoding="utf-8")
    return path


# ---------------------------------------------------------------------------------------------
# 9. MAIN
# ---------------------------------------------------------------------------------------------
def load_state():
    if STATE_FILE.exists():
        return set(json.loads(STATE_FILE.read_text()).get("pixabay_ids", []))
    return set()


def save_state(used_ids):
    STATE_FILE.write_text(json.dumps({"pixabay_ids": sorted(used_ids)}))


def read_config(need_storage):
    cfg = {k: os.environ.get(k) for k in ("DATABASE_URL", "PIXABAY_API_KEY", "SUPABASE_URL",
                                          "SUPABASE_SERVICE_ROLE_KEY")}
    cfg["STORAGE_BUCKET"] = os.environ.get("STORAGE_BUCKET", "listing-media")
    required = ["DATABASE_URL", "PIXABAY_API_KEY"] + (["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] if need_storage else [])
    missing = [k for k in required if not cfg.get(k)]
    if missing:
        sys.exit("Missing environment variables: " + ", ".join(missing) + "  (see the top of this file)")
    return cfg


def main(argv=None):
    ap = argparse.ArgumentParser(description="Attach crop-matched, unique photos to listings that have none.")
    ap.add_argument("--dry-run", action="store_true", help="plan only: search Pixabay, write photo_plan.html, change nothing")
    ap.add_argument("--limit", type=int, help="only the first N listings (to try it out)")
    ap.add_argument("--crop-ids", help="comma-separated crop ids to include, e.g. 56,57")
    ap.add_argument("--min", type=int, default=1, dest="lo", help="fewest photos per listing (default 1)")
    ap.add_argument("--max", type=int, default=3, dest="hi", help="most photos per listing (default 3)")
    ap.add_argument("--seed", type=int, help="make the random choices repeatable")
    args = ap.parse_args(argv)
    if args.lo < 1 or args.hi < args.lo:
        sys.exit("--min must be at least 1 and --max at least --min")
    if args.seed is not None:
        random.seed(args.seed)

    import psycopg
    cfg = read_config(need_storage=not args.dry_run)
    conn = psycopg.connect(cfg["DATABASE_URL"], autocommit=True, prepare_threshold=None)

    # --- listings that have no photo yet -------------------------------------------------
    sql = """SELECT l.listing_id, l.crop_id, c.name_en
               FROM listings l JOIN crops c ON c.crop_id = l.crop_id
              WHERE NOT EXISTS (SELECT 1 FROM listing_media m WHERE m.listing_id = l.listing_id)"""
    params = []
    if args.crop_ids:
        sql += " AND l.crop_id = ANY(%s)"
        params.append([int(x) for x in args.crop_ids.split(",")])
    sql += " ORDER BY l.created_at, l.listing_id"
    if args.limit:
        sql += " LIMIT %s"
        params.append(args.limit)
    rows = conn.execute(sql, params).fetchall()
    if not rows:
        print("Every listing already has a photo. Nothing to do.")
        return 0

    by_crop = defaultdict(list)
    for listing_id, crop_id, crop_name in rows:
        by_crop[(crop_id, crop_name)].append(listing_id)

    print(f"{len(rows)} listings without photos, in {len(by_crop)} crops:")
    plan, skipped = [], []
    for (crop_id, crop_name), ids in by_crop.items():
        rule = rule_for(crop_name)
        print(f"   {crop_name:<28} {len(ids):>4} listings   ->  {'rule: ' + rule['name'] if rule else 'NO RULE (skipped)'}")
        if rule is None:
            skipped.append(crop_name)
            continue
        random.shuffle(ids)
        counts = [random.randint(args.lo, args.hi) for _ in ids]
        plan.append(dict(crop=crop_name, crop_id=crop_id, rule=rule, ids=ids, counts=counts,
                         listings=len(ids), wanted=sum(counts)))
    if skipped:
        print("\nCrops with no photo rule were skipped (add a rule to CROP_RULES at the top of the file):",
              ", ".join(skipped))
    if not plan:
        return 1

    # --- photos already in use anywhere -----------------------------------------------------
    used_ids = load_state()
    known_sha = {r[0] for r in conn.execute("SELECT content_sha256 FROM listing_media WHERE content_sha256 IS NOT NULL").fetchall()}
    known_hashes = []

    # --- candidate pools --------------------------------------------------------------------
    print("\nSearching Pixabay ...")
    for item in plan:
        stats = defaultdict(int)
        item["stats"] = stats
        item["pool"] = candidate_pool(item["rule"], item["wanted"], cfg["PIXABAY_API_KEY"], used_ids, stats)
        print(f"   {item['crop']:<28} wanted {item['wanted']:>4} photos, {len(item['pool']):>4} clean candidates"
              + (f"   (skipped: {dict(stats)})" if stats else ""))
    if args.dry_run:
        print("\nPlan written to", write_plan_html(plan), "- open it in a browser and check the photos.")
        print("(Dry run: nothing was downloaded, uploaded or saved.)")
        return 0

    storage = make_storage(cfg)
    total_listings = total_photos = failed = 0
    report = []
    for item in plan:
        crop, ids, stats = item["crop"], item["ids"], item["stats"]
        print(f"\n{crop}: downloading up to {item['wanted']} photos ...")
        images = collect_images(item["rule"], item["wanted"], item["pool"], known_sha, known_hashes, stats)
        if len(images) < len(ids):
            msg = (f"only {len(images)} unique clean photos for {len(ids)} listings - not enough for one each, "
                   f"so {crop} was left untouched. Add more queries to its rule and run again.")
            print("   ! " + msg)
            report.append((crop, 0, 0, msg))
            continue
        counts = split_images(len(ids), len(images), args.lo, args.hi) if len(images) < item["wanted"] else item["counts"]
        random.shuffle(images)
        pos, done, photos = 0, 0, 0
        for listing_id, k in zip(ids, counts):
            chosen = images[pos:pos + k]
            try:
                attach(conn, storage, listing_id, chosen)
            except Exception as e:
                failed += 1
                print(f"   listing {listing_id} failed ({e}); nothing was kept for it")
            else:
                done += 1
                photos += k
                used_ids |= {c["pixabay_id"] for c in chosen}
                save_state(used_ids)
            pos += k
        total_listings += done
        total_photos += photos
        report.append((crop, done, photos, f"skipped while collecting: {dict(stats)}" if stats else ""))
        print(f"   {crop}: {done}/{len(ids)} listings got {photos} photos")

    print("\n================ SUMMARY ================")
    for crop, done, photos, note in report:
        print(f"{crop:<28} {done:>4} listings  {photos:>4} photos  {note}")
    print(f"TOTAL: {total_listings} listings, {total_photos} photos, {failed} listings failed (run again to retry them)")
    return 0 if not failed else 2


if __name__ == "__main__":
    sys.exit(main())