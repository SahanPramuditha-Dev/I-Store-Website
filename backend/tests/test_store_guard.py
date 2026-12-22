"""Shops that share one database never see, change or number over each other's rows."""

import json
import re
from datetime import datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Boolean, Date, DateTime, Float, Integer, create_engine, func
from sqlalchemy.orm import aliased, joinedload, sessionmaker
from sqlalchemy.pool import StaticPool

from app import models as m
from app.auth import create_access_token
from app.core.store_guard import _guarded, bind_store
from app.database import get_db
from app.main import app

SECRET = "ZZMAINSHOP"


def _fill(model, row_id):
    """A row of the first shop with its mark in every free text column."""
    values = {}
    for column in model.__table__.c:
        kind = column.type
        if column.name == "id":
            values["id"] = row_id
        elif column.name == "organization_id":
            values["organization_id"] = 1
        elif column.foreign_keys:
            target = next(iter(column.foreign_keys)).column.table.name
            values[column.name] = None if target in ("users", "roles", model.__tablename__) and column.nullable else 1
        elif isinstance(kind, Boolean):
            values[column.name] = column.name not in ("is_deleted", "is_archived", "is_voided")
            if column.name in ("is_deleted", "is_archived", "is_voided"):
                values[column.name] = False
        elif isinstance(kind, (DateTime, Date)):
            values[column.name] = None if column.name == "deleted_at" else datetime(2026, 12, 20)
        elif isinstance(kind, (Integer, Float)):
            values[column.name] = 1
        elif column.name.endswith("json") or column.name in ("lines", "metadata", "tags"):
            values[column.name] = None if column.nullable else "[]"
        elif column.name in ("status", "sync_status", "role", "currency", "uuid", "store_id") or column.name.endswith("_type"):
            if not column.nullable and column.default is None:
                values[column.name] = "x"
        else:
            values[column.name] = f"{SECRET} {column.name}"
    return model(**values)


@pytest.fixture
def make():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    m.Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False)
    with Session() as db:
        db.add_all([m.Organization(id=1, slug="one", name="One", timezone="Asia/Colombo"), m.Organization(id=2, slug="two", name="Two", timezone="Asia/Colombo")])
        db.flush()
        db.add_all([m.Branch(id=1, organization_id=1, code="A", name="Main"), m.Branch(id=2, organization_id=2, code="A", name="Other")])
        db.flush()
        db.add_all([m.User(id=1, username="one", full_name="One", role="owner", is_active=True, organization_id=1, branch_id=1),
                    m.User(id=2, username="two", full_name="Two", role="owner", is_active=True, organization_id=2, branch_id=2)])
        db.commit()

    def bound(org):
        session = Session()
        bind_store(session, org)
        return session

    bound.plain = Session
    yield bound
    engine.dispose()


@pytest.fixture
def client(make, monkeypatch):
    async def licensed(_request):
        return None

    monkeypatch.setattr("app.main.require_active_license", licensed)
    def database():
        with make.plain() as session:
            yield session

    before = dict(app.dependency_overrides)
    app.dependency_overrides[get_db] = database
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.clear()
    app.dependency_overrides.update(before)


def _headers(name):
    return {"Authorization": f"Bearer {create_access_token({'sub': name})}"}


def _seed_everything(make):
    with make.plain() as db:
        db.connection().exec_driver_sql("PRAGMA foreign_keys=OFF")
        for model in _guarded():
            if model not in (m.User, m.Branch, m.Subscription):
                db.add(_fill(model, 1))
        db.commit()


def test_every_read_of_the_api_hides_the_first_shop_from_the_second(make, client):
    _seed_everything(make)
    leaks, broken, seen, reached = [], [], 0, 0
    for route in app.routes:
        path = getattr(route, "path", "")
        if "GET" not in (getattr(route, "methods", None) or ()) or path.startswith(("/docs", "/openapi", "/redoc", "/public", "/portal")):
            continue
        url = re.sub(r"\{[^}]+\}", "1", path)
        for query in ("", "?q=ZZ&search=ZZ&query=ZZ&invoice=ZZ&type=all"):
            answer = client.get(url + query, headers=_headers("two"))
            seen += 1
            reached += answer.status_code == 200
            if answer.status_code >= 500:
                broken.append((url + query, answer.text[:200]))
            if SECRET in answer.text:
                leaks.append((url + query, answer.status_code, answer.text[max(0, answer.text.find(SECRET) - 60):][:120]))
    assert not leaks, "\n".join(map(str, leaks))
    assert not broken, broken
    assert seen > 200 and reached > 100


def test_the_first_shop_still_sees_its_own_rows(make):
    _seed_everything(make)
    with make(1) as db:
        for model in _guarded():
            if model not in (m.Subscription,):
                assert db.query(model).count() >= 1, model.__name__
    with make(2) as db:
        for model in _guarded():
            if model not in (m.User, m.Branch):
                assert db.query(model).count() == 0, model.__name__


def test_joins_sums_updates_and_direct_lookups_are_kept_apart(make):
    _seed_everything(make)
    with make(2) as db:
        assert db.query(func.sum(m.Sale.total)).scalar() is None
        assert db.query(func.count(m.SaleItem.id)).join(m.Sale).scalar() == 0
        assert db.get(m.Sale, 1) is None
        other = aliased(m.Sale)
        assert db.query(other).all() == []
        assert db.query(m.Branch, other.id).outerjoin(other, other.branch_id != m.Branch.id).all()[0][1] is None
        assert db.query(aliased(m.StockMovement)).all() == [] == db.query(aliased(m.Notification)).all()
        assert db.query(m.Sale).options(joinedload(m.Sale.customer)).all() == []
        assert db.query(m.InventoryItem).update({"quantity": 0}) == 0
        assert db.query(m.Customer).delete() == 0
        db.rollback()


def test_new_rows_belong_to_the_shop_that_made_them(make):
    with make(2) as db:
        db.add_all([m.Notification(title="Low stock", type="Low Stock"), m.Customer(name="Second", phone="1"),
                    m.AccountingPeriod(period_code="2026-12", start_date=datetime(2026, 12, 1), end_date=datetime(2026, 12, 31))])
        db.commit()
        assert db.query(m.Notification).count() == db.query(m.AccountingPeriod).count() == db.query(m.Customer).count() == 1
    with make(1) as db:
        assert db.query(m.Notification).count() == db.query(m.AccountingPeriod).count() == db.query(m.Customer).count() == 0
        db.add(m.AccountingPeriod(period_code="2026-12", start_date=datetime(2026, 12, 1), end_date=datetime(2026, 12, 31)))
        db.commit()
        assert db.query(m.AccountingPeriod).one().period_code == "2026-12"


def test_a_number_given_out_again_is_not_mistaken_for_the_old_owner(make):
    with make(2) as db:
        db.add(m.Notification(id=1, title="Second"))
        db.commit()
        db.delete(db.query(m.Notification).one())
        db.commit()
    with make(1) as db:
        db.add(m.Notification(id=1, title="First"))
        db.commit()
        assert db.query(m.Notification).count() == 1


def test_each_shop_has_its_own_settings(make, client):
    with make.plain() as db:
        db.add(m.AppSetting(key="settings_state_v2", value=json.dumps({"store_profile": {"shop_name": SECRET}})))
        db.commit()
    with make(2) as db:
        assert db.query(m.AppSetting).filter(m.AppSetting.key == "settings_state_v2").first() is None
        db.add(m.AppSetting(key="settings_state_v2", value="two"))
        db.commit()
        assert db.query(m.AppSetting).filter_by(key="settings_state_v2").one().value == "two"
        assert db.query(m.AppSetting).filter(m.AppSetting.key.in_(["settings_state_v2", "x"])).one().value == "two"
        db.query(m.AppSetting).filter(m.AppSetting.key == "settings_state_v2").one().value = "changed"
        db.commit()
    with make(1) as db:
        assert SECRET in db.query(m.AppSetting).filter(m.AppSetting.key == "settings_state_v2").one().value


def test_whole_installation_work_is_for_the_main_store(client):
    for path in ("/saas/organizations", "/backup/last"):
        assert client.get(path, headers=_headers("two")).status_code == 403, path
    assert len(client.get("/saas/organizations", headers=_headers("one")).json()) == 2


def test_one_shop_alone_is_left_as_it_was(make):
    with make.plain() as db:
        db.delete(db.get(m.User, 2)), db.flush()
        db.delete(db.get(m.Branch, 2)), db.flush()
        db.delete(db.get(m.Organization, 2))
        db.commit()
    with make(1) as db:
        assert "store_guard_org" not in db.info
