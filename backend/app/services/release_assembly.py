"""Assemble a release from a manifest: components, artifacts, policies, first snapshot.

The snapshot only ever exists as "what this release froze", so it cannot be shared
across releases. What this service removes is the extra trip: the manifest arrives
with the creation request — declared inline, or copied from a frozen baseline
package — and the freeze happens in the same transaction, through the same
validation the standalone freeze button uses.
"""
import hashlib
import json
import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.actor import ActorContext, audit_actor_matches
from app.core.config import settings
from app.models.audit import AuditEvent
from app.models.baseline import (
    BaselinePackage, BaselinePackageItem, BaselinePackageRule, BaselinePackageUse,
)
from app.models.core import (
    ApplicationReleaseDetail,
    Artifact,
    ComponentDefinition,
    Customer,
    Project,
    Release,
    ReleaseComponent,
    SoftwareProduct,
    StandardReleaseDetail,
)
from app.models.policy import ArtifactDistributionRule
from app.models.revocation import ReleaseChainRevocation
from app.models.snapshot import ReleaseSnapshot, SnapshotArtifact
from app.models.snapshot_policy import SnapshotArtifactDistributionRule
from app.services.audit import AuditEventService
from app.services.manifest_digest import manifest_digest, snapshot_entries
from app.services.manifest_schema import ManifestItem, canonical
from app.services.snapshot import SnapshotError, SnapshotService

ASSEMBLY_EVENT = "EVT-RASM-"


class AssemblyError(ValueError):
    def __init__(self, detail, status_code=409):
        super().__init__(detail)
        self.status_code = status_code


def _fail(detail, status=409):
    raise AssemblyError(detail, status)


class AssemblyRelease(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: uuid.UUID
    release_type: Literal["STANDARD", "APPLICATION"]
    version: str = Field(strict=True, min_length=1, max_length=100)
    release_notes: str | None = Field(default=None, strict=True, max_length=4000)
    software_id: uuid.UUID
    project_id: uuid.UUID | None = None
    standard_base_release_id: uuid.UUID | None = None
    baseline_package_id: uuid.UUID | None = None
    actor_name: str = Field(strict=True, min_length=1, max_length=120)
    reason: str = Field(strict=True, min_length=1, max_length=4000)
    items: list[ManifestItem] | None = Field(default=None, max_length=200)

    @field_validator("request_id", "software_id", "project_id", "standard_base_release_id",
                     "baseline_package_id", mode="before")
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

    @field_validator("version", "actor_name", "reason")
    @classmethod
    def canonical_text(cls, value, info):
        limits = {"version": 100, "actor_name": 120, "reason": 4000}
        return canonical(value, info.field_name, limits[info.field_name])

    @field_validator("release_notes")
    @classmethod
    def canonical_notes(cls, value):
        if value is None:
            return None
        return canonical(value, "release_notes", 4000)

    @model_validator(mode="after")
    def coherent_scope(self):
        if self.release_type == "STANDARD":
            if self.project_id is not None or self.standard_base_release_id is not None:
                raise ValueError("a standard release takes no project or base")
        elif self.project_id is None:
            raise ValueError("an application release requires a project")
        declared = self.items is not None
        copied = self.baseline_package_id is not None
        if declared == copied:
            raise ValueError("declare items or name one baseline package, not both and not neither")
        if declared and not self.items:
            raise ValueError("a declared manifest is never empty")
        return self


def manifest_fingerprint(command: AssemblyRelease) -> str:
    payload = command.model_dump(mode="json", exclude={"reason", "actor_name"})
    return hashlib.sha256(
        json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def _replay(db, event, command, actor, fingerprint):
    if not isinstance(event.payload_json, dict) or set(event.payload_json) != {
        "version", "request", "context", "receipt", "actor_source", "manifest_fingerprint",
    }:
        _fail("assembly_request_conflict")
    payload = event.payload_json
    if (payload["version"] != 1 or payload["actor_source"] not in
            {"AUTHENTICATED_PRINCIPAL", "REQUEST_DECLARED", "NOT_PROVIDED"}
            or payload["manifest_fingerprint"] != fingerprint
            or payload["request"] != command.model_dump(mode="json")):
        _fail("assembly_request_conflict")
    if event.event_type != "RELEASE_ASSEMBLED" or event.action != "ASSEMBLED" or \
            event.entity_type != "RELEASE" or event.entity_id != command.request_id:
        _fail("assembly_request_conflict")
    if not audit_actor_matches(event, actor):
        _fail("assembly_request_conflict")
    receipt = dict(payload["receipt"])
    release = db.get(Release, command.request_id, populate_existing=True)
    snapshot = db.get(ReleaseSnapshot, uuid.UUID(receipt["snapshot_id"]), populate_existing=True)
    if release is None or snapshot is None or snapshot.release_id != release.id or \
            snapshot.content_hash != receipt["content_hash"] or snapshot.snapshot_no != receipt["snapshot_no"]:
        _fail("assembly_request_conflict")
    count = db.scalar(select(func.count()).select_from(SnapshotArtifact)
                      .where(SnapshotArtifact.snapshot_id == snapshot.id))
    if count != receipt["artifact_count"]:
        _fail("assembly_request_conflict")
    receipt["created"] = False
    return receipt


def _locked(db, model, key):
    return db.scalar(select(model).where(model.id == key).with_for_update()
                     .execution_options(populate_existing=True))


def _scope(db, command):
    """Verify every association before anything is written."""
    software = _locked(db, SoftwareProduct, command.software_id)
    if software is None:
        _fail("software_not_found", 404)
    if software.status != "ACTIVE":
        _fail("software_inactive")
    project = customer = None
    if command.project_id is not None:
        project = _locked(db, Project, command.project_id)
        if project is None:
            _fail("project_not_found", 404)
        customer = _locked(db, Customer, project.customer_id)
        if customer is None or project.status != "ACTIVE" or customer.status != "ACTIVE":
            _fail("release_scope_conflict")
    standard = None
    if command.standard_base_release_id is not None:
        standard = _locked(db, Release, command.standard_base_release_id)
        if (standard is None or standard.release_type != "STANDARD"
                or standard.software_id != software.id
                or standard.status == "REVOKED"
                or db.scalar(select(ReleaseChainRevocation.id)
                             .where(ReleaseChainRevocation.release_id == standard.id)) is not None):
            _fail("standard_base_conflict")
        if db.get(StandardReleaseDetail, standard.id) is None:
            _fail("standard_base_conflict")
    return software, project, customer, standard


def _baseline(db, command):
    """Load a frozen baseline as the manifest, refusing anything less."""
    baseline = _locked(db, BaselinePackage, command.baseline_package_id)
    if baseline is None:
        _fail("baseline_not_found", 404)
    if baseline.status == "RETIRED":
        _fail("baseline_retired")
    if baseline.status != "FROZEN" or not baseline.content_hash:
        _fail("baseline_not_frozen")
    if baseline.software_id != command.software_id:
        _fail("baseline_software_mismatch")
    rows = db.scalars(select(BaselinePackageItem)
                      .where(BaselinePackageItem.baseline_id == baseline.id)
                      .order_by(BaselinePackageItem.item_no)).all()
    rules = db.scalars(select(BaselinePackageRule).where(
        BaselinePackageRule.item_id.in_([row.id for row in rows]))).all() if rows else []
    by_item = {}
    for rule in rules:
        by_item.setdefault(rule.item_id, []).append(rule)
    items = [
        ManifestItem(
            component_code=row.component_code, component_version=row.component_version,
            filename=row.filename, artifact_type=row.artifact_type,
            storage_reference=row.storage_reference, sha256=row.sha256, controlled=row.controlled,
            classification=row.classification, distribution_level=row.distribution_level,
            ai_access_policy=row.ai_access_policy, file_size=row.file_size,
            rules=[{"recipient_type": rule.recipient_type, "purpose": rule.purpose,
                    "decision": rule.decision, "recipient_code": rule.recipient_code}
                   for rule in by_item.get(row.id, [])],
        )
        for row in rows
    ]
    if not items:
        _fail("baseline_not_frozen")
    return baseline, items


def _components(db, items):
    codes = sorted({item.component_code for item in items})
    versions = {}
    for item in items:
        versions.setdefault(item.component_code, set()).add(item.component_version)
    if any(len(values) > 1 for values in versions.values()):
        _fail("duplicate_component_version", 422)
    versions = {code: next(iter(values)) for code, values in versions.items()}
    definitions = {}
    for code in codes:
        definition = db.scalar(select(ComponentDefinition).where(ComponentDefinition.code == code))
        if definition is None or not definition.is_active:
            _fail(f"component_not_found:{code}", 404)
        definitions[code] = definition
    return definitions, versions


def _snapshot_manifest_hash(db, snapshot_id):
    artifacts = db.scalars(select(SnapshotArtifact)
                           .where(SnapshotArtifact.snapshot_id == snapshot_id)).all()
    rules = db.scalars(select(SnapshotArtifactDistributionRule).where(
        SnapshotArtifactDistributionRule.snapshot_artifact_id.in_(
            [artifact.id for artifact in artifacts]))).all() if artifacts else []
    by_artifact = {}
    for rule in rules:
        by_artifact.setdefault(rule.snapshot_artifact_id, []).append(rule)
    return manifest_digest(snapshot_entries(artifacts, by_artifact))


def assemble_release(db, *, command: AssemblyRelease, actor: ActorContext):
    if settings.read_only_mode:
        _fail("read_only_mode", 403)
    fingerprint = manifest_fingerprint(command)
    try:
        event = db.scalar(select(AuditEvent).where(
            AuditEvent.event_no == ASSEMBLY_EVENT + command.request_id.hex))
        if event is not None:
            result = _replay(db, event, command, actor, fingerprint)
            db.rollback()
            return result, False
        if db.get(Release, command.request_id) is not None:
            _fail("assembly_request_conflict")

        software, project, customer, standard = _scope(db, command)
        baseline = None
        if command.baseline_package_id is not None:
            baseline, items = _baseline(db, command)
        else:
            items = command.items
        for item in items:
            if item.controlled and item.sha256 is None:
                _fail(f"manifest_incomplete:{item.filename}", 422)
            if item.distribution_level != "INTERNAL_ONLY" and not item.rules:
                _fail(f"manifest_incomplete:{item.filename}", 422)
        definitions, versions = _components(db, items)

        row = Release(id=command.request_id, software_id=software.id,
                      customer_scope_id=customer.id if customer is not None else None,
                      release_type=command.release_type, version=command.version, status="DRAFT",
                      release_notes=command.release_notes)
        db.add(row)
        db.flush()
        if command.release_type == "STANDARD":
            db.add(StandardReleaseDetail(release_id=row.id))
        else:
            db.add(ApplicationReleaseDetail(
                release_id=row.id, customer_id=customer.id if customer is not None else None,
                project_id=project.id,
                standard_base_release_id=standard.id if standard is not None else None,
                baseline_package_id=baseline.id if baseline is not None else None))

        component_rows = {}
        for code in sorted(definitions):
            component = ReleaseComponent(release_id=row.id, component_definition_id=definitions[code].id,
                                         version=versions[code], delta_type="ADDED")
            db.add(component)
            db.flush()
            component_rows[code] = component

        for item in items:
            artifact = Artifact(release_component_id=component_rows[item.component_code].id,
                                artifact_type=item.artifact_type, filename=item.filename,
                                storage_reference=item.storage_reference, file_size=item.file_size,
                                sha256=item.sha256, controlled=item.controlled,
                                classification=item.classification,
                                distribution_level=item.distribution_level,
                                ai_access_policy=item.ai_access_policy)
            db.add(artifact)
            db.flush()
            for rule in item.rules:
                db.add(ArtifactDistributionRule(artifact_id=artifact.id,
                                                recipient_type=rule.recipient_type,
                                                purpose=rule.purpose, decision=rule.decision,
                                                recipient_code=rule.recipient_code))
        db.flush()

        try:
            snapshot = SnapshotService().create(db, row.id, actor_context=actor, commit=False)
        except SnapshotError as exc:
            _fail(f"snapshot_rejected:{exc}", 422)

        manifest_hash = _snapshot_manifest_hash(db, snapshot.id)
        if baseline is not None:
            if manifest_hash != baseline.content_hash:
                _fail("baseline_content_diverged")
            db.add(BaselinePackageUse(baseline_id=baseline.id, release_id=row.id,
                                      snapshot_id=snapshot.id,
                                      baseline_content_hash=baseline.content_hash,
                                      snapshot_manifest_hash=manifest_hash))

        artifact_count = db.scalar(select(func.count()).select_from(SnapshotArtifact)
                                   .where(SnapshotArtifact.snapshot_id == snapshot.id))
        receipt = {
            "request_id": str(command.request_id), "release_id": str(row.id),
            "release_type": row.release_type, "version": row.version, "status": row.status,
            "snapshot_id": str(snapshot.id), "snapshot_no": snapshot.snapshot_no,
            "content_hash": snapshot.content_hash, "artifact_count": artifact_count,
            "manifest_source": "BASELINE" if baseline is not None else "INLINE",
            "baseline_no": baseline.baseline_no if baseline is not None else None,
            "baseline_content_hash": baseline.content_hash if baseline is not None else None,
            "manifest_hash": manifest_hash,
            "audit_event_no": ASSEMBLY_EVENT + command.request_id.hex, "created": True,
        }
        context = {
            "software_id": str(software.id), "software_code": software.code,
            "project_id": str(project.id) if project is not None else None,
            "customer_id": str(customer.id) if customer is not None else None,
            "standard_base_release_id": str(standard.id) if standard is not None else None,
            "baseline_package_id": str(baseline.id) if baseline is not None else None,
        }
        AuditEventService(db).record(
            event_no=receipt["audit_event_no"], event_type="RELEASE_ASSEMBLED", action="ASSEMBLED",
            entity_type="RELEASE", entity_id=row.id, entity_ref=str(row.id), detail=command.reason,
            summary=f"{row.release_type} {row.version}: {artifact_count} artifacts frozen"[:240],
            payload={"version": 1, "request": command.model_dump(mode="json"), "context": context,
                     "receipt": receipt, "actor_source": actor.source,
                     "manifest_fingerprint": fingerprint},
            **actor.audit_fields(),
        )
        db.commit()
        return receipt, True
    except IntegrityError as exc:
        db.rollback()
        text = str(getattr(exc, "orig", exc))
        if "uq_release_customer_version" in text:
            _fail("release_version_conflict")
        if "uq_artifact_recipient_purpose_code" in text:
            _fail("duplicate_distribution_rule")
        _fail("assembly_request_conflict")
    except Exception:
        db.rollback()
        raise


def validate_command(values):
    try:
        return AssemblyRelease(**values)
    except ValidationError:
        _fail("invalid_assembly_request", 422)
