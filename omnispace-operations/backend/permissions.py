from fastapi import Depends, HTTPException, status

from backend.auth import get_current_user
from backend.user_service import identify_user

# Central permission definitions.
# Each role receives only the permissions listed below.

ROLE_PERMISSIONS = {
    "Admin": {"*"},
    "Manager": {
        # Dashboard
        "dashboard.view",
        # Products
        "products.view",
        "products.create",
        "products.update",
        "products.archive",
        "products.lifecycle",
        # Inventory
        "inventory.view",
        "inventory.receive",
        "inventory.adjust",
        "inventory.transfer",
        "inventory.movements.view",
        # Purchases and suppliers
        "suppliers.view",
        "suppliers.create",
        "suppliers.update",
        "suppliers.archive",
        "purchases.view",
        "purchases.create",
        "purchases.edit_draft",
        "purchases.receive",
        "purchases.cancel",
        # Sales
        "sales.view",
        "sales.create",
        "sales.edit_pending",
        "sales.cancel",
        "sales.process_payment",
        "sales.history.view",
        # Payments
        "payments.collect",
        # Customers
        "customers.view",
        "customers.create",
        "customers.update",
        "customers.history.view",
        "customers.deactivate",
        # Returns
        "returns.view",
        "returns.create_request",
        "returns.approve",
        "returns.reject",
        "returns.process_refund",
        "returns.history.view",
        "returns.restock",
        # Reports
        "reports.dashboard.view",
        "reports.sales.view",
        "reports.inventory.view",
        "reports.purchases.view",
        "reports.customers.view",
        "reports.financial_summary.view",
        "reports.profit_loss.view",
        # Report exports
        "reports.sales.export",
        "reports.inventory.export",
        "reports.purchases.export",
        "reports.customers.export",
        # Staff
        "staff.view",
        # Order fulfillment
        "orders.fulfillment.view",
        "orders.fulfillment.update",
        # Order cancellations and refunds
        "orders.cancellations.view",
        "orders.cancellations.process",
        "orders.cancellations.refund",
        # Product reviews
        "reviews.view",
        "reviews.moderate",
        # Customer loyalty
        "loyalty.view",
        "loyalty.adjust",
    },
    "Inventory Staff": {
        # Dashboard
        "dashboard.view",
        # Products
        "products.view",
        "products.create",
        "products.update",
        "products.archive",
        # Inventory
        "inventory.view",
        "inventory.receive",
        "inventory.adjust",
        "inventory.transfer",
        "inventory.movements.view",
        # Purchases and suppliers
        "suppliers.view",
        "suppliers.create",
        "suppliers.update",
        "suppliers.archive",
        "purchases.view",
        "purchases.create",
        "purchases.edit_draft",
        "purchases.receive",
        # Returns
        "returns.restock",
        # Reports
        "reports.inventory.view",
        "reports.purchases.view",
        # Limited report exports
        "reports.inventory.export",
        "reports.purchases.export",
        # Order fulfillment
        "orders.fulfillment.view",
        "orders.fulfillment.update",
    },
    "Sales Staff": {
        # Dashboard
        "dashboard.view",
        # Products
        "products.view",
        # Sales
        "sales.view",
        "sales.create",
        "sales.edit_pending",
        "sales.process_payment",
        "sales.history.view",
        # Payments
        "payments.collect",
        # Customers
        "customers.view",
        "customers.create",
        "customers.update",
        "customers.history.view",
        # Returns
        "returns.view",
        "returns.create_request",
        "returns.process_refund",
        "returns.history.view",
        # Reports
        "reports.sales.view",
        "reports.customers.view",
        "reports.financial_summary.view",
        # Limited report exports
        "reports.sales.export",
        "reports.customers.export",
        # Order fulfillment
        "orders.fulfillment.view",
        "orders.fulfillment.update",
        # Order cancellations
        "orders.cancellations.view",
    },
    "Customer": {
        # Product reviews
        "reviews.view",
    },
}


def _require_privileged_assurance(auth_user, user):
    """Require an Auth-verified AAL2 token for privileged staff roles."""
    if (
        user.get("account_type") == "staff"
        and user.get("role") in {"Admin", "Manager"}
        and getattr(auth_user, "token_assurance_level", None) != "aal2"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Additional verification required. Complete staff MFA to continue.",
        )


def require_permission(permission: str):

    def permission_checker(auth_user=Depends(get_current_user)):
        user = identify_user(auth_user)

        if user["account_type"] != "staff":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN, detail="Staff access required."
            )

        _require_privileged_assurance(auth_user, user)

        role = user["role"]
        allowed_permissions = ROLE_PERMISSIONS.get(role, set())

        if "*" not in allowed_permissions and permission not in allowed_permissions:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to perform this action.",
            )

        return user

    return permission_checker


# Keep this function for existing role-based test endpoints.
def require_roles(*allowed_roles):

    def role_checker(auth_user=Depends(get_current_user)):
        user = identify_user(auth_user)

        if user["account_type"] != "staff":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN, detail="Staff access required."
            )

        _require_privileged_assurance(auth_user, user)

        # Admin is the organization-wide wildcard role. This is still scoped
        # to ProGear staff by identify_user and never grants platform access.
        if user["role"] != "Admin" and user["role"] not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to perform this action.",
            )

        return user

    return role_checker
