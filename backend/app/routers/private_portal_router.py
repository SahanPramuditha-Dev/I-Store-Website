"""Read-only ERP endpoints for the authenticated Cloudflare Worker."""
import asyncio
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
import re

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Path, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, StringConstraints
from typing import Annotated, Literal
from sqlalchemy import or_
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError

from app.auth import require_permission
from app.database import SessionLocal, get_db
from app.models import AppSetting, AuditLog, Customer, PortalServiceRequest, RepairTicket, Sale, WarrantyClaim, WarrantyRecord, WhatsAppMessageLog
from app.services.cloudflare_portal_sync import normalize_phone, printable_portal_url
from app.services.portal_reconciliation import build_bill_snapshot

from app.utils.whatsapp_helper import PipelineTracer, whatsapp_provider

router = APIRouter(prefix="/portal", tags=["private customer portal"])

RECEIPT_UNCONFIRMED = "WhatsApp delivery could not be confirmed"
RECEIPT_UNREACHABLE = "WhatsApp service was unreachable"
RECEIPT_CONFIRMED_NOT_SENT = "Staff confirmed the receipt was not sent"
RECEIPT_ATTEMPT_STEP = "SECURE_RECEIPT_DISPATCH_STARTED"
RECEIPT_REVIEW_DELAY = timedelta(minutes=5)
RECEIPT_SEND_TIMEOUT = 30


class ReceiptDeliveryReview(BaseModel):
    outcome: Literal["sent", "not_sent"]
    note: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]


def portal_identity(
    db: Session = Depends(get_db),
    authorization: str = Header(default=""),
    x_portal_store_ref: str = Header(default=""),
    x_portal_invoice_ref: str = Header(default=""),
    x_portal_customer_ref: str = Header(default=""),
    x_portal_receipt_id: str = Header(default=""),
):
    token = os.getenv("POS_PORTAL_API_TOKEN", "")
    secret = os.getenv("CLOUDFLARE_PORTAL_WORKER_RECEIPT_SECRET", "")
    store = os.getenv("CLOUDFLARE_PORTAL_STORE_REF", "")
    org = os.getenv("CLOUDFLARE_PORTAL_ORGANIZATION_ID", "")
    branch = os.getenv("CLOUDFLARE_PORTAL_BRANCH_ID", "")
    if (
        os.getenv("CLOUDFLARE_PORTAL_READS_ENABLED", "").lower() != "true"
        or len(token) < 32
        or len(secret) < 32
        or len(os.getenv("CLOUDFLARE_RECEIPT_LINK_KEY", "")) < 32
        or not store
        or not re.fullmatch(r"[1-9][0-9]{0,17}", org)
        or not re.fullmatch(r"[1-9][0-9]{0,17}", branch)
    ):
        raise HTTPException(503, "Portal bill service unavailable")
    if not hmac.compare_digest(authorization.encode(), f"Bearer {token}".encode()):
        raise HTTPException(401, "Portal authentication required")

    invoice_ref = x_portal_invoice_ref
    not_found = HTTPException(404, "Portal record not found")
    if (
        not invoice_ref
        or len(invoice_ref) > 100
        or x_portal_store_ref != store
        or not re.fullmatch(r"[0-9a-f]{64}", x_portal_receipt_id)
        or not re.fullmatch(r"[0-9a-f]{64}", x_portal_customer_ref)
    ):
        raise not_found

    def matches_ref(provided: str, value: str) -> bool:
        expected = hmac.new(secret.encode(), f"{store}:{value}".encode(), hashlib.sha256)
        return hmac.compare_digest(provided, expected.hexdigest())

    if not matches_ref(x_portal_receipt_id, invoice_ref):
        raise not_found

    reference_match = Sale.invoice_no == invoice_ref
    match = re.fullmatch(r"INV-([0-9]{5,18})", invoice_ref)
    if match and invoice_ref == f"INV-{int(match[1]):05d}":
        reference_match = or_(reference_match, (Sale.id == int(match[1])) & or_(
            Sale.invoice_no.is_(None), Sale.invoice_no == ""
        ))

    matches = (
        db.query(Sale, Customer)
        .join(Customer, (Customer.id == Sale.customer_id) & (Customer.organization_id == Sale.organization_id))
        .filter(
            reference_match,
            Sale.organization_id == int(org),
            Sale.branch_id == int(branch),
            Sale.is_deleted.is_(False),
            Sale.is_return.is_(False),
            Sale.invoice_status != "draft",
            Customer.is_deleted.is_(False),
        )
        .limit(2)
        .all()
    )
    if len(matches) != 1:
        raise not_found
    sale, customer = matches[0]
    try:
        phone = normalize_phone(customer.whatsapp_number or customer.phone)
    except ValueError:
        raise not_found from None
    if not matches_ref(x_portal_customer_ref, phone):
        raise not_found

    checkpoint = db.query(AppSetting).filter_by(key=f"portal_bill:{store}:{org}:{sale.id}").first()
    if checkpoint is None:
        raise not_found
    try:
        state = json.loads(checkpoint.value)
    except (TypeError, ValueError):
        raise not_found from None
    identity = hashlib.sha256(f"{customer.id}:{phone}".encode()).hexdigest()
    if (
        not isinstance(state, dict)
        or state.get("revoked") is not False
        or state.get("identity") != identity
        or state.get("invoice_ref") != invoice_ref
    ):
        raise not_found

    return sale, customer, store


def portal_bill(invoice_ref: str, db: Session = Depends(get_db), identity=Depends(portal_identity)):
    sale, customer, store = identity
    if invoice_ref != (sale.invoice_no or f"INV-{sale.id:05d}"):
        raise HTTPException(404, "Bill not found")
    return sale.id, build_bill_snapshot(db, sale, customer, store)["bill"]


@router.get("/bills/{invoice_ref}")
def bill_detail(response: Response, bill=Depends(portal_bill)):
    response.headers["Cache-Control"] = "no-store"
    return bill[1]


@router.get("/bills/{invoice_ref}/download")
def bill_download(bill=Depends(portal_bill)):
    sale_id, data = bill
    return JSONResponse(
        data,
        headers={
            "Cache-Control": "no-store",
            "Content-Disposition": f'attachment; filename="invoice-{sale_id}.json"',
        },
    )

def customer_records(db, model, identity):
    sale, customer, _ = identity
    return db.query(model).filter(
        model.organization_id == sale.organization_id,
        model.branch_id == sale.branch_id,
        model.customer_id == customer.id,
        model.is_deleted.is_(False),
    )


def repair_data(repair):
    return {
        "id": repair.id,
        "ticketNumber": repair.ticket_no,
        "deviceModel": repair.device_model or "",
        "status": repair.status or "pending",
        "issue": repair.issue or "",
    }


def warranty_data(warranty):
    return {
        "id": warranty.id,
        "code": warranty.warranty_code,
        "product": warranty.product_or_service_name,
        "status": warranty.status or "active",
        "endDate": warranty.end_date.isoformat(),
    }


@router.get("/repairs")
def repair_list(response: Response, db: Session = Depends(get_db), identity=Depends(portal_identity)):
    response.headers["Cache-Control"] = "no-store"
    rows = customer_records(db, RepairTicket, identity).order_by(RepairTicket.id.desc()).limit(100)
    return {"repairs": [repair_data(row) for row in rows]}


@router.get("/repairs/{record_ref}")
def repair_detail(record_ref: str, response: Response, db: Session = Depends(get_db), identity=Depends(portal_identity)):
    response.headers["Cache-Control"] = "no-store"
    query = customer_records(db, RepairTicket, identity)
    row = record_by_reference(query, RepairTicket, RepairTicket.ticket_no, record_ref)
    return repair_data(row)


@router.get("/warranties")
def warranty_list(response: Response, db: Session = Depends(get_db), identity=Depends(portal_identity)):
    response.headers["Cache-Control"] = "no-store"
    rows = customer_records(db, WarrantyRecord, identity).order_by(WarrantyRecord.id.desc()).limit(100)
    return {"warranties": [warranty_data(row) for row in rows]}


@router.get("/warranties/{record_ref}")
def warranty_detail(record_ref: str, response: Response, db: Session = Depends(get_db), identity=Depends(portal_identity)):
    response.headers["Cache-Control"] = "no-store"
    query = customer_records(db, WarrantyRecord, identity)
    row = record_by_reference(query, WarrantyRecord, WarrantyRecord.warranty_code, record_ref)
    return warranty_data(row)


def record_by_reference(query, model, code, reference):
    match = code == reference
    if re.fullmatch(r"[1-9][0-9]{0,9}", reference) and int(reference) <= 2147483647:
        match = or_(match, model.id == int(reference))
    rows = query.filter(match).limit(2).all()
    if len(rows) != 1:
        raise HTTPException(404, "Portal record not found")
    return rows[0]


class ServiceSubmission(BaseModel):
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=2000)]


class WarrantySubmission(ServiceSubmission):
    warranty_id: int = Field(gt=0, le=2147483647)


def require_portal_submissions():
    if os.getenv("CLOUDFLARE_PORTAL_SUBMISSIONS_ENABLED", "").lower() != "true":
        raise HTTPException(503, "Portal submissions are unavailable")


def request_data(row, kind):
    if isinstance(row, PortalServiceRequest):
        return {"id": str(row.id), "kind": kind, "message": row.message, "status": row.status,
                "requestedAt": row.requested_at.replace(tzinfo=timezone.utc).isoformat() if row.requested_at else None}
    if kind == "repair":
        identifier, message, status = row.ticket_no, row.issue, row.status
    else:
        identifier, message, status = row.claim_code, row.customer_complaint, row.decision_status
    return {"id": identifier, "kind": kind, "message": message, "status": status}


def save_portal_request(db, model, code_field, prefix, identity, payload, fields):
    sale, customer, _ = identity
    request_key = json.dumps([sale.id, sale.branch_id, customer.id, payload.model_dump()], sort_keys=True)
    code = prefix + hashlib.sha256(request_key.encode()).hexdigest()[:32]
    existing = customer_records(db, model, identity).filter(code_field == code)
    row = existing.one_or_none()
    if row is None:
        row = model(
            organization_id=sale.organization_id, branch_id=sale.branch_id,
            customer_id=customer.id, **{code_field.key: code}, **fields,
        )
        db.add(row)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            row = existing.one_or_none()
            if row is None:
                raise HTTPException(409, "Request could not be saved") from None
    return row


@router.get("/requests")
def request_list(response: Response, db: Session = Depends(get_db), identity=Depends(portal_identity)):
    response.headers["Cache-Control"] = "no-store"
    repairs = customer_records(db, RepairTicket, identity).filter(
        RepairTicket.ticket_no.startswith("PORTAL-R-")
    ).order_by(RepairTicket.id.desc()).limit(100)
    claims = customer_records(db, WarrantyClaim, identity).filter(
        WarrantyClaim.claim_code.startswith("PORTAL-W-")
    ).order_by(WarrantyClaim.id.desc()).limit(100)
    rows = [(row, "repair") for row in repairs] + [(row, "warranty_claim") for row in claims]
    rows.extend((row, row.kind) for row in service_requests(db, identity).order_by(PortalServiceRequest.id.desc()).limit(100))
    rows.sort(key=lambda item: item[0].created_at.isoformat() if item[0].created_at else "", reverse=True)
    return {"requests": [request_data(row, kind) for row, kind in rows[:100]]}


@router.post("/repairs", dependencies=[Depends(require_portal_submissions)])
def submit_repair(payload: ServiceSubmission, response: Response, db: Session = Depends(get_db), identity=Depends(portal_identity)):
    response.headers["Cache-Control"] = "no-store"
    row = save_portal_request(db, RepairTicket, RepairTicket.ticket_no, "PORTAL-R-", identity, payload, {
        "device_model": "Pending intake", "issue": payload.message, "status": "pending",
        "notes": "Customer Portal enquiry. Confirm device intake with the customer.",
    })
    return request_data(row, "repair")


@router.post("/warranty-claims", dependencies=[Depends(require_portal_submissions)])
def submit_warranty_claim(payload: WarrantySubmission, response: Response, db: Session = Depends(get_db), identity=Depends(portal_identity)):
    response.headers["Cache-Control"] = "no-store"
    warranty = customer_records(db, WarrantyRecord, identity).filter(
        WarrantyRecord.id == payload.warranty_id
    ).one_or_none()
    if warranty is None:
        raise HTTPException(404, "Portal record not found")
    row = save_portal_request(db, WarrantyClaim, WarrantyClaim.claim_code, "PORTAL-W-", identity, payload, {
        "warranty_id": warranty.id, "issue_description": payload.message,
        "customer_complaint": payload.message, "decision_status": "pending_inspection",
    })
    return request_data(row, "warranty_claim")


class AppointmentSubmission(ServiceSubmission):
    requested_at: datetime


def service_requests(db, identity):
    sale, customer, _ = identity
    return db.query(PortalServiceRequest).filter_by(
        organization_id=sale.organization_id, branch_id=sale.branch_id, customer_id=customer.id
    )


def appointment_time(value):
    if value.tzinfo is None or value <= datetime.now(timezone.utc):
        raise HTTPException(422, "A future appointment time with a timezone is required")
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def persist_service_request(db, identity, kind, message, when=None):
    sale, customer, _ = identity
    fields = [sale.branch_id, customer.id, kind, message, when.isoformat() if when else None]
    key = hashlib.sha256(json.dumps(fields).encode()).hexdigest()
    query = service_requests(db, identity).filter_by(request_key=key)
    row = query.one_or_none()
    if row is not None:
        return row
    row = PortalServiceRequest(
        organization_id=sale.organization_id, branch_id=sale.branch_id, customer_id=customer.id,
        request_key=key, kind=kind, message=message, requested_at=when,
    )
    db.add(row)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        row = query.one_or_none()
        if row is None:
            raise
    return row


@router.get("/appointments")
def appointment_list(response: Response, db: Session = Depends(get_db), identity=Depends(portal_identity)):
    response.headers["Cache-Control"] = "no-store"
    rows = service_requests(db, identity).filter_by(kind="appointment").order_by(PortalServiceRequest.id.desc()).limit(100)
    return {"appointments": [request_data(row, "appointment") for row in rows]}


@router.post("/appointments", dependencies=[Depends(require_portal_submissions)])
def submit_appointment(payload: AppointmentSubmission, response: Response, db: Session = Depends(get_db), identity=Depends(portal_identity)):
    response.headers["Cache-Control"] = "no-store"
    row = persist_service_request(db, identity, "appointment", payload.message, appointment_time(payload.requested_at))
    return request_data(row, "appointment")


@router.post("/feedback", dependencies=[Depends(require_portal_submissions)])
def submit_feedback(payload: ServiceSubmission, response: Response, db: Session = Depends(get_db), identity=Depends(portal_identity)):
    response.headers["Cache-Control"] = "no-store"
    return request_data(persist_service_request(db, identity, "feedback", payload.message), "feedback")


def change_customer_appointment(db, identity, record_ref, changes):
    query = service_requests(db, identity).filter_by(id=record_ref, kind="appointment")
    if query.filter(PortalServiceRequest.status.in_(("pending", "confirmed"))).update(changes) != 1:
        db.rollback()
        if query.first() is None:
            raise HTTPException(404, "Portal record not found")
        raise HTTPException(409, "Appointment can no longer be changed")
    db.commit()
    return request_data(query.one(), "appointment")


@router.patch("/appointments/{record_ref}", dependencies=[Depends(require_portal_submissions)])
def update_appointment(payload: AppointmentSubmission, response: Response, record_ref: Annotated[int, Path(gt=0, le=2147483647)], db: Session = Depends(get_db), identity=Depends(portal_identity)):
    response.headers["Cache-Control"] = "no-store"
    return change_customer_appointment(db, identity, record_ref, {
        "message": payload.message, "requested_at": appointment_time(payload.requested_at), "status": "pending"
    })


@router.delete("/appointments/{record_ref}", dependencies=[Depends(require_portal_submissions)])
def cancel_appointment(response: Response, record_ref: Annotated[int, Path(gt=0, le=2147483647)], db: Session = Depends(get_db), identity=Depends(portal_identity)):
    response.headers["Cache-Control"] = "no-store"
    return change_customer_appointment(db, identity, record_ref, {"status": "cancelled"})

class StaffServiceDecision(BaseModel):
    status: Literal["confirmed", "declined", "reviewed"]


def staff_service_requests(db, user):
    if user.organization_id is None or user.branch_id is None:
        raise HTTPException(403, "Select a staff branch")
    return db.query(PortalServiceRequest).filter_by(
        organization_id=user.organization_id, branch_id=user.branch_id
    )


@router.get("/staff/requests")
def staff_request_list(response: Response, db: Session = Depends(get_db), user=Depends(require_permission("repairs.view"))):
    response.headers["Cache-Control"] = "no-store"
    rows = staff_service_requests(db, user).order_by(PortalServiceRequest.id.desc()).limit(100)
    ticket_ids = {row.repair_ticket_id for row in rows if row.repair_ticket_id}
    tickets = {ticket.id: ticket for ticket in db.query(RepairTicket).filter(
        RepairTicket.id.in_(ticket_ids),
        RepairTicket.organization_id == user.organization_id,
        RepairTicket.branch_id == user.branch_id,
    )}
    requests = []
    for row in rows:
        ticket = tickets.get(row.repair_ticket_id)
        repair = repair_data(ticket) if ticket and ticket.customer_id == row.customer_id else None
        requests.append(request_data(row, row.kind) | {"customerId": row.customer_id, "repair": repair})
    return {"requests": requests}


class StaffRepairLink(BaseModel):
    repair_ticket_id: int = Field(gt=0)


def appointment_tickets(db, user, record_ref):
    row = staff_service_requests(db, user).filter_by(id=record_ref, kind="appointment").one_or_none()
    if row is None:
        raise HTTPException(404, "Appointment not found")
    tickets = db.query(RepairTicket).filter_by(
        organization_id=row.organization_id, branch_id=row.branch_id, customer_id=row.customer_id,
    )
    return row, tickets


@router.get("/staff/requests/{record_ref}/repairs")
def staff_request_repairs(record_ref: int, db: Session = Depends(get_db), user=Depends(require_permission("repairs.edit"))):
    _, tickets = appointment_tickets(db, user, record_ref)
    return [repair_data(ticket) for ticket in tickets.order_by(RepairTicket.id.desc()).limit(100)]


@router.put("/staff/requests/{record_ref}/repair")
def staff_link_repair(record_ref: int, payload: StaffRepairLink, db: Session = Depends(get_db),
                      user=Depends(require_permission("repairs.edit"))):
    row, tickets = appointment_tickets(db, user, record_ref)
    ticket = tickets.filter_by(id=payload.repair_ticket_id).one_or_none()
    if ticket is None:
        raise HTTPException(404, "Repair ticket not found for this customer")
    linked = staff_service_requests(db, user).filter_by(id=row.id, status="confirmed", repair_ticket_id=None).update(
        {"repair_ticket_id": ticket.id}, synchronize_session=False,
    )
    if linked != 1:
        raise HTTPException(409, "Confirm an unlinked appointment before linking a repair")
    db.commit()
    return repair_data(ticket)


@router.patch("/staff/requests/{record_ref}")
def staff_review_request(payload: StaffServiceDecision, response: Response, record_ref: Annotated[int, Path(gt=0, le=2147483647)], db: Session = Depends(get_db), user=Depends(require_permission("repairs.edit"))):
    response.headers["Cache-Control"] = "no-store"
    query = staff_service_requests(db, user).filter_by(id=record_ref)
    row = query.one_or_none()
    if row is None:
        raise HTTPException(404, "Portal record not found")
    outcomes = {"confirmed", "declined"} if row.kind == "appointment" else {"reviewed"}
    if payload.status not in outcomes:
        raise HTTPException(422, "Decision is invalid for this request")
    if query.filter(PortalServiceRequest.status == "pending").update({"status": payload.status}) != 1:
        db.rollback()
        raise HTTPException(409, "Request is no longer pending")
    db.commit()
    return request_data(row, row.kind)


def receipt_resend_id(sale_id, customer_id, created_at=None):
    day = (created_at or datetime.now(timezone.utc)).date().isoformat()
    return "portal-" + hashlib.sha256(f"{sale_id}:{customer_id}:{day}".encode()).hexdigest()[:40]


async def dispatch_receipt_resend(log_id, sale_id, customer_id, organization_id, branch_id):
    with SessionLocal() as db:
        query = db.query(WhatsAppMessageLog).filter_by(id=log_id)
        queued = query.filter_by(status="QUEUED").one_or_none()
        if queued is None:
            return
        previous_trace = queued.pipeline_trace
        clock = asyncio.get_running_loop()
        deadline = clock.time() + RECEIPT_SEND_TIMEOUT
        attempt_trace = PipelineTracer.append_step(previous_trace, RECEIPT_ATTEMPT_STEP)
        if query.filter_by(status="QUEUED", pipeline_trace=previous_trace).update(
            {"status": "PROCESSING", "pipeline_trace": attempt_trace}, synchronize_session=False,
        ) != 1:
            return
        db.commit()
        entry = query.one()
        sale = db.query(Sale).filter_by(
            id=sale_id, customer_id=customer_id, organization_id=organization_id, branch_id=branch_id,
        ).one_or_none()
        customer = db.query(Customer).filter_by(id=customer_id, organization_id=organization_id).one_or_none()
        outcome = {"status": "FAILED", "error_detail": RECEIPT_UNCONFIRMED}
        try:
            phone = normalize_phone(customer.whatsapp_number or customer.phone) if customer else None
            link = printable_portal_url(db, sale) if sale and not sale.is_voided and not sale.is_return else None
            if not link or not customer or customer.is_deleted or customer.whatsapp_opt_in is False or phone != entry.phone_number:
                outcome["error_detail"] = "Receipt or customer eligibility changed before sending"
            else:
                remaining = deadline - clock.time()
                if remaining <= 0:
                    return
                result = await asyncio.wait_for(
                    whatsapp_provider.send_text(phone, f"Your receipt {entry.invoice_no}: {link}"), timeout=remaining,
                )
                if result.get("success"):
                    outcome = {
                        "status": "SENT", "error_detail": None, "message_id": result.get("messageId"),
                        "sent_at": datetime.now(timezone.utc).replace(tzinfo=None),
                    }
                elif result.get("status") == "OFFLINE":
                    outcome["error_detail"] = RECEIPT_UNREACHABLE
        except Exception:
            outcome = {"status": "FAILED", "error_detail": RECEIPT_UNCONFIRMED}
        query.filter_by(status="PROCESSING", pipeline_trace=attempt_trace).update(outcome, synchronize_session=False)
        db.commit()


@router.post("/bills/{invoice_ref}/resend", dependencies=[Depends(require_portal_submissions)])
def resend_receipt(invoice_ref: str, response: Response, background_tasks: BackgroundTasks, db: Session = Depends(get_db), identity=Depends(portal_identity)):
    sale, customer, _ = identity
    response.headers["Cache-Control"] = "no-store"
    if invoice_ref != (sale.invoice_no or f"INV-{sale.id:05d}"):
        raise HTTPException(404, "Bill not found")
    return enqueue_secure_receipt(sale, customer, invoice_ref, background_tasks, db)


def enqueue_secure_receipt(sale, customer, invoice_ref, background_tasks, db):
    if (not customer or customer.is_deleted or customer.whatsapp_opt_in is False
            or sale.is_voided or sale.is_return or sale.invoice_status in ("draft", "voided")
            or not printable_portal_url(db, sale)):
        raise HTTPException(409, "Receipt is unavailable for WhatsApp resend")

    log_id = receipt_resend_id(sale.id, customer.id)
    entry = db.get(WhatsAppMessageLog, log_id)
    if entry is None:
        unresolved = secure_receipt_logs(db, sale).filter(or_(
            WhatsAppMessageLog.status.in_(("QUEUED", "PROCESSING")),
            WhatsAppMessageLog.error_detail == RECEIPT_UNCONFIRMED,
        ))
        if any(row.id == receipt_resend_id(sale.id, customer.id, row.created_at) for row in unresolved):
            raise HTTPException(409, "A prior receipt delivery is still pending or needs staff review")
        entry = WhatsAppMessageLog(
            id=log_id, customer_id=customer.id, phone_number=normalize_phone(customer.whatsapp_number or customer.phone),
            event_type="portal_receipt_resend", category="sales", template_name="Portal receipt resend",
            message_body="Customer requested a secure receipt link.", status="QUEUED",
            trigger_type="manual", invoice_no=invoice_ref, max_retries=0,
        )
        db.add(entry)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            entry = db.get(WhatsAppMessageLog, log_id)
            if entry is None:
                raise
    if entry.status == "QUEUED":
        background_tasks.add_task(dispatch_receipt_resend, log_id, sale.id, customer.id, sale.organization_id, sale.branch_id)
    return {"id": entry.id, "status": entry.status.lower()}


def staff_receipt_sale(db, user, sale_id):
    if user.organization_id is None or user.branch_id is None:
        raise HTTPException(403, "Select a staff branch")
    sale = db.query(Sale).filter_by(id=sale_id, organization_id=user.organization_id, branch_id=user.branch_id).one_or_none()
    if sale is None:
        raise HTTPException(404, "Invoice not found for this branch")
    return sale


def secure_receipt_logs(db, sale):
    return db.query(WhatsAppMessageLog).filter_by(
        customer_id=sale.customer_id, invoice_no=sale.invoice_no or f"INV-{sale.id:05d}",
        event_type="portal_receipt_resend",
    )


def staff_receipt_log_query(db, sale, log_id):
    query = secure_receipt_logs(db, sale).filter_by(id=log_id)
    entry = query.one_or_none()
    if entry is None or log_id != receipt_resend_id(sale.id, sale.customer_id, entry.created_at):
        raise HTTPException(404, "Receipt delivery record not found")
    return query


def receipt_processing_stalled(entry, now):
    if entry.status != "PROCESSING":
        return False
    started_at = entry.created_at
    try:
        trace = json.loads(entry.pipeline_trace or "[]")
        for step in reversed(trace):
            if step.get("step") == RECEIPT_ATTEMPT_STEP:
                started_at = datetime.fromisoformat(step["time"])
                break
    except (TypeError, ValueError, AttributeError, KeyError):
        return False
    if started_at.tzinfo is None:
        started_at = started_at.replace(tzinfo=timezone.utc)
    return now - started_at >= RECEIPT_REVIEW_DELAY


@router.get("/staff/invoices/{sale_id}/receipt-delivery")
def staff_receipt_history(sale_id: int, response: Response, db: Session = Depends(get_db),
                          user=Depends(require_permission("pos.view"))):
    response.headers["Cache-Control"] = "no-store"
    sale = staff_receipt_sale(db, user, sale_id)
    logs = secure_receipt_logs(db, sale).order_by(WhatsAppMessageLog.created_at.desc()).limit(30)
    now = datetime.now(timezone.utc)
    return [{
        "id": entry.id, "status": entry.status, "created_at": entry.created_at,
        "sent_at": entry.sent_at, "reason": entry.error_detail,
        "can_review": (entry.status == "FAILED" and entry.error_detail == RECEIPT_UNCONFIRMED)
                      or receipt_processing_stalled(entry, now),
        "can_retry": entry.status == "FAILED"
                     and entry.error_detail in (RECEIPT_UNREACHABLE, RECEIPT_CONFIRMED_NOT_SENT)
                     and not entry.retry_count,
    } for entry in logs if entry.id == receipt_resend_id(sale.id, sale.customer_id, entry.created_at)]


@router.post("/staff/invoices/{sale_id}/receipt-delivery")
def staff_send_receipt(sale_id: int, background_tasks: BackgroundTasks, db: Session = Depends(get_db),
                       user=Depends(require_permission("notifications.create"))):
    sale = staff_receipt_sale(db, user, sale_id)
    customer = db.query(Customer).filter_by(id=sale.customer_id, organization_id=sale.organization_id).one_or_none()
    return enqueue_secure_receipt(sale, customer, sale.invoice_no or f"INV-{sale.id:05d}", background_tasks, db)


@router.post("/staff/invoices/{sale_id}/receipt-delivery/{log_id}/retry")
def staff_retry_receipt(sale_id: int, log_id: str, background_tasks: BackgroundTasks,
                        db: Session = Depends(get_db), user=Depends(require_permission("notifications.create"))):
    sale = staff_receipt_sale(db, user, sale_id)
    query = staff_receipt_log_query(db, sale, log_id)
    updated = query.filter_by(status="FAILED", retry_count=0).filter(
        WhatsAppMessageLog.error_detail.in_((RECEIPT_UNREACHABLE, RECEIPT_CONFIRMED_NOT_SENT)),
    ).update(
        {"status": "QUEUED", "retry_count": 1, "error_detail": None}, synchronize_session=False,
    )
    if updated != 1:
        raise HTTPException(409, "This delivery cannot be retried safely")
    db.commit()
    background_tasks.add_task(dispatch_receipt_resend, log_id, sale.id, sale.customer_id, sale.organization_id, sale.branch_id)
    return {"status": "queued"}


@router.post("/staff/invoices/{sale_id}/receipt-delivery/{log_id}/review")
def staff_review_receipt(sale_id: int, log_id: str, payload: ReceiptDeliveryReview,
                         db: Session = Depends(get_db), user=Depends(require_permission("notifications.create")),
                         _invoice_access=Depends(require_permission("pos.view"))):
    sale = staff_receipt_sale(db, user, sale_id)
    query = staff_receipt_log_query(db, sale, log_id)
    entry = query.one()
    status = "SENT" if payload.outcome == "sent" else "FAILED"
    reason = None if payload.outcome == "sent" else RECEIPT_CONFIRMED_NOT_SENT
    if entry.status == "FAILED" and entry.error_detail == RECEIPT_UNCONFIRMED:
        review_query = query.filter_by(status="FAILED", error_detail=RECEIPT_UNCONFIRMED)
    elif receipt_processing_stalled(entry, datetime.now(timezone.utc)):
        review_query = query.filter_by(status="PROCESSING", pipeline_trace=entry.pipeline_trace)
    else:
        raise HTTPException(409, "This delivery no longer needs review")
    changed = review_query.update(
        {"status": status, "error_detail": reason}, synchronize_session=False,
    )
    if changed != 1:
        raise HTTPException(409, "This delivery no longer needs review")
    db.add(AuditLog(
        organization_id=sale.organization_id, branch_id=sale.branch_id, user_id=user.id,
        module="notifications", action="receipt_delivery_review", target_type="sale", target_id=sale.id,
        old_value=json.dumps({"delivery_id": log_id, "status": entry.status, "reason": entry.error_detail}),
        new_value=json.dumps({"delivery_id": log_id, "outcome": payload.outcome, "note": payload.note}),
    ))
    db.commit()
    return {"status": status.lower()}
