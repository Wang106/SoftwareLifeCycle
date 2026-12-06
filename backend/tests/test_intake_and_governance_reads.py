"""Organization intake and the two governance reads.

The writes are called directly with synthetic principals, like the other
authorization tests: role gate, one audit event, replay by request id, and the
customer boundary for a project administrator. The reads prove that AUDITOR and
PROJECT_VIEWER finally decide something.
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
from app.api import governance_reads, intake
from app.auth import AuthenticatedPrincipal
from app.core.config import settings
from app.core.db import Base
from app.models.audit import AuditEvent
from app.models.change import SoftwareChangeRequest
from app.models.core import Customer, Project, SoftwareProduct, Supplier
from app.models.security import GlobalRoleAssignment, ProjectMembership, SecurityPrincipal
from app.services.intake import CustomerInput, ProjectInput

ISSUER = "https://intake.synthetic.example"
LONG = "synthetic full name"
CUSTOMER_ID = uuid.UUID("11111111-1111-4111-8111-111111111111")
PROJECT_ID = uuid.UUID("22222222-2222-4222-8222-222222222222")
OTHER_CUSTOMER_ID = uuid.UUID("33333333-3333-4333-8333-333333333333")


def seed(db):
    supplier = Supplier(code="IN-S", name="Synthetic supplier")
    db.add(supplier); db.flush()
    product = SoftwareProduct(supplier_id=supplier.id, code="IN-SW", name="Synthetic software")
    home = Customer(id=CUSTOMER_ID, code="IN-C", name="Home customer")
    other = Customer(id=OTHER_CUSTOMER_ID, code="IN-O", name="Foreign customer")
    db.add_all([product, home, other]); db.flush()
    project = Project(id=PROJECT_ID, customer_id=home.id, project_code="IN-P", name="Home project")
    db.add(project); db.flush()
    db.add(SoftwareChangeRequest(request_no="IN-SCR-1", title="Synthetic change",
                                 source="CUSTOMER", scope="PROJECT", change_type="FIX",
                                 software_id=product.id, customer_id=home.id,
                                 project_id=project.id, status="DRAFT"))
    people = {name: SecurityPrincipal(issuer=ISSUER, subject="in-" + name,
                                      principal_type="USER", display_name=name)
              for name in ("project_admin", "viewer", "auditor", "outsider", "admin")}
    db.add_all(people.values()); db.flush()
    db.add_all([
        ProjectMembership(principal_id=people["project_admin"].id, project_id=project.id,
                          role="PROJECT_ADMIN"),
        ProjectMembership(principal_id=people["viewer"].id, project_id=project.id,
                          role="PROJECT_VIEWER"),
        GlobalRoleAssignment(principal_id=people["auditor"].id, role="AUDITOR"),
        GlobalRoleAssignment(principal_id=people["admin"].id, role="PLATFORM_ADMIN"),
    ])
    db.commit()
    return {"project": project.id, "people": {name: row.id for name, row in people.items()}}


def configure(monkeypatch):
    for key, value in {"auth_mode": "oidc", "oidc_issuer_url": ISSUER, "read_only_mode": False}.items():
        monkeypatch.setattr(settings, key, value)


def actor_request(db, ids, name):
    principal = db.get(SecurityPrincipal, ids["people"][name])
    request = Request({"type": "http", "method": "POST", "path": "/",
                       "headers": [(b"authorization", b"Bearer synthetic-intake-token")]})
    request.state.principal = AuthenticatedPrincipal(
        principal.id, principal.issuer, principal.subject, principal.principal_type,
        principal.display_name, principal.email)
    return request


def events(db):
    return db.scalar(select(func.count()).select_from(AuditEvent))


@pytest.fixture
def intake_db(monkeypatch):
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


def customer_input(request_id=None, code="IN-NEW"):
    return CustomerInput(request_id=request_id or uuid.uuid4(), actor_name=LONG,
                         reason="Registered a new customer", code=code,
                         name="New customer", region="APAC")


def project_input(request_id=None, customer_id=CUSTOMER_ID, code="IN-NEW-P"):
    return ProjectInput(request_id=request_id or uuid.uuid4(), actor_name=LONG,
                        reason="Registered a new project", customer_id=customer_id,
                        project_code=code, name="New project")


def test_customer_creation_requires_a_project_administrator(intake_db):
    db, ids = intake_db
    before = events(db)
    for name in ("viewer", "auditor", "outsider"):
        with pytest.raises(HTTPException) as error:
            intake.add_customer(customer_input(code="IN-DENIED-" + name),
                                Response(), actor_request(db, ids, name), db)
        assert error.value.status_code == 403
    assert events(db) == before


def test_customer_creation_writes_one_event_and_replays(intake_db):
    db, ids = intake_db
    before = events(db)
    request_id = uuid.uuid4()
    body = customer_input(request_id, code="IN-ONE")
    first = intake.add_customer(body, Response(), actor_request(db, ids, "admin"), db)
    assert first["created"] is True and first["code"] == "IN-ONE"
    assert events(db) == before + 1
    again = intake.add_customer(customer_input(request_id, code="IN-ONE"), Response(),
                                actor_request(db, ids, "admin"), db)
    assert again["created"] is False
    assert events(db) == before + 1
    audit = db.scalars(select(AuditEvent).where(
        AuditEvent.event_no == f"EVT-CUST-CREATE-{request_id.hex}")).one()
    assert audit.actor_principal_id == ids["people"]["admin"]


def test_project_administrator_only_creates_inside_its_customer(intake_db):
    db, ids = intake_db
    outside = project_input(customer_id=OTHER_CUSTOMER_ID, code="IN-FOREIGN")
    with pytest.raises(HTTPException) as error:
        intake.add_project(outside, Response(), actor_request(db, ids, "project_admin"), db)
    assert error.value.status_code == 403
    inside = intake.add_project(project_input(code="IN-HOME"), Response(),
                                actor_request(db, ids, "project_admin"), db)
    assert inside["created"] is True and inside["project_code"] == "IN-HOME"


def test_project_replay_after_an_actor_change_is_refused(intake_db):
    db, ids = intake_db
    request_id = uuid.uuid4()
    intake.add_project(project_input(request_id, code="IN-RACE"), Response(),
                       actor_request(db, ids, "admin"), db)
    with pytest.raises(HTTPException) as error:
        intake.add_project(project_input(request_id, code="IN-RACE"), Response(),
                           actor_request(db, ids, "project_admin"), db)
    assert error.value.status_code == 409


def test_audit_trail_is_readable_only_by_an_auditor(intake_db):
    db, ids = intake_db
    for name in ("viewer", "outsider", "project_admin"):
        with pytest.raises(HTTPException) as error:
            governance_reads.read_audit_trail(actor_request(db, ids, name), entity_type=None,
                entity_ref=None, event_type=None, limit=50, db=db)
        assert error.value.status_code == 403
    for name in ("auditor", "admin"):
        answer = governance_reads.read_audit_trail(actor_request(db, ids, name), entity_type=None,
                entity_ref=None, event_type=None, limit=50, db=db)
        assert isinstance(answer["events"], list)


def test_project_workspace_needs_the_project_viewer(intake_db):
    db, ids = intake_db
    for name in ("outsider", "auditor"):
        with pytest.raises(HTTPException) as error:
            governance_reads.read_project_workspace(ids["project"], actor_request(db, ids, name), db)
        assert error.value.status_code == 403
    answer = governance_reads.read_project_workspace(ids["project"],
                                                     actor_request(db, ids, "viewer"), db)
    assert answer["change_requests"][0]["change_no"] == "IN-SCR-1"
    assert answer["application_releases"] == []
    assert answer["test_releases"] == []
