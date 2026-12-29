"""Run the migration DDL and the ORM constraints against identical examples."""
import runpy
import sqlite3
from pathlib import Path

import pytest


def build_schema(db, source):
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("CREATE TABLE suppliers (id UUID PRIMARY KEY)")
    db.execute("CREATE TABLE projects (id UUID PRIMARY KEY)")
    db.executescript("""
        INSERT INTO suppliers VALUES ('s1'), ('s2');
        INSERT INTO projects VALUES ('customer-a'), ('customer-b');
    """)
    if source == "migration":
        from unittest.mock import patch
        migration = Path(__file__).resolve().parents[1] / "alembic/versions/0036_bms_project_scope.py"
        with patch("alembic.op.execute", side_effect=db.execute):
            runpy.run_path(str(migration))["upgrade"]()
    else:
        from sqlalchemy.dialects import sqlite
        from sqlalchemy.schema import CreateTable
        from app.models.bms import BmsHardware, BmsModel, InternalProject, ProjectBms, ProjectBmsHardware
        for cls in (InternalProject, BmsModel, BmsHardware, ProjectBms, ProjectBmsHardware):
            db.execute(str(CreateTable(cls.__table__).compile(dialect=sqlite.dialect())))
    assert db.execute("SELECT count(*) FROM project_bms").fetchone() == (0,)
    assert db.execute("SELECT count(*) FROM projects").fetchone() == (2,)


@pytest.mark.parametrize("source", ["migration", "orm"])
def test_explicit_bms_scope(source):
    db = sqlite3.connect(":memory:")
    try:
        build_schema(db, source)
        db.executescript("""
            INSERT INTO internal_projects VALUES ('p', 'P01', 'Demo');
            INSERT INTO bms_models VALUES ('m1','s1','M'), ('m2','s2','M');
            INSERT INTO bms_hardware VALUES ('h1','m1','A'), ('h2','m1','B'), ('h3','m2','A');
            INSERT INTO project_bms VALUES ('a','p','customer-a','m1'),
                ('b','p','customer-a','m2'), ('c','p','customer-b','m1');
            INSERT INTO project_bms_hardware VALUES ('x','a','h1','m1'),
                ('y','a','h2','m1'), ('z','b','h3','m2');
        """)
        for statement in (
            "INSERT INTO bms_models VALUES ('bad','s1','M')",
            "INSERT INTO bms_hardware VALUES ('bad','m1','A')",
            "INSERT INTO bms_hardware VALUES ('bad','m1',' ')",
            "INSERT INTO project_bms VALUES ('bad','p','customer-a','m1')",
            "INSERT INTO project_bms VALUES ('bad','p','missing','m1')",
            "INSERT INTO project_bms_hardware VALUES ('bad','a','h1','m1')",
            "INSERT INTO project_bms_hardware VALUES ('bad','a','h3','m1')",
            "INSERT INTO project_bms_hardware VALUES ('bad','a','h3','m2')",
            "DELETE FROM bms_hardware WHERE id='h1'",
        ):
            with pytest.raises(sqlite3.IntegrityError):
                db.execute(statement)
        assert db.execute("""
            SELECT p.project_id, m.supplier_id, h.code FROM project_bms_hardware a
            JOIN project_bms p ON p.id=a.project_bms_id
            JOIN bms_hardware h ON h.id=a.hardware_id
            JOIN bms_models m ON m.id=a.model_id
            ORDER BY 1,2,3
        """).fetchall() == [
            ("customer-a", "s1", "A"), ("customer-a", "s1", "B"), ("customer-a", "s2", "A")
        ]
    finally:
        db.close()
