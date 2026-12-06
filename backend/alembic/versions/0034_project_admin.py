"""Allow the PROJECT_ADMIN membership role.

Revision ID: 0034_project_admin
Revises: 0033_authorization_receipt

Project administration is its own role: it creates customers and projects and
grants nothing inside a request chain. The check constraint is replaced, never
widened to a free string.
"""
from alembic import op

revision = '0034_project_admin'
down_revision = '0033_authorization_receipt'
branch_labels = None
depends_on = None

OLD = ("role IN ('CHANGE_REQUESTER','CHANGE_CLOSER','TEST_REQUESTER','TEST_OWNER',"
       "'RELEASE_REQUESTER','RELEASE_APPROVER','RELEASE_EFFECTOR','PRODUCTION_REQUESTER',"
       "'PRODUCTION_RECORDER','PROJECT_VIEWER','CONTRIBUTOR','REVIEWER','RELEASE_AUTHORITY',"
       "'DISTRIBUTION_AUTHORITY','PRODUCTION_AUTHORITY','PRODUCTION_OPERATOR')")
NEW = ("role IN ('CHANGE_REQUESTER','CHANGE_CLOSER','TEST_REQUESTER','TEST_OWNER',"
       "'RELEASE_REQUESTER','RELEASE_APPROVER','RELEASE_EFFECTOR','PRODUCTION_REQUESTER',"
       "'PRODUCTION_RECORDER','PROJECT_VIEWER','CONTRIBUTOR','REVIEWER','RELEASE_AUTHORITY',"
       "'DISTRIBUTION_AUTHORITY','PRODUCTION_AUTHORITY','PRODUCTION_OPERATOR','PROJECT_ADMIN')")


def upgrade():
    op.drop_constraint('ck_project_membership_role', 'project_memberships', type_='check')
    op.create_check_constraint('ck_project_membership_role', 'project_memberships', NEW)


def downgrade():
    op.drop_constraint('ck_project_membership_role', 'project_memberships', type_='check')
    op.create_check_constraint('ck_project_membership_role', 'project_memberships', OLD)
