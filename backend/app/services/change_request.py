"""Create a software change request draft.

This is the missing start of the change chain: until now change requests only
existed as seed data, so 「发起」 had no endpoint while 「结束」 did. The draft is
recorded with a ``CREATE_DRAFT`` audit event, which is what the closing step reads
back to refuse a self-closing transition.
"""
import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select

from app.actor import ActorContext, idempotent_actor_matches
from app.models.audit import AuditEvent
from app.models.change import SoftwareChangeRequest
from app.models.core import Customer, Project, SoftwareProduct
from app.services.audit import AuditEventService

CHANGE_SOURCES = ("CUSTOMER", "INTERNAL", "FIELD", "AUDIT")
CHANGE_SCOPES = ("PROJECT", "PLATFORM")
CHANGE_TYPES = ("FIX", "FEATURE", "PERFORMANCE", "COMPATIBILITY", "DOCUMENTATION")


class ChangeRequestError(ValueError):
    def __init__(self, detail, status_code=409):
        super().__init__(detail)
        self.status_code = status_code


class ChangeRequestInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: uuid.UUID
    request_no: str = Field(min_length=1, max_length=50)
    title: str = Field(min_length=1, max_length=240)
    source: Literal["CUSTOMER", "INTERNAL", "FIELD", "AUDIT"]
    scope: Literal["PROJECT", "PLATFORM"]
    change_type: Literal["FIX", "FEATURE", "PERFORMANCE", "COMPATIBILITY", "DOCUMENTATION"]
    software_id: uuid.UUID
    project_id: uuid.UUID
    customer_id: uuid.UUID | None = None
    background: str | None = Field(default=None, max_length=4000)
    requirement: str | None = Field(default=None, max_length=4000)
    actor_name: str = Field(min_length=1, max_length=120)
    reason: str = Field(min_length=1, max_length=4000)

    @field_validator("request_no", "title", "actor_name", "reason")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("must not be blank")
        return value.strip()

    @field_validator("background", "requirement")
    @classmethod
    def optional_nonblank(cls, value):
        if value is None:
            return None
        if not value.strip():
            raise ValueError("must not be blank")
        return value.strip()


def create_change_draft(db, data: ChangeRequestInput, actor: ActorContext):
    event_no = f"EVT-SCR-CREATE-{data.request_id.hex}"
    existing = db.get(SoftwareChangeRequest, data.request_id)
    if existing is not None:
        audit = db.scalars(select(AuditEvent).where(AuditEvent.event_no == event_no)).first()
        fields = ("request_no", "title", "source", "scope", "change_type", "software_id",
                  "project_id", "customer_id")
        if (any(getattr(existing, field) != getattr(data, field) for field in fields)
                or audit is None or audit.detail != data.reason
                or not idempotent_actor_matches(audit, actor)):
            raise ChangeRequestError("request_id already used for different or legacy content")
        return existing, False

    project = db.scalars(select(Project).where(Project.id == data.project_id)).first()
    if project is None:
        raise ChangeRequestError("project not found", 404)
    software = db.scalars(
        select(SoftwareProduct).where(SoftwareProduct.id == data.software_id)).first()
    if software is None:
        raise ChangeRequestError("software product not found", 404)
    if data.customer_id is not None:
        if db.get(Customer, data.customer_id) is None:
            raise ChangeRequestError("customer not found", 404)
        if data.customer_id != project.customer_id:
            raise ChangeRequestError("customer does not own the project")
    if data.scope == "PLATFORM" and data.source == "CUSTOMER":
        raise ChangeRequestError("a customer request must name a project scope")
    if db.scalars(select(SoftwareChangeRequest)
                  .where(SoftwareChangeRequest.request_no == data.request_no)).first():
        raise ChangeRequestError("request_no already exists")

    row = SoftwareChangeRequest(
        id=data.request_id, request_no=data.request_no, title=data.title, source=data.source,
        scope=data.scope, change_type=data.change_type, software_id=software.id,
        customer_id=data.customer_id, project_id=project.id, status="DRAFT",
        background=data.background, requirement=data.requirement)
    db.add(row)
    db.flush()
    AuditEventService(db).record(
        event_no=event_no, event_type="CHANGE_REQUEST", action="CREATE_DRAFT",
        entity_type="CHANGE_REQUEST", entity_id=row.id, entity_ref=row.request_no,
        **actor.audit_fields(),
        summary=f"{row.request_no}: {row.title}"[:240],
        detail=data.reason,
        payload={"project_id": str(project.id), "software_id": str(software.id),
                 "scope": row.scope, "source": row.source, "change_type": row.change_type,
                 "status": "DRAFT", "actor_source": actor.source})
    return row, True
