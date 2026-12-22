"""Give older refunds the store of the sale they belong to."""

from alembic import op
import sqlalchemy as sa

revision = "20261222_refund_tenant_backfill"
down_revision = "20261127_checkout_reference"
branch_labels = None
depends_on = None


def upgrade():
    # Counter refunds used to be saved without a store, so other reports missed them.
    inspector = sa.inspect(op.get_bind())
    columns = {
        table: {row["name"] for row in inspector.get_columns(table)}
        for table in ("sales", "sale_items", "return_records")
        if inspector.has_table(table)
    }
    for column in ("organization_id", "branch_id"):
        # A brand new database gets these columns from the models after the migrations run.
        if len(columns) < 3 or any(column not in names for names in columns.values()):
            continue
        op.execute(
            f"""
            UPDATE sales SET {column} = (
                SELECT original.{column} FROM sales AS original WHERE original.id = sales.original_sale_id
            )
            WHERE {column} IS NULL AND original_sale_id IS NOT NULL
            """
        )
        op.execute(
            f"""
            UPDATE sale_items SET {column} = (
                SELECT parent.{column} FROM sales AS parent WHERE parent.id = sale_items.sale_id
            )
            WHERE {column} IS NULL
              AND sale_id IN (SELECT id FROM sales WHERE original_sale_id IS NOT NULL)
            """
        )
        op.execute(
            f"""
            UPDATE return_records SET {column} = (
                SELECT original.{column} FROM sales AS original WHERE original.id = return_records.original_sale_id
            )
            WHERE {column} IS NULL AND original_sale_id IS NOT NULL
            """
        )


def downgrade():
    # The filled-in values are correct data, so there is nothing to undo.
    pass
