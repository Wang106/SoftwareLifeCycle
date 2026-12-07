"""Release assembly: manifest in, frozen snapshot out, one transaction.

Called directly with synthetic principals, like the other authorization tests.
The interesting parts are the two duties, the closed manifest schema and the
receipt replay, not the HTTP envelope.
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
from app.api import release_assembly as endpoint
from app.auth import AuthenticatedPrincipal
from app.core.config import settings
from app.core.db import Base
from app.models.audit import AuditEvent
from app.models.core import (
    Artifact, ComponentDefinition, Customer, Project, Release, ReleaseComponent,
    SoftwareProduct, Supplier,
)
from app.models.security import GlobalRoleAssignment, ProjectMembership, SoftwareMembership, SecurityPrincipal
from app.models.snapshot import ReleaseSnapshot, SnapshotArtifact
from app.services.release_assembly import AssemblyRelease, manifest_fingerprint

ISSUER = "https://assembly.synthetic.example"
DISPLAY = "Assembly Operator"
SOFTWARE_ID = uuid.UUID("44444444-4444-4444-8444-444444444444")
PROJECT_ID = uuid.UUID("55555555-5555-4555-8555-555555555555")
CUSTOMER_ID = uuid.UUID("66666666-6666-4666-8666-666666666666")
SHA = "a" * 64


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


def command(**overrides):
    base = {"request_id": uuid.uuid4(), "release_type": "APPLICATION", "version": "1.0.0",
            "software_id": SOFTWARE_ID, "project_id": PROJECT_ID,
            "actor_name": DISPLAY, "reason": "Assembled a release from its manifest",
            "items": [item()]}
    base.update(overrides)
    return AssemblyRelease(**base)


def seed(db):
    supplier = Supplier(code="AS-S", name="Synthetic supplier")
    db.add(supplier); db.flush()
    product = SoftwareProduct(id=SOFTWARE_ID, supplier_id=supplier.id, code="AS-SW", name="Synthetic software")
    customer = Customer(id=CUSTOMER_ID, code="AS-C", name="Synthetic customer")
    db.add_all([product, customer]); db.flush()
    db.add(Project(id=PROJECT_ID, customer_id=customer.id, project_code="AS-P", name="Synthetic project"))
    db.add_all([ComponentDefinition(code="BMS", name="Battery management"),
                ComponentDefinition(code="VCU", name="Vehicle control")])
    people = {name: SecurityPrincipal(issuer=ISSUER, subject="as-" + name,
                                      principal_type="USER", display_name=DISPLAY if name != "other" else "Other Operator")
              for name in ("admin", "maintainer", "contributor", "viewer", "other")}
    db.add_all(people.values()); db.flush()
    db.add(GlobalRoleAssignment(principal_id=people["admin"].id, role="PLATFORM_ADMIN"))
    db.add(SoftwareMembership(principal_id=people["maintainer"].id, software_id=product.id,
                              role="SOFTWARE_MAINTAINER"))
    db.add(ProjectMembership(principal_id=people["contributor"].id, project_id=PROJECT_ID,
                             role="CONTRIBUTOR"))
    db.add(ProjectMembership(principal_id=people["viewer"].id, project_id=PROJECT_ID,
                             role="PROJECT_VIEWER"))
    db.commit()
    return {"people": {name: row.id for name, row in people.items()}}


def configure(monkeypatch):
    for key, value in {"auth_mode": "oidc", "oidc_issuer_url": ISSUER, "read_only_mode": False}.items():
        monkeypatch.setattr(settings, key, value)


def actor_request(db, ids, name):
    principal = db.get(SecurityPrincipal, ids["people"][name])
    request = Request({"type": "http", "method": "POST", "path": "/",
                       "headers": [(b"authorization", b"Bearer synthetic-assembly-token")]})
    request.state.principal = AuthenticatedPrincipal(
        principal.id, principal.issuer, principal.subject, principal.principal_type,
        principal.display_name, principal.email)
    return request


def events(db):
    return db.scalar(select(func.count()).select_from(AuditEvent))


@pytest.fixture
def assembly_db(monkeypatch):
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


def test_assembly_creates_release_components_artifacts_and_the_first_snapshot(assembly_db):
    db, ids = assembly_db
    body = command(items=[item(), item(component_code="VCU", filename="VCU.hex",
                                       component_version="2.0.0")])
    receipt = endpoint.assemble(body, actor_request(db, ids, "admin"), Response(), db)

    release = db.get(Release, body.request_id)
    assert receipt["created"] is True and receipt["release_type"] == "APPLICATION"
    assert release.status == "DRAFT" and release.version == "1.0.0"
    assert release.customer_scope_id == CUSTOMER_ID
    assert db.scalar(select(func.count()).select_from(ReleaseComponent)) == 2
    assert db.scalar(select(func.count()).select_from(Artifact)) == 2
    assert receipt["artifact_count"] == 2
    assert len(receipt["content_hash"]) == 64
    snapshot = db.get(ReleaseSnapshot, uuid.UUID(receipt["snapshot_id"]))
    assert snapshot.release_id == release.id and snapshot.status == "FROZEN"
    assert db.scalar(select(func.count()).select_from(SnapshotArtifact)) == 2
    audit = db.scalars(select(AuditEvent).where(
        AuditEvent.event_no == f"EVT-RASM-{body.request_id.hex}")).one()
    assert audit.actor_principal_id == ids["people"]["admin"]
    assert audit.payload_json["receipt"]["content_hash"] == receipt["content_hash"]


def test_a_replayed_request_returns_the_same_receipt_without_writing_again(assembly_db):
    db, ids = assembly_db
    request_id = uuid.uuid4()
    body = command(request_id=request_id)
    first = endpoint.assemble(body, actor_request(db, ids, "admin"), Response(), db)
    before = events(db)
    again = endpoint.assemble(command(request_id=request_id),
                              actor_request(db, ids, "admin"), Response(), db)
    assert again["created"] is False
    assert again["snapshot_no"] == first["snapshot_no"]
    assert again["content_hash"] == first["content_hash"]
    assert events(db) == before


def test_a_replayed_request_with_a_changed_manifest_is_refused(assembly_db):
    db, ids = assembly_db
    request_id = uuid.uuid4()
    endpoint.assemble(command(request_id=request_id), actor_request(db, ids, "admin"), Response(), db)
    with pytest.raises(HTTPException) as error:
        endpoint.assemble(command(request_id=request_id, version="1.0.1"),
                          actor_request(db, ids, "admin"), Response(), db)
    assert error.value.status_code == 409
    assert str(error.value.detail) == "assembly_request_conflict"


def test_assembly_needs_the_software_maintainer_and_the_project_contributor(assembly_db):
    db, ids = assembly_db
    before = events(db)
    for name in ("contributor", "viewer", "other"):
        with pytest.raises(HTTPException) as error:
            endpoint.assemble(command(version=f"1.0.{name}"),
                              actor_request(db, ids, name), Response(), db)
        assert error.value.status_code == 403
    # The maintainer alone is not enough for a project-scoped release either.
    with pytest.raises(HTTPException) as error:
        endpoint.assemble(command(version="1.0.m"), actor_request(db, ids, "maintainer"),
                          Response(), db)
    assert error.value.status_code == 403
    assert events(db) == before


def test_a_maintainer_assembles_a_standard_release_without_a_project(assembly_db):
    db, ids = assembly_db
    receipt = endpoint.assemble(command(release_type="STANDARD", project_id=None, version="2.0.0"),
                                actor_request(db, ids, "maintainer"), Response(), db)
    assert receipt["created"] is True and receipt["release_type"] == "STANDARD"
    assert db.get(Release, uuid.UUID(receipt["release_id"])).customer_scope_id is None


def test_an_incomplete_manifest_names_the_offending_file(assembly_db):
    db, ids = assembly_db
    with pytest.raises(HTTPException) as error:
        endpoint.assemble(command(items=[item(sha256=None)]),
                          actor_request(db, ids, "admin"), Response(), db)
    assert error.value.status_code == 422
    assert str(error.value.detail) == "manifest_incomplete:BMS.hex"
    with pytest.raises(HTTPException) as error:
        endpoint.assemble(command(items=[item(distribution_level="EXTERNAL", rules=[])]),
                          actor_request(db, ids, "admin"), Response(), db)
    assert str(error.value.detail) == "manifest_incomplete:BMS.hex"
    assert db.scalar(select(func.count()).select_from(Release)) == 0


def test_an_unknown_component_is_a_404_and_a_duplicate_version_is_a_422(assembly_db):
    db, ids = assembly_db
    with pytest.raises(HTTPException) as error:
        endpoint.assemble(command(items=[item(component_code="MISSING")]),
                          actor_request(db, ids, "admin"), Response(), db)
    assert error.value.status_code == 404
    assert str(error.value.detail) == "component_not_found:MISSING"
    with pytest.raises(HTTPException) as error:
        endpoint.assemble(command(items=[item(filename="A.hex"),
                                         item(filename="B.hex", component_version="9.9.9")]),
                          actor_request(db, ids, "admin"), Response(), db)
    assert error.value.status_code == 422
    assert str(error.value.detail) == "duplicate_component_version"


def test_a_second_assembly_of_the_same_version_is_a_conflict(assembly_db):
    db, ids = assembly_db
    endpoint.assemble(command(), actor_request(db, ids, "admin"), Response(), db)
    with pytest.raises(HTTPException) as error:
        endpoint.assemble(command(), actor_request(db, ids, "admin"), Response(), db)
    assert error.value.status_code == 409
    assert str(error.value.detail) == "release_version_conflict"


def test_a_standard_release_cannot_carry_a_project(assembly_db):
    with pytest.raises(Exception) as error:
        command(release_type="STANDARD", project_id=PROJECT_ID)
    assert "standard release takes no project" in str(error.value)


def test_the_fingerprint_ignores_the_declared_actor_and_reason(assembly_db):
    base = command()
    assert manifest_fingerprint(base) == manifest_fingerprint(
        command(request_id=base.request_id, reason="Different reason", actor_name="Someone Else"))
