"""Create the two organization objects that everything else hangs from.

A customer and a project had no HTTP entry point, so the only way to add one was
to write rows by hand — the same gap the change chain had before ``POST /changes``.
Both writes take the ``request_id`` as the row id, so a retried request returns the
first row instead of a duplicate, and each write appends exactly one audit event
that records the authenticated principal.
"""
import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select

from app.actor import ActorContext, idempotent_actor_matches
from app.models.audit import AuditEvent
from app.models.core import Customer, Project
from app.services.audit import AuditEventService

CUSTOMER_REGIONS = ("APAC", "EUROPE", "AMERICAS", "OTHER")


class IntakeError(ValueError):
    def __init__(self, detail, status_code=409):
        super().__init__(detail)
        self.status_code = status_code


class CustomerInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: uuid.UUID
    actor_name: str = Field(min_length=1, max_length=120)
    reason: str = Field(min_length=1, max_length=4000)
    code: str = Field(min_length=1, max_length=50, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
    name: str = Field(min_length=1, max_length=200)
    region: Literal["APAC", "EUROPE", "AMERICAS", "OTHER"] | None = None

    @field_validator("actor_name", "reason", "name")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("must not be blank")
        return value.strip()


class ProjectInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: uuid.UUID
    actor_name: str = Field(min_length=1, max_length=120)
    reason: str = Field(min_length=1, max_length=4000)
    customer_id: uuid.UUID
    project_code: str = Field(min_length=1, max_length=50, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
    name: str = Field(min_length=1, max_length=200)
    vehicle_platform: str | None = Field(default=None, max_length=200)

    @field_validator("actor_name", "reason", "name")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("must not be blank")
        return value.strip()

    @field_validator("vehicle_platform")
    @classmethod
    def optional_nonblank(cls, value):
        if value is None:
            return None
        if not value.strip():
            raise ValueError("must not be blank")
        return value.strip()


def _replay(db, model, event_no, request_id, expected: dict, actor: ActorContext, reason: str):
    """Return the original row only when every declared field and the actor match."""
    audit = db.scalars(select(AuditEvent).where(AuditEvent.event_no == event_no)).first()
    if audit is None or audit.detail != reason or not idempotent_actor_matches(audit, actor):
        raise IntakeError("request_id already used for different or legacy content")
    row = db.get(model, request_id)
    if row is None:
        raise IntakeError("request_id already used for different or legacy content")
    if any(getattr(row, field) != value for field, value in expected.items()):
        raise IntakeError("request_id already used for different or legacy content")
    return row


def create_customer(db, data: CustomerInput, actor: ActorContext):
    event_no = f"EVT-CUST-CREATE-{data.request_id.hex}"
    if db.get(Customer, data.request_id) is not None:
        row = _replay(db, Customer, event_no, data.request_id,
                      {"code": data.code, "name": data.name, "region": data.region}, actor, data.reason)
        return row, False
    if db.scalars(select(Customer).where(Customer.code == data.code)).first():
        raise IntakeError("customer code already exists")
    row = Customer(id=data.request_id, code=data.code, name=data.name,
                   region=data.region, status="ACTIVE")
    db.add(row)
    db.flush()
    AuditEventService(db).record(
        event_no=event_no, event_type="CUSTOMER", action="CREATE",
        entity_type="CUSTOMER", entity_id=row.id, entity_ref=row.code,
        **actor.audit_fields(),
        summary=f"{row.code}: {row.name}"[:240],
        detail=data.reason,
        payload={"code": row.code, "name": row.name, "region": row.region,
                 "status": row.status, "actor_source": actor.source},
    )
    return row, True


def create_project(db, data: ProjectInput, actor: ActorContext):
    event_no = f"EVT-PROJ-CREATE-{data.request_id.hex}"
    if db.get(Project, data.request_id) is not None:
        row = _replay(db, Project, event_no, data.request_id,
                      {"customer_id": data.customer_id, "project_code": data.project_code,
                       "name": data.name, "vehicle_platform": data.vehicle_platform},
                      actor, data.reason)
        return row, False
    if db.get(Customer, data.customer_id) is None:
        raise IntakeError("customer not found", 404)
    if db.scalars(select(Project).where(Project.customer_id == data.customer_id,
                                        Project.project_code == data.project_code)).first():
        raise IntakeError("project code already exists for this customer")
    row = Project(id=data.request_id, customer_id=data.customer_id,
                  project_code=data.project_code, name=data.name,
                  vehicle_platform=data.vehicle_platform, status="ACTIVE")
    db.add(row)
    db.flush()
    AuditEventService(db).record(
        event_no=event_no, event_type="PROJECT", action="CREATE",
        entity_type="PROJECT", entity_id=row.id, entity_ref=row.project_code,
        **actor.audit_fields(),
        summary=f"{row.project_code}: {row.name}"[:240],
        detail=data.reason,
        payload={"customer_id": str(row.customer_id), "project_code": row.project_code,
                 "name": row.name, "vehicle_platform": row.vehicle_platform,
                 "status": row.status, "actor_source": actor.source},
    )
    return row, True
