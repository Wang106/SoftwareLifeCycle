"""Request-chain transitions: role gate, status guard, separation of duties, replay.

These call the endpoint functions directly with a synthetic principal so the whole
path is exercised without a network stack, matching the other authorization tests.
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
from app.api import change_lifecycle, releases as releases_api, testing_releases, distribution as distribution_api
from app.auth import AuthenticatedPrincipal
from app.core.config import settings
from app.core.db import Base
from app.models.audit import AuditEvent
from app.models.change import SoftwareChangeRequest
from app.models.core import ApplicationReleaseDetail, Customer, Project, Release, SoftwareProduct, Supplier
from app.models.distribution import SoftwareAuthorization
from app.models.security import GlobalRoleAssignment, ProjectMembership, SecurityPrincipal
from app.models.snapshot import ReleaseSnapshot
from app.models.testing import TestRelease

ISSUER = "https://chain.synthetic.example"
LONG = "synthetic full name"

ROLES = {
    "requester": "CHANGE_REQUESTER",
    "closer": "CHANGE_CLOSER",
    "owner": "TEST_OWNER",
    "effector": "RELEASE_EFFECTOR",
    "recorder": "PRODUCTION_RECORDER",
}


def seed(db):
    supplier = Supplier(code="CH-S", name="Synthetic supplier")
    customer = Customer(code="CH-C", name="Synthetic customer")
    db.add_all([supplier, customer]); db.flush()
    product = SoftwareProduct(supplier_id=supplier.id, code="CH-SW", name="Synthetic software")
    project = Project(customer_id=customer.id, project_code="CH-P", name="Synthetic project")
    foreign = Project(customer_id=customer.id, project_code="CH-F", name="Foreign project")
    db.add_all([product, project, foreign]); db.flush()
    people = {
        name: SecurityPrincipal(issuer=ISSUER, subject="ch-" + name, principal_type="USER",
                                display_name=name)
        for name in [*ROLES, "outsider", "admin"]
    }
    db.add_all(people.values()); db.flush()

    release = Release(software_id=product.id, release_type="APPLICATION", version="CH-1",
                      status="APPROVED")
    db.add(release); db.flush()
    db.add(ApplicationReleaseDetail(release_id=release.id, customer_id=customer.id,
                                    project_id=project.id, standard_base_release_id=release.id))
    snapshot = ReleaseSnapshot(release_id=release.id, snapshot_no="CH-SNAP", snapshot_number=1,
                               status="FROZEN", content_hash="b" * 64)
    db.add(snapshot); db.flush()

    change = SoftwareChangeRequest(request_no="CH-SCR-1", title="Synthetic change",
                                   source="CUSTOMER", scope="PROJECT", change_type="FIX",
                                   software_id=product.id, customer_id=customer.id,
                                   project_id=project.id, status="SUBMITTED")
    test_release = TestRelease(test_release_no="CH-TR-1", release_id=release.id,
                               snapshot_id=snapshot.id, purpose_scope="TEST", status="DRAFT")
    authorization = SoftwareAuthorization(authorization_no="CH-AUTH-1", release_id=release.id,
                                          snapshot_id=snapshot.id, customer_id=customer.id,
                                          project_id=project.id, site_code="CH-SITE",
                                          line_code="CH-LINE", status="APPROVED")
    db.add_all([change, test_release, authorization])

    grants = []
    for name, role in ROLES.items():
        grants.append(ProjectMembership(principal_id=people[name].id, project_id=project.id,
                                        role=role))
    grants.append(ProjectMembership(principal_id=people["outsider"].id, project_id=foreign.id,
                                    role="CHANGE_CLOSER"))
    db.add_all(grants)
    db.add(GlobalRoleAssignment(principal_id=people["admin"].id, role="PLATFORM_ADMIN"))
    db.commit()
    return {"project": project.id, "foreign": foreign.id, "release": release.id,
            "change": change.id, "test_release": test_release.id,
            "authorization": authorization.id, "people": {n: p.id for n, p in people.items()}}


def configure(monkeypatch):
    for key, value in {"auth_mode": "oidc", "oidc_issuer_url": ISSUER, "read_only_mode": False}.items():
        monkeypatch.setattr(settings, key, value)


def actor_request(db, ids, name):
    principal = db.get(SecurityPrincipal, ids["people"][name])
    request = Request({"type": "http", "method": "POST", "path": "/",
                       "headers": [(b"authorization", b"Bearer synthetic-chain-token")]})
    request.state.principal = AuthenticatedPrincipal(
        principal.id, principal.issuer, principal.subject, principal.principal_type,
        principal.display_name, principal.email)
    return request


def events(db):
    return db.scalar(select(func.count()).select_from(AuditEvent))


@pytest.fixture
def chain_db(monkeypatch):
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


# --- change close ---------------------------------------------------------

def close_change(db, ids, name="closer", request_id=None, **kw):
    body = change_lifecycle.CloseChangeRequest(
        request_id=request_id or uuid.uuid4(), actor_name=LONG, reason="Closed after delivery", **kw)
    return change_lifecycle.close_change("CH-SCR-1", body, actor_request(db, ids, name), db)


def test_change_close_requires_the_closing_role(chain_db):
    db, ids = chain_db
    before = events(db)
    for name in ("requester", "outsider"):
        with pytest.raises(HTTPException) as error:
            close_change(db, ids, name)
        assert error.value.status_code == 403
    assert events(db) == before
    assert db.get(SoftwareChangeRequest, ids["change"]).status == "SUBMITTED"


def test_change_close_writes_one_event_and_replays(chain_db):
    db, ids = chain_db
    before = events(db)
    request_id = uuid.uuid4()
    first = close_change(db, ids, request_id=request_id)
    assert first["status"] == "CLOSED" and first["applied"] is True
    assert events(db) == before + 1
    second = close_change(db, ids, request_id=request_id)
    assert second["applied"] is False and events(db) == before + 1
    event = db.scalar(select(AuditEvent).where(AuditEvent.event_no == "EVT-SCR-CLOSE-" + request_id.hex))
    assert (event.event_type, event.action, event.entity_type) == ("CHANGE_REQUEST", "CLOSE", "CHANGE_REQUEST")
    assert event.payload_json["separation_basis"] == "no_initiator_recorded"


def test_change_close_refuses_the_recorded_initiator(chain_db):
    db, ids = chain_db
    initiator = db.get(SecurityPrincipal, ids["people"]["closer"])
    db.add(AuditEvent(event_no="EVT-SCR-CREATE-1", event_type="CHANGE_REQUEST", action="CREATE",
                      entity_type="CHANGE_REQUEST", entity_id=ids["change"], entity_ref="CH-SCR-1",
                      summary="created", payload_json={}, actor_principal_id=initiator.id,
                      actor_name=initiator.display_name))
    db.commit()
    before = events(db)
    with pytest.raises(HTTPException) as error:
        close_change(db, ids)
    assert error.value.status_code == 403 and "separation_of_duties" in str(error.value.detail)
    assert events(db) == before


def test_change_close_rejects_an_illegal_source_status(chain_db):
    db, ids = chain_db
    db.get(SoftwareChangeRequest, ids["change"]).status = "CLOSED"
    db.commit()
    with pytest.raises(HTTPException) as error:
        close_change(db, ids)
    assert error.value.status_code in (409,)


# --- test release receive / close ----------------------------------------

def receive(db, ids, name="owner", request_id=None):
    body = testing_releases.TestTransitionRequest(request_id=request_id or uuid.uuid4(),
                                                  actor_name=LONG, reason="Accepted for test")
    return testing_releases.receive_test_release("CH-TR-1", body, actor_request(db, ids, name), db)


def close(db, ids, name="owner", request_id=None):
    body = testing_releases.TestTransitionRequest(request_id=request_id or uuid.uuid4(),
                                                  actor_name=LONG, reason="Test finished")
    return testing_releases.close_test_release("CH-TR-1", body, actor_request(db, ids, name), db)


def test_test_release_walks_draft_to_received_to_closed(chain_db):
    db, ids = chain_db
    before = events(db)
    assert receive(db, ids)["status"] == "RECEIVED"
    assert close(db, ids)["status"] == "CLOSED"
    assert events(db) == before + 2
    assert db.get(TestRelease, ids["test_release"]).status == "CLOSED"


def test_test_release_cannot_be_closed_before_it_is_received(chain_db):
    db, ids = chain_db
    with pytest.raises(HTTPException) as error:
        close(db, ids)
    assert error.value.status_code == 409
    assert db.get(TestRelease, ids["test_release"]).status == "DRAFT"


def test_test_release_receive_replays_without_a_second_event(chain_db):
    db, ids = chain_db
    request_id = uuid.uuid4()
    before = events(db)
    assert receive(db, ids, request_id=request_id)["applied"] is True
    assert receive(db, ids, request_id=request_id)["applied"] is False
    assert events(db) == before + 1


# --- release effect ------------------------------------------------------

def effect(db, ids, name="effector", request_id=None, exception_reason=None):
    body = releases_api.EffectReleaseRequest(request_id=request_id or uuid.uuid4(),
                                             actor_name=LONG, reason="Making effective",
                                             exception_reason=exception_reason)
    return releases_api.effect_release(ids["release"], body, actor_request(db, ids, name), db)


def test_effect_without_a_decision_needs_an_exception_reason(chain_db):
    db, ids = chain_db
    with pytest.raises(HTTPException) as error:
        effect(db, ids)
    assert error.value.status_code == 409 and "approval_required" in str(error.value.detail)
    assert db.get(Release, ids["release"]).status == "APPROVED"


def test_effect_records_the_exception_reason(chain_db):
    db, ids = chain_db
    before = events(db)
    result = effect(db, ids, exception_reason="Customer waiver on file")
    assert result["status"] == "RELEASED" and events(db) == before + 1
    event = db.scalar(select(AuditEvent).where(AuditEvent.entity_type == "RELEASE",
                                               AuditEvent.action == "EFFECT"))
    assert event.payload_json["exception_reason"] == "Customer waiver on file"
    assert event.payload_json["from_status"] == "APPROVED"


def test_effect_requires_the_effector_role(chain_db):
    db, ids = chain_db
    for name in ("requester", "outsider"):
        with pytest.raises(HTTPException) as error:
            effect(db, ids, name, exception_reason="x")
        assert error.value.status_code == 403


# --- production receipt --------------------------------------------------

def receipt(db, ids, name="recorder", request_id=None, on_behalf_of="Line 3 shift lead"):
    body = distribution_api.AuthorizationReceiptRequest(
        request_id=request_id or uuid.uuid4(), actor_name=LONG, on_behalf_of=on_behalf_of,
        reason="Line confirmed the upload")
    return distribution_api.record_authorization_receipt("CH-AUTH-1", body,
                                                         actor_request(db, ids, name), db)


def test_receipt_stores_the_recorder_and_the_represented_party(chain_db):
    db, ids = chain_db
    before = events(db)
    result = receipt(db, ids)
    assert result["status"] == "RECEIVED" and events(db) == before + 1
    row = db.get(SoftwareAuthorization, ids["authorization"])
    # the authenticated display name wins over the declared one
    assert (row.recorded_by, row.on_behalf_of) == ("recorder", "Line 3 shift lead")
    assert row.received_at is not None
    assert result["recorded_by"] == "recorder"


def test_receipt_requires_the_recording_role(chain_db):
    db, ids = chain_db
    with pytest.raises(HTTPException) as error:
        receipt(db, ids, "outsider")
    assert error.value.status_code == 403
    assert db.get(SoftwareAuthorization, ids["authorization"]).status == "APPROVED"


def test_receipt_replay_keeps_a_single_event(chain_db):
    db, ids = chain_db
    request_id = uuid.uuid4()
    before = events(db)
    receipt(db, ids, request_id=request_id)
    receipt(db, ids, request_id=request_id)
    assert events(db) == before + 1

# --- change draft (the start of the chain) --------------------------------

def draft(db, ids, name="requester", request_id=None, request_no="CH-SCR-2"):
    body = change_lifecycle.ChangeRequestInput(
        request_id=request_id or uuid.uuid4(), request_no=request_no, title="Second change",
        source="CUSTOMER", scope="PROJECT", change_type="FIX",
        software_id=db.get(SoftwareChangeRequest, ids["change"]).software_id,
        project_id=ids["project"], actor_name=LONG, reason="Customer reported a defect")
    return change_lifecycle.create_change(body, Response(status_code=201),
                                          actor_request(db, ids, name), db)


def test_change_draft_records_the_initiator_and_starts_in_draft(chain_db):
    db, ids = chain_db
    before = events(db)
    result = draft(db, ids)
    assert result == {"change_no": "CH-SCR-2", "status": "DRAFT", "created": True}
    assert events(db) == before + 1
    row = db.scalars(select(SoftwareChangeRequest)
                     .where(SoftwareChangeRequest.request_no == "CH-SCR-2")).first()
    assert row.status == "DRAFT" and row.project_id == ids["project"]
    event = db.scalar(select(AuditEvent).where(AuditEvent.action == "CREATE_DRAFT"))
    assert event.event_type == "CHANGE_REQUEST" and event.actor_principal_id == ids["people"]["requester"]


def test_change_draft_requires_the_requesting_role(chain_db):
    db, ids = chain_db
    with pytest.raises(HTTPException) as error:
        draft(db, ids, "closer")
    assert error.value.status_code == 403


def test_a_replay_of_the_same_draft_is_not_a_second_row(chain_db):
    db, ids = chain_db
    request_id = uuid.uuid4()
    before = events(db)
    first = draft(db, ids, request_id=request_id)
    again = draft(db, ids, request_id=request_id)
    assert first["created"] is True and again["created"] is False
    assert events(db) == before + 1


def test_the_requester_cannot_close_their_own_change(chain_db):
    """The real separation path: now that a draft records its initiator, closing is
    refused instead of falling back to the legacy no_initiator_recorded basis."""
    db, ids = chain_db
    draft(db, ids, "requester")
    db.execute(__import__("sqlalchemy").update(ProjectMembership)
               .where(ProjectMembership.principal_id == ids["people"]["requester"],
                      ProjectMembership.project_id == ids["project"])
               .values(role="CHANGE_CLOSER"))
    db.commit()
    before = events(db)
    body = change_lifecycle.CloseChangeRequest(request_id=uuid.uuid4(), actor_name=LONG,
                                               reason="Closing my own request")
    with pytest.raises(HTTPException) as error:
        change_lifecycle.close_change("CH-SCR-2", body, actor_request(db, ids, "requester"), db)
    assert error.value.status_code == 403 and "separation_of_duties" in str(error.value.detail)
    assert events(db) == before


def test_a_platform_scoped_customer_request_is_refused(chain_db):
    db, ids = chain_db
    body = change_lifecycle.ChangeRequestInput(
        request_id=uuid.uuid4(), request_no="CH-SCR-3", title="Platform fix",
        source="CUSTOMER", scope="PLATFORM", change_type="FIX",
        software_id=db.get(SoftwareChangeRequest, ids["change"]).software_id,
        project_id=ids["project"], actor_name=LONG, reason="Customer reported a defect")
    with pytest.raises(HTTPException) as error:
        change_lifecycle.create_change(body, Response(status_code=201),
                                       actor_request(db, ids, "requester"), db)
    assert error.value.status_code == 409
