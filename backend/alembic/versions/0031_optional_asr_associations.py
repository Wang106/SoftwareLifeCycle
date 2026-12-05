"""Optional project and standard-release associations on application drafts.

Revision ID: 0031_optional_asr_associations
Revises: 0030_private_upload_sessions

Existing bound rows stay unchanged. New drafts may omit the project, the
standard release, or both. A standard release still requires a software product.
"""
from alembic import op
from sqlalchemy.dialects import postgresql

revision = '0031_optional_asr_associations'
down_revision = '0030_private_upload_sessions'
branch_labels = None
depends_on = None

# Scoped rows may now omit the standard release when software_id is also null.
# Null customer scope still returns immediately so legacy null-scope rows keep
# their previous write behavior.
SCOPED_CHECK = """
CREATE OR REPLACE FUNCTION check_release_customer_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rid uuid; scope uuid; kind text; product uuid; detail record;
BEGIN
  IF TG_TABLE_NAME = 'releases' THEN
    rid := NEW.id;
    IF TG_OP = 'UPDATE' AND OLD.customer_scope_id IS DISTINCT FROM NEW.customer_scope_id THEN
      RAISE EXCEPTION 'Release customer scope is immutable' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF TG_OP = 'DELETE' THEN rid := OLD.release_id; ELSE rid := NEW.release_id; END IF;
    IF TG_OP = 'UPDATE' AND OLD.release_id <> NEW.release_id AND EXISTS
      (SELECT 1 FROM releases WHERE id = OLD.release_id AND customer_scope_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Scoped detail cannot move to another release' USING ERRCODE = '23514';
    END IF;
  END IF;
  SELECT customer_scope_id, release_type, software_id INTO scope, kind, product FROM releases WHERE id = rid;
  IF scope IS NULL THEN RETURN NULL; END IF;
  SELECT a.customer_id, a.project_id, a.standard_base_release_id,
         p.customer_id AS project_customer,
         b.software_id AS base_product, b.release_type AS base_type INTO detail
    FROM application_release_details a
    LEFT JOIN projects p ON p.id = a.project_id
    LEFT JOIN releases b ON b.id = a.standard_base_release_id
    WHERE a.release_id = rid;
  IF NOT FOUND OR kind <> 'APPLICATION' OR detail.project_id IS NULL
     OR detail.customer_id IS DISTINCT FROM scope OR detail.project_customer IS DISTINCT FROM scope THEN
    RAISE EXCEPTION 'Scoped ASR requires matching customer and project' USING ERRCODE = '23514';
  END IF;
  IF detail.standard_base_release_id IS NULL THEN
    IF product IS NOT NULL THEN
      RAISE EXCEPTION 'Project-only ASR cannot keep a software product' USING ERRCODE = '23514';
    END IF;
  ELSIF product IS NULL OR detail.base_product IS DISTINCT FROM product OR detail.base_type IS DISTINCT FROM 'STANDARD' THEN
    RAISE EXCEPTION 'Scoped ASR requires matching customer, project and standard product' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
"""

PRIOR_CHECK = """
CREATE OR REPLACE FUNCTION check_release_customer_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rid uuid; scope uuid; kind text; product uuid; detail record;
BEGIN
  IF TG_TABLE_NAME = 'releases' THEN
    rid := NEW.id;
    IF TG_OP = 'UPDATE' AND OLD.customer_scope_id IS DISTINCT FROM NEW.customer_scope_id THEN
      RAISE EXCEPTION 'Release customer scope is immutable' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF TG_OP = 'DELETE' THEN rid := OLD.release_id; ELSE rid := NEW.release_id; END IF;
    IF TG_OP = 'UPDATE' AND OLD.release_id <> NEW.release_id AND EXISTS
      (SELECT 1 FROM releases WHERE id = OLD.release_id AND customer_scope_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Scoped detail cannot move to another release' USING ERRCODE = '23514';
    END IF;
  END IF;
  SELECT customer_scope_id, release_type, software_id INTO scope, kind, product FROM releases WHERE id = rid;
  IF scope IS NULL THEN RETURN NULL; END IF;
  SELECT a.customer_id, p.customer_id AS project_customer,
         b.software_id AS base_product, b.release_type AS base_type INTO detail
    FROM application_release_details a JOIN projects p ON p.id = a.project_id
    JOIN releases b ON b.id = a.standard_base_release_id WHERE a.release_id = rid;
  IF NOT FOUND OR kind <> 'APPLICATION' OR detail.customer_id <> scope OR detail.project_customer <> scope
     OR detail.base_product <> product OR detail.base_type <> 'STANDARD' THEN
    RAISE EXCEPTION 'Scoped ASR requires matching customer, project and standard product' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
"""


def upgrade():
    op.alter_column('application_release_details', 'customer_id', existing_type=postgresql.UUID(as_uuid=True), nullable=True)
    op.alter_column('application_release_details', 'project_id', existing_type=postgresql.UUID(as_uuid=True), nullable=True)
    op.alter_column('application_release_details', 'standard_base_release_id', existing_type=postgresql.UUID(as_uuid=True), nullable=True)
    op.alter_column('releases', 'software_id', existing_type=postgresql.UUID(as_uuid=True), nullable=True)
    op.create_check_constraint('ck_release_standard_software', 'releases', "release_type <> 'STANDARD' OR software_id IS NOT NULL")
    op.execute("""
    CREATE UNIQUE INDEX uq_release_null_software_version ON releases (
      release_type, version, COALESCE(customer_scope_id, '00000000-0000-0000-0000-000000000000'::uuid))
    WHERE software_id IS NULL
    """)
    op.execute(SCOPED_CHECK)


def downgrade():
    op.execute("""DO $$ BEGIN
      IF EXISTS (
        SELECT 1 FROM application_release_details
        WHERE customer_id IS NULL OR project_id IS NULL OR standard_base_release_id IS NULL
      ) OR EXISTS (SELECT 1 FROM releases WHERE software_id IS NULL) THEN
        RAISE EXCEPTION 'Cannot downgrade: optional application-release associations would be lost';
      END IF;
    END $$""")
    op.execute(PRIOR_CHECK)
    op.execute('DROP INDEX uq_release_null_software_version')
    op.drop_constraint('ck_release_standard_software', 'releases', type_='check')
    op.alter_column('releases', 'software_id', existing_type=postgresql.UUID(as_uuid=True), nullable=False)
    op.alter_column('application_release_details', 'standard_base_release_id', existing_type=postgresql.UUID(as_uuid=True), nullable=False)
    op.alter_column('application_release_details', 'project_id', existing_type=postgresql.UUID(as_uuid=True), nullable=False)
    op.alter_column('application_release_details', 'customer_id', existing_type=postgresql.UUID(as_uuid=True), nullable=False)
