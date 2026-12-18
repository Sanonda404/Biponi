"""Seller verification (migration 017): the applicant's own application, its private
documents, the district agent's Verification Management and the admins' oversight.

Every rule is in src/services/verification_services.py; this module only reads requests:
  /api/me/verification ...                 the signed-in farmer (role checked in the service)
  /api/verification/documents/{id}         a document, for a signed link only (like /api/media)
  /api/district-agents/verifications ...   the agent's own district (checked on every call)
  /api/admin/verifications ...             administrators
"""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException

from src.core.config import SERVERLESS_UPLOAD_MB, get_config
from src.core.security import get_current_agent, get_current_user, get_db, require_admin
from src.models.district_agents import DistrictAgent
from src.models.models import User as UserModel
from src.schemas.verification import (
    ApplicationDetail,
    ApplicationPage,
    DecisionIn,
    DocumentKind,
    FarmType,
    MyVerification,
    NoteIn,
    ReassignIn,
    SellerApplicationIn,
    SellerType,
    UpgradeToFarmIn,
    VerificationStats,
    VerificationStatus,
)
from src.services import media_storage
from src.services import verification_services as svc
from src.services.media_files import MediaRejected, check_file
from src.services.media_storage import MediaStorage, MediaStorageError, get_media_storage

router = APIRouter(tags=["verification"])

# 10 MB, or 4 MB on a serverless host (Vercel's request body limit, see SERVERLESS_UPLOAD_MB).
MAX_DOCUMENT_BYTES = (SERVERLESS_UPLOAD_MB if get_config().SERVERLESS else 10) * 1024 * 1024
OVERHEAD = 64 * 1024
E_NO_FILE = "Choose a file to upload."
E_TYPE = "Upload a photo (JPG, PNG or WebP) or a PDF."
E_SIZE = f"Each document can be at most {MAX_DOCUMENT_BYTES // (1024 * 1024)} MB."
E_PDF = "This PDF could not be accepted. Save it again as a plain PDF, or upload a photo of the document."
E_STORAGE = "Document uploads are not available right now. Please try again later."
E_LINK = "This link has expired. Reload the page."

Me = Annotated[UserModel, Depends(get_current_user)]
Agent = Annotated[DistrictAgent, Depends(get_current_agent)]
Admin = Annotated[UserModel, Depends(require_admin)]
Db = Annotated[Session, Depends(get_db)]
Storage = Annotated[MediaStorage | None, Depends(get_media_storage)]


# ---------------------------------------------------------------------------
# files
# ---------------------------------------------------------------------------
def check_document(data: bytes) -> svc.CheckedDocument:
    """A PDF (no scripts, launch actions or embedded files) or a photo (metadata removed)."""
    if not data:
        raise HTTPException(status_code=422, detail=E_NO_FILE)
    if len(data) > MAX_DOCUMENT_BYTES:
        raise HTTPException(status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail=E_SIZE)
    if data[:5] == b"%PDF-":
        if b"%%EOF" not in data[-2048:]:
            raise HTTPException(status_code=422, detail=E_PDF)
        lowered = data.lower()
        if any(marker in lowered for marker in (b"/javascript", b"/js ", b"/js(", b"/js<", b"/launch",
                                                  b"/embeddedfile", b"/richmedia", b"/openaction")):
            raise HTTPException(status_code=422, detail=E_PDF)
        return svc.CheckedDocument("application/pdf", "pdf", data)
    try:
        checked = check_file("image", data, max_bytes=MAX_DOCUMENT_BYTES)
    except MediaRejected as exc:
        if exc.unsupported:
            raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail=E_TYPE) from None
        raise HTTPException(status_code=422, detail=str(exc)) from None
    return svc.CheckedDocument(checked.mime_type, checked.extension, checked.data)


async def _read_file(request: Request) -> bytes:
    length = request.headers.get("content-length", "")
    if not length.isdigit():
        raise HTTPException(status_code=status.HTTP_411_LENGTH_REQUIRED, detail="Content-Length is required.")
    if int(length) > MAX_DOCUMENT_BYTES + OVERHEAD:
        raise HTTPException(status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail=E_SIZE)
    try:
        form = await request.form(max_files=1, max_fields=4)
    except (MultiPartException, AssertionError, ValueError):
        raise HTTPException(status_code=422, detail=E_NO_FILE) from None
    try:
        upload = form.get("file")
        if not isinstance(upload, UploadFile):
            raise HTTPException(status_code=422, detail=E_NO_FILE)
        return await upload.read(MAX_DOCUMENT_BYTES + 1)
    finally:
        await form.close()


# ---------------------------------------------------------------------------
# the applicant
# ---------------------------------------------------------------------------
@router.get("/api/me/verification", response_model=MyVerification)
def my_verification(user: Me, db: Db) -> MyVerification:
    """Your seller type, verification status, the agent's message, your registration numbers,
    documents and history (internal notes are never included)."""
    return svc.my_verification(db, user)


@router.put("/api/me/verification", response_model=MyVerification)
def update_my_verification(body: SellerApplicationIn, user: Me, db: Db) -> MyVerification:
    """Correct your details while they wait for review, need more information or were rejected."""
    return svc.update_my_application(db, user, body)


@router.post("/api/me/verification/resubmit", response_model=MyVerification)
def resubmit(user: Me, db: Db) -> MyVerification:
    return svc.resubmit(db, user)


@router.post("/api/me/verification/upgrade", response_model=MyVerification)
def upgrade_to_farm(body: UpgradeToFarmIn, user: Me, db: Db) -> MyVerification:
    """Register your farm on this account: listings, orders and reviews stay; the farm is
    reviewed again by your district agent."""
    return svc.upgrade_to_farm(db, user, body.farm, body.registrations)


@router.post("/api/me/verification/documents", response_model=MyVerification, status_code=status.HTTP_201_CREATED)
async def upload_document(request: Request, user: Me, db: Db, storage: Storage,
                          kind: DocumentKind = Query("certificate"),
                          label: str | None = Query(None, max_length=120),
                          registration_id: UUID | None = Query(None)) -> MyVerification:
    if storage is None:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=E_STORAGE)
    data = await _read_file(request)
    checked = await run_in_threadpool(check_document, data)
    clean_label = label.strip() if label and label.strip() else None
    try:
        return await run_in_threadpool(svc.add_document, db, user, storage, checked, kind=kind, label=clean_label,
                                       registration_id=registration_id)
    except MediaStorageError:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=E_STORAGE) from None


@router.delete("/api/me/verification/documents/{document_id}", response_model=MyVerification)
def delete_document(document_id: UUID, user: Me, db: Db, storage: Storage) -> MyVerification:
    return svc.delete_document(db, user, storage, document_id)


_FILE_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
}


@router.get("/api/verification/documents/{document_id}")
async def serve_document(document_id: UUID, request: Request, db: Db, storage: Storage,
                         exp: int = Query(...), sig: str = Query(..., max_length=80),
                         download: int = Query(0, ge=0, le=1)):
    """One verification document, for a signed link the API handed to its owner, the reviewing
    agent or an admin. PDFs always download; photos may open inline."""
    if not media_storage.verify_document(document_id, exp, sig, bool(download)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=E_LINK)
    if storage is None:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=E_STORAGE)
    found = await run_in_threadpool(svc.stored_document, db, document_id)
    db.close()
    if found is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This document is no longer available.")
    key, content_type = found
    extension = key.rsplit(".", 1)[-1]
    attach = bool(download) or content_type == "application/pdf"
    headers = dict(_FILE_HEADERS)
    headers["Content-Disposition"] = f'{"attachment" if attach else "inline"}; filename="biponi-document-{str(document_id)[:8]}.{extension}"'
    path = storage.local_path(key)
    if path is not None:
        return FileResponse(path, media_type=content_type, headers=headers)
    try:
        remote = await run_in_threadpool(storage.open, key, request.headers.get("range"))
    except MediaStorageError:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="The file could not be read.") from None
    headers.update(remote.headers)
    return StreamingResponse(remote.chunks(), status_code=remote.status, media_type=content_type, headers=headers)


# ---------------------------------------------------------------------------
# filters shared by agents and admins
# ---------------------------------------------------------------------------
def _filters(
    status_: Annotated[VerificationStatus | None, Query(alias="status")] = None,
    seller_type: SellerType | None = None,
    farm_type: FarmType | None = None,
    district_id: Annotated[int | None, Query(gt=0)] = None,
    upazila_id: Annotated[int | None, Query(gt=0)] = None,
    q: Annotated[str | None, Query(max_length=80)] = None,
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> svc.QueueFilters:
    return svc.QueueFilters(status=status_, seller_type=seller_type, farm_type=farm_type, district_id=district_id,
                            upazila_id=upazila_id, q=q.strip() if q and q.strip() else None, page=page,
                            page_size=page_size)


Filters = Annotated[svc.QueueFilters, Depends(_filters)]


# ---------------------------------------------------------------------------
# district agents: their own district only
# ---------------------------------------------------------------------------
@router.get("/api/district-agents/verifications", response_model=ApplicationPage)
def agent_queue(agent: Agent, db: Db, filters: Filters) -> ApplicationPage:
    return svc.agent_queue(db, agent, filters)


@router.get("/api/district-agents/verifications/{user_id}", response_model=ApplicationDetail)
def agent_detail(user_id: UUID, agent: Agent, db: Db) -> ApplicationDetail:
    return svc.agent_detail(db, agent, user_id)


@router.post("/api/district-agents/verifications/{user_id}/decision", response_model=ApplicationDetail)
def agent_decide(user_id: UUID, body: DecisionIn, agent: Agent, db: Db) -> ApplicationDetail:
    return svc.agent_decide(db, agent, user_id, body)


@router.post("/api/district-agents/verifications/{user_id}/notes", response_model=ApplicationDetail)
def agent_note(user_id: UUID, body: NoteIn, agent: Agent, db: Db) -> ApplicationDetail:
    return svc.agent_note(db, agent, user_id, body.note)


# ---------------------------------------------------------------------------
# administrators: every district
# ---------------------------------------------------------------------------
@router.get("/api/admin/verifications", response_model=ApplicationPage)
def admin_queue(admin: Admin, db: Db, filters: Filters) -> ApplicationPage:
    return svc.admin_queue(db, filters)


@router.get("/api/admin/verifications/stats", response_model=VerificationStats)
def admin_stats(admin: Admin, db: Db) -> VerificationStats:
    return svc.stats(db)


@router.get("/api/admin/verifications/{user_id}", response_model=ApplicationDetail)
def admin_detail(user_id: UUID, admin: Admin, db: Db) -> ApplicationDetail:
    return svc.admin_detail(db, user_id)


@router.post("/api/admin/verifications/{user_id}/decision", response_model=ApplicationDetail)
def admin_decide(user_id: UUID, body: DecisionIn, admin: Admin, db: Db) -> ApplicationDetail:
    return svc.admin_decide(db, admin, user_id, body)


@router.post("/api/admin/verifications/{user_id}/notes", response_model=ApplicationDetail)
def admin_note(user_id: UUID, body: NoteIn, admin: Admin, db: Db) -> ApplicationDetail:
    return svc.admin_note(db, admin, user_id, body.note)


@router.post("/api/admin/verifications/{user_id}/reassign", response_model=ApplicationDetail)
def admin_reassign(user_id: UUID, body: ReassignIn, admin: Admin, db: Db) -> ApplicationDetail:
    return svc.admin_reassign(db, admin, user_id, body.district_id, body.reason)
