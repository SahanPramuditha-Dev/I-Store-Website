"""Index exact inventory barcode lookups."""

from alembic import op
import sqlalchemy as sa

revision = "20261123_barcode_idx"
down_revision = "20261123_0024"
branch_labels = None
depends_on = None

INDEX_NAME = "ix_inventory_items_barcode"
TABLE_NAME = "inventory_items"


def upgrade():
    indexes = sa.inspect(op.get_bind()).get_indexes(TABLE_NAME)
    if not any(index["name"] == INDEX_NAME for index in indexes):
        op.create_index(INDEX_NAME, TABLE_NAME, ["barcode"])


def downgrade():
    op.drop_index(INDEX_NAME, table_name=TABLE_NAME)
