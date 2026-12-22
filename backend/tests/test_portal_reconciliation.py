import asyncio
import json
import pytest
from datetime import datetime
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from app.database import Base
from app.models import Customer, Sale, SaleItem, SyncOutbox, Return
from app.services.portal_reconciliation import reconcile_customer_bills

@pytest.fixture
def db(monkeypatch):
    monkeypatch.setenv('CLOUDFLARE_PORTAL_ENABLED','true')
    monkeypatch.setenv('CLOUDFLARE_PORTAL_STORE_REF','shop')
    monkeypatch.setenv('CLOUDFLARE_PORTAL_ORGANIZATION_ID','1')
    monkeypatch.setenv('CLOUDFLARE_PORTAL_BRANCH_ID','1')
    monkeypatch.setenv('CLOUDFLARE_RECEIPT_LINK_KEY','k'*43)
    engine=create_engine('sqlite:///:memory:')
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        customer=Customer(id=1,name='Synthetic customer',phone='0771234567',organization_id=1)
        other=Customer(id=2,name='Other tenant',phone='0771111111',organization_id=2)
        db.add_all([customer,other])
        db.add_all([Sale(id=1,invoice_no='OLD-1',customer_id=1,organization_id=1,branch_id=1,subtotal=100,total=100,amount_paid=50,balance_due=50,paid=False,created_at=datetime(2020,1,1)),
                    Sale(id=2,invoice_no='OTHER-1',customer_id=2,organization_id=2,branch_id=2,subtotal=100,total=100,created_at=datetime(2020,1,1))])
        db.add(SaleItem(sale_id=1,description='Item',price=100,quantity=1))
        db.commit()
        yield db
    engine.dispose()

def scan(db):
    # Complete a cursor wrap so mutations to older records are revisited.
    return [reconcile_customer_bills(db),reconcile_customer_bills(db)]

def events(db):
    return [json.loads(e.payload) for e in db.query(SyncOutbox).order_by(SyncOutbox.id).all()]

def test_backfill_and_unchanged_records_use_no_additional_cloud_jobs(db):
    scan(db)
    assert len(events(db))==1
    assert events(db)[0]['bill']['issuedAt'].startswith('2020-01-01')
    scan(db)
    assert len(events(db))==1
    assert events(db)[0]['bill']['invoiceRef']=='OLD-1' # no other tenant

def test_payment_refund_and_cancellation_updates(db):
    scan(db)
    sale=db.get(Sale,1); sale.amount_paid=100; sale.balance_due=0; sale.paid=True
    db.commit(); scan(db)
    assert any(e.get('bill',{}).get('amountPaid')==100 for e in events(db))
    db.add(Return(original_invoice_id=1,organization_id=1,customer_id=1,reason='Test',refund_amount=25,decision_status='refunded'))
    db.commit(); scan(db)
    assert any(e.get('bill',{}).get('status')=='Partially refunded' and e['bill']['refundAmount']==25 for e in events(db))
    sale.is_voided=True; db.commit(); scan(db)
    assert any(e.get('bill',{}).get('status')=='Cancelled' for e in events(db))

@pytest.mark.parametrize('change',['phone','customer','delete'])
def test_identity_change_or_deletion_revokes_instead_of_transferring(db,change):
    scan(db)
    if change=='phone': db.get(Customer,1).phone='0777654321'
    elif change=='customer': db.get(Sale,1).customer_id=2
    else: db.get(Sale,1).is_deleted=True
    db.commit(); scan(db)
    assert sum(e.get('revoked') is True for e in events(db))==1
    scan(db)
    assert len(events(db))==2

def test_tenant_must_be_explicit(db,monkeypatch):
    monkeypatch.delenv('CLOUDFLARE_PORTAL_ORGANIZATION_ID')
    assert reconcile_customer_bills(db)['status']=='tenant_configuration_required'
    assert not events(db)


def test_print_link_requires_queued_matching_identity(db, monkeypatch):
    from app.services.cloudflare_portal_sync import printable_portal_url
    monkeypatch.setenv('CLOUDFLARE_PORTAL_URL', 'https://portal.example')
    sale = db.get(Sale, 1)
    assert printable_portal_url(db, sale) is None
    scan(db)
    assert printable_portal_url(db, sale).startswith('https://portal.example/r/')
    assert printable_portal_url(db, db.get(Sale, 2)) is None
    db.get(Customer, 1).phone = '0777654321'
    db.commit()
    assert printable_portal_url(db, sale) is None
    scan(db)
    assert printable_portal_url(db, sale) is None


def test_print_link_rejects_changed_customer_same_phone(db, monkeypatch):
    from app.services.cloudflare_portal_sync import printable_portal_url
    monkeypatch.setenv('CLOUDFLARE_PORTAL_URL', 'https://portal.example')
    scan(db)
    db.add(Customer(id=3, name='Replacement', phone='0771234567', organization_id=1))
    sale = db.get(Sale, 1)
    sale.customer_id = 3
    db.commit()
    assert printable_portal_url(db, sale) is None


def test_print_qr_is_local_and_missing_links_are_omitted():
    from app.services.print_rendering_service import _portal_qr_html, render_invoice_html_from_store
    assert _portal_qr_html({}) == ''
    html = render_invoice_html_from_store({'invoice_number': 'TEST', 'customer_portal_url': 'https://portal.example/r/' + 'a'*43}, {})
    assert 'data:image/svg+xml;base64,' in html
    assert 'api.qrserver.com' not in html
    assert 'sec_' not in html
    assert 'data:image/svg+xml;base64,' not in render_invoice_html_from_store({'invoice_number': 'TEST'}, {})

def worker_bill_headers(invoice_ref="OLD-1", phone="+94771234567"):
    import hmac

    def reference(value):
        return hmac.digest(b"s" * 32, f"shop:{value}".encode(), "sha256").hex()

    return {
        "authorization": "Bearer " + "t" * 32,
        "x_portal_store_ref": "shop",
        "x_portal_invoice_ref": invoice_ref,
        "x_portal_customer_ref": reference(phone),
        "x_portal_receipt_id": reference(invoice_ref),
    }


@pytest.fixture
def private_bill(db, monkeypatch):
    from app.routers.private_portal_router import portal_bill, portal_identity

    monkeypatch.setenv("CLOUDFLARE_PORTAL_READS_ENABLED", "true")
    monkeypatch.setenv("POS_PORTAL_API_TOKEN", "t" * 32)
    monkeypatch.setenv("CLOUDFLARE_PORTAL_WORKER_RECEIPT_SECRET", "s" * 32)
    scan(db)

    def get_bill(invoice_ref="OLD-1", **override):
        identity = portal_identity(db, **(worker_bill_headers(invoice_ref) | override))
        return portal_bill(invoice_ref, db, identity)

    return get_bill


def test_worker_bill_detail_and_json_download(private_bill):
    from fastapi import Response
    from app.routers.private_portal_router import bill_detail, bill_download, router

    bill = private_bill()
    response = Response()
    assert bill_detail(response, bill)["invoiceRef"] == "OLD-1"
    assert response.headers["cache-control"] == "no-store"
    download = bill_download(bill)
    assert download.headers["content-disposition"] == 'attachment; filename="invoice-1.json"'
    body = json.loads(download.body)
    assert body["items"][0]["name"] == "Item"
    assert "customerPhone" not in body
    assert {r.path for r in router.routes} >= {
        "/portal/bills/{invoice_ref}", "/portal/bills/{invoice_ref}/download"
    }


@pytest.mark.parametrize("override,status", [
    ({"authorization": "Bearer invalid"}, 401),
    ({"x_portal_store_ref": "other"}, 404),
    ({"x_portal_invoice_ref": "OTHER-1"}, 404),
    ({"x_portal_customer_ref": "0" * 64}, 404),
    ({"x_portal_receipt_id": "0" * 64}, 404),
])
def test_worker_bill_rejects_invalid_identity(private_bill, override, status):
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as blocked:
        private_bill(**override)
    assert blocked.value.status_code == status


def test_worker_bill_rejects_cross_branch_and_revoked_bill(db, private_bill):
    from fastapi import HTTPException

    wrong_branch = Sale(
        id=3, invoice_no="BRANCH-2", customer_id=1, organization_id=1, branch_id=2,
        subtotal=100, total=100, created_at=datetime(2020, 1, 1)
    )
    db.add(wrong_branch)
    db.commit()
    with pytest.raises(HTTPException) as blocked:
        private_bill("BRANCH-2")
    assert blocked.value.status_code == 404
    db.get(Customer, 1).phone = "0777654321"
    db.commit()
    with pytest.raises(HTTPException) as blocked:
        private_bill()
    assert blocked.value.status_code == 404
    scan(db)
    with pytest.raises(HTTPException) as blocked:
        private_bill(x_portal_customer_ref=worker_bill_headers(phone="+94777654321")["x_portal_customer_ref"])
    assert blocked.value.status_code == 404


def test_worker_bill_is_disabled_without_explicit_flag(private_bill, monkeypatch):
    from fastapi import HTTPException

    monkeypatch.delenv("CLOUDFLARE_PORTAL_READS_ENABLED")
    with pytest.raises(HTTPException) as blocked:
        private_bill()
    assert blocked.value.status_code == 503

def test_worker_bill_rejects_replacement_customer_with_same_phone(db, private_bill):
    from fastapi import HTTPException

    db.add(Customer(id=3, name="Replacement", phone="0771234567", organization_id=1))
    db.get(Sale, 1).customer_id = 3
    db.commit()
    with pytest.raises(HTTPException) as blocked:
        private_bill()
    assert blocked.value.status_code == 404

def test_worker_service_reads_scope_repair_and_warranty_records(db, private_bill):
    from fastapi import HTTPException, Response
    from app.models import RepairTicket, WarrantyRecord
    from app.routers.private_portal_router import (
        portal_identity, repair_detail, repair_list, warranty_detail, warranty_list,
    )

    for record_id, customer_id, org, branch, deleted in [
        (1, 1, 1, 1, False), (2, 1, 1, 2, False), (3, 2, 1, 1, False),
        (4, 1, 2, 1, False), (5, 1, 1, 1, True),
    ]:
        fields = dict(id=record_id, customer_id=customer_id, organization_id=org,
                      branch_id=branch, is_deleted=deleted)
        db.add(RepairTicket(ticket_no=f"JOB-{record_id}", device_model="Test device", **fields))
        db.add(WarrantyRecord(
            warranty_code=f"WR-{record_id}", product_or_service_name="Test device",
            warranty_type="product", start_date=datetime(2026, 1, 1),
            end_date=datetime(2027, 1, 1), **fields,
        ))
    db.commit()

    identity = portal_identity(db, **worker_bill_headers())
    response = Response()
    assert [row["id"] for row in repair_list(response, db, identity)["repairs"]] == [1]
    assert [row["id"] for row in warranty_list(response, db, identity)["warranties"]] == [1]
    assert repair_detail("JOB-1", response, db, identity)["id"] == 1
    assert warranty_detail("1", response, db, identity)["code"] == "WR-1"
    assert response.headers["cache-control"] == "no-store"

    for record_id in (2, 3, 4, 5):
        for detail in (repair_detail, warranty_detail):
            with pytest.raises(HTTPException) as blocked:
                detail(str(record_id), response, db, identity)
            assert blocked.value.status_code == 404

def test_portal_submissions_create_native_records_once_and_enforce_ownership(db, private_bill, monkeypatch):
    from fastapi import HTTPException, Response
    from app.models import RepairTicket, WarrantyClaim, WarrantyRecord
    from app.routers.private_portal_router import (
        ServiceSubmission, WarrantySubmission, portal_identity, request_list,
        require_portal_submissions, submit_repair, submit_warranty_claim,
    )

    for record_id, branch in [(1, 1), (2, 2)]:
        db.add(WarrantyRecord(id=record_id, warranty_code=f"W-{record_id}",
            organization_id=1, branch_id=branch, customer_id=1,
            product_or_service_name="Test device", warranty_type="product",
            start_date=datetime(2026, 1, 1), end_date=datetime(2027, 1, 1)))
    db.commit()
    identity = portal_identity(db, **worker_bill_headers())
    response = Response()
    with pytest.raises(HTTPException) as disabled:
        require_portal_submissions()
    assert disabled.value.status_code == 503
    monkeypatch.setenv("CLOUDFLARE_PORTAL_SUBMISSIONS_ENABLED", "true")
    require_portal_submissions()

    repair = ServiceSubmission(message="Device screen flickering")
    claim = WarrantySubmission(message="Battery stops charging", warranty_id=1)
    assert submit_repair(repair, response, db, identity) == submit_repair(repair, response, db, identity)
    assert submit_warranty_claim(claim, response, db, identity) == submit_warranty_claim(claim, response, db, identity)
    assert db.query(RepairTicket).count() == db.query(WarrantyClaim).count() == 1
    assert db.query(WarrantyClaim).one().warranty_id == 1
    assert {row["kind"] for row in request_list(response, db, identity)["requests"]} == {"repair", "warranty_claim"}
    with pytest.raises(HTTPException) as denied:
        submit_warranty_claim(claim.model_copy(update={"warranty_id": 2}), response, db, identity)
    assert denied.value.status_code == 404

def test_portal_appointment_feedback_lifecycle(db, private_bill):
    from datetime import timedelta, timezone
    from types import SimpleNamespace
    from fastapi import HTTPException, Response
    from app.routers.private_portal_router import (
        AppointmentSubmission, ServiceSubmission, StaffServiceDecision, appointment_list,
        cancel_appointment, portal_identity, request_list, staff_request_list,
        staff_review_request, submit_appointment, submit_feedback, update_appointment,
    )

    identity = portal_identity(db, **worker_bill_headers())
    response = Response()
    future = datetime.now(timezone.utc) + timedelta(days=2)
    payload = AppointmentSubmission(message="Inspect my device", requested_at=future)
    created = submit_appointment(payload, response, db, identity)
    assert submit_appointment(payload, response, db, identity) == created
    assert submit_feedback(ServiceSubmission(message="Helpful service"), response, db, identity)["kind"] == "feedback"
    record_id = int(created["id"])
    assert update_appointment(payload.model_copy(update={"requested_at": future + timedelta(days=1)}),
                              response, record_id, db, identity)["status"] == "pending"
    other = SimpleNamespace(organization_id=1, branch_id=2)
    staff = SimpleNamespace(organization_id=1, branch_id=1)
    assert staff_request_list(response, db, other)["requests"] == []
    assert len(staff_request_list(response, db, staff)["requests"]) == 2
    with pytest.raises(HTTPException) as cross_branch:
        staff_review_request(StaffServiceDecision(status="confirmed"), response, record_id, db, other)
    assert cross_branch.value.status_code == 404
    assert staff_review_request(StaffServiceDecision(status="confirmed"), response, record_id, db, staff)["status"] == "confirmed"
    assert update_appointment(payload, response, record_id, db, identity)["status"] == "pending"
    assert cancel_appointment(response, record_id, db, identity)["status"] == "cancelled"
    with pytest.raises(HTTPException) as cancelled:
        update_appointment(payload, response, record_id, db, identity)
    assert cancelled.value.status_code == 409
    second = submit_appointment(payload.model_copy(update={"message": "Second device inspection"}), response, db, identity)
    assert cancel_appointment(response, int(second["id"]), db, identity)["status"] == "cancelled"
    assert len(appointment_list(response, db, identity)["appointments"]) == 2
    assert len(request_list(response, db, identity)["requests"]) == 3

def test_portal_resend_claims_once_and_reports_sent(db, private_bill, monkeypatch):
    from contextlib import nullcontext
    from unittest.mock import AsyncMock
    from fastapi import BackgroundTasks, HTTPException, Response
    from app.routers import private_portal_router as portal

    monkeypatch.setenv("CLOUDFLARE_PORTAL_URL", "https://portal.example")
    identity = portal.portal_identity(db, **worker_bill_headers())
    tasks = BackgroundTasks()
    with pytest.raises(HTTPException) as denied:
        portal.resend_receipt("OTHER-1", Response(), tasks, db, identity)
    assert denied.value.status_code == 404
    first = portal.resend_receipt("OLD-1", Response(), tasks, db, identity)
    assert first["status"] == "queued"
    assert portal.resend_receipt("OLD-1", Response(), tasks, db, identity) == first

    monkeypatch.setattr(portal, "SessionLocal", lambda: nullcontext(db))
    send = AsyncMock(return_value={"success": True, "messageId": "synthetic-id"})
    monkeypatch.setattr(portal.whatsapp_provider, "send_text", send)
    for task in tasks.tasks:
        asyncio.run(task.func(*task.args, **task.kwargs))
    send.assert_awaited_once()
    assert send.call_args.args[0] == "+94771234567"
    assert portal.resend_receipt("OLD-1", Response(), BackgroundTasks(), db, identity)["status"] == "sent"


def test_staff_secure_receipt_retry_only_dispatches_once(db, monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from fastapi import BackgroundTasks, HTTPException, Response
    from app.routers import private_portal_router as portal

    user = SimpleNamespace(organization_id=1, branch_id=1)
    monkeypatch.setattr(portal, "SessionLocal", lambda: Session(db.get_bind()))
    monkeypatch.setattr(portal, "printable_portal_url", lambda db, sale: "https://example.invalid/receipt")
    sender = AsyncMock(side_effect=[
        {"success": False, "status": "OFFLINE"},
        {"success": True, "messageId": "synthetic-delivery"},
    ])
    monkeypatch.setattr(portal.whatsapp_provider, "send_text", sender)

    original = BackgroundTasks()
    first = portal.staff_send_receipt(1, original, db, user)
    assert portal.staff_send_receipt(1, original, db, user)["id"] == first["id"]
    asyncio.run(original())
    assert sender.await_count == 1
    assert portal.staff_receipt_history(1, Response(), db, user)[0]["can_retry"]

    retry = BackgroundTasks()
    portal.staff_retry_receipt(1, first["id"], retry, db, user)
    with pytest.raises(HTTPException) as duplicate:
        portal.staff_retry_receipt(1, first["id"], retry, db, user)
    assert duplicate.value.status_code == 409
    asyncio.run(retry())
    db.expire_all()
    assert sender.await_count == 2
    assert portal.staff_receipt_history(1, Response(), db, user)[0]["status"] == "SENT"

    with pytest.raises(HTTPException) as other_branch:
        portal.staff_receipt_history(1, Response(), db, SimpleNamespace(organization_id=1, branch_id=2))
    assert other_branch.value.status_code == 404


def test_staff_appointment_links_only_same_branch_and_customer(db):
    from types import SimpleNamespace
    from fastapi import HTTPException, Response
    from app.models import PortalServiceRequest, RepairTicket
    from app.routers import private_portal_router as portal

    db.add(PortalServiceRequest(id=1, organization_id=1, branch_id=1, customer_id=1,
                                request_key="fixture", kind="appointment", message="Repair visit", status="confirmed"))
    db.add_all([
        RepairTicket(id=1, organization_id=1, branch_id=1, customer_id=1, ticket_no="R-1", status="in_progress"),
        RepairTicket(id=2, organization_id=1, branch_id=2, customer_id=1, ticket_no="R-2"),
        RepairTicket(id=3, organization_id=1, branch_id=1, customer_id=2, ticket_no="R-3"),
    ])
    db.commit()
    user = SimpleNamespace(organization_id=1, branch_id=1)
    assert [row["id"] for row in portal.staff_request_repairs(1, db, user)] == [1]
    for invalid in (2, 3):
        with pytest.raises(HTTPException) as mismatch:
            portal.staff_link_repair(1, portal.StaffRepairLink(repair_ticket_id=invalid), db, user)
        assert mismatch.value.status_code == 404
    portal.staff_link_repair(1, portal.StaffRepairLink(repair_ticket_id=1), db, user)
    repair = portal.staff_request_list(Response(), db, user)["requests"][0]["repair"]
    assert (repair["ticketNumber"], repair["status"]) == ("R-1", "in_progress")
