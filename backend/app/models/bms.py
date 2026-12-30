"""Explicit hardware eligibility. No row here constitutes a release approval."""
import uuid

from sqlalchemy import CheckConstraint, ForeignKey, ForeignKeyConstraint, Index, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class InternalProject(Base):
    __tablename__ = "internal_projects"
    __table_args__ = (
        CheckConstraint("code = trim(code) AND length(code) BETWEEN 1 AND 50", name="ck_internal_projects_code"),
        CheckConstraint("name = trim(name) AND length(name) BETWEEN 1 AND 200", name="ck_internal_projects_name"),
        UniqueConstraint("code"),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(50), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)


class BmsModel(Base):
    __tablename__ = "bms_models"
    __table_args__ = (
        CheckConstraint("code = trim(code) AND length(code) BETWEEN 1 AND 80", name="ck_bms_models_code"),
        UniqueConstraint("supplier_id", "code"),
        UniqueConstraint("id", "supplier_id", name="uq_model_supplier_pair"),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    supplier_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("suppliers.id"), nullable=False)
    code: Mapped[str] = mapped_column(String(80), nullable=False)


class BmsHardware(Base):
    __tablename__ = "bms_hardware"
    __table_args__ = (
        CheckConstraint("code = trim(code) AND length(code) BETWEEN 1 AND 80", name="ck_bms_hardware_code"),
        UniqueConstraint("model_id", "code"),
        UniqueConstraint("id", "model_id"),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    model_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("bms_models.id"), nullable=False)
    code: Mapped[str] = mapped_column(String(80), nullable=False)


class ProjectBms(Base):
    __tablename__ = "project_bms"
    __table_args__ = (
        UniqueConstraint("internal_project_id", "project_id", "model_id"),
        UniqueConstraint("id", "model_id"),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    internal_project_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("internal_projects.id"), nullable=False)
    project_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("projects.id"), nullable=False)
    model_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("bms_models.id"), nullable=False)


class ProjectBmsHardware(Base):
    __tablename__ = "project_bms_hardware"
    __table_args__ = (
        UniqueConstraint("project_bms_id", "hardware_id"),
        ForeignKeyConstraint(["project_bms_id", "model_id"], ["project_bms.id", "project_bms.model_id"]),
        ForeignKeyConstraint(["hardware_id", "model_id"], ["bms_hardware.id", "bms_hardware.model_id"]),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_bms_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    hardware_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    model_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)


class SoftwareBmsModel(Base):
    """A catalog binding only. Hardware scope and release approval are separate."""
    __tablename__ = "software_bms_models"
    __table_args__ = (
        ForeignKeyConstraint(["software_id", "supplier_id"],
                             ["software_products.id", "software_products.supplier_id"]),
        ForeignKeyConstraint(["model_id", "supplier_id"],
                             ["bms_models.id", "bms_models.supplier_id"]),
        Index("ix_software_bms_model", "model_id"),
    )
    software_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    model_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    supplier_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
