
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from backend.permissions import (
    ROLE_PERMISSIONS,
    require_permission,
    require_roles,
)
import backend.permissions as permissions
from backend.staff_scope import inventory_location_scope
from backend.schemas.inventory import StockAdjustment, StockTransfer
from backend.services.inventory_service import (
    adjust_stock,
    get_inventory_movements,
    get_inventory_stock,
    transfer_stock,
)


# --------------------------------------------------
# ROLE PERMISSION DEFINITIONS
# --------------------------------------------------

def test_admin_has_all_permissions():
    assert "*" in ROLE_PERMISSIONS["Admin"]


def test_manager_has_operational_permissions():
    permissions = ROLE_PERMISSIONS["Manager"]

    assert "inventory.adjust" in permissions
    assert "sales.create" in permissions
    assert "returns.approve" in permissions
    assert "staff.view" in permissions

    assert "staff.invite" not in permissions


def test_inventory_staff_permissions():
    permissions = ROLE_PERMISSIONS["Inventory Staff"]

    assert "inventory.adjust" in permissions
    assert "purchases.receive" in permissions
    assert "reports.inventory.view" in permissions

    assert "sales.create" not in permissions
    assert "returns.approve" not in permissions
    assert "staff.invite" not in permissions


def test_sales_staff_permissions():
    permissions = ROLE_PERMISSIONS["Sales Staff"]

    assert "sales.create" in permissions
    assert "customers.create" in permissions
    assert "returns.process_refund" in permissions
    assert "reports.financial_summary.view" in permissions

    assert "inventory.adjust" not in permissions
    assert "purchases.receive" not in permissions
    assert "returns.approve" not in permissions
    assert "staff.invite" not in permissions


# --------------------------------------------------
# PERMISSION CHECKER
# --------------------------------------------------

@pytest.fixture
def mock_user(monkeypatch):
    def set_user(role, account_type="staff"):
        monkeypatch.setattr(
            permissions,
            "identify_user",
            lambda auth_user: {
                "user_id": "test-user",
                "account_type": account_type,
                "role": role,
                "name": "Test User",
                "email": "test@example.com"
            }
        )

    return set_user


def test_inventory_staff_can_adjust_inventory(mock_user):
    mock_user("Inventory Staff")

    checker = require_permission("inventory.adjust")
    result = checker(SimpleNamespace(id="test-user"))

    assert result["role"] == "Inventory Staff"


def test_sales_staff_cannot_adjust_inventory(mock_user):
    mock_user("Sales Staff")

    checker = require_permission("inventory.adjust")

    with pytest.raises(HTTPException) as error:
        checker(SimpleNamespace(id="test-user"))

    assert error.value.status_code == 403


def test_sales_staff_can_create_sales(mock_user):
    mock_user("Sales Staff")

    checker = require_permission("sales.create")
    result = checker(SimpleNamespace(id="test-user"))

    assert result["role"] == "Sales Staff"


def test_inventory_staff_cannot_create_sales(mock_user):
    mock_user("Inventory Staff")

    checker = require_permission("sales.create")

    with pytest.raises(HTTPException) as error:
        checker(SimpleNamespace(id="test-user"))

    assert error.value.status_code == 403


def test_manager_can_access_inventory_and_sales(mock_user):
    mock_user("Manager")

    inventory_checker = require_permission("inventory.adjust")
    sales_checker = require_permission("sales.create")

    user = SimpleNamespace(id="test-user", token_assurance_level="aal2")

    assert inventory_checker(user)["role"] == "Manager"
    assert sales_checker(user)["role"] == "Manager"


def test_admin_can_access_all_permissions(mock_user):
    mock_user("Admin")

    checker = require_permission("staff.invite")
    result = checker(SimpleNamespace(id="test-user", token_assurance_level="aal2"))

    assert result["role"] == "Admin"


def test_customer_cannot_use_staff_permissions(mock_user):
    mock_user("Customer", account_type="customer")

    checker = require_permission("sales.create")

    with pytest.raises(HTTPException) as error:
        checker(SimpleNamespace(id="test-user"))

    assert error.value.status_code == 403


def test_unknown_role_has_no_permissions(mock_user):
    mock_user("Unknown Role")

    checker = require_permission("sales.create")

    with pytest.raises(HTTPException) as error:
        checker(SimpleNamespace(id="test-user"))

    assert error.value.status_code == 403


# --------------------------------------------------
# ROLE CHECKER
# --------------------------------------------------

def test_admin_passes_admin_role_check(mock_user):
    mock_user("Admin")

    checker = require_roles("Admin")
    result = checker(SimpleNamespace(id="test-user", token_assurance_level="aal2"))

    assert result["role"] == "Admin"


def test_manager_fails_admin_role_check(mock_user):
    mock_user("Manager")

    checker = require_roles("Admin")

    with pytest.raises(HTTPException) as error:
        checker(SimpleNamespace(id="test-user", token_assurance_level="aal2"))

    assert error.value.status_code == 403


@pytest.mark.parametrize("role", ["Admin", "Manager"])
@pytest.mark.parametrize("assurance", [None, "aal1"])
def test_privileged_roles_require_verified_aal2(mock_user, role, assurance):
    mock_user(role)
    checker = require_permission("dashboard.view")

    with pytest.raises(HTTPException) as error:
        checker(SimpleNamespace(id="test-user", token_assurance_level=assurance))

    assert error.value.status_code == 403
    assert "MFA" in error.value.detail


@pytest.mark.parametrize("role", ["Admin", "Manager"])
def test_privileged_roles_accept_aal2(mock_user, role):
    mock_user(role)
    checker = require_permission("dashboard.view")

    result = checker(SimpleNamespace(id="test-user", token_assurance_level="aal2"))

    assert result["role"] == role


def test_customer_fails_staff_role_check(mock_user):
    mock_user("Customer", account_type="customer")

    checker = require_roles("Admin", "Manager")

    with pytest.raises(HTTPException) as error:
        checker(SimpleNamespace(id="test-user"))

    assert error.value.status_code == 403


def test_inventory_staff_inventory_scope_is_assigned_location_only():
    staff = {"role": "Inventory Staff", "location_id": 12}

    assert inventory_location_scope(staff) == 12
    assert inventory_location_scope(staff, 12) == 12


def test_inventory_staff_cannot_select_another_inventory_location():
    with pytest.raises(HTTPException) as error:
        inventory_location_scope(
            {"role": "Inventory Staff", "location_id": 12},
            requested_location_id=13,
        )

    assert error.value.status_code == 403


@pytest.mark.parametrize("role", ["Admin", "Manager"])
def test_admin_and_manager_keep_organization_wide_inventory_scope(role):
    staff = {"role": role, "location_id": 12}

    assert inventory_location_scope(staff) is None
    assert inventory_location_scope(staff, 13) == 13


def test_inventory_staff_without_assignment_is_rejected():
    with pytest.raises(HTTPException) as error:
        inventory_location_scope({"role": "Inventory Staff", "location_id": None})

    assert error.value.status_code == 403


@pytest.mark.parametrize(
    "operation",
    [
        lambda user: get_inventory_stock(13, current_user=user),
        lambda user: get_inventory_movements(13, current_user=user),
        lambda user: adjust_stock(
            StockAdjustment(variant_id=1, location_id=13, quantity_change=1), user
        ),
        lambda user: transfer_stock(
            StockTransfer(
                variant_id=1,
                source_location_id=13,
                destination_location_id=14,
                quantity=1,
            ),
            user,
        ),
    ],
    ids=["stock-read", "movement-read", "adjustment", "transfer"],
)
def test_inventory_service_preserves_location_scope_forbidden_response(operation):
    with pytest.raises(HTTPException) as error:
        operation({"role": "Inventory Staff", "location_id": 12, "staff_id": 4})

    assert error.value.status_code == 403
