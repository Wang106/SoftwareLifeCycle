"""Register existing hardware on an existing project/model pair. No release authority."""
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.audit import AuditEvent
from app.models.bms import BmsHardware, BmsModel, InternalProject, ProjectBms, ProjectBmsHardware
from app.models.core import Customer, Project, Supplier
from app.models.security import ProjectMembership
from app.services.audit import AuditEventService
from app.services.private_distribution_selection import PrivateDistributionSelection


class AssignHardware(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    request_id: UUID
    customer_id: UUID
    project_id: UUID
    internal_project_id: UUID
    supplier_id: UUID
    model_id: UUID
    hardware_id: UUID
    reason: str = Field(min_length=1, max_length=500)

    @field_validator("reason")
    @classmethod
    def printable_reason(cls, value):
        if not value.isprintable():
            raise ValueError("Use a single line of text")
        return value


def assign_hardware(db: Session, request, body: AssignHardware):
    """Own the request transaction, including replay checks and the audit event."""
    try:
        if settings.read_only_mode or not settings.project_hardware_assignment_enabled:
            raise HTTPException(403, "hardware_assignment_disabled")

        # This takes the existing admin transaction gate, then rechecks identity/session.
        actor = PrivateDistributionSelection(db).principal(request)
        mapping = db.scalar(
            select(ProjectBms.id)
            .join(Project, Project.id == ProjectBms.project_id)
            .join(Customer, Customer.id == Project.customer_id)
            .join(ProjectMembership, ProjectMembership.project_id == Project.id)
            .join(BmsModel, BmsModel.id == ProjectBms.model_id)
            .join(Supplier, Supplier.id == BmsModel.supplier_id)
            .join(BmsHardware, BmsHardware.model_id == BmsModel.id)
            .where(ProjectMembership.principal_id == actor.id,
                   ProjectMembership.role == "PROJECT_ADMIN", ProjectMembership.status == "ACTIVE",
                   Project.id == body.project_id, Project.status == "ACTIVE",
                   Customer.id == body.customer_id, Customer.status == "ACTIVE",
                   ProjectBms.internal_project_id == body.internal_project_id,
                   Supplier.id == body.supplier_id, Supplier.status == "ACTIVE",
                   BmsModel.id == body.model_id, BmsHardware.id == body.hardware_id)
            .with_for_update()
        )
        if mapping is None:
            raise HTTPException(404, "assignment_target_unavailable")

        event_no = "BMS-HW-" + body.request_id.hex
        payload = {"version": 1, "project_bms_id": str(mapping), "request": body.model_dump(mode="json")}
        previous = db.scalar(select(AuditEvent).where(AuditEvent.event_no == event_no))
        current = db.scalar(select(ProjectBmsHardware.id).where(
            ProjectBmsHardware.project_bms_id == mapping,
            ProjectBmsHardware.hardware_id == body.hardware_id,
            ProjectBmsHardware.model_id == body.model_id).with_for_update())
        if previous is not None:
            if (previous.actor_principal_id != actor.id or previous.payload_json != payload
                    or previous.event_type != "PROJECT_HARDWARE_ASSIGNED"
                    or current is None or previous.entity_id != current):
                raise HTTPException(409, "assignment_request_conflict")
            assignment_id = current
        else:
            if current is not None:
                raise HTTPException(409, "hardware_already_assigned")
            assignment_id = uuid4()
            db.add(ProjectBmsHardware(id=assignment_id, project_bms_id=mapping,
                                      model_id=body.model_id, hardware_id=body.hardware_id))
            db.flush()
            AuditEventService(db).record(
                event_no=event_no, event_type="PROJECT_HARDWARE_ASSIGNED", action="ASSIGNED",
                entity_type="PROJECT_BMS_HARDWARE", entity_id=assignment_id,
                entity_ref=str(assignment_id), actor_name=actor.display_name[:120],
                actor_principal_id=actor.id, actor_display_name=actor.display_name,
                summary="Hardware assigned to project model", payload=payload)
        receipt = {"request_id": str(body.request_id), "assignment_id": str(assignment_id),
                   "audit_event_no": event_no}
        created = previous is None
        db.commit()
        return receipt, created
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "assignment_conflict") from exc
    except Exception:
        db.rollback()
        raise


def candidates(db: Session, request, project_id: UUID, customer_id: UUID, offset: int):
    """Only unassigned hardware on this project's explicitly mapped models."""
    try:
        if settings.read_only_mode or not settings.project_hardware_assignment_enabled:
            raise HTTPException(403, "hardware_assignment_disabled")
        actor = PrivateDistributionSelection(db).principal(request)
        grant = db.scalar(select(ProjectMembership.id)
            .join(Project, Project.id == ProjectMembership.project_id)
            .join(Customer, Customer.id == Project.customer_id)
            .where(ProjectMembership.principal_id == actor.id,
                   ProjectMembership.role == "PROJECT_ADMIN", ProjectMembership.status == "ACTIVE",
                   Project.id == project_id, Project.status == "ACTIVE",
                   Customer.id == customer_id, Customer.status == "ACTIVE").with_for_update())
        if grant is None:
            raise HTTPException(404, "assignment_target_unavailable")
        existing = select(ProjectBmsHardware.id).where(
            ProjectBmsHardware.project_bms_id == ProjectBms.id,
            ProjectBmsHardware.hardware_id == BmsHardware.id).exists()
        rows = db.execute(select(
            InternalProject.id.label("internal_project_id"), InternalProject.code.label("internal_project_code"),
            Supplier.id.label("supplier_id"), Supplier.code.label("supplier_code"),
            Supplier.name.label("supplier_name"), BmsModel.id.label("model_id"),
            BmsModel.code.label("model_code"), BmsHardware.id.label("hardware_id"),
            BmsHardware.code.label("hardware_code"))
            .select_from(ProjectBms)
            .join(InternalProject, InternalProject.id == ProjectBms.internal_project_id)
            .join(BmsModel, BmsModel.id == ProjectBms.model_id)
            .join(Supplier, Supplier.id == BmsModel.supplier_id)
            .join(BmsHardware, BmsHardware.model_id == BmsModel.id)
            .where(ProjectBms.project_id == project_id, Supplier.status == "ACTIVE", ~existing)
            .order_by(InternalProject.code, Supplier.code, BmsModel.code, BmsHardware.code,
                      ProjectBms.id, BmsHardware.id).offset(offset).limit(26)).mappings().all()
        return {"project_id": project_id, "customer_id": customer_id,
                "items": [dict(row) for row in rows[:25]], "has_more": len(rows) > 25}
    finally:
        db.rollback()
