"""Preserve the balance recorded after an invoice payment."""

from alembic import op
import sqlalchemy as sa

revision = "20261124_payment_balance_after"
down_revision = "20261123_barcode_idx"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("invoice_payments", sa.Column("balance_after", sa.Float(), nullable=True))


def downgrade():
    op.drop_column("invoice_payments", "balance_after")
