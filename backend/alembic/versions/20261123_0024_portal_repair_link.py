"""Link a portal appointment to its repair ticket."""
from alembic import op
import sqlalchemy as sa

revision = "20261123_0024"
down_revision = "20261123_0023"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    if any(column["name"] == "repair_ticket_id" for column in sa.inspect(bind).get_columns("portal_service_requests")):
        return
    if bind.dialect.name == "sqlite":
        op.execute(
            "ALTER TABLE portal_service_requests ADD COLUMN repair_ticket_id INTEGER "
            "CONSTRAINT fk_portal_requests_repair REFERENCES repair_tickets (id)"
        )
    else:
        op.add_column(
            "portal_service_requests",
            sa.Column("repair_ticket_id", sa.Integer(), sa.ForeignKey("repair_tickets.id", name="fk_portal_requests_repair")),
        )


def downgrade():
    if op.get_bind().dialect.name == "sqlite":
        op.execute("ALTER TABLE portal_service_requests DROP COLUMN repair_ticket_id")
    else:
        op.drop_constraint("fk_portal_requests_repair", "portal_service_requests", type_="foreignkey")
        op.drop_column("portal_service_requests", "repair_ticket_id")
