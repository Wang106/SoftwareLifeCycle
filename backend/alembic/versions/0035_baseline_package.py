"""Reusable baseline packages: a frozen manifest template, not a frozen snapshot.

Revision ID: 0035_baseline_package
Revises: 0034_project_admin

A baseline stores the manifest values (component code, file identity, hashes,
classification, distribution level, rules) so later releases can be assembled
from it. It never stores an artifact reference: the originating artifact can
change, the baseline cannot. Every release still freezes its own snapshot, which
is the only thing that proves what that release shipped.
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = '0035_baseline_package'
down_revision = '0034_project_admin'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'baseline_packages',
        sa.Column('id', UUID(as_uuid=True), primary_key=True),
        sa.Column('baseline_no', sa.String(40), nullable=False, unique=True),
        sa.Column('name', sa.String(200), nullable=False),
        sa.Column('software_id', UUID(as_uuid=True), sa.ForeignKey('software_products.id'), nullable=False),
        sa.Column('status', sa.String(20), nullable=False, server_default='DRAFT'),
        sa.Column('content_hash', sa.String(64)),
        sa.Column('source_standard_release_id', UUID(as_uuid=True), sa.ForeignKey('releases.id')),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.CheckConstraint("status IN ('DRAFT','FROZEN','RETIRED')", name='ck_baseline_status'),
        sa.CheckConstraint("status <> 'FROZEN' OR content_hash IS NOT NULL", name='ck_baseline_frozen_hash'),
    )
    op.create_table(
        'baseline_package_items',
        sa.Column('id', UUID(as_uuid=True), primary_key=True),
        sa.Column('baseline_id', UUID(as_uuid=True), sa.ForeignKey('baseline_packages.id'), nullable=False),
        sa.Column('item_no', sa.Integer, nullable=False),
        sa.Column('component_code', sa.String(80), nullable=False),
        sa.Column('component_version', sa.String(100)),
        sa.Column('filename', sa.String(255), nullable=False),
        sa.Column('artifact_type', sa.String(80), nullable=False),
        sa.Column('storage_reference', sa.Text, nullable=False),
        sa.Column('sha256', sa.String(64)),
        sa.Column('controlled', sa.Boolean, nullable=False, server_default=sa.text('true')),
        sa.Column('classification', sa.String(40), nullable=False),
        sa.Column('distribution_level', sa.String(40), nullable=False),
        sa.Column('ai_access_policy', sa.String(40), nullable=False),
        sa.Column('file_size', sa.BigInteger),
        sa.CheckConstraint("classification IN ('PUBLIC','INTERNAL','CONFIDENTIAL','STRICTLY_CONFIDENTIAL')",
                           name='ck_baseline_item_classification'),
        sa.CheckConstraint("distribution_level IN ('INTERNAL_ONLY','CONTROLLED_EXTERNAL','EXTERNAL')",
                           name='ck_baseline_item_distribution_level'),
        sa.CheckConstraint("ai_access_policy IN ('DENY','LOCAL_ONLY','PRIVATE_AI','EXTERNAL_AI_ALLOWED')",
                           name='ck_baseline_item_ai_policy'),
        sa.CheckConstraint("controlled = false OR sha256 IS NOT NULL", name='ck_baseline_item_controlled_integrity'),
        sa.UniqueConstraint('baseline_id', 'item_no', name='uq_baseline_item_no'),
        sa.UniqueConstraint('baseline_id', 'component_code', 'filename', name='uq_baseline_item_identity'),
    )
    op.create_table(
        'baseline_package_rules',
        sa.Column('id', UUID(as_uuid=True), primary_key=True),
        sa.Column('item_id', UUID(as_uuid=True), sa.ForeignKey('baseline_package_items.id'), nullable=False),
        sa.Column('recipient_type', sa.String(50), nullable=False),
        sa.Column('purpose', sa.String(50), nullable=False),
        sa.Column('decision', sa.String(30), nullable=False),
        sa.Column('recipient_code', sa.String(80)),
        sa.UniqueConstraint('item_id', 'recipient_type', 'purpose', 'recipient_code',
                            name='uq_baseline_rule_recipient_purpose_code'),
    )
    op.create_table(
        'baseline_package_uses',
        sa.Column('id', UUID(as_uuid=True), primary_key=True),
        sa.Column('baseline_id', UUID(as_uuid=True), sa.ForeignKey('baseline_packages.id'), nullable=False),
        sa.Column('release_id', UUID(as_uuid=True), sa.ForeignKey('releases.id'), nullable=False, unique=True),
        sa.Column('snapshot_id', UUID(as_uuid=True), sa.ForeignKey('release_snapshots.id'), nullable=False),
        sa.Column('baseline_content_hash', sa.String(64), nullable=False),
        sa.Column('snapshot_manifest_hash', sa.String(64), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.CheckConstraint('baseline_content_hash = snapshot_manifest_hash', name='ck_baseline_use_same_manifest'),
    )
    op.add_column('application_release_details',
                  sa.Column('baseline_package_id', UUID(as_uuid=True), sa.ForeignKey('baseline_packages.id')))


def downgrade():
    op.drop_column('application_release_details', 'baseline_package_id')
    op.drop_table('baseline_package_uses')
    op.drop_table('baseline_package_rules')
    op.drop_table('baseline_package_items')
    op.drop_table('baseline_packages')
