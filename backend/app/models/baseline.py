"""Baseline packages: a frozen manifest template that later releases may copy.

The table stores values, never artifact references. A baseline therefore cannot
be changed by editing an artifact, and a release assembled from it still freezes
its own snapshot — that snapshot, not the baseline, is what the release shipped.
"""
import uuid
from datetime import datetime

from sqlalchemy import (
    BigInteger, Boolean, CheckConstraint, DateTime, ForeignKey, Integer, String, Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


def uid():
    return uuid.uuid4()


def now():
    return datetime.utcnow()


class BaselinePackage(Base):
    __tablename__ = "baseline_packages"
    __table_args__ = (
        CheckConstraint("status IN ('DRAFT','FROZEN','RETIRED')", name="ck_baseline_status"),
        CheckConstraint("status <> 'FROZEN' OR content_hash IS NOT NULL", name="ck_baseline_frozen_hash"),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uid)
    baseline_no: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    software_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("software_products.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="DRAFT")
    content_hash: Mapped[str | None] = mapped_column(String(64))
    source_standard_release_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("releases.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class BaselinePackageItem(Base):
    __tablename__ = "baseline_package_items"
    __table_args__ = (
        CheckConstraint("classification IN ('PUBLIC','INTERNAL','CONFIDENTIAL','STRICTLY_CONFIDENTIAL')",
                        name="ck_baseline_item_classification"),
        CheckConstraint("distribution_level IN ('INTERNAL_ONLY','CONTROLLED_EXTERNAL','EXTERNAL')",
                        name="ck_baseline_item_distribution_level"),
        CheckConstraint("ai_access_policy IN ('DENY','LOCAL_ONLY','PRIVATE_AI','EXTERNAL_AI_ALLOWED')",
                        name="ck_baseline_item_ai_policy"),
        CheckConstraint("controlled = false OR sha256 IS NOT NULL", name="ck_baseline_item_controlled_integrity"),
        UniqueConstraint("baseline_id", "item_no", name="uq_baseline_item_no"),
        UniqueConstraint("baseline_id", "component_code", "filename", name="uq_baseline_item_identity"),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uid)
    baseline_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("baseline_packages.id"), nullable=False)
    item_no: Mapped[int] = mapped_column(Integer, nullable=False)
    component_code: Mapped[str] = mapped_column(String(80), nullable=False)
    component_version: Mapped[str | None] = mapped_column(String(100))
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    artifact_type: Mapped[str] = mapped_column(String(80), nullable=False)
    storage_reference: Mapped[str] = mapped_column(Text, nullable=False)
    sha256: Mapped[str | None] = mapped_column(String(64))
    controlled: Mapped[bool] = mapped_column(Boolean, default=True)
    classification: Mapped[str] = mapped_column(String(40), nullable=False)
    distribution_level: Mapped[str] = mapped_column(String(40), nullable=False)
    ai_access_policy: Mapped[str] = mapped_column(String(40), nullable=False)
    file_size: Mapped[int | None] = mapped_column(BigInteger)


class BaselinePackageRule(Base):
    __tablename__ = "baseline_package_rules"
    __table_args__ = (
        UniqueConstraint("item_id", "recipient_type", "purpose", "recipient_code",
                         name="uq_baseline_rule_recipient_purpose_code"),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uid)
    item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("baseline_package_items.id"), nullable=False)
    recipient_type: Mapped[str] = mapped_column(String(50), nullable=False)
    purpose: Mapped[str] = mapped_column(String(50), nullable=False)
    decision: Mapped[str] = mapped_column(String(30), nullable=False)
    recipient_code: Mapped[str | None] = mapped_column(String(80))


class BaselinePackageUse(Base):
    __tablename__ = "baseline_package_uses"
    __table_args__ = (
        CheckConstraint("baseline_content_hash = snapshot_manifest_hash", name="ck_baseline_use_same_manifest"),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uid)
    baseline_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("baseline_packages.id"), nullable=False)
    release_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("releases.id"), nullable=False, unique=True)
    snapshot_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("release_snapshots.id"), nullable=False)
    baseline_content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    snapshot_manifest_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
