"""Project-scoped BMS lookup with synthetic grants and real HTTP middleware."""
import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.bms import BmsModel, BmsHardware, InternalProject, ProjectBms, ProjectBmsHardware, SoftwareBmsModel
from app.models.core import Project, Supplier, SoftwareProduct
from app.models.security import ProjectMembership, SoftwareMembership
from app.services.bms_scope import project_hardware
from test_authorization_approval import approval_client, approval_db, actor_request
from test_authorization_approval_postgres import approval_pg
from test_command_concurrency_postgres import pg


def seed(db, ids):
    def add(cls, **values):
        item = cls(**values)
        db.add(item)
        db.flush()
        return item.id

    internal = add(InternalProject, code="PACK", name="Example")
    customer = db.get(Project, ids["project"]).customer_id
    grant = add(ProjectMembership, principal_id=ids["people"]["approver"],
                project_id=ids["project"], role="PROJECT_VIEWER")
    for code in ("S1", "S2"):
        supplier = add(Supplier, code=code, name=code)
        model = add(BmsModel, supplier_id=supplier, code="M")
        mapping = add(ProjectBms, internal_project_id=internal, project_id=ids["project"], model_id=model)
        other = add(ProjectBms, internal_project_id=internal, project_id=ids["foreign_project"], model_id=model)
        for version in ("A", "B", "FOREIGN"):
            hw = add(BmsHardware, model_id=model, code=version)
            add(ProjectBmsHardware, project_bms_id=other if version == "FOREIGN" else mapping,
                hardware_id=hw, model_id=model)
    db.commit()
    return customer, grant


def check_scope(db, ids):
    customer, grant = seed(db, ids)
    request = actor_request(db, ids)

    def lookup(**filters):
        return project_hardware(db, request, ids["project"], customer_id=customer, **filters)

    first = lookup(limit=2)
    last = lookup(limit=2, offset=2)
    assert first["has_more"] and not last["has_more"]
    rows = first["items"] + last["items"]
    assert [(r["supplier_code"], r["hardware_code"]) for r in rows] == [
        ("S1", "A"), ("S1", "B"), ("S2", "A"), ("S2", "B")]
    pins = {key: rows[0][key] for key in ("internal_project_id", "supplier_id", "model_id", "hardware_id")}
    assert lookup(**pins)["items"] == rows[:1]
    for key in pins:
        assert lookup(**{**pins, key: uuid.uuid4()})["items"] == []
    assert lookup(model_id=rows[0]["model_id"], hardware_id=rows[2]["hardware_id"])["items"] == []
    assert lookup(supplier_id=rows[0]["supplier_id"], model_id=rows[2]["model_id"])["items"] == []
    db.get(ProjectMembership, grant).status = "SUSPENDED"
    db.commit()
    with pytest.raises(HTTPException) as exc:
        lookup()
    assert exc.value.status_code == 404


def test_scope_sqlite(approval_db):
    check_scope(*approval_db)


def test_scope_postgresql(approval_pg):
    engine, ids = approval_pg
    with Session(engine, expire_on_commit=False) as db:
        check_scope(db, ids)


def test_private_hardware_route(approval_client, approval_db, monkeypatch):
    client, headers, ids = approval_client
    db, _ = approval_db
    customer, _ = seed(db, ids)
    url = "/api/v1/selection-context/projects/" + str(ids["project"]) + "/bms-hardware"
    params = {"customer_id": str(customer)}
    monkeypatch.setattr(settings, "read_only_mode", True)
    ok = client.get(url, headers=headers, params=params)
    assert ok.status_code == 200, ok.text
    assert len(ok.json()["items"]) == 4
    assert "FOREIGN" not in ok.text
    assert ok.headers["cache-control"] == "private, no-store"
    assert "x-browser-session" in ok.headers["vary"].lower()
    for bad in ({"limit": 51}, {"offset": -1}, {"model_id": "bad"}, {"principal_id": str(uuid.uuid4())}):
        assert client.get(url, headers=headers, params={**params, **bad}).status_code == 422
    assert client.get(url, headers=headers).status_code == 422
    wrong = client.get(url, headers=headers, params={"customer_id": str(uuid.uuid4())})
    foreign = client.get(url.replace(str(ids["project"]), str(ids["foreign_project"])),
                         headers=headers, params=params)
    assert wrong.status_code == foreign.status_code == 404
    assert wrong.json() == foreign.json()
    assert client.get(url, params=params).status_code == 401
    monkeypatch.setattr(settings, "auth_mode", "disabled")
    assert client.get(url, headers=headers, params=params).status_code == 401


def product_fixture(db, ids):
    customer, _ = seed(db, ids)
    models = db.query(BmsModel).join(Supplier).filter(Supplier.code.in_(["S1", "S2"])).order_by(Supplier.code).all()
    product = SoftwareProduct(code="SW-X", name="M", supplier_id=models[0].supplier_id)
    db.add(product)
    db.flush()
    grant = SoftwareMembership(principal_id=ids["people"]["approver"],
                               software_id=product.id, role="SOFTWARE_VIEWER")
    db.add(grant)
    db.commit()
    return customer, product.id, grant.id, models


def check_product(db, ids):
    customer, product, grant, models = product_fixture(db, ids)
    request = actor_request(db, ids)

    def lookup(**filters):
        return project_hardware(db, request, ids["project"], customer_id=customer,
                                software_id=product, **filters)["items"]

    assert lookup() == []  # Neither matching name nor supplier is enough.
    first, second = models
    db.add(SoftwareBmsModel(software_id=product, model_id=first.id, supplier_id=first.supplier_id))
    db.commit()
    assert [(r["supplier_code"], r["hardware_code"]) for r in lookup()] == [("S1", "A"), ("S1", "B")]
    assert lookup(model_id=second.id) == []
    assert len(lookup(limit=1, offset=1)) == 1
    db.get(SoftwareMembership, grant).status = "SUSPENDED"
    db.commit()
    with pytest.raises(HTTPException) as exc:
        lookup()
    assert exc.value.status_code == 404


def test_product_scope_sqlite(approval_db):
    check_product(*approval_db)


def test_product_scope_postgresql(approval_pg):
    engine, ids = approval_pg
    with Session(engine, expire_on_commit=False) as db:
        check_product(db, ids)


def test_product_binding_supplier_constraints_postgresql(approval_pg):
    engine, ids = approval_pg
    with Session(engine, expire_on_commit=False) as db:
        _, product, _, (first, second) = product_fixture(db, ids)
        for supplier in (first.supplier_id, second.supplier_id):
            with pytest.raises(IntegrityError), db.begin_nested():
                db.add(SoftwareBmsModel(software_id=product, model_id=second.id, supplier_id=supplier))
                db.flush()
        extra = BmsModel(supplier_id=first.supplier_id, code="Other")
        db.add(extra)
        db.flush()
        for model in (first, extra):
            db.add(SoftwareBmsModel(software_id=product, model_id=model.id, supplier_id=first.supplier_id))
            db.flush()
        with pytest.raises(IntegrityError), db.begin_nested():
            db.add(SoftwareBmsModel(software_id=product, model_id=first.id, supplier_id=first.supplier_id))
            db.flush()


def test_private_product_hardware_filter(approval_client, approval_db):
    client, headers, ids = approval_client
    db, _ = approval_db
    customer, product, _, (first, _) = product_fixture(db, ids)
    db.add(SoftwareBmsModel(software_id=product, model_id=first.id, supplier_id=first.supplier_id))
    db.commit()
    url = "/api/v1/selection-context/projects/" + str(ids["project"]) + "/bms-hardware"
    params = {"customer_id": str(customer), "software_id": str(product)}
    result = client.get(url, params=params, headers=headers)
    assert result.status_code == 200
    assert [r["supplier_code"] for r in result.json()["items"]] == ["S1", "S1"]
    assert client.get(url, params={**params, "software_id": str(uuid.uuid4())}, headers=headers).status_code == 404
    assert client.get(url, params={**params, "software_id": "invalid"}, headers=headers).status_code == 422
