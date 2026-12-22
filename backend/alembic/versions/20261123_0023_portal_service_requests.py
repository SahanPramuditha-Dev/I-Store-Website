"""Store portal appointment and feedback requests."""
from alembic import op
import sqlalchemy as sa

revision = "20261123_0023"
down_revision = "20260923_0022"
branch_labels = None
depends_on = None


def upgrade():
    if sa.inspect(op.get_bind()).has_table("portal_service_requests"):
        return
    op.create_table(
        "portal_service_requests",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("organization_id", sa.Integer(), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column("branch_id", sa.Integer(), sa.ForeignKey("branches.id"), nullable=False),
        sa.Column("customer_id", sa.Integer(), sa.ForeignKey("customers.id"), nullable=False),
        sa.Column("request_key", sa.String(64), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("requested_at", sa.DateTime()),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("organization_id", "request_key", name="uq_portal_service_request_key"),
    )
    op.create_index("ix_portal_service_requests_organization_id", "portal_service_requests", ["organization_id"])


def downgrade():
    op.drop_table("portal_service_requests")
