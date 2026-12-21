"""Baseline packages: draft, freeze, retire, and assembling a release from one.

The baseline is a template of values; the release still freezes its own snapshot.
The tests below prove the template cannot be used before it is frozen, cannot be
used after it is retired, cannot cross to another software product, and cannot
silently diverge from the manifest a release actually froze.
"""
import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy import JSON, MetaData, create_engine, func, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from starlette.requests import Request
from starlette.responses import Response

import app.models  # noqa: F401  (register every table on Base.metadata)
from app.api import baselines, release_assembly
from app.auth import AuthenticatedPrincipal
from app.core.config import settings
from app.core.db import Base
from app.models.audit import AuditEvent
from app.models.baseline import (
    BaselinePackage, BaselinePackageItem, BaselinePackageRule, BaselinePackageUse,
)
from app.models.core import (
    Artifact, ComponentDefinition, Customer, Project, Release, SoftwareProduct, Supplier,
)
from app.models.security import GlobalRoleAssignment, SoftwareMembership, SecurityPrincipal
from app.models.snapshot import ReleaseSnapshot, SnapshotArtifact
from app.services.baseline_package import BaselineCreate, BaselineTransition
from app.services.manifest_digest import baseline_entries, manifest_digest
from app.services.release_assembly import AssemblyRelease

ISSUER = "https://baseline.synthetic.example"
DISPLAY = "Baseline Operator"
SOFTWARE_ID = uuid.UUID("77777777-7777-4777-8777-777777777777")
OTHER_SOFTWARE_ID = uuid.UUID("88888888-8888-4888-8888-888888888888")
PROJECT_ID = uuid.UUID("99999999-9999-4999-8999-999999999999")
CUSTOMER_ID = uuid.UUID("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
SHA = "b" * 64


def rule(**overrides):
    base = {"recipient_type": "CUSTOMER", "purpose": "PRODUCTION",
            "decision": "APPROVAL_REQUIRED", "recipient_code": "CUS-001"}
    base.update(overrides)
    return base


def item(**overrides):
    base = {"component_code": "BMS", "component_version": "1.0.0", "filename": "BMS.hex",
            "artifact_type": "HEX", "storage_reference": "s3://bucket/BMS.hex",
            "sha256": SHA, "controlled": True, "classification": "INTERNAL",
            "distribution_level": "CONTROLLED_EXTERNAL", "ai_access_policy": "DENY",
            "rules": [rule()]}
    base.update(overrides)
    return base


def baseline_body(**overrides):
    base = {"request_id": uuid.uuid4(), "software_id": SOFTWARE_ID, "name": "BMS baseline",
            "actor_name": DISPLAY, "reason": "Drafted the reusable BMS manifest",
            "items": [item()]}
    base.update(overrides)
    return BaselineCreate(**base)


def transition(**overrides):
    base = {"request_id": uuid.uuid4(), "actor_name": DISPLAY, "reason": "Reviewed the baseline"}
    base.update(overrides)
    return BaselineTransition(**base)


def assembly_body(**overrides):
    base = {"request_id": uuid.uuid4(), "release_type": "APPLICATION", "version": "2.0.0",
            "software_id": SOFTWARE_ID, "project_id": PROJECT_ID, "actor_name": DISPLAY,
            "reason": "Assembled from the baseline"}
    base.update(overrides)
    return AssemblyRelease(**base)


def seed(db):
    supplier = Supplier(code="BL-S", name="Synthetic supplier")
    db.add(supplier); db.flush()
    db.add_all([
        SoftwareProduct(id=SOFTWARE_ID, supplier_id=supplier.id, code="BL-SW", name="Synthetic software"),
        SoftwareProduct(id=OTHER_SOFTWARE_ID, supplier_id=supplier.id, code="BL-OTHER", name="Other software"),
    ])
    customer = Customer(id=CUSTOMER_ID, code="BL-C", name="Synthetic customer")
    db.add(customer); db.flush()
    db.add(Project(id=PROJECT_ID, customer_id=customer.id, project_code="BL-P", name="Synthetic project"))
    db.add(ComponentDefinition(code="BMS", name="Battery management"))
    people = {name: SecurityPrincipal(issuer=ISSUER, subject="bl-" + name, principal_type="USER",
                                      display_name=DISPLAY if name != "other" else "Other Operator")
              for name in ("admin", "maintainer", "contributor", "other")}
    db.add_all(people.values()); db.flush()
    db.add(GlobalRoleAssignment(principal_id=people["admin"].id, role="PLATFORM_ADMIN"))
    db.add(SoftwareMembership(principal_id=people["maintainer"].id, software_id=SOFTWARE_ID,
                              role="SOFTWARE_MAINTAINER"))
    from app.models.security import ProjectMembership
    db.add(ProjectMembership(principal_id=people["contributor"].id, project_id=PROJECT_ID,
                             role="CONTRIBUTOR"))
    db.commit()
    return {"people": {name: row.id for name, row in people.items()}}


def configure(monkeypatch):
    for key, value in {"auth_mode": "oidc", "oidc_issuer_url": ISSUER, "read_only_mode": False}.items():
        monkeypatch.setattr(settings, key, value)


def actor_request(db, ids, name):
    principal = db.get(SecurityPrincipal, ids["people"][name])
    request = Request({"type": "http", "method": "POST", "path": "/",
                       "headers": [(b"authorization", b"Bearer synthetic-baseline-token")]})
    request.state.principal = AuthenticatedPrincipal(
        principal.id, principal.issuer, principal.subject, principal.principal_type,
        principal.display_name, principal.email)
    return request


@pytest.fixture
def baseline_db(monkeypatch):
    configure(monkeypatch)
    metadata = MetaData()
    for table in Base.metadata.sorted_tables:
        copied = table.to_metadata(metadata)
        for column in copied.columns:
            if isinstance(column.type, JSONB):
                column.type = JSON()
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False},
                           poolclass=StaticPool)
    metadata.create_all(engine)
    with Session(engine, expire_on_commit=False) as db:
        yield db, seed(db)
    engine.dispose()


def freeze(db, ids, baseline_no, body=None):
    body = body or transition(reason="Freeze the reviewed baseline")
    return baselines.freeze(baseline_no, body, actor_request(db, ids, "maintainer"), Response(), db)


def draft(db, ids, **overrides):
    body = baseline_body(**overrides)
    return baselines.create(body, actor_request(db, ids, "maintainer"), Response(), db)


def test_a_draft_baseline_copies_values_and_has_no_digest(baseline_db):
    db, ids = baseline_db
    receipt = draft(db, ids)
    assert receipt["created"] is True and receipt["status"] == "DRAFT"
    assert receipt["item_count"] == 1 and receipt["content_hash"] is None
    stored = db.get(BaselinePackage, uuid.UUID(receipt["baseline_id"]))
    assert stored.content_hash is None and stored.status == "DRAFT"
    item_row = db.scalars(select(BaselinePackageItem)).one()
    assert item_row.sha256 == SHA
    assert db.scalar(select(func.count()).select_from(BaselinePackageRule)) == 1
    audit = db.scalars(select(AuditEvent).where(
        AuditEvent.event_no ==
        f"EVT-BL-CREATE-{uuid.UUID(receipt['request_id']).hex}")).one()
    assert audit.actor_principal_id == ids["people"]["maintainer"]


def test_freezing_fixes_the_manifest_digest_and_replays(baseline_db):
    db, ids = baseline_db
    created = draft(db, ids)
    before = db.scalar(select(func.count()).select_from(AuditEvent))
    receipt = freeze(db, ids, created["baseline_no"])
    assert receipt["status"] == "FROZEN" and len(receipt["content_hash"]) == 64
    items = db.scalars(select(BaselinePackageItem)).all()
    rules = db.scalars(select(BaselinePackageRule)).all()
    by_item = {item_row.id: [rule_row for rule_row in rules if rule_row.item_id == item_row.id]
               for item_row in items}
    assert receipt["content_hash"] == manifest_digest(baseline_entries(items, by_item))
    again = freeze(db, ids, created["baseline_no"], body=transition(
        request_id=receipt["request_id"], reason="Freeze the reviewed baseline"))
    assert again["created"] is False and again["content_hash"] == receipt["content_hash"]
    assert db.scalar(select(func.count()).select_from(AuditEvent)) == before + 1


def test_only_a_maintainer_may_create_or_freeze(baseline_db):
    db, ids = baseline_db
    with pytest.raises(HTTPException) as error:
        baselines.create(baseline_body(), actor_request(db, ids, "contributor"), Response(), db)
    assert error.value.status_code == 403
    created = draft(db, ids)
    with pytest.raises(HTTPException) as error:
        baselines.freeze(created["baseline_no"], transition(), actor_request(db, ids, "other"),
                         Response(), db)
    assert error.value.status_code == 403


def test_a_draft_cannot_retire_and_a_frozen_one_can(baseline_db):
    db, ids = baseline_db
    created = draft(db, ids)
    with pytest.raises(HTTPException) as error:
        baselines.retire(created["baseline_no"], transition(), actor_request(db, ids, "maintainer"),
                         Response(), db)
    assert error.value.status_code == 409
    assert str(error.value.detail) == "baseline_not_frozen"
    freeze(db, ids, created["baseline_no"])
    receipt = baselines.retire(created["baseline_no"], transition(),
                               actor_request(db, ids, "maintainer"), Response(), db)
    assert receipt["status"] == "RETIRED"


def test_a_baseline_may_be_copied_from_a_standard_release_snapshot(baseline_db):
    db, ids = baseline_db
    release_receipt = release_assembly.assemble(
        assembly_body(release_type="STANDARD", project_id=None, items=[item()],
                      version="1.0.0"),
        actor_request(db, ids, "admin"), Response(), db)
    receipt = draft(db, ids, items=None,
                    source_standard_release_id=uuid.UUID(release_receipt["release_id"]),
                    name="BMS baseline from standard 1.0.0")
    assert receipt["item_count"] == 1
    stored = db.get(BaselinePackage, uuid.UUID(receipt["baseline_id"]))
    assert str(stored.source_standard_release_id) == release_receipt["release_id"]


def test_assembling_from_a_draft_baseline_is_refused(baseline_db):
    db, ids = baseline_db
    created = draft(db, ids)
    with pytest.raises(HTTPException) as error:
        release_assembly.assemble(
            assembly_body(baseline_package_id=uuid.UUID(created["baseline_id"])),
            actor_request(db, ids, "admin"), Response(), db)
    assert error.value.status_code == 409
    assert str(error.value.detail) == "baseline_not_frozen"
    assert db.scalar(select(func.count()).select_from(Release)) == 0


def test_assembling_from_another_softwares_baseline_is_refused(baseline_db):
    db, ids = baseline_db
    created = draft(db, ids)
    freeze(db, ids, created["baseline_no"])
    with pytest.raises(HTTPException) as error:
        release_assembly.assemble(
            assembly_body(baseline_package_id=uuid.UUID(created["baseline_id"]),
                          software_id=OTHER_SOFTWARE_ID),
            actor_request(db, ids, "admin"), Response(), db)
    assert error.value.status_code == 409
    assert str(error.value.detail) == "baseline_software_mismatch"


def test_assembling_from_a_frozen_baseline_freezes_its_own_snapshot(baseline_db):
    db, ids = baseline_db
    created = draft(db, ids)
    frozen = freeze(db, ids, created["baseline_no"])
    receipt = release_assembly.assemble(
        assembly_body(baseline_package_id=uuid.UUID(frozen["baseline_id"])),
        actor_request(db, ids, "admin"), Response(), db)
    assert receipt["manifest_source"] == "BASELINE"
    assert receipt["baseline_no"] == frozen["baseline_no"]
    assert receipt["baseline_content_hash"] == frozen["content_hash"]
    assert receipt["manifest_hash"] == frozen["content_hash"]
    # The snapshot's own hash still names this release's version, so it differs.
    snapshot = db.get(ReleaseSnapshot, uuid.UUID(receipt["snapshot_id"]))
    assert snapshot.release_id == uuid.UUID(receipt["release_id"])
    assert snapshot.content_hash != frozen["content_hash"]
    use = db.scalars(select(BaselinePackageUse)).one()
    assert use.baseline_content_hash == use.snapshot_manifest_hash == frozen["content_hash"]
    detail = db.get(Release, uuid.UUID(receipt["release_id"]))
    assert detail.status == "DRAFT"


def test_a_baseline_edited_after_freezing_is_reported_as_diverged(baseline_db):
    db, ids = baseline_db
    created = draft(db, ids)
    freeze(db, ids, created["baseline_no"])
    edited = db.scalars(select(BaselinePackageItem)).one()
    edited.sha256 = "c" * 64
    db.commit()
    with pytest.raises(HTTPException) as error:
        release_assembly.assemble(
            assembly_body(baseline_package_id=uuid.UUID(created["baseline_id"])),
            actor_request(db, ids, "admin"), Response(), db)
    assert error.value.status_code == 409
    assert str(error.value.detail) == "baseline_content_diverged"
    assert db.scalar(select(func.count()).select_from(Release)) == 0


def test_a_retired_baseline_cannot_assemble(baseline_db):
    db, ids = baseline_db
    created = draft(db, ids)
    freeze(db, ids, created["baseline_no"])
    baselines.retire(created["baseline_no"], transition(), actor_request(db, ids, "maintainer"),
                     Response(), db)
    with pytest.raises(HTTPException) as error:
        release_assembly.assemble(
            assembly_body(baseline_package_id=uuid.UUID(created["baseline_id"])),
            actor_request(db, ids, "admin"), Response(), db)
    assert str(error.value.detail) == "baseline_retired"


def test_the_catalog_and_the_detail_expose_the_baseline_id_the_browser_needs(baseline_db):
    db, ids = baseline_db
    created = draft(db, ids)
    frozen = freeze(db, ids, created["baseline_no"])
    listed = baselines.list_baselines(software_id=None, status=None, limit=50, db=db)
    assert [row["baseline_id"] for row in listed["items"]] == [created["baseline_id"]]
    assert listed["items"][0]["baseline_no"] == created["baseline_no"]
    assert listed["items"][0]["content_hash"] == frozen["content_hash"]
    detail = baselines.show(created["baseline_no"], db=db)
    assert detail["baseline_id"] == created["baseline_id"]
    assert detail["baseline_no"] == created["baseline_no"]
    assert detail["content_hash"] == frozen["content_hash"]
    assert [entry["component_code"] for entry in detail["items"]] == ["BMS"]
