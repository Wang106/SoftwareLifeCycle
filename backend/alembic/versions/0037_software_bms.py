"""Explicit product/model pairs within a single supplier. Never infer by name."""
import sqlalchemy as sa
from alembic import op

revision = "0037_software_bms"
down_revision = "0036_bms_project_scope"
branch_labels = None
depends_on = None


def upgrade():
    op.create_unique_constraint("uq_product_supplier_pair", "software_products", ["id", "supplier_id"])
    op.create_unique_constraint("uq_model_supplier_pair", "bms_models", ["id", "supplier_id"])
    op.create_table(
        "software_bms_models",
        sa.Column("software_id", sa.UUID(), primary_key=True),
        sa.Column("model_id", sa.UUID(), primary_key=True),
        sa.Column("supplier_id", sa.UUID(), nullable=False),
        sa.ForeignKeyConstraint(["software_id", "supplier_id"],
                                ["software_products.id", "software_products.supplier_id"]),
        sa.ForeignKeyConstraint(["model_id", "supplier_id"],
                                ["bms_models.id", "bms_models.supplier_id"]),
    )
    op.create_index("ix_software_bms_model", "software_bms_models", ["model_id"])


def downgrade():
    op.execute("LOCK TABLE software_bms_models IN ACCESS EXCLUSIVE MODE")
    op.execute("""
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM software_bms_models) THEN
                RAISE EXCEPTION 'Cannot drop populated software/BMS bindings';
            END IF;
        END $$
    """)
    op.drop_table("software_bms_models")
    op.drop_constraint("uq_model_supplier_pair", "bms_models", type_="unique")
    op.drop_constraint("uq_product_supplier_pair", "software_products", type_="unique")
