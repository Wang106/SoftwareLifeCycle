"""Two read-only views that finally give ``AUDITOR`` and ``PROJECT_VIEWER`` a job.

Until here both roles existed in the vocabulary but no endpoint checked them, so
granting either one changed nothing. These are reads only: no state, no audit
append, no write contract, and they keep working in read-only mode.

The trail keeps the exclusion the public activity page applies: the private ASR
and upload receipts stay behind their own reviewed path, never behind a general
auditor query.
"""
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.activity import public_audit_clause
from app.authorization import AuthorizationError, authorize_auditor, authorize_project
from app.core.db import get_db
from app.models.audit import AuditEvent
from app.models.change import SoftwareChangeRequest
from app.models.core import ApplicationReleaseDetail, Release
from app.models.distribution import SoftwareAuthorization
from app.models.testing import TestRelease

# Deliberately outside /api/v1/governance: that router has a two-segment
# ``/{kind}/{target_id}`` catch-all registered first, which would shadow these.
router = APIRouter(prefix="/api/v1", tags=["governance reads"])


def _event(row: AuditEvent) -> dict:
    return {
        "event_no": row.event_no,
        "event_type": row.event_type,
        "action": row.action,
        "entity_type": row.entity_type,
        "entity_ref": row.entity_ref,
        "actor_name": row.actor_name,
        "actor_principal_id": str(row.actor_principal_id) if row.actor_principal_id else None,
        "summary": row.summary,
        "detail": row.detail,
        "occurred_at": row.occurred_at,
    }


@router.get("/audit/trail")
def read_audit_trail(
    request: Request,
    entity_type: str | None = Query(default=None, max_length=40),
    entity_ref: str | None = Query(default=None, max_length=50),
    event_type: str | None = Query(default=None, max_length=40),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    """The recorded trail, including the events the public activity page hides."""
    try:
        authorize_auditor(request, db)
    except AuthorizationError as exc:
        raise HTTPException(403, str(exc)) from exc
    statement = select(AuditEvent).where(public_audit_clause())
    if entity_type:
        statement = statement.where(AuditEvent.entity_type == entity_type)
    if entity_ref:
        statement = statement.where(AuditEvent.entity_ref == entity_ref)
    if event_type:
        statement = statement.where(AuditEvent.event_type == event_type)
    rows = db.scalars(
        statement.order_by(AuditEvent.occurred_at.desc(), AuditEvent.id.desc()).limit(limit)
    ).all()
    return {"events": [_event(row) for row in rows], "limit": limit}


@router.get("/project-workspace/{project_id}")
def read_project_workspace(
    project_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
):
    """One project's work in one answer, for the project viewer."""
    try:
        authorize_project(request, db, project_id, "PROJECT_VIEWER")
    except AuthorizationError as exc:
        raise HTTPException(403, str(exc)) from exc
    changes = db.scalars(
        select(SoftwareChangeRequest)
        .where(SoftwareChangeRequest.project_id == project_id)
        .order_by(SoftwareChangeRequest.created_at.desc())
        .limit(200)
    ).all()
    details = db.scalars(
        select(ApplicationReleaseDetail).where(ApplicationReleaseDetail.project_id == project_id)
    ).all()
    release_ids = [detail.release_id for detail in details]
    releases = db.scalars(
        select(Release).where(Release.id.in_(release_ids))
        .order_by(Release.created_at.desc())
        .limit(200)
    ).all() if release_ids else []
    test_releases = db.scalars(
        select(TestRelease).where(TestRelease.release_id.in_(release_ids))
        .order_by(TestRelease.test_release_no)
        .limit(200)
    ).all() if release_ids else []
    authorizations = db.scalars(
        select(SoftwareAuthorization).where(SoftwareAuthorization.project_id == project_id)
        .order_by(SoftwareAuthorization.authorization_no)
        .limit(200)
    ).all()
    return {
        "project_id": str(project_id),
        "change_requests": [
            {"change_no": row.request_no, "title": row.title, "status": row.status,
             "source": row.source, "change_type": row.change_type}
            for row in changes
        ],
        "application_releases": [
            {"release_id": str(row.id), "version": row.version, "status": row.status}
            for row in releases
        ],
        "test_releases": [
            {"test_release_no": row.test_release_no, "status": row.status,
             "release_id": str(row.release_id)}
            for row in test_releases
        ],
        "authorizations": [
            {"authorization_no": row.authorization_no, "status": row.status,
             "site_code": row.site_code, "line_code": row.line_code}
            for row in authorizations
        ],
    }
