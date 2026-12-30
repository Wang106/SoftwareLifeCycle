"""Synthetic only. No administrator credentials or deployed switches."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.audit import AuditEvent
from app.models.bms import BmsHardware, BmsModel, ProjectBms, ProjectBmsHardware
from app.models.core import Supplier
from app.models.security import ProjectMembership
from app.services.audit import AuditEventService
from app.services.project_hardware_assignment import AssignHardware, assign_hardware
from test_authorization_approval import approval_client, approval_db, actor_request
from test_authorization_approval_postgres import approval_pg
from test_bms_scope_read import seed
from test_command_concurrency_postgres import pg


URL = "/api/v1/project-hardware-assignments"


def prepare(db, ids):
    customer, _ = seed(db, ids)
    supplier = db.scalar(select(Supplier).where(Supplier.code == "S1"))
    model = db.scalar(select(BmsModel).where(BmsModel.supplier_id == supplier.id))
    mapping = db.scalar(select(ProjectBms).where(ProjectBms.project_id == ids["project"],
                                                ProjectBms.model_id == model.id))
    hw = BmsHardware(model_id=model.id, code="NEW")
    grant = ProjectMembership(project_id=ids["project"], principal_id=ids["people"]["approver"],
                              role="PROJECT_ADMIN")
    db.add_all([hw, grant])
    db.flush()
    body = AssignHardware(request_id=uuid4(), project_id=ids["project"], customer_id=customer,
                          internal_project_id=mapping.internal_project_id, supplier_id=supplier.id,
                          model_id=model.id, hardware_id=hw.id, reason="Verified fit")
    db.commit()
    return body, grant.id


def counts(db, body):
    links = db.scalar(select(func.count()).select_from(ProjectBmsHardware)
                      .where(ProjectBmsHardware.hardware_id == body.hardware_id))
    events = db.scalar(select(func.count()).select_from(AuditEvent)
                       .where(AuditEvent.event_type == "PROJECT_HARDWARE_ASSIGNED"))
    return links, events


def test_http_assignment_gate_receipt_and_revocation(approval_client, approval_db, monkeypatch):
    client, headers, ids = approval_client
    db, _ = approval_db
    body, grant = prepare(db, ids)
    data = body.model_dump(mode="json")

    def send(**changes):
        return client.post(URL, headers=headers, json={**data, **changes})

    monkeypatch.setattr(settings, "project_hardware_assignment_enabled", False)
    assert send().status_code == 403
    monkeypatch.setattr(settings, "project_hardware_assignment_enabled", True)
    monkeypatch.setattr(settings, "read_only_mode", True)
    assert send().status_code == 403
    monkeypatch.setattr(settings, "read_only_mode", False)
    assert client.post(URL, json=data).status_code == 401
    assert send(actor_name="spoof").status_code == 422
    assert send(reason="  ").status_code == 422
    assert send(project_id=str(ids["foreign_project"])).status_code == 404
    for key in ("customer_id", "internal_project_id", "supplier_id", "model_id", "hardware_id"):
        assert send(**{key: str(uuid4())}).status_code == 404

    first = send()
    assert first.status_code == 201, first.text
    assert first.headers["cache-control"] == "private, no-store"
    replay = send()
    assert replay.status_code == 200 and first.json() == replay.json()
    assert send(reason="different").status_code == 409
    assert send(request_id=str(uuid4())).status_code == 409
    assert counts(db, body) == (1, 1)
    event = db.scalar(select(AuditEvent).where(AuditEvent.event_no == first.json()["audit_event_no"]))
    assert event.actor_principal_id == ids["people"]["approver"]
    assert event.payload_json["request"] == data
    assert str(event.entity_id) == first.json()["assignment_id"]
    db.get(ProjectMembership, grant).status = "SUSPENDED"
    db.commit()
    assert send().status_code == 404  # active viewer still cannot replay an admin receipt


def test_cross_supplier_and_failed_audit_leave_no_assignment(approval_db, monkeypatch):
    db, ids = approval_db
    body, _ = prepare(db, ids)
    monkeypatch.setattr(settings, "project_hardware_assignment_enabled", True)
    foreign = db.scalar(select(BmsHardware.id).where(BmsHardware.model_id != body.model_id))
    assert foreign
    with pytest.raises(HTTPException) as exc:
        assign_hardware(db, actor_request(db, ids), body.model_copy(update={"hardware_id": foreign}))
    assert exc.value.status_code == 404

    def fail(*args, **kwargs):
        raise RuntimeError("audit failed")

    monkeypatch.setattr(AuditEventService, "record", fail)
    with pytest.raises(RuntimeError, match="audit failed"):
        assign_hardware(db, actor_request(db, ids), body)
    assert counts(db, body) == (0, 0)


@pytest.mark.parametrize("same_key", [True, False])
def test_concurrent_assignment_postgresql(approval_pg, monkeypatch, same_key):
    engine, ids = approval_pg
    monkeypatch.setattr(settings, "project_hardware_assignment_enabled", True)
    with Session(engine, expire_on_commit=False) as db:
        body, _ = prepare(db, ids)
    other = body if same_key else body.model_copy(update={"request_id": uuid4()})
    barrier = Barrier(2)

    def submit(command):
        with Session(engine) as db:
            request = actor_request(db, ids)
            barrier.wait(timeout=20)
            try:
                receipt, created = assign_hardware(db, request, command)
                return (201 if created else 200), receipt
            except HTTPException as exc:
                assert not db.in_transaction()
                return exc.status_code, None

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(submit, [body, other]))
    assert sorted(status for status, _ in results) == ([200, 201] if same_key else [201, 409])
    if same_key:
        assert results[0][1] == results[1][1]
    with Session(engine) as db:
        assert counts(db, body) == (1, 1)


def test_registration_candidates_are_scoped_and_disappear_on_submit(approval_client, approval_db, monkeypatch):
    client, headers, ids = approval_client
    db, _ = approval_db
    body, grant = prepare(db, ids)
    params = dict(project_id=str(body.project_id), customer_id=str(body.customer_id))
    monkeypatch.setattr(settings, "project_hardware_assignment_enabled", True)
    response = client.get(URL, headers=headers, params=params)
    assert response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
    items = response.json()["items"]
    assert len(items) == 3 and {x["hardware_code"] for x in items} == {"NEW", "FOREIGN"}
    assert client.get(URL, headers=headers, params={**params, "customer_id": str(uuid4())}).status_code == 404
    assert client.get(URL, headers=headers, params={**params, "offset": -1}).status_code == 422
    assert client.post(URL, headers=headers, json=body.model_dump(mode="json")).status_code == 201
    remaining = client.get(URL, headers=headers, params=params).json()["items"]
    assert len(remaining) == 2 and all(x["hardware_code"] != "NEW" for x in remaining)
    db.get(ProjectMembership, grant).status = "SUSPENDED"
    db.commit()
    assert client.get(URL, headers=headers, params=params).status_code == 404
