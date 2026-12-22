"""Prevent duplicate invoice payments when a request is retried."""

from alembic import op
import sqlalchemy as sa

revision = "20261124_payment_request_key"
down_revision = "20261124_payment_balance_after"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("invoice_payments", sa.Column("request_key", sa.String(64), nullable=True))
    op.create_index("ux_invoice_payments_request_key", "invoice_payments", ["request_key"], unique=True)


def downgrade():
    op.drop_index("ux_invoice_payments_request_key", table_name="invoice_payments")
    op.drop_column("invoice_payments", "request_key")
