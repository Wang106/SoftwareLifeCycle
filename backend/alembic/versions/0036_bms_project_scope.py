"""Add empty BMS project mappings without inferring any legacy assignments."""
from alembic import op

revision = "0036_bms_project_scope"
down_revision = "0035_baseline_package"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        CREATE TABLE internal_projects (
            id UUID NOT NULL PRIMARY KEY,
            code VARCHAR(50) NOT NULL,
            name VARCHAR(200) NOT NULL,
            CONSTRAINT ck_internal_projects_code CHECK (code = trim(code) AND length(code) BETWEEN 1 AND 50),
            CONSTRAINT ck_internal_projects_name CHECK (name = trim(name) AND length(name) BETWEEN 1 AND 200),
            UNIQUE (code)
        )
    """)
    op.execute("""
        CREATE TABLE bms_models (
            id UUID NOT NULL PRIMARY KEY,
            supplier_id UUID NOT NULL REFERENCES suppliers(id),
            code VARCHAR(80) NOT NULL,
            CONSTRAINT ck_bms_models_code CHECK (code = trim(code) AND length(code) BETWEEN 1 AND 80),
            UNIQUE (supplier_id, code)
        )
    """)
    op.execute("""
        CREATE TABLE bms_hardware (
            id UUID NOT NULL PRIMARY KEY,
            model_id UUID NOT NULL REFERENCES bms_models(id),
            code VARCHAR(80) NOT NULL,
            CONSTRAINT ck_bms_hardware_code CHECK (code = trim(code) AND length(code) BETWEEN 1 AND 80),
            UNIQUE (model_id, code),
            UNIQUE (id, model_id)
        )
    """)
    op.execute("""
        CREATE TABLE project_bms (
            id UUID NOT NULL PRIMARY KEY,
            internal_project_id UUID NOT NULL REFERENCES internal_projects(id),
            project_id UUID NOT NULL REFERENCES projects(id),
            model_id UUID NOT NULL REFERENCES bms_models(id),
            UNIQUE (internal_project_id, project_id, model_id),
            UNIQUE (id, model_id)
        )
    """)
    op.execute("""
        CREATE TABLE project_bms_hardware (
            id UUID NOT NULL PRIMARY KEY,
            project_bms_id UUID NOT NULL,
            hardware_id UUID NOT NULL,
            model_id UUID NOT NULL,
            UNIQUE (project_bms_id, hardware_id),
            FOREIGN KEY (project_bms_id, model_id) REFERENCES project_bms(id, model_id),
            FOREIGN KEY (hardware_id, model_id) REFERENCES bms_hardware(id, model_id)
        )
    """)


def downgrade():
    # Hold the tables until commit so no assignment can arrive after the check.
    op.execute("LOCK TABLE internal_projects, bms_models, bms_hardware, project_bms, project_bms_hardware IN ACCESS EXCLUSIVE MODE")
    op.execute("""
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM internal_projects)
               OR EXISTS (SELECT 1 FROM bms_models)
               OR EXISTS (SELECT 1 FROM bms_hardware)
               OR EXISTS (SELECT 1 FROM project_bms)
               OR EXISTS (SELECT 1 FROM project_bms_hardware) THEN
                RAISE EXCEPTION 'BMS scope tables contain data. Refusing destructive downgrade.';
            END IF;
        END $$
    """)
    op.drop_table("project_bms_hardware")
    op.drop_table("project_bms")
    op.drop_table("bms_hardware")
    op.drop_table("bms_models")
    op.drop_table("internal_projects")
