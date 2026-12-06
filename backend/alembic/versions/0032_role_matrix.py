"""Explicit starter and closer roles for the four application-request chains.

Revision ID: 0032_role_matrix
Revises: 0031_optional_asr_associations

Adds nine project roles: a requester and a closer for change requests, test
requests, standard/application releases and production releases. The existing
flow roles stay valid so grants made before this revision keep working; the
migration only widens the vocabulary and never rewrites a row.
"""
from alembic import op

revision = '0032_role_matrix'
down_revision = '0031_optional_asr_associations'
branch_labels = None
depends_on = None

NEW_ROLES = (
    'CHANGE_REQUESTER', 'CHANGE_CLOSER',
    'TEST_REQUESTER', 'TEST_OWNER',
    'RELEASE_REQUESTER', 'RELEASE_APPROVER', 'RELEASE_EFFECTOR',
    'PRODUCTION_REQUESTER', 'PRODUCTION_RECORDER',
)
LEGACY_ROLES = (
    'PROJECT_VIEWER', 'CONTRIBUTOR', 'REVIEWER', 'RELEASE_AUTHORITY',
    'DISTRIBUTION_AUTHORITY', 'PRODUCTION_AUTHORITY', 'PRODUCTION_OPERATOR',
)


def _in_list(roles):
    return ','.join("'%s'" % role for role in roles)


def upgrade():
    op.drop_constraint('ck_project_membership_role', 'project_memberships', type_='check')
    op.create_check_constraint(
        'ck_project_membership_role',
        'project_memberships',
        'role IN (%s)' % _in_list(NEW_ROLES + LEGACY_ROLES),
    )


def downgrade():
    op.execute("""DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM project_memberships WHERE role IN (%s)) THEN
        RAISE EXCEPTION 'Cannot downgrade: request-chain roles are still granted';
      END IF;
    END $$""" % _in_list(NEW_ROLES))
    op.drop_constraint('ck_project_membership_role', 'project_memberships', type_='check')
    op.create_check_constraint(
        'ck_project_membership_role',
        'project_memberships',
        'role IN (%s)' % _in_list(LEGACY_ROLES),
    )
