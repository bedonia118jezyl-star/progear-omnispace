
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.main import app
from backend.auth import get_current_user
import backend.permissions as permissions


@pytest.fixture
def client():
    test_client = TestClient(app)
    yield test_client
    test_client.close()


def test_root_endpoint(client):
    response = client.get("/")

    assert response.status_code == 200
    assert response.json()["status"] == "running"


def test_health_endpoint(client):
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "healthy"}


def test_inventory_rejects_missing_token(client):
    response = client.get("/inventory/locations")

    assert response.status_code == 401
    assert response.json()["detail"] == "Authentication required"


def test_customer_cannot_access_staff_inventory(client, monkeypatch):
    app.dependency_overrides[get_current_user] = (
        lambda: SimpleNamespace(id="test-customer")
    )
    monkeypatch.setattr(
        permissions,
        "identify_user",
        lambda auth_user: {
            "account_type": "customer",
            "role": None,
        },
    )

    try:
        response = client.get("/inventory/locations")
        assert response.status_code == 403
        assert response.json()["detail"] == "Staff access required."
    finally:
        app.dependency_overrides.clear()


def test_sales_staff_cannot_access_inventory_permission(client, monkeypatch):
    app.dependency_overrides[get_current_user] = (
        lambda: SimpleNamespace(id="test-sales-staff")
    )
    monkeypatch.setattr(
        permissions,
        "identify_user",
        lambda auth_user: {
            "account_type": "staff",
            "role": "Sales Staff",
        },
    )

    try:
        response = client.get("/inventory/locations")
        assert response.status_code == 403
        assert response.json()["detail"] == (
            "You do not have permission to perform this action."
        )
    finally:
        app.dependency_overrides.clear()




import backend.routers.orders as orders


def _reject_customer_identity(_auth_user):
    raise HTTPException(
        status_code=403,
        detail="Only customer accounts can access this feature.",
    )


def test_customer_cannot_access_staff_order_queue(client, monkeypatch):
    app.dependency_overrides[get_current_user] = (
        lambda: SimpleNamespace(id="test-customer")
    )
    monkeypatch.setattr(
        permissions,
        "identify_user",
        lambda auth_user: {
            "account_type": "customer",
            "role": None,
        },
    )

    try:
        response = client.get("/orders/staff/queue")
        assert response.status_code == 403
        assert response.json()["detail"] == "Staff access required."
    finally:
        app.dependency_overrides.clear()


def test_staff_cannot_access_customer_order_history(client, monkeypatch):
    app.dependency_overrides[get_current_user] = (
        lambda: SimpleNamespace(id="test-staff")
    )
    monkeypatch.setattr(
        orders,
        "identify_customer",
        _reject_customer_identity,
    )

    try:
        response = client.get("/orders/")
        assert response.status_code == 403
        assert response.json()["detail"] == (
            "Only customer accounts can access this feature."
        )
    finally:
        app.dependency_overrides.clear()




import backend.routers.checkout as checkout_router


def test_customer_checkout_calls_order_service(client, monkeypatch):
    app.dependency_overrides[get_current_user] = (
        lambda: SimpleNamespace(id="test-customer")
    )

    monkeypatch.setattr(
        checkout_router,
        "identify_customer",
        lambda auth_user: {
            "account_type": "customer",
            "customer_id": 7,
        },
    )

    captured = {}

    def fake_create_online_order(**kwargs):
        captured.update(kwargs)
        return {
            "message": "Order created successfully.",
            "order": {"sale_id": 999},
            "payment": None,
        }

    monkeypatch.setattr(
        checkout_router,
        "create_online_order",
        fake_create_online_order,
    )

    try:
        response = client.post(
            "/checkout/",
            json={
                "items": [
                    {"variant_id": 10, "quantity": 2}
                ],
                "fulfillment_method": "Click & Collect",
                "payment_method": "Cash",
            },
        )

        assert response.status_code == 200
        assert response.json()["order"]["sale_id"] == 999

        assert captured["customer_id"] == 7
        assert captured["items"] == [
            {"variant_id": 10, "quantity": 2}
        ]
        assert captured["fulfillment_method"] == "Click & Collect"
        assert captured["payment_method"] == "Cash"

    finally:
        app.dependency_overrides.clear()


def test_staff_cannot_place_online_checkout(client, monkeypatch):
    app.dependency_overrides[get_current_user] = (
        lambda: SimpleNamespace(id="test-staff")
    )

    monkeypatch.setattr(
        checkout_router,
        "identify_customer",
        _reject_customer_identity,
    )

    try:
        response = client.post(
            "/checkout/",
            json={
                "items": [
                    {"variant_id": 10, "quantity": 1}
                ],
                "fulfillment_method": "Click & Collect",
                "payment_method": "Cash",
            },
        )

        assert response.status_code == 403
        assert response.json()["detail"] == (
            "Only customer accounts can access this feature."
        )

    finally:
        app.dependency_overrides.clear()



def test_checkout_rejects_zero_quantity(client):
    app.dependency_overrides[get_current_user] = (
        lambda: SimpleNamespace(id="test-customer")
    )

    try:
        response = client.post(
            "/checkout/",
            json={
                "items": [
                    {"variant_id": 10, "quantity": 0}
                ],
                "fulfillment_method": "Click & Collect",
                "payment_method": "Cash",
            },
        )

        assert response.status_code == 422

    finally:
        app.dependency_overrides.clear()


import backend.routers.pos as pos_router



def test_sales_staff_can_submit_pos_sale(client, monkeypatch):
    app.dependency_overrides[get_current_user] = (
        lambda: SimpleNamespace(id="test-sales-staff")
    )

    monkeypatch.setattr(
        permissions,
        "identify_user",
        lambda auth_user: {
            "account_type": "staff",
            "role": "Sales Staff",
            "staff_id": 3,
        },
    )

    captured = {}

    def fake_create_pos_sale(sale, staff_id):
        captured["sale"] = sale
        captured["staff_id"] = staff_id
        return {
            "sale_id": 123,
            "order_number": "TEST-POS-API",
        }

    monkeypatch.setattr(
        pos_router,
        "create_pos_sale",
        fake_create_pos_sale,
    )

    try:
        response = client.post(
            "/pos/sales",
            json={
                "location_id": 2,
                "items": [
                    {"variant_id": 20, "quantity": 1}
                ],
                "payment_method": "Cash",
                "amount_tendered": "1500.00",
            },
        )

        assert response.status_code == 200
        assert response.json()["sale_id"] == 123
        assert captured["staff_id"] == 3
        assert captured["sale"].location_id == 2
        assert captured["sale"].items[0].variant_id == 20
        assert captured["sale"].items[0].quantity == 1

    finally:
        app.dependency_overrides.clear()


def test_pos_rejects_zero_quantity(client, monkeypatch):
    app.dependency_overrides[get_current_user] = (
        lambda: SimpleNamespace(id="test-sales-staff")
    )

    monkeypatch.setattr(
        permissions,
        "identify_user",
        lambda auth_user: {
            "account_type": "staff",
            "role": "Sales Staff",
            "staff_id": 3,
        },
    )

    try:
        response = client.post(
            "/pos/sales",
            json={
                "location_id": 2,
                "items": [
                    {"variant_id": 20, "quantity": 0}
                ],
                "payment_method": "Cash",
            },
        )

        assert response.status_code == 422

    finally:
        app.dependency_overrides.clear()

