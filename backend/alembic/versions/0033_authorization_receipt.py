"""Record who accepted a production authorization and on whose behalf.

Revision ID: 0033_authorization_receipt
Revises: 0032_role_matrix

Production acceptance is recorded by internal staff on behalf of the line, so one
actor column cannot express it: ``recorded_by`` is the login identity and
``on_behalf_of`` is the represented party. Existing authorizations keep nulls.
"""
import sqlalchemy as sa
from alembic import op

revision = '0033_authorization_receipt'
down_revision = '0032_role_matrix'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('software_authorizations', sa.Column('recorded_by', sa.String(length=200)))
    op.add_column('software_authorizations', sa.Column('on_behalf_of', sa.String(length=200)))
    op.add_column('software_authorizations', sa.Column('received_at', sa.DateTime(timezone=True)))


def downgrade():
    op.drop_column('software_authorizations', 'received_at')
    op.drop_column('software_authorizations', 'on_behalf_of')
    op.drop_column('software_authorizations', 'recorded_by')
