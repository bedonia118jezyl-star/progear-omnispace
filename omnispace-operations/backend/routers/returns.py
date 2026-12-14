
from fastapi import APIRouter, Depends, status

from backend.permissions import require_permission
from backend.schemas.returns import (
    ReturnRequestCreate,
    ReturnReject,
    RefundProcess,
    ReturnDisposition,
    ReturnReceiptCreate,
    ReturnInspectionCreate,
    ReturnDispositionProcess,
    SupplierReturnClaimCreate,
    SupplierReturnClaimDecision,
    SupplierReturnClaimResolve
)
from backend.services import returns_service


router = APIRouter(
    prefix="/returns",
    tags=["Returns and Refunds"]
)



@router.get("/staff/list")
def list_staff_returns(
    limit: int = 100,
    current_user: dict = Depends(require_permission("returns.view"))
):
    """Staff return queue with sale items and payment records."""
    from fastapi import HTTPException
    from backend.supabase_client import admin_supabase

    if limit < 1 or limit > 500:
        raise HTTPException(status_code=400, detail="Limit must be between 1 and 500.")

    try:
        response = (
            admin_supabase.table("returns")
            .select("id, sale_id, return_number, return_date, return_reason, approved_at, status, refund_amount, notes, created_at")
            .order("created_at", desc=True)
            .limit(limit)
            .execute()
        )
        rows = response.data or []
        for row in rows:
            row["reason"] = row.get("return_reason")
        sale_ids = list({r["sale_id"] for r in rows})
        sales = {}
        if sale_ids:
            sale_response = (
                admin_supabase.table("sales")
                .select("id, order_number, customer_id, sales_channel, payment_status, total_amount, created_at")
                .in_("id", sale_ids)
                .execute()
            )
            sales = {s["id"]: s for s in (sale_response.data or [])}

        return_ids = [r["id"] for r in rows]
        items_by_return = {}
        if return_ids:
            item_response = (
                admin_supabase.table("return_items")
                .select("id, return_id, sale_item_id, quantity, condition, disposition_processed_at")
                .in_("return_id", return_ids)
                .execute()
            )
            items = item_response.data or []
            sale_item_ids = list({i["sale_item_id"] for i in items})
            sale_items = {}
            if sale_item_ids:
                si_response = (
                    admin_supabase.table("sale_items")
                    .select("id, variant_id, quantity, unit_price, subtotal")
                    .in_("id", sale_item_ids)
                    .execute()
                )
                sale_items = {i["id"]: i for i in (si_response.data or [])}
            variant_ids = list({i["variant_id"] for i in sale_items.values()})
            variants = {}
            products = {}
            if variant_ids:
                v_response = (
                    admin_supabase.table("product_variants")
                    .select("id, product_id, sku, size, color")
                    .in_("id", variant_ids)
                    .execute()
                )
                variants = {v["id"]: v for v in (v_response.data or [])}
                product_ids = list({v["product_id"] for v in variants.values()})
                if product_ids:
                    p_response = (
                        admin_supabase.table("products")
                        .select("id, name")
                        .in_("id", product_ids)
                        .execute()
                    )
                    products = {p["id"]: p for p in (p_response.data or [])}
            for item in items:
                si = sale_items.get(item["sale_item_id"], {})
                variant = variants.get(si.get("variant_id"), {})
                item["sale_item"] = si
                item["variant"] = variant
                item["product"] = products.get(variant.get("product_id"))
                items_by_return.setdefault(item["return_id"], []).append(item)

        result = []
        for row in rows:
            row["sale"] = sales.get(row["sale_id"], {})
            row["items"] = items_by_return.get(row["id"], [])
            result.append(row)
        return {"count": len(result), "returns": result}

    except HTTPException:
        raise
    except Exception:
        import logging
        logging.getLogger(__name__).exception("Unable to retrieve staff returns queue.")
        raise HTTPException(status_code=500, detail="Unable to retrieve return requests.")


@router.post("/", status_code=status.HTTP_201_CREATED)
def create_return(
    payload: ReturnRequestCreate,
    current_user: dict = Depends(
        require_permission("returns.create_request")
    )
):
    return_id = returns_service.create_return_request(
        sale_id=payload.sale_id,
        items=[
            item.model_dump()
            for item in payload.items
        ],
        reason=payload.reason,
        notes=payload.notes
    )

    return {
        "message": "Return request created successfully.",
        "return_id": return_id
    }


@router.post("/{return_id}/approve")
def approve_return(
    return_id: int,
    current_user: dict = Depends(
        require_permission("returns.approve")
    )
):
    result = returns_service.approve_return(return_id)

    return {
        "message": "Return request approved successfully.",
        "result": result
    }


@router.post("/{return_id}/reject")
def reject_return(
    return_id: int,
    payload: ReturnReject,
    current_user: dict = Depends(
        require_permission("returns.reject")
    )
):
    result = returns_service.reject_return(
        return_id=return_id,
        reason=payload.reason
    )

    return {
        "message": "Return request rejected successfully.",
        "result": result
    }


@router.post("/{return_id}/refund", status_code=status.HTTP_201_CREATED)
def process_refund(
    return_id: int,
    payload: RefundProcess,
    current_user: dict = Depends(
        require_permission("returns.process_refund")
    )
):
    refund_id = returns_service.process_return_refund(
        return_id=return_id,
        payment_transaction_id=payload.payment_transaction_id,
        amount=payload.amount,
        refund_method=payload.refund_method,
        processed_by=current_user["staff_id"],
        reference_number=payload.reference_number,
        notes=payload.notes
    )

    return {
        "message": "Refund processed successfully.",
        "refund_id": refund_id
    }


@router.post(
    "/items/{return_item_id}/disposition",
    status_code=status.HTTP_200_OK
)
def process_return_disposition(
    return_item_id: int,
    payload: ReturnDisposition,
    current_user: dict = Depends(
        require_permission("returns.restock")
    )
):
    result = returns_service.process_return_item_disposition(
        return_item_id=return_item_id,
        condition=payload.condition,
        restock=payload.restock,
        location_id=payload.location_id,
        processed_by=current_user["staff_id"]
    )

    return result




@router.post("/items/{return_item_id}/receive", status_code=status.HTTP_201_CREATED)
def receive_return(
    return_item_id: int,
    payload: ReturnReceiptCreate,
    current_user: dict = Depends(
        require_permission("returns.restock")
    )
):
    receipt_item_id = returns_service.receive_return_item(
        return_item_id=return_item_id,
        location_id=payload.location_id,
        receipt_number=payload.receipt_number,
        return_channel=payload.return_channel,
        received_by=current_user["staff_id"],
        tracking_number=payload.tracking_number,
        notes=payload.notes
    )

    return {
        "message": "Returned item received. Pending physical inspection.",
        "receipt_item_id": receipt_item_id
    }


@router.post("/receipts/items/{receipt_item_id}/inspect", status_code=status.HTTP_201_CREATED)
def inspect_return(
    receipt_item_id: int,
    payload: ReturnInspectionCreate,
    current_user: dict = Depends(
        require_permission("returns.restock")
    )
):
    inspection_id = returns_service.record_return_inspection(
        receipt_item_id=receipt_item_id,
        grade=payload.grade,
        responsibility=payload.responsibility,
        return_eligibility=payload.return_eligibility,
        findings=payload.findings,
        inspected_by=current_user["staff_id"],
        evidence_urls=payload.evidence_urls,
        violates_return_conditions=payload.violates_return_conditions
    )

    return {
        "message": "Return inspection recorded successfully.",
        "inspection_id": inspection_id
    }


@router.post("/inspections/{inspection_id}/disposition", status_code=status.HTTP_201_CREATED)
def disposition_return(
    inspection_id: int,
    payload: ReturnDispositionProcess,
    current_user: dict = Depends(
        require_permission("returns.restock")
    )
):
    disposition_id = returns_service.process_return_disposition(
        inspection_id=inspection_id,
        disposition_type=payload.disposition_type,
        location_id=payload.location_id,
        processed_by=current_user["staff_id"],
        markdown_percentage=payload.markdown_percentage,
        reason=payload.reason
    )

    return {
        "message": "Return inventory disposition processed successfully.",
        "disposition_id": disposition_id
    }




@router.post("/supplier-claims/", status_code=status.HTTP_201_CREATED)
def create_supplier_claim(
    payload: SupplierReturnClaimCreate,
    current_user: dict = Depends(
        require_permission("returns.restock")
    )
):
    claim_id = returns_service.create_supplier_return_claim(payload)

    return {
        "message": "Supplier return claim created successfully.",
        "claim_id": claim_id
    }


@router.post("/supplier-claims/{claim_id}/submit")
def submit_supplier_claim(
    claim_id: int,
    current_user: dict = Depends(
        require_permission("returns.restock")
    )
):
    result = returns_service.submit_supplier_return_claim(claim_id)

    return {
        "message": "Supplier return claim submitted successfully.",
        "result": result
    }


@router.post("/supplier-claims/{claim_id}/decision")
def decide_supplier_claim(
    claim_id: int,
    payload: SupplierReturnClaimDecision,
    current_user: dict = Depends(
        require_permission("returns.approve")
    )
):
    result = returns_service.record_supplier_return_claim_decision(
        claim_id,
        payload
    )

    return {
        "message": "Supplier return claim decision recorded successfully.",
        "result": result
    }


@router.post("/supplier-claims/{claim_id}/resolve")
def resolve_supplier_claim(
    claim_id: int,
    payload: SupplierReturnClaimResolve,
    current_user: dict = Depends(
        require_permission("returns.approve")
    )
):
    result = returns_service.resolve_supplier_return_claim(
        claim_id,
        payload
    )

    return {
        "message": "Supplier return claim resolved successfully.",
        "result": result
    }
