"""Archive the original rendered invoice at issuance."""

from alembic import op
import sqlalchemy as sa

revision = "20261124_invoice_print_archive"
down_revision = "20261124_payment_request_key"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("sales", sa.Column("issued_print_snapshot", sa.Text(), nullable=True))


def downgrade():
    op.drop_column("sales", "issued_print_snapshot")
