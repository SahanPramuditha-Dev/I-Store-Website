import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from starlette.requests import Request
from fastapi import HTTPException, BackgroundTasks

from app.models import (
    Base,
    Organization,
    Branch,
    Customer,
    InventoryItem,
    RepairTicket,
)
from app.schemas import InventoryIn, SaleIn, SaleLine
from app.routers.inventory_router import create_inventory
from app.routers.pos_router import checkout


def _create_mock_request(org_id: int, branch_id: int):
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/",
        "headers": [],
        "state": {
            "current_org_id": org_id,
            "current_branch_id": branch_id,
        },
    }
    req = Request(scope)
    req.state.current_org_id = org_id
    req.state.current_branch_id = branch_id
    return req


class MockUser:
    def __init__(self, id: int, organization_id: int, branch_id: int, role: str = "admin"):
        self.id = id
        self.organization_id = organization_id
        self.branch_id = branch_id
        self.role = role
        self.username = f"user_{id}"
        self.full_name = f"User {id}"


@pytest.fixture
def db_session():
    engine = create_engine("sqlite:///:memory:", echo=False)
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine)
    session = SessionLocal()

    # Org 1: Grocery (No serial tracking, no repairs, but has batch, expiry, decimal, weighted)
    org1 = Organization(id=1, slug="grocery-001", name="Fresh Grocery", industry_type="GROCERY")
    # Org 2: Fashion (No batch, no serial tracking, no repairs, no decimal)
    org2 = Organization(id=2, slug="fashion-001", name="Vogue Avenue", industry_type="FASHION")
    # Org 3: Mobile Retail (Has serials, repairs, but no batch, no expiry, no decimal)
    org3 = Organization(id=3, slug="mobile-001", name="Apex Mobile", industry_type="MOBILE_RETAIL")
    session.add_all([org1, org2, org3])
    session.flush()

    branch1 = Branch(id=1, organization_id=1, code="BR-1", name="Grocery Main")
    branch2 = Branch(id=2, organization_id=2, code="BR-2", name="Fashion Main")
    branch3 = Branch(id=3, organization_id=3, code="BR-3", name="Mobile Main")
    session.add_all([branch1, branch2, branch3])
    session.flush()

    # Seed products for POS checkout
    c3 = Customer(id=1, name="John Doe", phone="0779999999", organization_id=3, branch_id=3)
    p3 = InventoryItem(id=1, name="Samsung Screen Replacement", sku="SAM-SCR-01", organization_id=3, branch_id=3, quantity=10, cost_price=50, sale_price=100)
    rep3 = RepairTicket(id=1, ticket_no="REP-001", customer_id=1, device_model="Galaxy S21", issue="Broken LCD", organization_id=3, branch_id=3)
    session.add_all([c3, p3, rep3])

    c1 = Customer(id=2, name="Grocery Customer", phone="0778888888", organization_id=1, branch_id=1)
    p1 = InventoryItem(id=2, name="Fresh Apples", sku="APPLE-KG", organization_id=1, branch_id=1, quantity=100, cost_price=2, sale_price=4, allow_decimal_qty=True)
    session.add_all([c1, p1])

    session.commit()
    yield session
    session.close()
    Base.metadata.drop_all(bind=engine)


def test_serial_tracking_capability_enforcement(db_session):
    # Grocery attempting to create product with has_serials=True must be rejected with 403
    req_grocery = _create_mock_request(org_id=1, branch_id=1)
    user_grocery = MockUser(id=1, organization_id=1, branch_id=1)

    payload_serial = InventoryIn(
        name="Serialized Grocery Item",
        category="Produce",
        sku="SER-GROC-01",
        quantity=5,
        cost_price=10,
        sale_price=20,
        has_serials=True,
    )

    with pytest.raises(HTTPException) as exc_info:
        create_inventory(request=req_grocery, payload=payload_serial, db=db_session, current_user=user_grocery)
    assert exc_info.value.status_code == 403
    assert "Serial / IMEI tracking is not licensed" in exc_info.value.detail


def test_batch_and_expiry_capability_enforcement(db_session):
    # Mobile Retail attempting to create product with batch_number must be rejected with 403
    req_mobile = _create_mock_request(org_id=3, branch_id=3)
    user_mobile = MockUser(id=3, organization_id=3, branch_id=3)

    payload_batch = InventoryIn(
        name="Phone Battery Pack",
        category="Parts",
        sku="BAT-001",
        quantity=20,
        cost_price=15,
        sale_price=30,
        batch_number="BATCH-2026-X",
    )

    with pytest.raises(HTTPException) as exc_info:
        create_inventory(request=req_mobile, payload=payload_batch, db=db_session, current_user=user_mobile)
    assert exc_info.value.status_code == 403
    assert "Batch tracking is not licensed" in exc_info.value.detail


def test_decimal_quantities_pos_enforcement(db_session):
    # Mobile Retail attempting to checkout decimal quantity (e.g. 1.5 units) must be rejected with 403
    req_mobile = _create_mock_request(org_id=3, branch_id=3)
    user_mobile = MockUser(id=3, organization_id=3, branch_id=3)
    bg_tasks = BackgroundTasks()

    payload_decimal_sale = SaleIn(
        customer_id=1,
        payment_method="Cash",
        cash_amount=150,
        paid=True,
        lines=[
            SaleLine(item_id=1, quantity=1.5, price=100.0)
        ]
    )

    with pytest.raises(HTTPException) as exc_info:
        checkout(payload=payload_decimal_sale, request=req_mobile, background_tasks=bg_tasks, db=db_session, current_user=user_mobile)
    assert exc_info.value.status_code == 403
    assert "Decimal quantities are not licensed" in exc_info.value.detail

    # Grocery checkout of 1.5 units succeeds
    req_grocery = _create_mock_request(org_id=1, branch_id=1)
    user_grocery = MockUser(id=1, organization_id=1, branch_id=1)

    payload_grocery_sale = SaleIn(
        customer_id=2,
        payment_method="Cash",
        cash_amount=6,
        paid=True,
        lines=[
            SaleLine(item_id=2, quantity=1.5, price=4.0)
        ]
    )
    res = checkout(payload=payload_grocery_sale, request=req_grocery, background_tasks=bg_tasks, db=db_session, current_user=user_grocery)
    assert res["total"] == 6.0


def test_checkout_rejects_inventory_price_below_server_floor(db_session):
    req_mobile = _create_mock_request(org_id=3, branch_id=3)
    user_mobile = MockUser(id=3, organization_id=3, branch_id=3)
    payload = SaleIn(
        customer_id=1,
        payment_method="Cash",
        cash_amount=1,
        paid=True,
        lines=[SaleLine(item_id=1, quantity=1, price=1.0)],
    )

    with pytest.raises(HTTPException) as exc_info:
        checkout(
            payload=payload,
            request=req_mobile,
            background_tasks=BackgroundTasks(),
            db=db_session,
            current_user=user_mobile,
        )

    assert exc_info.value.status_code == 400
    assert "below the allowed floor" in exc_info.value.detail


def test_checkout_payment_receipt_preserves_balance_after_settlement(db_session, monkeypatch):
    from app.models import InvoicePayment, Sale
    from app.routers.invoices_router import archived_invoice_html
    from app.routers.payments_router import create_payment
    from app.routers import print_center_router
    from app.services.print_rendering_service import render_payment_receipt_html

    monkeypatch.setenv("CLOUDFLARE_PORTAL_ENABLED", "false")
    request = _create_mock_request(org_id=3, branch_id=3)
    user = MockUser(id=3, organization_id=3, branch_id=3)
    tasks = BackgroundTasks()
    result = checkout(
        SaleIn(
            customer_id=1,
            payment_method="Mixed",
            cash_amount=25,
            card_amount=35,
            paid=False,
            lines=[SaleLine(item_id=1, quantity=1, price=100)],
        ),
        request, tasks, db_session, user,
    )
    invoice_id = result["sale_id"]
    issued = db_session.get(Sale, invoice_id)
    originals = {paper: archived_invoice_html(issued, paper) for paper in ("a4", "thermal_80", "thermal_58")}
    assert all(originals.values())
    payment = {"invoice_id": invoice_id, "amount": 40, "request_key": "checkout-test-settlement"}
    settlement = create_payment(payment, tasks, request, db_session, user)
    assert settlement["balance_due"] == 0
    task_count = len(tasks.tasks)
    replay = create_payment(payment, tasks, request, db_session, user)
    assert replay["payment"]["id"] == settlement["payment"]["id"]
    assert len(tasks.tasks) == task_count
    with pytest.raises(HTTPException) as conflict:
        create_payment({**payment, "amount": 20}, tasks, request, db_session, user)
    assert conflict.value.status_code == 409
    assert {paper: archived_invoice_html(issued, paper) for paper in originals} == originals
    monkeypatch.setattr(print_center_router, "_require_document_permission", lambda *_: None)
    for paper, original in originals.items():
        document = print_center_router.render_print_center_document(
            request=request, document_type="invoice", reference=str(invoice_id),
            paper=paper, db=db_session, user=user,
        )
        rendered = document.body.decode()
        if paper == "thermal_58":
            assert "@page { size: 58mm 200mm;" in rendered
            assert rendered.partition("</head>")[2] == original.partition("</head>")[2]
        else:
            assert rendered == original
    rows = (
        db_session.query(InvoicePayment)
        .filter_by(invoice_id=invoice_id)
        .order_by(InvoicePayment.id)
        .all()
    )
    assert [row.balance_after for row in rows] == [75, 40, 0]
    receipt = render_payment_receipt_html(print_center_router._payment_payload(db_session, rows[0]), {})
    assert "Balance After Payment</td><td class=\"right\">75.00" in receipt



def test_split_settlement_retry_reuses_payment_entries(db_session):
    from app.models import InvoiceAuditEvent, InvoicePayment, Sale
    from app.routers.payments_router import create_split_payment

    request = _create_mock_request(org_id=3, branch_id=3)
    user = MockUser(id=3, organization_id=3, branch_id=3)
    sale = Sale(subtotal=100, total=100, amount_paid=0, balance_due=100, organization_id=3, branch_id=3)
    db_session.add(sale)
    db_session.commit()
    payment = {
        "invoice_id": sale.id,
        "request_key": "split-settlement-test",
        "payments": [{"amount": 25}, {"amount": 75, "payment_method": "card"}],
    }
    first = create_split_payment(payment, request, db_session, user)
    replay = create_split_payment(payment, request, db_session, user)
    assert replay["payments"] == first["payments"]
    assert replay["balance_due"] == 0
    assert db_session.query(InvoicePayment).filter_by(invoice_id=sale.id).count() == 2
    assert db_session.query(InvoiceAuditEvent).filter_by(invoice_id=sale.id, event_type="split_payment_received").count() == 1
    with pytest.raises(HTTPException) as conflict:
        create_split_payment({**payment, "payments": [{"amount": 100}]}, request, db_session, user)
    assert conflict.value.status_code == 409



def test_invoice_delivery_retry_and_recipient_validation(db_session, monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock
    from app.models import Sale
    from app.routers import whatsapp_router

    monkeypatch.setenv("CLOUDFLARE_PORTAL_ENABLED", "false")
    send = AsyncMock(return_value={"success": True, "messageId": "test-provider-id"})
    monkeypatch.setattr(whatsapp_router.whatsapp_provider, "send_text", send)
    sale = Sale(customer_id=1, invoice_no="TEST-INVOICE", subtotal=100, total=100, organization_id=3, branch_id=3)
    db_session.add(sale)
    db_session.commit()
    user = MockUser(id=3, organization_id=3, branch_id=3)
    request = _create_mock_request(org_id=3, branch_id=3)

    def deliver(phone, scope=request):
        payload = whatsapp_router.InvoiceDeliveryRequest(phone=phone, request_key="delivery-test-key")
        return asyncio.run(whatsapp_router.send_invoice_receipt(sale.id, payload, scope, db_session, user))

    with pytest.raises(HTTPException) as wrong_recipient:
        deliver("0771111111")
    assert wrong_recipient.value.status_code == 422
    with pytest.raises(HTTPException) as wrong_branch:
        deliver("0779999999", _create_mock_request(org_id=3, branch_id=2))
    assert wrong_branch.value.status_code == 404
    assert deliver("0779999999")["message_id"] == "test-provider-id"
    assert deliver("0779999999")["message_id"] == "test-provider-id"
    assert send.await_count == 1



def test_public_invoice_link_rotation_expiry_and_revocation(db_session):
    import json
    from datetime import timedelta
    from app.models import Sale
    from app.routers.invoices_router import issue_public_invoice_link, revoke_public_invoice_link, view_shared_invoice
    from app.utils.time import utcnow

    sale = Sale(
        organization_id=3, branch_id=3,
        issued_print_snapshot=json.dumps({"a4": "<html>Issued invoice</html>"}),
    )
    db_session.add(sale)
    db_session.commit()
    request = _create_mock_request(org_id=3, branch_id=3)
    with pytest.raises(HTTPException):
        issue_public_invoice_link(sale.id, _create_mock_request(org_id=3, branch_id=2), db_session)

    def new_token():
        path = issue_public_invoice_link(sale.id, request, db_session)["path"]
        return path.rsplit("/", 1)[-1]

    first = new_token()
    assert view_shared_invoice(first, db_session).body == b"<html>Issued invoice</html>"
    second = new_token()
    with pytest.raises(HTTPException):
        view_shared_invoice(first, db_session)
    sale.public_link_expires_at = utcnow() - timedelta(seconds=1)
    db_session.commit()
    with pytest.raises(HTTPException):
        view_shared_invoice(second, db_session)
    third = new_token()
    revoke_public_invoice_link(sale.id, request, db_session)
    with pytest.raises(HTTPException):
        view_shared_invoice(third, db_session)



def test_label_print_hides_other_branch_jobs_and_products(db_session):
    from app.models import LabelPrintJob
    from app.routers.labels_router import print_label_document

    db_session.add_all([
        LabelPrintJob(item_name="Visible label", status="Waiting", organization_id=3, branch_id=3),
        LabelPrintJob(item_name="Hidden label", status="Waiting", organization_id=3, branch_id=2),
    ])
    db_session.commit()
    user = MockUser(id=3, organization_id=3, branch_id=3)
    request = _create_mock_request(org_id=3, branch_id=3)
    sheet = print_label_document(request, "barcode_sheet", None, "label_50x30", 32, db_session, user)
    assert b"Visible label" in sheet.body and b"Hidden label" not in sheet.body
    with pytest.raises(HTTPException) as denied:
        print_label_document(
            _create_mock_request(org_id=3, branch_id=2), "product_label", "1",
            "label_50x30", 32, db_session, user,
        )
    assert denied.value.status_code == 404



def test_legacy_invoice_links_expire_and_follow_rotation(db_session):
    import json
    from datetime import timedelta
    from app.models import Sale
    from app.routers.invoices_router import get_public_invoice, issue_public_invoice_link, revoke_public_invoice_link
    from app.services.customer_auth_service import verify_smart_invoice_token
    from app.services.supabase_pos_sync import generate_invoice_token
    from app.utils.time import utcnow

    sale = Sale(invoice_no="INV-LEGACY", organization_id=3, branch_id=3, created_at=utcnow(),
                issued_print_snapshot=json.dumps({"a4": "<html>Issued invoice</html>"}))
    db_session.add(sale)
    db_session.commit()
    token = generate_invoice_token(sale.invoice_no)
    request = _create_mock_request(org_id=3, branch_id=3)
    assert get_public_invoice(sale.invoice_no, token, db_session)["id"] == sale.invoice_no
    assert verify_smart_invoice_token(sale.invoice_no, token, db=db_session)[0]
    sale.created_at = utcnow() - timedelta(days=8)
    db_session.commit()
    assert not verify_smart_invoice_token(sale.invoice_no, token, db=db_session)[0]
    sale.created_at = utcnow()
    db_session.commit()
    issue_public_invoice_link(sale.id, request, db_session)
    assert not verify_smart_invoice_token(sale.invoice_no, token, db=db_session)[0]
    revoke_public_invoice_link(sale.id, request, db_session)
    with pytest.raises(HTTPException) as denied:
        get_public_invoice(sale.invoice_no, token, db_session)
    assert denied.value.status_code == 404



def test_receipt_history_retries_only_a_confirmed_offline_failure(db_session):
    from fastapi import Response
    from app.models import Sale, WhatsAppMessageLog
    from app.routers.private_portal_router import receipt_resend_id, staff_receipt_history, staff_retry_receipt
    from app.utils.time import utcnow

    sale = Sale(invoice_no="INV-DELIVERY-RETRY", customer_id=1, organization_id=3, branch_id=3)
    db_session.add(sale)
    db_session.flush()
    created = utcnow()
    log = WhatsAppMessageLog(
        id=receipt_resend_id(sale.id, sale.customer_id, created), customer_id=sale.customer_id,
        invoice_no=sale.invoice_no, phone_number="94779999999", event_type="portal_receipt_resend",
        message_body="Test receipt", status="FAILED", retry_count=0, created_at=created,
        error_detail="WhatsApp delivery could not be confirmed",
    )
    db_session.add(log)
    db_session.commit()
    user = MockUser(id=3, organization_id=3, branch_id=3)
    tasks = BackgroundTasks()
    assert not staff_receipt_history(sale.id, Response(), db_session, user)[0]["can_retry"]
    with pytest.raises(HTTPException) as uncertain:
        staff_retry_receipt(sale.id, log.id, tasks, db_session, user)
    assert uncertain.value.status_code == 409
    log.error_detail = "WhatsApp service was unreachable"
    db_session.commit()
    assert staff_receipt_history(sale.id, Response(), db_session, user)[0]["can_retry"]
    assert staff_retry_receipt(sale.id, log.id, tasks, db_session, user)["status"] == "queued"
    with pytest.raises(HTTPException) as repeated:
        staff_retry_receipt(sale.id, log.id, tasks, db_session, user)
    assert repeated.value.status_code == 409
    assert len(tasks.tasks) == 1



def test_csv_export_checks_staff_permission_and_branch(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from sqlalchemy.orm import Session
    from sqlalchemy.pool import StaticPool
    from app import auth
    from app.database import get_db
    from app.models import Sale
    from app.routers import report_router

    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add_all([
            Sale(invoice_no="CSV-VISIBLE", organization_id=3, branch_id=3),
            Sale(invoice_no="CSV-OTHER-BRANCH", organization_id=3, branch_id=2),
            Sale(invoice_no="CSV-OTHER-ORG", organization_id=2, branch_id=3),
        ])
        db.commit()

    app = FastAPI()
    app.include_router(report_router.router)
    allowed = False
    user = MockUser(id=3, organization_id=3, branch_id=3, role="staff")

    def current_user(request: Request):
        request.state.current_org_id = user.organization_id
        request.state.current_branch_id = user.branch_id
        return user

    def database():
        with Session(engine) as db:
            yield db

    app.dependency_overrides[auth.get_current_user] = current_user
    app.dependency_overrides[get_db] = database
    monkeypatch.setattr(auth, "has_permission", lambda db, actor, permission: allowed and permission == "reports.export")
    monkeypatch.setattr(report_router, "_append_export_history", lambda db, entry: None)
    try:
        with TestClient(app) as client:
            assert client.get("/reports/export-sales").status_code == 403
            allowed = True
            result = client.get("/reports/export-sales")
            assert result.status_code == 200
            assert "CSV-VISIBLE" in result.text
            assert "CSV-OTHER-BRANCH" not in result.text
            assert "CSV-OTHER-ORG" not in result.text
    finally:
        engine.dispose()
