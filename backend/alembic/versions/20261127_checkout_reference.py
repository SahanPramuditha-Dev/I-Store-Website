"""Deduplicate checkout across online submission and offline replay."""

from alembic import op
import sqlalchemy as sa

revision = "20261127_checkout_reference"
down_revision = "20261124_invoice_public_link"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("sales", sa.Column("checkout_reference", sa.String(32), nullable=True))
    op.add_column("sales", sa.Column("checkout_terminal_id", sa.String(128), nullable=True))
    op.create_index("ux_sales_checkout_reference", "sales", ["checkout_reference"], unique=True)


def downgrade():
    op.drop_index("ux_sales_checkout_reference", table_name="sales")
    op.drop_column("sales", "checkout_terminal_id")
    op.drop_column("sales", "checkout_reference")
