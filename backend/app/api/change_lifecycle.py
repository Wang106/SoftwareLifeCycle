"""Close a software change request.

Only the closing step lives here: change requests are still created by seed data,
so there is no start endpoint to pair with it yet.
"""
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.actor import resolve_actor
from app.authorization import AuthorizationError, authorize_project
from app.core.db import get_db
from app.models.change import SoftwareChangeRequest
from app.services.request_chain import TransitionError, apply_transition

router = APIRouter(prefix="/api/v1/changes", tags=["change lifecycle"])


class CloseChangeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: uuid.UUID
    actor_name: str = Field(min_length=1, max_length=120)
    reason: str = Field(min_length=1, max_length=4000)

    @field_validator("actor_name", "reason")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("must not be blank")
        return value.strip()


@router.post("/{change_no}/close")
def close_change(
    change_no: str,
    body: CloseChangeRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    row = db.scalars(
        select(SoftwareChangeRequest)
        .where(SoftwareChangeRequest.request_no == change_no)
        .with_for_update()
    ).first()
    if row is None:
        raise HTTPException(404, "change request not found")
    if row.project_id is None:
        raise HTTPException(409, "change request has no project scope")
    try:
        authorize_project(request, db, row.project_id, "CHANGE_CLOSER")
        actor = resolve_actor(request, body.actor_name)
        closed, applied = apply_transition(
            db,
            row=row,
            entity_type="CHANGE_REQUEST",
            entity_ref=row.request_no,
            request_id=body.request_id,
            event_prefix="EVT-SCR-CLOSE-",
            event_type="CHANGE_REQUEST",
            action="CLOSE",
            allowed_from=frozenset({"DRAFT", "SUBMITTED", "APPROVED", "RELEASED"}),
            target_status="CLOSED",
            actor=actor,
            reason=body.reason,
            request_content={"change_no": change_no, "reason": body.reason},
            summary=f"{row.request_no}: closed",
        )
    except (TransitionError, AuthorizationError) as exc:
        db.rollback()
        raise HTTPException(getattr(exc, "status_code", 403), str(exc)) from exc
    return {"change_no": closed.request_no, "status": closed.status, "applied": applied}
