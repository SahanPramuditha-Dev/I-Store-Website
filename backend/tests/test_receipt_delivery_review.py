import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import BackgroundTasks, HTTPException, Response
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.models import AuditLog, Sale, WhatsAppMessageLog
from app.routers.private_portal_router import (
    RECEIPT_ATTEMPT_STEP,
    RECEIPT_UNCONFIRMED,
    ReceiptDeliveryReview,
    receipt_resend_id,
    staff_receipt_history,
    staff_retry_receipt,
    staff_review_receipt,
)


@pytest.mark.parametrize("outcome", ["sent", "not_sent"])
@pytest.mark.parametrize("status", ["FAILED", "PROCESSING", "LEGACY_PROCESSING"])
def test_uncertain_receipt_requires_branch_scoped_review_before_retry(outcome, status):
    engine = create_engine("sqlite://")
    for table in (Sale, WhatsAppMessageLog, AuditLog):
        table.__table__.create(engine)
    with Session(engine) as db:
        sale = Sale(id=1, customer_id=2, organization_id=3, branch_id=4, invoice_no="INV-1")
        now = datetime.now(timezone.utc)
        created_at = now - timedelta(days=1)
        log_id = receipt_resend_id(1, 2, created_at)
        entry = WhatsAppMessageLog(
            id=log_id, customer_id=2, phone_number="94771234567", invoice_no="INV-1",
            event_type="portal_receipt_resend", message_body="Secure receipt",
            status="FAILED" if status == "FAILED" else "PROCESSING",
            error_detail=RECEIPT_UNCONFIRMED if status == "FAILED" else None,
            created_at=created_at.replace(tzinfo=None),
        )
        db.add_all([sale, entry])
        db.commit()
        staff = SimpleNamespace(id=5, organization_id=3, branch_id=4)
        outsider = SimpleNamespace(id=6, organization_id=3, branch_id=7)
        review = ReceiptDeliveryReview(outcome=outcome, note="Checked sender history")
        tasks = BackgroundTasks()

        if status == "PROCESSING":
            entry.pipeline_trace = json.dumps([{"step": RECEIPT_ATTEMPT_STEP, "time": now.isoformat()}])
            db.commit()
            assert not staff_receipt_history(1, Response(), db, staff)[0]["can_review"]
            with pytest.raises(HTTPException) as exc:
                staff_review_receipt(1, log_id, review, db, staff)
            assert exc.value.status_code == 409
            entry.pipeline_trace = json.dumps([{"step": RECEIPT_ATTEMPT_STEP, "time": created_at.isoformat()}])
            db.commit()

        assert staff_receipt_history(1, Response(), db, staff)[0]["can_review"]
        with pytest.raises(HTTPException) as exc:
            staff_retry_receipt(1, log_id, tasks, db, staff)
        assert exc.value.status_code == 409
        with pytest.raises(HTTPException) as exc:
            staff_review_receipt(1, log_id, review, db, outsider)
        assert exc.value.status_code == 404

        staff_review_receipt(1, log_id, review, db, staff)
        audit = db.query(AuditLog).one()
        assert (audit.branch_id, audit.user_id) == (4, 5)
        assert json.loads(audit.new_value)["outcome"] == outcome
        with pytest.raises(HTTPException) as exc:
            staff_review_receipt(1, log_id, review, db, staff)
        assert exc.value.status_code == 409

        if outcome == "not_sent":
            assert staff_retry_receipt(1, log_id, tasks, db, staff) == {"status": "queued"}
            assert len(tasks.tasks) == 1
        else:
            assert entry.status == "SENT"
            assert not tasks.tasks
        with pytest.raises(HTTPException) as exc:
            staff_retry_receipt(1, log_id, tasks, db, staff)
        assert exc.value.status_code == 409
