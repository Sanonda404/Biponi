"""Migration 006 (ratings, reviews and community trust) on a REAL throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Proves, on disposable
data only: 006 adds its columns, tables and indexes and changes no existing row (a review
written before 006 survives, even one whose comment is longer than the new limit); it is
idempotent; its checks reject bad rows; the preflight is read-only; the rollback restores
the exact 005 schema, keeps every row, can be re-run, and 006 applies again afterwards.
Supabase is never touched.
"""

from __future__ import annotations

import pytest
from sqlalchemy import inspect, text
from sqlalchemy.exc import DBAPIError, IntegrityError

from tests.pg_support import (
    MIGRATIONS,
    REVIEWS_MIGRATION,
    REVIEWS_ROLLBACK,
    _release,
    build_database,
    requires_postgres,
    run_sql_file,
)
from tests.test_migration_002 import BUYER, FARMER, ORDER, _snapshot
from tests.test_migration_004 import DRIVER, JOB, SEED_WITH_TRANSPORT

pytestmark = requires_postgres

PREFLIGHT = MIGRATIONS / "006_preflight_checks.sql"
NEW_TABLES = {"rating_category_scores", "review_media", "review_reports", "community_badges",
              "review_moderation_events"}
NEW_CATEGORIES = ("product_freshness", "packaging", "order_coordination", "delivery_reliability")
APPEND_ONLY_TRIGGERS = {"trg_review_moderation_events_append_only", "trg_review_moderation_events_no_truncate"}
NEW_RATING_COLUMNS = {"title", "rater_role", "ratee_role", "job_id", "status", "updated_at", "edited_at",
                      "response", "responded_at", "hidden_at", "hidden_by", "hidden_reason"}
NEW_INDEXES = {"ux_ratings_job_rater_ratee", "ix_ratings_ratee_created", "ix_ratings_rater_created"}
OLD_RATING = "00000000-0000-4000-8000-0000000000f6"
RATING = "00000000-0000-4000-8000-0000000000f7"
SHA = "a" * 64
PHOTO = f"reviews/{RATING}/11111111-1111-4111-8111-111111111111.jpg"

# A review written before 006, with a comment longer than the new 2000-character limit.
SEED_WITH_REVIEW = SEED_WITH_TRANSPORT + f"""
INSERT INTO ratings (rating_id, order_id, rater_id, ratee_id, score, comment)
    VALUES ('{OLD_RATING}', '{ORDER}', '{BUYER}', '{FARMER}', 4, repeat('x', 2500));
"""


@pytest.fixture
def before_006(pg_engine):
    build_database(pg_engine, SEED_WITH_REVIEW, apply_reviews_migration=False)
    return pg_engine


def _rows(engine) -> dict:
    with engine.connect() as conn:
        return {
            table: conn.execute(text(f"SELECT * FROM {table} ORDER BY 1")).all()
            for table in ("users", "orders", "transport_jobs", "verified_badges")
        } | {"ratings": conn.execute(text(
            "SELECT rating_id, order_id, rater_id, ratee_id, score, comment, created_at FROM ratings ORDER BY 1"
        )).all()}


def _fails(engine, sql: str, match: str) -> None:
    with pytest.raises((IntegrityError, DBAPIError), match=match):
        with engine.begin() as conn:
            conn.execute(text(sql))


def _ok(engine, sql: str) -> None:
    with engine.begin() as conn:
        conn.execute(text(sql))


def _insert_rating(rating_id=RATING, rater=FARMER, ratee=BUYER, rater_role="farmer", ratee_role="buyer",
                   job="NULL", extra_cols="", extra_vals="") -> str:
    return ("INSERT INTO ratings (rating_id, order_id, rater_id, ratee_id, score, rater_role, ratee_role, job_id"
            f"{extra_cols}) VALUES ('{rating_id}', '{ORDER}', '{rater}', '{ratee}', 5, '{rater_role}',"
            f" '{ratee_role}', {job}{extra_vals})")


def test_006_adds_schema_and_keeps_rows(before_006):
    rows = _rows(before_006)
    run_sql_file(before_006, REVIEWS_MIGRATION)
    inspector = inspect(before_006)
    assert NEW_TABLES <= set(inspector.get_table_names())
    assert NEW_RATING_COLUMNS <= {c["name"] for c in inspector.get_columns("ratings")}
    assert NEW_INDEXES <= {i["name"] for i in inspector.get_indexes("ratings")}
    assert _rows(before_006) == rows
    with before_006.connect() as conn:
        old = conn.execute(text("SELECT status, rater_role, job_id, hidden_at, response FROM ratings"
                                " WHERE rating_id = :r"), {"r": OLD_RATING}).one()
        assert tuple(old) == ("published", None, None, None, None)
        for table in NEW_TABLES:
            assert conn.execute(text(f"SELECT count(*) FROM {table}")).scalar_one() == 0
        # Identity verification is untouched: 006 adds no column to users or verified_badges.
        assert "is_verified" in {c["name"] for c in inspector.get_columns("users")}
        rls = dict(conn.execute(text("SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY(:t)"),
                                {"t": list(NEW_TABLES)}).all())
        assert rls == {t: True for t in NEW_TABLES}


def _guards(engine) -> dict:
    """The append-only triggers and their function (not part of _snapshot)."""
    with engine.connect() as conn:
        triggers = {r[0] for r in conn.execute(text(
            "SELECT tgname FROM pg_trigger WHERE NOT tgisinternal"
            " AND tgrelid = to_regclass('public.review_moderation_events')"))}
        functions = conn.execute(text(
            "SELECT count(*) FROM pg_proc WHERE proname = 'review_moderation_events_append_only'")).scalar_one()
    return {"triggers": triggers, "functions": functions}


def _event(rating=RATING, action="hide", reason="'Abusive'", moderator=BUYER) -> str:
    return ("INSERT INTO review_moderation_events (rating_id, moderator_id, action, reason)"
            f" VALUES ('{rating}', '{moderator}', '{action}', {reason})")


def test_006_is_idempotent(before_006):
    run_sql_file(before_006, REVIEWS_MIGRATION)
    snapshot, guards = _snapshot(before_006), _guards(before_006)
    assert guards == {"triggers": APPEND_ONLY_TRIGGERS, "functions": 1}
    run_sql_file(before_006, REVIEWS_MIGRATION)
    assert _snapshot(before_006) == snapshot
    assert _guards(before_006) == guards


def test_rerun_keeps_history_and_upgrades_an_earlier_copy(before_006):
    run_sql_file(before_006, REVIEWS_MIGRATION)
    _ok(before_006, _insert_rating())
    _ok(before_006, _event())
    _ok(before_006, f"INSERT INTO review_reports (rating_id, reporter_id, reason) VALUES ('{RATING}', '{BUYER}', 'fake')")
    # An earlier copy of 006 had shorter lists of categories and report reasons.
    _ok(before_006, "ALTER TABLE rating_category_scores DROP CONSTRAINT ck_rating_category_scores_category;"
                    " ALTER TABLE rating_category_scores ADD CONSTRAINT ck_rating_category_scores_category"
                    " CHECK (category IN ('crop_quality', 'communication'));"
                    " ALTER TABLE review_reports DROP CONSTRAINT ck_review_reports_reason;"
                    " ALTER TABLE review_reports ADD CONSTRAINT ck_review_reports_reason"
                    " CHECK (reason IN ('fake', 'other'))")
    _fails(before_006, f"INSERT INTO rating_category_scores VALUES ('{RATING}', 'packaging', 4)",
           "ck_rating_category_scores_category")
    run_sql_file(before_006, REVIEWS_MIGRATION)  # re-running brings it up to date, keeping every row
    _ok(before_006, f"INSERT INTO rating_category_scores VALUES ('{RATING}', 'packaging', 4)")
    _ok(before_006, f"UPDATE review_reports SET reason = 'misleading_photographs' WHERE rating_id = '{RATING}'")
    with before_006.connect() as conn:
        assert conn.execute(text("SELECT action, reason FROM review_moderation_events")).all() == [("hide", "Abusive")]
    _fails(before_006, "DELETE FROM review_moderation_events", "append-only")


def test_new_categories_and_report_reason(before_006):
    run_sql_file(before_006, REVIEWS_MIGRATION)
    _ok(before_006, _insert_rating())
    for category in NEW_CATEGORIES:
        _ok(before_006, f"INSERT INTO rating_category_scores VALUES ('{RATING}', '{category}', 4)")
    _ok(before_006, "INSERT INTO review_reports (rating_id, reporter_id, reason)"
                    f" VALUES ('{RATING}', '{BUYER}', 'misleading_photographs')")
    _fails(before_006, "INSERT INTO review_reports (rating_id, reporter_id, reason)"
                       f" VALUES ('{RATING}', '{DRIVER}', 'misleading')", "ck_review_reports_reason")


def test_moderation_history_is_append_only(before_006):
    run_sql_file(before_006, REVIEWS_MIGRATION)
    e = before_006
    _ok(e, _insert_rating())
    _fails(e, _event(action="delete"), "ck_review_moderation_events_action")
    _fails(e, _event(reason="NULL"), "ck_review_moderation_events_hide_reason")
    _fails(e, _event(reason="''"), "ck_review_moderation_events_reason")
    _fails(e, _event(rating="00000000-0000-4000-8000-0000000000aa"), "review_moderation_events_rating_id_fkey")
    _ok(e, _event())
    _ok(e, _event(action="restore", reason="NULL"))
    _fails(e, "UPDATE review_moderation_events SET reason = 'changed'", "append-only: UPDATE")
    _fails(e, "DELETE FROM review_moderation_events", "append-only: DELETE")
    _fails(e, "TRUNCATE review_moderation_events", "append-only: TRUNCATE")
    # History outlives nothing it refers to: neither the review nor the moderator can be deleted.
    _fails(e, f"DELETE FROM ratings WHERE rating_id = '{RATING}'", "review_moderation_events_rating_id_fkey")
    with e.connect() as conn:
        assert conn.execute(text("SELECT action FROM review_moderation_events ORDER BY created_at, action DESC")
                            ).scalars().all() == ["hide", "restore"]


def test_006_checks_reject_bad_rows(before_006):
    run_sql_file(before_006, REVIEWS_MIGRATION)
    e = before_006
    _fails(e, _insert_rating(rater_role="admin"), "ck_ratings_roles")
    _fails(e, _insert_rating(ratee_role="farmer"), "ck_ratings_roles")
    _fails(e, _insert_rating(rater=DRIVER, rater_role="driver", ratee=FARMER, ratee_role="farmer"),
           "ck_ratings_driver_job")
    _fails(e, _insert_rating(job=f"'{JOB}'"), "ck_ratings_driver_job")
    _fails(e, _insert_rating(extra_cols=", title", extra_vals=", ''"), "ck_ratings_title_length")
    _fails(e, _insert_rating(extra_cols=", comment", extra_vals=", repeat('x', 2001)"), "ck_ratings_comment_length")
    _fails(e, _insert_rating(extra_cols=", status", extra_vals=", 'deleted'"), "ck_ratings_status")
    _fails(e, _insert_rating(extra_cols=", status", extra_vals=", 'hidden'"), "ck_ratings_hidden_matches_status")
    _fails(e, _insert_rating(extra_cols=", response", extra_vals=", 'thanks'"), "ck_ratings_response")
    _fails(e, _insert_rating(extra_cols=", status, hidden_at, hidden_reason",
                             extra_vals=", 'hidden', now(), ''"), "ck_ratings_hidden_reason_length")
    _fails(e, _insert_rating(rater=FARMER, ratee=FARMER, ratee_role="buyer"), "ck_ratings_rater_ne_ratee")

    _ok(e, _insert_rating())
    # Driver reviews: one per delivery, however many orders it carried.
    _ok(e, _insert_rating(rating_id="00000000-0000-4000-8000-0000000000f8", rater=BUYER, rater_role="buyer",
                          ratee=DRIVER, ratee_role="driver", job=f"'{JOB}'"))
    _fails(e, "UPDATE ratings SET order_id = order_id WHERE false; "
              + _insert_rating(rating_id="00000000-0000-4000-8000-0000000000f9", rater=BUYER, rater_role="buyer",
                               ratee=DRIVER, ratee_role="driver", job=f"'{JOB}'"),
           "ux_ratings_job_rater_ratee|uq_ratings_order_id_rater_id_ratee_id")
    _fails(e, f"UPDATE ratings SET response = repeat('x', 1001), responded_at = now() WHERE rating_id = '{RATING}'",
           "ck_ratings_response")
    _ok(e, f"UPDATE ratings SET response = 'Thank you', responded_at = now() WHERE rating_id = '{RATING}'")

    _fails(e, f"INSERT INTO rating_category_scores VALUES ('{RATING}', 'crop_quality', 6)",
           "ck_rating_category_scores_score")
    _fails(e, f"INSERT INTO rating_category_scores VALUES ('{RATING}', 'beauty', 5)",
           "ck_rating_category_scores_category")
    _ok(e, f"INSERT INTO rating_category_scores VALUES ('{RATING}', 'payment_reliability', 5)")

    media = ("INSERT INTO review_media (rating_id, uploaded_by, storage_path, storage_url, content_type,"
             " byte_size, content_sha256, position) VALUES ('{rating}', '{FARMER}', '{path}', 'https://x/y',"
             " '{ctype}', {size}, '{sha}', {pos})")

    def photo(path=PHOTO, ctype="image/jpeg", size=100, sha=SHA, pos=0):
        return media.format(rating=RATING, FARMER=FARMER, path=path, ctype=ctype, size=size, sha=sha, pos=pos)

    _fails(e, photo(path="listings/x.jpg"), "ck_review_media_storage_path")
    _fails(e, photo(ctype="image/gif"), "ck_review_media_content_type")
    _fails(e, photo(size=5 * 1024 * 1024 + 1), "ck_review_media_byte_size")
    _fails(e, photo(sha="XYZ"), "ck_review_media_sha256")
    _fails(e, photo(pos=3), "ck_review_media_position")
    _ok(e, photo())
    _fails(e, photo(path=PHOTO.replace("1111.jpg", "2222.jpg"), pos=1), "uq_review_media_sha256")
    _fails(e, photo(path=PHOTO.replace("1111.jpg", "2222.jpg"), sha="b" * 64), "uq_review_media_position")

    report = ("INSERT INTO review_reports (rating_id, reporter_id, reason{cols}) VALUES"
              f" ('{RATING}', '{BUYER}', '{{reason}}'{{vals}})")
    _fails(e, report.format(reason="boring", cols="", vals=""), "ck_review_reports_reason")
    _fails(e, report.format(reason="fake", cols=", details", vals=", ''"), "ck_review_reports_details")
    _fails(e, report.format(reason="fake", cols=", status", vals=", 'dismissed'"), "ck_review_reports_resolved")
    _ok(e, report.format(reason="fake", cols="", vals=""))
    _fails(e, report.format(reason="spam", cols="", vals=""), "uq_review_reports_rating_reporter")

    badge = ("INSERT INTO community_badges (user_id, badge_type, review_count, average_rating, counterparty_count"
             "{cols}) VALUES ('{user}', '{kind}', 5, {avg}, 3{vals})")
    _fails(e, badge.format(user=FARMER, kind="verified", avg=4.8, cols="", vals=""), "ck_community_badges_type")
    _fails(e, badge.format(user=FARMER, kind="trusted_farmer", avg=5.5, cols="", vals=""), "ck_community_badges_counts")
    _fails(e, badge.format(user=FARMER, kind="trusted_farmer", avg=4.8, cols=", status", vals=", 'revoked'"),
           "ck_community_badges_revoked")
    _ok(e, badge.format(user=FARMER, kind="trusted_farmer", avg=4.8, cols="", vals=""))
    _fails(e, badge.format(user=FARMER, kind="trusted_farmer", avg=4.9, cols="", vals=""),
           "uq_community_badges_user_type")

    # Deleting a review takes its scores, photos and reports with it.
    _ok(e, f"DELETE FROM ratings WHERE rating_id = '{RATING}'")
    with e.connect() as conn:
        for table in ("rating_category_scores", "review_media", "review_reports"):
            assert conn.execute(text(f"SELECT count(*) FROM {table}")).scalar_one() == 0


def test_preflight_runs_read_only(before_006):
    sql = PREFLIGHT.read_text(encoding="utf-8")
    assert sql.count("SELECT") >= 5

    def run_read_only():
        raw = before_006.raw_connection()
        try:
            conn = raw.driver_connection
            conn.autocommit = True
            conn.execute("BEGIN READ ONLY;" + sql + "\nCOMMIT;")
        finally:
            _release(raw)

    snapshot = _snapshot(before_006)
    run_read_only()
    assert _snapshot(before_006) == snapshot
    run_sql_file(before_006, REVIEWS_MIGRATION)
    run_read_only()


def test_rollback_restores_005_and_can_reapply(before_006):
    before = _snapshot(before_006)
    rows = _rows(before_006)
    run_sql_file(before_006, REVIEWS_MIGRATION)
    _ok(before_006, _insert_rating())
    _ok(before_006, f"INSERT INTO rating_category_scores VALUES ('{RATING}', 'communication', 4)")
    _ok(before_006, "INSERT INTO community_badges (user_id, badge_type, review_count, average_rating,"
                    f" counterparty_count) VALUES ('{FARMER}', 'trusted_farmer', 5, 4.8, 3)")
    _ok(before_006, _event())  # the append-only history does not block the rollback
    run_sql_file(before_006, REVIEWS_ROLLBACK)
    assert _snapshot(before_006) == before
    assert _guards(before_006) == {"triggers": set(), "functions": 0}
    after = _rows(before_006)
    assert {k: v for k, v in after.items() if k != "ratings"} == {k: v for k, v in rows.items() if k != "ratings"}
    assert set(rows["ratings"]) <= set(after["ratings"])  # reviews are kept, including ones written after 006
    run_sql_file(before_006, REVIEWS_ROLLBACK)  # safe to re-run
    assert _snapshot(before_006) == before
    run_sql_file(before_006, REVIEWS_MIGRATION)
    assert _guards(before_006) == {"triggers": APPEND_ONLY_TRIGGERS, "functions": 1}
    with before_006.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM review_moderation_events")).scalar_one() == 0
        assert conn.execute(text("SELECT count(*) FROM community_badges")).scalar_one() == 0
        assert conn.execute(text("SELECT count(*) FROM ratings WHERE status = 'published'")).scalar_one() == 2
