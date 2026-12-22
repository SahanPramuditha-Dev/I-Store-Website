"""
store_guard.py
==============
Keeps the shops that share one database apart.

Once a request is signed in, `bind_store` ties its database session to the user's
organization. From then on every ORM read, update and delete in that session only
reaches that organization's rows, and new rows are saved as its own, so a page does
not have to remember to filter.

- A database with one organization is left alone: nothing is added to its queries.
- Rows that name no owner belong to the first organization.
- `all_stores(query)` looks past the guard. Use it only to check that a code which
  must be unique in the whole database is free.
"""

from functools import lru_cache
from typing import Optional

from sqlalchemy import and_, delete, event, exists, func, literal_column, or_, select
from sqlalchemy.orm import Session
from sqlalchemy.orm.util import LoaderCriteriaOption
from sqlalchemy.sql import visitors
from sqlalchemy.sql.elements import BinaryExpression, BindParameter

from app import models as m

FIRST_STORE = 1
_KEY = "store_guard_org"

# Rows without an owner of their own belong to whoever owns the row they hang from.
# The first link that is filled in decides.
PARENTS = {
    m.SaleItem: [("sale_id", m.Sale)],
    m.InvoicePayment: [("invoice_id", m.Sale)],
    m.InvoiceAuditEvent: [("invoice_id", m.Sale)],
    m.InventorySerial: [("item_id", m.InventoryItem), ("sale_id", m.Sale)],
    m.StockMovement: [("item_id", m.InventoryItem)],
    m.InventoryLedger: [("item_id", m.InventoryItem)],
    m.IMEIMovementLog: [("inventory_serial_id", m.InventorySerial)],
    m.RepairHistory: [("repair_id", m.RepairTicket)],
    m.RepairPartUsage: [("repair_id", m.RepairTicket)],
    m.RepairEstimate: [("repair_ticket_id", m.RepairTicket)],
    m.PurchaseOrderItem: [("po_id", m.PurchaseOrder)],
    m.GoodsReceivedNoteItem: [("grn_id", m.GoodsReceivedNote)],
    m.StockTakeLine: [("session_id", m.StockTakeSession)],
    m.ReturnItem: [("return_id", m.Return)],
    m.DamagedStockLog: [("return_record_id", m.ReturnRecord), ("item_id", m.InventoryItem)],
    m.DamagedStockRecord: [("return_item_id", m.ReturnItem)],
    m.WarrantyClaimEvent: [("claim_id", m.WarrantyClaim)],
    m.WarrantyReplacement: [("claim_id", m.WarrantyClaim)],
    m.SupplierWarrantyRecord: [("supplier_id", m.Supplier)],
    m.VariantPrice: [("variant_id", m.ProductVariant)],
    m.VariantPriceHistory: [("variant_id", m.ProductVariant)],
    m.VariantAttributeValue: [("variant_id", m.ProductVariant)],
}

# Rows with neither an owner nor such a link. Their owner is kept in StoreRowOwner.
LISTED = (
    m.AccountingLedgerEntry,
    m.AccountingPeriod,
    m.ActivityLog,
    m.ApprovalRequest,
    m.DailyClosing,
    m.FinancialAuditFlag,
    m.FinancialDailyClosing,
    m.FinancialTransactionReview,
    m.LabelScanLog,
    m.Notification,
    m.ProductBundle,
    m.WarrantyRule,
    m.WhatsAppMessageLog,
    m.AIKnowledgeBaseArticle,
    m.AIFollowUpLog,
    m.AICSATResponse,
)

# Settings that describe the installation, not a shop.
INSTALLATION_SETTINGS = ("last_backup", "last_verified_backup", "backup", "bootstrap_", "portal_bill:", "legacy_restore")


def all_stores(query):
    return query.execution_options(all_stores=True)


def _first_store(column, org: int):
    # Written into the statement, not bound to it: a statement cached for one shop must never serve another.
    mine = column == literal_column(str(int(org)))
    return or_(mine, column.is_(None)) if org == FIRST_STORE else mine


def _belongs(table, model, org: int):
    """The condition for a row of `table` to belong to `org`. Plain tables are used for the
    lookups, so the guard is not applied to its own conditions."""
    if model in PARENTS:
        rules, earlier = [], []
        for column, parent in PARENTS[model]:
            owner = parent.__table__.alias()
            link = table.c[column]
            rules.append(and_(*earlier, exists(select(1).where(owner.c.id == link, _belongs(owner, parent, org)).correlate(table))))
            earlier.append(link.is_(None))
        if "organization_id" in table.c:
            rules.append(and_(*earlier, _first_store(table.c.organization_id, org)))
        elif org == FIRST_STORE:
            rules.append(and_(*earlier))
        return or_(*rules)
    if model in LISTED:
        owner = m.StoreRowOwner.__table__.alias()
        listed = exists(select(1).where(owner.c.table_name == model.__tablename__, owner.c.row_id == table.c.id,
                                        *([] if org == FIRST_STORE else [owner.c.organization_id == literal_column(str(int(org)))])).correlate(table))
        return ~listed if org == FIRST_STORE else listed
    return _first_store(table.c.organization_id, org)


class _KeepToStore(LoaderCriteriaOption):
    """with_loader_criteria, with the condition written for the table or alias that the query really uses."""

    _cache_key_traversal = LoaderCriteriaOption._traverse_internals

    def __init__(self, model, org: int):
        super().__init__(model, _belongs(model.__table__, model, org), include_aliases=True, propagate_to_loaders=False)
        self.model, self.org = model, org

    def _resolve_where_criteria(self, ext_info):
        return _belongs(ext_info.selectable, self.model, self.org)._annotate({"for_loader_criteria": self})


@lru_cache(maxsize=1)
def _guarded() -> tuple:
    own = [mapper.class_ for mapper in m.Base.registry.mappers if "organization_id" in mapper.local_table.c]
    return tuple(dict.fromkeys([*own, *PARENTS, *LISTED]))


@lru_cache(maxsize=256)
def _criteria(org: int) -> tuple:
    return tuple(_KeepToStore(model, org) for model in _guarded())


def _setting_key(key, org: int):
    if not isinstance(key, str) or key.startswith(INSTALLATION_SETTINGS) or key.startswith("store:"):
        return key
    return f"store:{org}:{key}"


def _own_settings(statement, org: int):
    """Every shop but the first keeps its settings under its own keys."""
    column = m.AppSetting.__table__.c.key

    def swap(element, **_):
        if not isinstance(element, BinaryExpression) or not isinstance(element.right, BindParameter):
            return None
        if not getattr(element.left, "shares_lineage", None) or not element.left.shares_lineage(column):
            return None
        value = element.right.value
        value = [_setting_key(item, org) for item in value] if isinstance(value, (list, tuple)) else _setting_key(value, org)
        changed = element._clone()
        changed.right = BindParameter(None, value, element.right.type, unique=True, expanding=element.right.expanding)
        return changed

    return visitors.replacement_traverse(statement, {}, swap)


def bind_store(db: Session, organization_id: Optional[int]) -> None:
    db.info.pop(_KEY, None)
    organizations = m.Organization.__table__
    if db.execute(select(func.count()).select_from(organizations)).scalar_one() > 1:
        db.info[_KEY] = int(organization_id or FIRST_STORE)


def unbind_store(db: Session) -> None:
    db.info.pop(_KEY, None)


@event.listens_for(Session, "do_orm_execute")
def _keep_to_store(state) -> None:
    org = state.session.info.get(_KEY)
    if org is None or state.execution_options.get("all_stores"):
        return
    if not (state.is_select or state.is_update or state.is_delete) or not state.is_orm_statement:
        return
    # Rows reached through a row already allowed, such as the customer of a sale, need no second check.
    if state.is_column_load or state.is_relationship_load:
        return
    if org != FIRST_STORE and state.all_mappers and any(mapper.class_ is m.AppSetting for mapper in state.all_mappers):
        state.statement = _own_settings(state.statement, org)
    state.statement = state.statement.options(*_criteria(org))


@event.listens_for(Session, "before_flush")
def _own_new_rows(session, *_) -> None:
    org = session.info.get(_KEY)
    if org is None:
        return
    for row in session.new:
        if hasattr(type(row), "organization_id") and row.organization_id is None:
            row.organization_id = org
        if org == FIRST_STORE:
            continue
        if isinstance(row, m.AppSetting):
            row.key = _setting_key(row.key, org)
        elif isinstance(row, m.AccountingPeriod) and row.period_code:
            row.period_code = f"S{org}-{row.period_code}"


@event.listens_for(Session, "after_flush")
def _list_new_rows(session, *_) -> None:
    org = session.info.get(_KEY)
    if org is None:
        return
    owners = m.StoreRowOwner.__table__
    connection = session.connection()
    # SQLite gives the number of a deleted row out again, so an old entry is cleared first.
    for row in [row for row in (*session.new, *session.deleted) if type(row) in LISTED]:
        table = type(row).__tablename__
        connection.execute(delete(owners).where(owners.c.table_name == table, owners.c.row_id == row.id))
        if org != FIRST_STORE and row in session.new:
            connection.execute(owners.insert().values(table_name=table, row_id=row.id, organization_id=org))
