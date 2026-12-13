# Geography readiness report

> **Update, 2026-12-13: verified against Supabase (read-only).** The production database has
> 8 divisions, 64 districts, 495 upazilas and 4540 unions, every name in English and Bangla.
> **All 4540 union ids and all 64 district ids match the bundled file, by id and by name**, so
> the `union_id` that registration sends is the right database union. What remains:
> - upazilas differ (495 in the database, 544 bundled with 15 shared codes). The database's
>   union -> upazila links are authoritative and are what the API uses; only the frontend's
>   display helper `locationForUnion` (lookup by bundled upazila `code`) can show the wrong
>   upazila for about 173 unions. Fix: show the location the API returns instead.
> - the existing farmer and buyer accounts have no `union_id` yet, so a listing they create
>   without one has no location (set it in Account settings, or pick a union in the listing form).
>
> Sections 1-5 below are the original analysis from before the database could be checked.

**Status: not ready. No geography data was created or changed.** This report covers the location data bundled with the frontend (`frontend/src/data/bangladesh-map.json`) and the location tables in the database (`divisions`, `districts`, `upazilas`, `unions`).

The analysis was read-only, on the bundled file and the SQLAlchemy models. **The live Supabase tables were not queried**, so their contents are unknown here. Run the queries in section 4 to find out.

Why it matters for Milestone 3:
- `users.union_id` gives a buyer's delivery area and a farmer's default listing union.
- `listings.union_id` drives the marketplace location filters and the location shown on each listing.
- All of these are foreign keys into the database's `unions` table, **not** into the bundled file.

---

## 1. Database schema (from `backend/src/models/models.py`)

| Table | Key | Required columns |
|---|---|---|
| `divisions` | `division_id` integer | `name_en`, `name_bn` (NOT NULL) |
| `districts` | `district_id` integer (no auto-increment) | `division_id` → divisions (NOT NULL, RESTRICT), `name_en`, `name_bn` |
| `upazilas` | `upazila_id` integer (no auto-increment) | `district_id` → districts (NOT NULL, RESTRICT), `name_en`, `name_bn` |
| `unions` | `union_id` integer (no auto-increment) | `upazila_id` → upazilas (NOT NULL, RESTRICT), `name_en`, `name_bn` |

Every level also has an optional `geom` (PostGIS MULTIPOLYGON, SRID 4326).

## 2. What the bundled file contains

| Level | Count | Keys | Problems for the database |
|---|---|---|---|
| Divisions | **none** | – | `districts.division_id` is NOT NULL, so districts cannot be loaded without division data from another source. |
| Districts | 64 | `"1"` … `"64"` (strings) | The numbering is the file's own, **not BBS geocodes**: Bagerhat is `28`. It must not be assumed equal to database `district_id`s. |
| Upazilas | 544 | strings such as `"172-0"`, not integers | Each also has a `code`. There are 515 distinct codes; **15 codes are shared by two upazilas**: 68, 71, 73, 76, 136, 139, 142, 207, 211, 300, 365, 366, 367, 368, 369. |
| Unions | 4540 | `1` … `4540` | **Bangla names only**. The database needs `name_en` NOT NULL, and the app's English names are machine transliterations, not official spellings. Unions point to upazilas by `code`, not by ID. |

Links from unions to upazilas (by code):
- 489 distinct codes are referenced. 481 match an upazila code.
- **8 codes match no upazila**: 17, 177, 241, 245, 271, 284, 301, 474. They affect **64 unions**.
- **173 unions** point at one of the 15 shared codes, so their upazila cannot be determined from the file.
- **34 upazilas have no unions** in the file.

## 3. How the app uses it today

- **Registration.** `frontend/src/pages/RegisterPage.tsx` sends the bundled union ID (1–4540) as `union_id`. The backend stores it only if a `unions` row with that ID exists, because of the foreign key. Whether bundled ID 17 is the same union as database `union_id` 17 **is not known**.
- **Display.** `frontend/src/lib/account.ts` `locationForUnion` turns a `users.union_id` back into district, upazila and union names by looking the upazila up **by code**. For the 173 unions with shared codes it may show the wrong upazila. For the 64 with dangling codes it shows no upazila.
- **Marketplace filters** (`GET /api/locations`, `/api/listings`). These use the **database** tables. They are correct for whatever the database holds, but can differ from the names offered at registration.

## 4. Read-only checks for the database owner

Run these on Supabase in a read-only session. They change nothing.

```sql
-- how much geography exists
SELECT (SELECT count(*) FROM divisions) AS divisions, (SELECT count(*) FROM districts) AS districts,
       (SELECT count(*) FROM upazilas)  AS upazilas,  (SELECT count(*) FROM unions)    AS unions;

-- union ids in use that do not exist (should be 0 because of the foreign keys)
SELECT count(*) FROM users u    WHERE u.union_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM unions x WHERE x.union_id = u.union_id);
SELECT count(*) FROM listings l WHERE NOT EXISTS (SELECT 1 FROM unions x WHERE x.union_id = l.union_id);

-- which union ids users and listings actually use (compare names with the bundled file)
SELECT x.union_id, x.name_en, x.name_bn, p.name_en AS upazila, d.name_en AS district, count(*) AS users
FROM users u JOIN unions x ON x.union_id = u.union_id
JOIN upazilas p ON p.upazila_id = x.upazila_id JOIN districts d ON d.district_id = p.district_id
GROUP BY 1,2,3,4,5 ORDER BY users DESC LIMIT 50;
```

If the tables are empty, registration with a union fails the foreign key, and listings cannot be created. If they are filled, compare the IDs that users and listings use with the bundled file's names for the same IDs: a mismatch means people are shown the wrong place.

## 5. Safe plan to reconcile (proposal; nothing done)

1. **Pick one authoritative source** for all four levels, with stable codes, English and Bangla names, and parent links. Candidates are the BBS geocode list and a maintained open dataset such as the bangladesh-geocode project. Check its licence. **Do not fabricate** rows, English union names or division links.
2. **Decide the ID scheme.** Using the official geocodes as database IDs is the most stable choice. Record it in a migration comment.
3. **Write a dry-run loader**, like `seeds/seed_crops.py`. It should:
   - validate every row and parent link;
   - report conflicts with existing rows;
   - never delete;
   - upsert only with `--apply --confirm-host`;
   - run first on a throwaway PostgreSQL.
4. **If production users or listings already point at union IDs that do not match the new source**, write a mapping table (old ID → new ID). Review it by hand before any update, and back up the affected rows first.
5. **Regenerate the frontend file from the database**, or switch registration to `GET /api/locations`, so both sides use the same IDs. Then remove the lookup by upazila `code` in `lib/account.ts`.
6. **Until then:** keep treating the bundled IDs and the database IDs as unrelated, and keep the foreign keys as the safety net.
