"""Store an expiring public invoice link without its plaintext token."""
from alembic import op
import sqlalchemy as sa

revision = "20261124_invoice_public_link"
down_revision = "20261124_invoice_print_archive"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("sales", sa.Column("public_link_hash", sa.String(64), nullable=True))
    op.add_column("sales", sa.Column("public_link_expires_at", sa.DateTime(), nullable=True))
    op.create_index("ux_sales_public_link_hash", "sales", ["public_link_hash"], unique=True)


def downgrade():
    op.drop_index("ux_sales_public_link_hash", table_name="sales")
    op.drop_column("sales", "public_link_expires_at")
    op.drop_column("sales", "public_link_hash")
