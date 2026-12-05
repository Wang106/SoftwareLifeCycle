"""A release snapshot freezes on its own.

Software change requests and DVP plans may still exist, and a later DVP
execution may record the frozen snapshot. Neither record is a prerequisite,
and freezing does not create them.
"""
import inspect
import uuid

from sqlalchemy import JSON, MetaData, create_engine, func, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session

import app.models  # noqa: F401
from app.api.releases import SnapshotCreate, create_snapshot
from app.core.db import Base
from app.models.change import SoftwareChangeRequest
from app.models.core import Release, SoftwareProduct, Supplier
from app.models.snapshot import ReleaseSnapshot
from app.models.testing import DvpExecution, DvpItem, DvpPlan
from app.services.snapshot import SnapshotService
from app.write_contracts import WRITE_CONTRACTS
from test_command_audit import prepare_snapshot_source


def database():
    metadata = MetaData()
    for table in Base.metadata.sorted_tables:
        copied = table.to_metadata(metadata)
        for column in copied.columns:
            if isinstance(column.type, JSONB):
                column.type = JSON()
    engine = create_engine("sqlite://")
    metadata.create_all(engine)
    return engine


def counts(db):
    return {
        "scr": db.scalar(select(func.count()).select_from(SoftwareChangeRequest)),
        "plan": db.scalar(select(func.count()).select_from(DvpPlan)),
        "execution": db.scalar(select(func.count()).select_from(DvpExecution)),
    }


def test_snapshot_contract_does_not_require_change_request_or_dvp():
    source = inspect.getsource(SnapshotService)
    assert "SoftwareChangeRequest" not in source
    assert "DvpPlan" not in source
    assert "DvpItem" not in source
    assert "DvpExecution" not in source
    assert "change_request" not in source
    columns = {column.name for column in ReleaseSnapshot.__table__.columns}
    assert columns.isdisjoint({"change_request_id", "dvp_plan_id", "plan_id"})
    contract = WRITE_CONTRACTS[("POST", "/api/v1/releases/{release_id}/create-snapshot")]
    assert "not required" in contract.scope


def test_snapshot_freezes_without_change_request_or_dvp_plan():
    engine = database()
    with Session(engine) as db:
        supplier = Supplier(code="S", name="Supplier")
        db.add(supplier)
        db.flush()
        product = SoftwareProduct(supplier_id=supplier.id, code="B", name="BMS")
        db.add(product)
        db.flush()
        release = Release(
            software_id=product.id, release_type="STANDARD", version="1.0.0", status="DRAFT"
        )
        other = Release(
            software_id=product.id, release_type="STANDARD", version="9.9.9", status="DRAFT"
        )
        db.add_all([release, other])
        db.flush()
        unrelated = SoftwareChangeRequest(
            request_no="SCR-UNRELATED",
            title="Unrelated change",
            source="INTERNAL",
            scope="STANDARD",
            change_type="FIX",
            software_id=product.id,
        )
        db.add(unrelated)
        db.flush()
        plan = DvpPlan(
            change_request_id=unrelated.id,
            plan_no="DVP-UNRELATED",
            title="Unrelated plan",
        )
        db.add(plan)
        db.commit()
        prepare_snapshot_source(db, release)
        assert counts(db) == {"scr": 1, "plan": 1, "execution": 0}

        created = create_snapshot(
            release.id, db, payload=SnapshotCreate(request_id=uuid.uuid4())
        )
        assert created["status"] == "FROZEN"
        assert created["snapshot_no"].startswith("SNAP-")
        snapshot = db.get(ReleaseSnapshot, uuid.UUID(created["id"]))
        assert snapshot is not None
        assert snapshot.release_id == release.id
        assert snapshot.snapshot_number == 1
        assert snapshot.status == "FROZEN"
        assert counts(db) == {"scr": 1, "plan": 1, "execution": 0}
        assert (
            db.scalar(
                select(func.count())
                .select_from(ReleaseSnapshot)
                .where(ReleaseSnapshot.release_id == other.id)
            )
            == 0
        )

        item = DvpItem(
            plan_id=plan.id, item_no="DVP-031", title="Check", scope="SOFTWARE_TEST"
        )
        db.add(item)
        db.flush()
        db.add(
            DvpExecution(
                dvp_item_id=item.id,
                execution_no=1,
                release_id=release.id,
                snapshot_id=snapshot.id,
                result="PASS",
                actual_result="Recorded after the snapshot already existed.",
            )
        )
        db.commit()
        assert counts(db) == {"scr": 1, "plan": 1, "execution": 1}
        stored = db.scalars(select(DvpExecution)).one()
        assert stored.snapshot_id == snapshot.id
    engine.dispose()
