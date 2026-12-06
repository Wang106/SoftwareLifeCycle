import uuid
from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Body
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from app.core.db import SessionLocal
from app.models.audit import AuditEvent
from app.models.core import Release
from app.models.snapshot import ReleaseSnapshot
from app.services.snapshot import SnapshotError, SnapshotService
from app.authorization import AuthorizationError, authorize_release
from app.services.request_chain import TransitionError, apply_transition
from app.services.release_decision import effective_release_decision
from app.actor import resolve_actor

router = APIRouter(prefix="/releases", tags=["releases"])

def get_db():
    db = SessionLocal()
    try: yield db
    finally: db.close()

def list_releases(db: Session = Depends(get_db)):
    rows = db.scalars(select(Release).order_by(Release.created_at.desc())).all()
    return [{"id": str(x.id), "type": x.release_type, "version": x.version, "status": x.status} for x in rows]


@router.get("/{release_id}/snapshots")
def list_snapshots(release_id: uuid.UUID, limit: int = Query(20, ge=1, le=100),
                   before_number: int | None = Query(None, ge=1),
                   db: Session = Depends(get_db)):
    release = db.get(Release, release_id)
    if release is None:
        raise HTTPException(status_code=404, detail="release not found")
    total, latest_number = db.execute(select(func.count(ReleaseSnapshot.id),
        func.max(ReleaseSnapshot.snapshot_number)).where(
        ReleaseSnapshot.release_id == release_id)).one()
    statement = select(ReleaseSnapshot).where(ReleaseSnapshot.release_id == release_id)
    if before_number is not None:
        statement = statement.where(ReleaseSnapshot.snapshot_number < before_number)
    rows = db.scalars(statement.order_by(ReleaseSnapshot.snapshot_number.desc())
        .limit(limit + 1)).all()
    page = rows[:limit]
    return {
        "release": {"id": str(release.id), "type": release.release_type, "version": release.version},
        "total": total,
        "next_before_number": page[-1].snapshot_number if len(rows) > limit else None,
        "items": [{"id": str(row.id), "snapshot_no": row.snapshot_no,
                   "snapshot_number": row.snapshot_number, "status": row.status,
                   "created_at": row.created_at, "content_hash": row.content_hash,
                   "is_current_snapshot": row.snapshot_number == latest_number} for row in page],
    }

class SnapshotCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: uuid.UUID | None = None


@router.post("/{release_id}/create-snapshot", status_code=201)
def create_snapshot(
    release_id: uuid.UUID,
    db: Session = Depends(get_db),
    request: Request = None,
    payload: Annotated[SnapshotCreate | None, Body()] = None,
):
    authorize_release(
        request,
        db,
        release_id,
        project_roles=frozenset({"CONTRIBUTOR"}),
        software_roles=frozenset({"SOFTWARE_MAINTAINER"}),
    )
    actor = resolve_actor(request)
    try:
        s = SnapshotService().create(db, release_id, actor_context=actor,
            request_id=payload.request_id if payload else None)
        return {"id": str(s.id), "snapshot_no": s.snapshot_no, "content_hash": s.content_hash, "status": s.status}
    except SnapshotError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

class EffectReleaseRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    request_id: uuid.UUID
    actor_name: str = Field(min_length=1, max_length=120)
    reason: str = Field(min_length=1, max_length=4000)
    exception_reason: str | None = Field(default=None, max_length=4000)

    @field_validator('actor_name', 'reason')
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError('must not be blank')
        return value.strip()

    @field_validator('exception_reason')
    @classmethod
    def exception_nonblank(cls, value):
        if value is None:
            return None
        if not value.strip():
            raise ValueError('must not be blank')
        return value.strip()


@router.post('/{release_id}/effect')
def effect_release(release_id: uuid.UUID, body: EffectReleaseRequest, request: Request,
                   db: Session = Depends(get_db)):
    row = db.scalars(select(Release).where(Release.id == release_id).with_for_update()).first()
    if row is None:
        raise HTTPException(404, 'release not found')
    try:
        authorize_release(request, db, row.id, project_roles=frozenset({'RELEASE_EFFECTOR'}))
        actor = resolve_actor(request, body.actor_name)
        extra = {}
        decision = effective_release_decision(db, row.id)
        if decision is None:
            if not body.exception_reason:
                raise TransitionError('approval_required', 409)
            extra['exception_reason'] = body.exception_reason
        else:
            extra['decision_no'] = decision.decision_no
            approver = db.scalars(select(AuditEvent).where(
                AuditEvent.entity_id == decision.id,
                AuditEvent.actor_principal_id.is_not(None),
            ).order_by(AuditEvent.occurred_at.desc())).first()
            if approver is not None and actor.principal_id == approver.actor_principal_id:
                raise TransitionError('separation_of_duties', 403)
        moved, applied = apply_transition(
            db, row=row, entity_type='RELEASE', entity_ref=str(row.id), request_id=body.request_id,
            event_prefix='EVT-REL-EFFECT-', event_type='RELEASE', action='EFFECT',
            allowed_from=frozenset({'DRAFT', 'SUBMITTED', 'APPROVED'}), target_status='RELEASED',
            actor=actor, reason=body.reason,
            request_content={'release_id': str(release_id), 'reason': body.reason,
                             'exception_reason': body.exception_reason},
            summary=f'{row.version}: effective' + (' with exception' if body.exception_reason else ''),
            extra_payload=extra,
        )
    except (TransitionError, AuthorizationError) as exc:
        db.rollback()
        raise HTTPException(getattr(exc, 'status_code', 403), str(exc)) from exc
    return {'release_id': str(moved.id), 'status': moved.status, 'applied': applied}
