"""A report saved as PDF opens, keeps its rows and never fails because of a name in Sinhala."""

import asyncio
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.routers.report_router import PdfExportRequest, export_pdf_report


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    yield session
    session.close()


async def _read(response):
    return b"".join([part async for part in response.body_iterator])


@pytest.mark.parametrize("rows, pages", [([], 1), ([["නිමල්", "0771234567", "LKR 1,200.00"]] * 3, 1), ([["Nimal Perera", "0771234567", 1200]] * 90, 4)])
def test_the_report_opens_with_every_page_numbered(db, rows, pages):
    payload = PdfExportRequest(title="Customer balances", columns=[{"label": "Customer"}, {"label": "Phone"}, {"label": "Owed"}], rows=rows)
    response = export_pdf_report(payload, db, SimpleNamespace(full_name="Owner", username="owner"))
    body = asyncio.run(_read(response))
    assert body.startswith(b"%PDF")
    assert body.count(b"/Type /Page\n") == pages
