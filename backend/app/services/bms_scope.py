"""Private project eligibility, independent of release or delivery decisions."""
from uuid import UUID

from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from app.models.bms import BmsHardware, BmsModel, InternalProject, ProjectBms, ProjectBmsHardware, SoftwareBmsModel
from app.models.core import Customer, Project, Supplier, SoftwareProduct
from app.models.security import ProjectMembership, SoftwareMembership
from app.services.private_distribution_selection import PrivateDistributionSelection, deny


def project_hardware(db: Session, request, project_id: UUID, *, customer_id: UUID,
                     software_id: UUID | None = None, internal_project_id: UUID | None = None, supplier_id: UUID | None = None,
                     model_id: UUID | None = None, hardware_id: UUID | None = None,
                     limit: int = 25, offset: int = 0):
    """Use a dedicated request session. A missing project grant reveals no directory data."""
    try:
        actor = PrivateDistributionSelection(db).principal(request)
        membership = db.scalar(
            select(ProjectMembership.id)
            .join(Project, Project.id == ProjectMembership.project_id)
            .join(Customer, Customer.id == Project.customer_id)
            .where(Project.id == project_id, Customer.id == customer_id,
                   Project.status == "ACTIVE", Customer.status == "ACTIVE",
                   ProjectMembership.principal_id == actor.id,
                   ProjectMembership.role.in_(("PROJECT_VIEWER", "PROJECT_ADMIN")),
                   ProjectMembership.status == "ACTIVE")
            .order_by(ProjectMembership.id).limit(1).with_for_update()
        )
        if membership is None:
            deny()

        link = ProjectBmsHardware
        stmt = (
            select(link.id.label("assignment_id"),
                   InternalProject.id.label("internal_project_id"),
                   InternalProject.code.label("internal_project_code"),
                   Supplier.id.label("supplier_id"), Supplier.code.label("supplier_code"),
                   Supplier.name.label("supplier_name"),
                   BmsModel.id.label("model_id"), BmsModel.code.label("model_code"),
                   BmsHardware.id.label("hardware_id"), BmsHardware.code.label("hardware_code"))
            .select_from(link)
            .join(ProjectBms, and_(ProjectBms.id == link.project_bms_id,
                                   ProjectBms.model_id == link.model_id))
            .join(InternalProject, InternalProject.id == ProjectBms.internal_project_id)
            .join(BmsModel, BmsModel.id == link.model_id)
            .join(Supplier, Supplier.id == BmsModel.supplier_id)
            .join(BmsHardware, and_(BmsHardware.id == link.hardware_id,
                                    BmsHardware.model_id == link.model_id))
            .where(ProjectBms.project_id == project_id, Supplier.status == "ACTIVE")
        )
        if software_id is not None:
            grant = db.scalar(
                select(SoftwareMembership.id)
                .join(SoftwareProduct, SoftwareProduct.id == SoftwareMembership.software_id)
                .where(SoftwareMembership.principal_id == actor.id,
                       SoftwareMembership.software_id == software_id,
                       SoftwareMembership.status == "ACTIVE",
                       SoftwareMembership.role.in_(("SOFTWARE_VIEWER", "SOFTWARE_MAINTAINER")),
                       SoftwareProduct.status == "ACTIVE")
                .order_by(SoftwareMembership.id).limit(1).with_for_update()
            )
            if grant is None:
                deny()
            stmt = stmt.join(SoftwareBmsModel, and_(
                SoftwareBmsModel.model_id == BmsModel.id,
                SoftwareBmsModel.supplier_id == Supplier.id,
                SoftwareBmsModel.software_id == software_id,
            ))
        for column, value in ((InternalProject.id, internal_project_id), (Supplier.id, supplier_id),
                              (BmsModel.id, model_id), (BmsHardware.id, hardware_id)):
            if value is not None:
                stmt = stmt.where(column == value)
        stmt = stmt.order_by(InternalProject.code, Supplier.code, BmsModel.code,
                             BmsHardware.code, link.id).offset(offset).limit(limit + 1)
        rows = db.execute(stmt).mappings().all()
        return {"project_id": project_id, "customer_id": customer_id,
                "items": [dict(row) for row in rows[:limit]], "has_more": len(rows) > limit}
    finally:
        db.rollback()
