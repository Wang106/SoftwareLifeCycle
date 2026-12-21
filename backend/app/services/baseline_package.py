"""Baseline packages: a frozen manifest template, reusable, never a shared snapshot.

Create a draft (either by declaring items, or by copying the latest frozen
snapshot of a standard release), freeze it so its digest is fixed, retire it when
it must not be used again. Every release that copies it still freezes its own
snapshot; the use row records both hashes so divergence is provable.
"""
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.actor import ActorContext, audit_actor_matches
from app.core.config import settings
from app.models.audit import AuditEvent
from app.models.baseline import (
    BaselinePackage, BaselinePackageItem, BaselinePackageRule,
)
from app.models.core import Release, SoftwareProduct, StandardReleaseDetail
from app.models.revocation import ReleaseChainRevocation
from app.models.snapshot import ReleaseSnapshot, SnapshotArtifact
from app.models.snapshot_policy import SnapshotArtifactDistributionRule
from app.services.audit import AuditEventService
from app.services.manifest_digest import baseline_entries, manifest_digest
from app.services.manifest_schema import ManifestItem, canonical

CREATE_EVENT = "EVT-BL-CREATE-"
FREEZE_EVENT = "EVT-BL-FREEZE-"
RETIRE_EVENT = "EVT-BL-RETIRE-"


class BaselineError(ValueError):
    def __init__(self, detail, status_code=409):
        super().__init__(detail)
        self.status_code = status_code


def _fail(detail, status=409):
    raise BaselineError(detail, status)


class BaselineCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: uuid.UUID
    software_id: uuid.UUID
    name: str = Field(strict=True, min_length=1, max_length=200)
    source_standard_release_id: uuid.UUID | None = None
    actor_name: str = Field(strict=True, min_length=1, max_length=120)
    reason: str = Field(strict=True, min_length=1, max_length=4000)
    items: list[ManifestItem] | None = Field(default=None, max_length=200)

    @field_validator("request_id", "software_id", "source_standard_release_id", mode="before")
    @classmethod
    def canonical_uuid(cls, value):
        if value is None:
            return None
        if not isinstance(value, uuid.UUID):
            if not isinstance(value, str) or str(uuid.UUID(value)) != value:
                raise ValueError("canonical lowercase UUID required")
        if uuid.UUID(str(value)).int == 0:
            raise ValueError("nonzero UUID required")
        return value

    @field_validator("name", "actor_name", "reason")
    @classmethod
    def canonical_text(cls, value, info):
        limits = {"name": 200, "actor_name": 120, "reason": 4000}
        return canonical(value, info.field_name, limits[info.field_name])

    @model_validator(mode="after")
    def one_source(self):
        declared = self.items is not None
        copied = self.source_standard_release_id is not None
        if declared == copied:
            raise ValueError("declare items or name one standard release, not both and not neither")
        if declared and not self.items:
            raise ValueError("a declared manifest is never empty")
        return self


class BaselineTransition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: uuid.UUID
    actor_name: str = Field(strict=True, min_length=1, max_length=120)
    reason: str = Field(strict=True, min_length=1, max_length=4000)

    @field_validator("request_id", mode="before")
    @classmethod
    def canonical_uuid(cls, value):
        if not isinstance(value, uuid.UUID):
            if not isinstance(value, str) or str(uuid.UUID(value)) != value:
                raise ValueError("canonical lowercase UUID required")
        if uuid.UUID(str(value)).int == 0:
            raise ValueError("nonzero UUID required")
        return value

    @field_validator("actor_name", "reason")
    @classmethod
    def canonical_text(cls, value, info):
        return canonical(value, info.field_name, 4000 if info.field_name == "reason" else 120)


def _locked(db, model, key):
    return db.scalar(select(model).where(model.id == key).with_for_update()
                     .execution_options(populate_existing=True))


def _software(db, software_id):
    software = _locked(db, SoftwareProduct, software_id)
    if software is None:
        _fail("software_not_found", 404)
    if software.status != "ACTIVE":
        _fail("software_inactive")
    return software


def _from_standard_release(db, release_id, software_id):
    """Copy the latest frozen manifest of a standard release as template values."""
    release = _locked(db, Release, release_id)
    if release is None:
        _fail("standard_release_not_found", 404)
    if release.release_type != "STANDARD" or release.software_id != software_id:
        _fail("standard_release_mismatch")
    if release.status == "REVOKED" or db.scalar(
            select(ReleaseChainRevocation.id).where(ReleaseChainRevocation.release_id == release.id)):
        _fail("standard_release_mismatch")
    if db.get(StandardReleaseDetail, release.id) is None:
        _fail("standard_release_mismatch")
    snapshot = db.scalar(select(ReleaseSnapshot)
                         .where(ReleaseSnapshot.release_id == release.id,
                                ReleaseSnapshot.status == "FROZEN")
                         .order_by(ReleaseSnapshot.snapshot_number.desc()).limit(1))
    if snapshot is None:
        _fail("standard_release_not_frozen")
    artifacts = db.scalars(select(SnapshotArtifact)
                           .where(SnapshotArtifact.snapshot_id == snapshot.id)).all()
    if not artifacts:
        _fail("standard_release_not_frozen")
    rules = db.scalars(select(SnapshotArtifactDistributionRule).where(
        SnapshotArtifactDistributionRule.snapshot_artifact_id.in_(
            [artifact.id for artifact in artifacts]))).all()
    by_artifact = {}
    for rule in rules:
        by_artifact.setdefault(rule.snapshot_artifact_id, []).append(rule)
    return snapshot, [
        ManifestItem(
            component_code=artifact.component_code, component_version=artifact.component_version,
            filename=artifact.filename, artifact_type=artifact.artifact_type,
            storage_reference=artifact.storage_reference, sha256=artifact.sha256,
            controlled=artifact.sha256 is not None, classification=artifact.classification,
            distribution_level=artifact.distribution_level,
            ai_access_policy=artifact.ai_access_policy,
            rules=[{"recipient_type": rule.recipient_type, "purpose": rule.purpose,
                    "decision": rule.decision, "recipient_code": rule.recipient_code}
                   for rule in by_artifact.get(artifact.id, [])],
        )
        for artifact in artifacts
    ]


def _entries(db, baseline_id):
    items = db.scalars(select(BaselinePackageItem)
                       .where(BaselinePackageItem.baseline_id == baseline_id)
                       .order_by(BaselinePackageItem.item_no)).all()
    rules = db.scalars(select(BaselinePackageRule).where(
        BaselinePackageRule.item_id.in_([item.id for item in items]))).all() if items else []
    by_item = {}
    for rule in rules:
        by_item.setdefault(rule.item_id, []).append(rule)
    return items, manifest_digest(baseline_entries(items, by_item))


def _next_number(db):
    count = db.scalar(select(func.count()).select_from(BaselinePackage)) or 0
    return f"BL-{str(count + 1).zfill(4)}"


def create_baseline(db, *, command: BaselineCreate, actor: ActorContext):
    if settings.read_only_mode:
        _fail("read_only_mode", 403)
    try:
        event = db.scalar(select(AuditEvent).where(
            AuditEvent.event_no == CREATE_EVENT + command.request_id.hex))
        if event is not None:
            receipt = dict(event.payload_json["receipt"])
            if (event.event_type != "BASELINE_PACKAGE" or event.action != "CREATED"
                    or event.entity_id != command.request_id
                    or event.payload_json.get("request") != command.model_dump(mode="json")
                    or not audit_actor_matches(event, actor)):
                _fail("baseline_request_conflict")
            baseline = db.get(BaselinePackage, uuid.UUID(receipt["baseline_id"]), populate_existing=True)
            if baseline is None or baseline.baseline_no != receipt["baseline_no"]:
                _fail("baseline_request_conflict")
            receipt["created"] = False
            db.rollback()
            return receipt, False
        if db.get(BaselinePackage, command.request_id) is not None:
            _fail("baseline_request_conflict")

        software = _software(db, command.software_id)
        source_snapshot = None
        if command.source_standard_release_id is not None:
            source_snapshot, items = _from_standard_release(
                db, command.source_standard_release_id, software.id)
        else:
            items = command.items
        for item in items:
            if item.controlled and item.sha256 is None:
                _fail(f"manifest_incomplete:{item.filename}", 422)
            if item.distribution_level != "INTERNAL_ONLY" and not item.rules:
                _fail(f"manifest_incomplete:{item.filename}", 422)

        baseline = BaselinePackage(id=command.request_id, baseline_no=_next_number(db),
                                   name=command.name, software_id=software.id, status="DRAFT",
                                   source_standard_release_id=source_snapshot.release_id
                                   if source_snapshot is not None else None)
        db.add(baseline)
        db.flush()
        for index, item in enumerate(items, start=1):
            row = BaselinePackageItem(baseline_id=baseline.id, item_no=index,
                                      component_code=item.component_code,
                                      component_version=item.component_version,
                                      filename=item.filename, artifact_type=item.artifact_type,
                                      storage_reference=item.storage_reference,
                                      sha256=item.sha256, controlled=item.controlled,
                                      classification=item.classification,
                                      distribution_level=item.distribution_level,
                                      ai_access_policy=item.ai_access_policy,
                                      file_size=item.file_size)
            db.add(row)
            db.flush()
            for rule in item.rules:
                db.add(BaselinePackageRule(item_id=row.id, recipient_type=rule.recipient_type,
                                           purpose=rule.purpose, decision=rule.decision,
                                           recipient_code=rule.recipient_code))
        db.flush()

        receipt = {
            "request_id": str(command.request_id), "baseline_id": str(baseline.id),
            "baseline_no": baseline.baseline_no, "name": baseline.name,
            "software_id": str(software.id), "status": baseline.status,
            "item_count": len(items), "content_hash": baseline.content_hash,
            "source_standard_release_id": str(baseline.source_standard_release_id)
            if baseline.source_standard_release_id is not None else None,
            "audit_event_no": CREATE_EVENT + command.request_id.hex, "created": True,
        }
        AuditEventService(db).record(
            event_no=receipt["audit_event_no"], event_type="BASELINE_PACKAGE", action="CREATED",
            entity_type="BASELINE_PACKAGE", entity_id=baseline.id, entity_ref=baseline.baseline_no,
            detail=command.reason,
            summary=f"Baseline {baseline.baseline_no}: {len(items)} declared items"[:240],
            payload={"version": 1, "request": command.model_dump(mode="json"),
                     "receipt": receipt, "actor_source": actor.source},
            **actor.audit_fields(),
        )
        db.commit()
        return receipt, True
    except IntegrityError as exc:
        db.rollback()
        text = str(getattr(exc, "orig", exc))
        if "uq_baseline_item_identity" in text or "uq_baseline_rule" in text:
            _fail("duplicate_manifest_item")
        _fail("baseline_request_conflict")
    except Exception:
        db.rollback()
        raise


def _transition(db, *, baseline_no, action, event_prefix, command, actor,
                allowed_status, new_status, extra=None):
    try:
        event = db.scalar(select(AuditEvent).where(
            AuditEvent.event_no == event_prefix + command.request_id.hex))
        if event is not None:
            receipt = dict(event.payload_json["receipt"])
            if (event.entity_ref != baseline_no or event.action != action
                    or event.payload_json.get("request") != command.model_dump(mode="json")
                    or not audit_actor_matches(event, actor)):
                _fail("baseline_request_conflict")
            receipt["created"] = False
            db.rollback()
            return receipt, False
        baseline = db.scalar(select(BaselinePackage)
                             .where(BaselinePackage.baseline_no == baseline_no)
                             .with_for_update().execution_options(populate_existing=True))
        if baseline is None:
            _fail("baseline_not_found", 404)
        if baseline.status not in allowed_status:
            _fail("baseline_retired" if baseline.status == "RETIRED" else
                  ("baseline_not_frozen" if baseline.status == "DRAFT" else "baseline_already_" + action.lower()))
        items, digest = _entries(db, baseline.id)
        baseline.status = new_status
        if action == "FROZEN":
            baseline.content_hash = digest
        receipt = {
            "request_id": str(command.request_id), "baseline_id": str(baseline.id),
            "baseline_no": baseline.baseline_no, "status": baseline.status,
            "item_count": len(items),
            "content_hash": baseline.content_hash,
            "audit_event_no": event_prefix + command.request_id.hex, "created": True,
            **(extra or {}),
        }
        AuditEventService(db).record(
            event_no=receipt["audit_event_no"], event_type="BASELINE_PACKAGE", action=action,
            entity_type="BASELINE_PACKAGE", entity_id=baseline.id, entity_ref=baseline.baseline_no,
            detail=command.reason,
            summary=f"Baseline {baseline.baseline_no} {action.lower()}"[:240],
            payload={"version": 1, "request": command.model_dump(mode="json"),
                     "receipt": receipt, "actor_source": actor.source},
            **actor.audit_fields(),
        )
        db.commit()
        return receipt, True
    except Exception:
        db.rollback()
        raise


def freeze_baseline(db, *, baseline_no, command: BaselineTransition, actor: ActorContext):
    if settings.read_only_mode:
        _fail("read_only_mode", 403)
    return _transition(db, baseline_no=baseline_no, action="FROZEN",
                       event_prefix=FREEZE_EVENT, command=command, actor=actor,
                       allowed_status={"DRAFT"}, new_status="FROZEN")


def retire_baseline(db, *, baseline_no, command: BaselineTransition, actor: ActorContext):
    if settings.read_only_mode:
        _fail("read_only_mode", 403)
    return _transition(db, baseline_no=baseline_no, action="RETIRED",
                       event_prefix=RETIRE_EVENT, command=command, actor=actor,
                       allowed_status={"FROZEN"}, new_status="RETIRED")


def describe(baseline, items):
    return {
        "baseline_id": str(baseline.id), "baseline_no": baseline.baseline_no, "name": baseline.name,
        "software_id": str(baseline.software_id), "status": baseline.status,
        "content_hash": baseline.content_hash, "item_count": items,
        "source_standard_release_id": str(baseline.source_standard_release_id)
        if baseline.source_standard_release_id is not None else None,
        "created_at": baseline.created_at.isoformat() if baseline.created_at else None,
    }
