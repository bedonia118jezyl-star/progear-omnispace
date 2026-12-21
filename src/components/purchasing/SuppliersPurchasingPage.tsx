
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";

const API_URL = process.env.NEXT_PUBLIC_API_URL;
const NO_PERMISSIONS: string[] = [];

type Supplier = {
    id: number;
    name: string;
    contact_person: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    is_active: boolean;
};

type Variant = {
    id: number;
    sku: string;
    size: string | null;
    color: string | null;
    price: number;
    products?: { id: number; name: string } | null;
};

type Product = {
    id: number;
    name: string;
    product_variants?: Variant[];
};

type PurchaseItem = {
    id: number;
    variant_id: number;
    quantity: number;
    unit_cost: number;
};

type Purchase = {
    id: number;
    supplier_id: number;
    purchase_date: string;
    status: string;
    notes: string | null;
    total_amount?: number;
    suppliers?: Supplier;
    purchase_items?: PurchaseItem[];
    purchase_receipts?: {
        purchase_receipt_items?: {
            purchase_item_id: number;
            quantity_received: number;
        }[];
    }[];
};

function Progress({po}:{po:Purchase}){
    const ordered=po.purchase_items?.reduce((n,i)=>n+i.quantity,0);
    const received=po.purchase_receipts?.reduce((n,r)=>n+(r.purchase_receipt_items?.reduce((a,i)=>a+i.quantity_received,0)??0),0);
    if(!ordered||received==null)return <small>{po.purchase_items?.length??0} lines · Receipt detail unavailable</small>;
    return <div><progress max={ordered} value={received} aria-label="Units received"/> <small className="block">{received} / {ordered} units received · {Math.max(0,ordered-received)} unreceived</small></div>
}

type Location = {
    id: number;
    name: string;
    code: string;
};

type DraftItem = {
    variant_id: number;
    quantity: number;
    unit_cost: string;
};

type ReceiveItem = {
    purchase_item_id: number;
    quantity_received: number;
    unit_cost: number;
};

type Props = {
    permissions?: string[];
};

const money = (value: number) =>
    new Intl.NumberFormat("en-PH", {
        style: "currency",
        currency: "PHP",
    }).format(Number(value || 0));

const dateLabel = (value: string) =>
    value
        ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-PH")
        : "—";

export default function SuppliersPurchasingPage({
    permissions = NO_PERMISSIONS,
}: Props) {
    const can = useCallback((permission: string) => permissions.includes("*") || permissions.includes(permission), [permissions]);

    const [tab, setTab] = useState<"purchases" | "suppliers">("purchases");
    const [suppliers, setSuppliers] = useState<Supplier[]>([]);
    const [purchases, setPurchases] = useState<Purchase[]>([]);
    const [products, setProducts] = useState<Product[]>([]);
    const [locations, setLocations] = useState<Location[]>([]);

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [busy, setBusy] = useState(false);

    const [search, setSearch] = useState("");
    const [statusFilter, setStatusFilter] = useState("all");
    const [supplierFilter, setSupplierFilter] = useState("all");

    const [showSupplierForm, setShowSupplierForm] = useState(false);
    const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
    const [supplierForm, setSupplierForm] = useState({
        name: "",
        contact_person: "",
        phone: "",
        email: "",
        address: "",
    });

    const [showPurchaseForm, setShowPurchaseForm] = useState(false);
    const [purchaseSupplier, setPurchaseSupplier] = useState("");
    const [purchaseDate, setPurchaseDate] = useState(
        new Date().toISOString().slice(0, 10)
    );
    const [purchaseNotes, setPurchaseNotes] = useState("");
    const [draftItems, setDraftItems] = useState<DraftItem[]>([
        { variant_id: 0, quantity: 1, unit_cost: "" },
    ]);

    const [selectedPurchase, setSelectedPurchase] = useState<Purchase | null>(null);
    const [showReceiveForm, setShowReceiveForm] = useState(false);
    const [receiveLocation, setReceiveLocation] = useState("");
    const [receiptNumber, setReceiptNumber] = useState("");
    const [receiveNotes, setReceiveNotes] = useState("");
    const [receiveItems, setReceiveItems] = useState<ReceiveItem[]>([]);

    const getHeaders = useCallback(async () => {
        if (!API_URL) throw new Error("API URL is not configured.");

        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;

        const token = data.session?.access_token;
        if (!token) throw new Error("Authentication required.");

        return {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
        };
    }, []);

    const request = useCallback(
        async (path: string, options: RequestInit = {}) => {
            const headers = await getHeaders();
            const response = await fetch(`${API_URL}${path}`, {
                ...options,
                headers: { ...headers, ...options.headers },
            });

            const result = await response.json().catch(() => null);

            if (!response.ok) {
                throw new Error(
                    result?.detail || result?.message || "The request failed."
                );
            }

            return result;
        },
        [getHeaders]
    );

    const loadData = useCallback(async () => {
        await Promise.resolve();
        try {
            setLoading(true);
            setError("");

            const tasks: Promise<unknown>[] = [];

            tasks.push(
                can("suppliers.view")
                    ? request("/suppliers/")
                    : Promise.resolve([])
            );
            tasks.push(
                can("purchases.view")
                    ? request("/purchases/")
                    : Promise.resolve([])
            );
            tasks.push(request("/products/"));
            tasks.push(
                can("inventory.view")
                    ? request("/inventory/locations")
                    : Promise.resolve([])
            );

            const [supplierData, purchaseData, productData, locationData] =
                await Promise.all(tasks);

            setSuppliers(Array.isArray(supplierData) ? supplierData : []);
            setPurchases(Array.isArray(purchaseData) ? purchaseData : []);
            setProducts(Array.isArray(productData) ? productData : []);
            setLocations(Array.isArray(locationData) ? locationData : []);
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Unable to load purchasing data."
            );
        } finally {
            setLoading(false);
        }
    }, [request, can]);

    useEffect(() => {
        const task = window.setTimeout(() => void loadData(), 0);
        return () => window.clearTimeout(task);
    }, [loadData]);

    const variants = useMemo(
        () =>
            products.flatMap((product) =>
                (product.product_variants || [])
                    .filter((variant) => variant.id)
                    .map((variant) => ({
                        ...variant,
                        products: { id: product.id, name: product.name },
                    }))
            ),
        [products]
    );

    const variantById = useMemo(
        () => new Map(variants.map((variant) => [variant.id, variant])),
        [variants]
    );

    const filteredSuppliers = suppliers.filter((supplier) =>
        [
            supplier.name,
            supplier.contact_person,
            supplier.email,
            supplier.phone,
        ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase()
            .includes(search.toLowerCase())
    );

    const filteredPurchases = purchases.filter((purchase) => {
        const matchesSearch = [
            String(purchase.id),
            purchase.suppliers?.name || "",
            purchase.status,
        ]
            .join(" ")
            .toLowerCase()
            .includes(search.toLowerCase());

        const matchesStatus =
            statusFilter === "all" || purchase.status === statusFilter;

        const matchesSupplier =
            supplierFilter === "all" ||
            String(purchase.supplier_id) === supplierFilter;

        return matchesSearch && matchesStatus && matchesSupplier;
    });

    const activeSuppliers = suppliers.filter((supplier) => supplier.is_active);
    const draftCount = purchases.filter((item) => item.status === "Draft").length;
    const pendingCount = purchases.filter(
        (item) => item.status === "Submitted" || item.status === "Partially Received"
    ).length;

    const purchaseTotal = (purchase: Purchase) =>
        Number(
            purchase.total_amount ??
            purchase.purchase_items?.reduce(
                (sum, item) => sum + item.quantity * Number(item.unit_cost),
                0
            ) ??
            0
        );

    function openSupplierForm(supplier?: Supplier) {
        setEditingSupplier(supplier || null);
        setSupplierForm({
            name: supplier?.name || "",
            contact_person: supplier?.contact_person || "",
            phone: supplier?.phone || "",
            email: supplier?.email || "",
            address: supplier?.address || "",
        });
        setShowSupplierForm(true);
    }

    async function saveSupplier(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();

        try {
            setBusy(true);
            setError("");
            setNotice("");

            const payload = {
                ...supplierForm,
                contact_person: supplierForm.contact_person || null,
                phone: supplierForm.phone || null,
                email: supplierForm.email || null,
                address: supplierForm.address || null,
            };

            await request(
                editingSupplier
                    ? `/suppliers/${editingSupplier.id}`
                    : "/suppliers/",
                {
                    method: editingSupplier ? "PUT" : "POST",
                    body: JSON.stringify(payload),
                }
            );

            setShowSupplierForm(false);
            setNotice(
                editingSupplier
                    ? "Supplier updated successfully."
                    : "Supplier created successfully."
            );
            await loadData();
        } catch (err) {
            setError(err instanceof Error ? err.message : "Unable to save supplier.");
        } finally {
            setBusy(false);
        }
    }

    async function toggleSupplier(supplier: Supplier) {
        const action = supplier.is_active ? "archive" : "activate";
        if (!window.confirm(`${action} ${supplier.name}?`)) return;

        try {
            setBusy(true);
            setError("");
            await request(`/suppliers/${supplier.id}/status`, {
                method: "PATCH",
                body: JSON.stringify({ is_active: !supplier.is_active }),
            });
            setNotice(`Supplier ${action}d successfully.`);
            await loadData();
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Unable to update supplier."
            );
        } finally {
            setBusy(false);
        }
    }

    function openPurchaseForm() {
        setPurchaseSupplier("");
        setPurchaseDate(new Date().toISOString().slice(0, 10));
        setPurchaseNotes("");
        setDraftItems([{ variant_id: 0, quantity: 1, unit_cost: "" }]);
        setShowPurchaseForm(true);
    }

    function updateDraftItem(
        index: number,
        field: keyof DraftItem,
        value: string | number
    ) {
        setDraftItems((current) =>
            current.map((item, i) =>
                i === index ? { ...item, [field]: value } : item
            )
        );
    }

    async function createPurchase(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();

        if (!purchaseSupplier) {
            setError("Select a supplier.");
            return;
        }

        if (
            draftItems.some(
                (item) =>
                    !item.variant_id ||
                    item.quantity < 1 ||
                    item.unit_cost === "" ||
                    Number(item.unit_cost) < 0
            )
        ) {
            setError("Complete every purchase item with a valid variant, quantity, and unit cost.");
            return;
        }

        try {
            setBusy(true);
            setError("");

            await request("/purchases/", {
                method: "POST",
                body: JSON.stringify({
                    supplier_id: Number(purchaseSupplier),
                    purchase_date: purchaseDate,
                    notes: purchaseNotes || null,
                    items: draftItems.map((item) => ({
                        variant_id: Number(item.variant_id),
                        quantity: Number(item.quantity),
                        unit_cost: Number(item.unit_cost),
                    })),
                }),
            });

            setShowPurchaseForm(false);
            setNotice("Draft purchase order created.");
            await loadData();
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Unable to create purchase."
            );
        } finally {
            setBusy(false);
        }
    }

    async function openPurchase(purchase: Purchase) {
        try {
            setError("");
            const details = await request(`/purchases/${purchase.id}`);
            setSelectedPurchase(details);
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Unable to retrieve purchase."
            );
        }
    }

    async function purchaseAction(
        purchase: Purchase,
        action: "submit" | "cancel"
    ) {
        const label = action === "submit" ? "submit" : "cancel";
        if (!window.confirm(`Are you sure you want to ${label} this purchase?`))
            return;

        try {
            setBusy(true);
            setError("");
            await request(`/purchases/${purchase.id}/${action}`, {
                method: "POST",
            });
            setSelectedPurchase(null);
            setNotice(`Purchase ${label}ted successfully.`);
            await loadData();
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Unable to update purchase."
            );
        } finally {
            setBusy(false);
        }
    }

    async function openReceiveForm(purchase: Purchase) {
        try {
            setError("");
            const details = await request(`/purchases/${purchase.id}`);
            setSelectedPurchase(details);
            setReceiveLocation("");
            setReceiptNumber("");
            setReceiveNotes("");
            setShowReceiveForm(true);

            const receivedByItem = new Map<number, number>();
            for (const receipt of details.purchase_receipts || []) {
                for (const item of receipt.purchase_receipt_items || []) {
                    receivedByItem.set(
                        item.purchase_item_id,
                        (receivedByItem.get(item.purchase_item_id) || 0) +
                        Number(item.quantity_received)
                    );
                }
            }

            setReceiveItems(
                (details.purchase_items || [])
                    .map((item: PurchaseItem) => ({
                        purchase_item_id: item.id,
                        quantity_received: Math.max(
                            0,
                            item.quantity - (receivedByItem.get(item.id) || 0)
                        ),
                        unit_cost: Number(item.unit_cost),
                    }))
                    .filter((item: ReceiveItem) => item.quantity_received > 0)
            );
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Unable to retrieve purchase."
            );
        }
    }

    async function receivePurchase(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();

        if (!selectedPurchase || !receiveLocation || !receiptNumber.trim()) {
            setError("Select a location and enter a receipt number.");
            return;
        }

        const items = receiveItems.filter((item) => item.quantity_received > 0);

        if (!items.length) {
            setError("Enter at least one received quantity.");
            return;
        }

        try {
            setBusy(true);
            setError("");

            await request(`/purchases/${selectedPurchase.id}/receive`, {
                method: "POST",
                body: JSON.stringify({
                    location_id: Number(receiveLocation),
                    receipt_number: receiptNumber.trim(),
                    notes: receiveNotes || null,
                    items,
                }),
            });

            setShowReceiveForm(false);
            setSelectedPurchase(null);
            setNotice("Purchase receipt processed successfully.");
            await loadData();
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Unable to receive purchase."
            );
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="space-y-6 p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                        ProGear Management
                    </p>
                    <h1 className="mt-1 text-2xl font-bold">Suppliers & Purchasing</h1>
                    <p className="mt-1 text-sm text-gray-500">
                        Manage supplier records and purchase orders.
                    </p>
                </div>

                <div className="flex flex-wrap gap-2">
                    {tab === "suppliers" && can("suppliers.create") && (
                        <button
                            onClick={() => openSupplierForm()}
                            className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b]"
                        >
                            + Add Supplier
                        </button>
                    )}
                    {tab === "purchases" && can("purchases.create") && (
                        <button
                            onClick={openPurchaseForm}
                            className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b]"
                        >
                            + Create Purchase
                        </button>
                    )}
                </div>
            </div>

            {error && (
                <div className="rounded-lg bg-red-50 p-4 text-sm text-red-700">
                    {error}
                </div>
            )}
            {notice && (
                <div className="rounded-lg bg-green-50 p-4 text-sm text-green-700">
                    {notice}
                    <button
                        onClick={() => setNotice("")}
                        className="ml-3 font-semibold underline"
                    >
                        Dismiss
                    </button>
                </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {[
                    { label: "Total Suppliers", value: suppliers.length },
                    { label: "Active Suppliers", value: activeSuppliers.length },
                    { label: "Draft Purchases", value: draftCount },
                    { label: "Pending Receiving", value: pendingCount },
                ].map((item) => (
                    <div key={item.label} className="rounded-xl border bg-white p-5">
                        <p className="text-sm text-gray-500">{item.label}</p>
                        <p className="mt-2 text-2xl font-bold">
                            {loading ? "—" : item.value.toLocaleString("en-PH")}
                        </p>
                    </div>
                ))}
            </div>


            {showReceiveForm && selectedPurchase && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-black/50 p-4">
                    <form
                        onSubmit={receivePurchase}
                        className="my-8 max-h-[90vh] w-full max-w-2xl space-y-5 overflow-y-auto rounded-xl bg-white p-6 shadow-xl"
                    >
                        <div className="flex items-start justify-between">
                            <div>
                                <p className="text-xs font-semibold uppercase text-gray-500">
                                    Purchase Receiving
                                </p>
                                <h2 className="text-xl font-bold">
                                    Receive PO-{selectedPurchase.id}
                                </h2>
                                <p className="text-sm text-gray-500">
                                    {selectedPurchase.suppliers?.name || "Supplier"}
                                </p>
                            </div>

                            <button
                                type="button"
                                onClick={() => setShowReceiveForm(false)}
                                className="text-xl text-gray-500"
                            >
                                ×
                            </button>
                        </div>

                        <div className="grid gap-4 sm:grid-cols-2">
                            <label className="space-y-1">
                                <span className="text-sm font-medium">Receiving Location</span>
                                <select
                                    required
                                    value={receiveLocation}
                                    onChange={(event) => setReceiveLocation(event.target.value)}
                                    className="w-full rounded-lg border px-3 py-2 text-sm"
                                >
                                    <option value="">Select location</option>
                                    {locations
                                        .filter((location) => location.id && location.name)
                                        .map((location) => (
                                            <option key={location.id} value={String(location.id)}>
                                                {location.name} ({location.code})
                                            </option>
                                        ))}
                                </select>
                            </label>

                            <label className="space-y-1">
                                <span className="text-sm font-medium">Receipt Number</span>
                                <input
                                    required
                                    value={receiptNumber}
                                    onChange={(event) => setReceiptNumber(event.target.value)}
                                    placeholder="Enter receipt number"
                                    className="w-full rounded-lg border px-3 py-2 text-sm"
                                />
                            </label>
                        </div>

                        <div>
                            <h3 className="mb-3 font-semibold">Items Received</h3>

                            {receiveItems.length === 0 ? (
                                <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-500">
                                    No outstanding quantities remain for this purchase.
                                </p>
                            ) : (
                                <div className="space-y-3">
                                    {receiveItems.map((item, index) => {
                                        const purchaseItem = selectedPurchase.purchase_items?.find(
                                            (purchaseItem) => purchaseItem.id === item.purchase_item_id
                                        );
                                        const variant = variantById.get(
                                            purchaseItem?.variant_id || 0
                                        );

                                        return (
                                            <div
                                                key={item.purchase_item_id}
                                                className="rounded-lg border p-3"
                                            >
                                                <p className="font-medium">
                                                    {variant?.products?.name ||
                                                        `Variant #${purchaseItem?.variant_id}`}
                                                </p>
                                                <p className="mb-3 text-xs text-gray-500">
                                                    {variant?.sku || "SKU unavailable"} · Ordered:{" "}
                                                    {purchaseItem?.quantity ?? "—"}
                                                </p>

                                                <div className="grid gap-3 sm:grid-cols-2">
                                                    <label className="space-y-1">
                                                        <span className="text-xs font-medium">
                                                            Quantity Received
                                                        </span>
                                                        <input
                                                            type="number"
                                                            min="0"
                                                            max={purchaseItem?.quantity ?? undefined}
                                                            value={item.quantity_received}
                                                            onChange={(event) =>
                                                                setReceiveItems((current) =>
                                                                    current.map((currentItem, i) =>
                                                                        i === index
                                                                            ? {
                                                                                ...currentItem,
                                                                                quantity_received: Number(
                                                                                    event.target.value
                                                                                ),
                                                                            }
                                                                            : currentItem
                                                                    )
                                                                )
                                                            }
                                                            className="w-full rounded-lg border px-3 py-2 text-sm"
                                                        />
                                                    </label>

                                                    <label className="space-y-1">
                                                        <span className="text-xs font-medium">
                                                            Unit Cost
                                                        </span>
                                                        <input
                                                            type="number"
                                                            min="0"
                                                            step="0.01"
                                                            value={item.unit_cost}
                                                            onChange={(event) =>
                                                                setReceiveItems((current) =>
                                                                    current.map((currentItem, i) =>
                                                                        i === index
                                                                            ? {
                                                                                ...currentItem,
                                                                                unit_cost: Number(event.target.value),
                                                                            }
                                                                            : currentItem
                                                                    )
                                                                )
                                                            }
                                                            className="w-full rounded-lg border px-3 py-2 text-sm"
                                                        />
                                                    </label>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        <label className="block space-y-1">
                            <span className="text-sm font-medium">Receiving Notes</span>
                            <textarea
                                rows={2}
                                value={receiveNotes}
                                onChange={(event) => setReceiveNotes(event.target.value)}
                                className="w-full rounded-lg border px-3 py-2 text-sm"
                                placeholder="Optional notes about this delivery..."
                            />
                        </label>

                        {locations.length === 0 && (
                            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-700">
                                Receiving is unavailable until at least one active inventory location is configured. Your Admin access remains organization-wide; an operational location is still required to record where these units were received.
                            </p>
                        )}

                        <div className="flex justify-end gap-2 border-t pt-4">
                            <button
                                type="button"
                                onClick={() => setShowReceiveForm(false)}
                                className="rounded-lg border px-4 py-2 text-sm"
                            >
                                Close
                            </button>

                            <button
                                type="submit"
                                disabled={busy || locations.length === 0 || receiveItems.length === 0}
                                className="rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                            >
                                {busy ? "Processing..." : "Confirm Receiving"}
                            </button>
                        </div>
                    </form>
                </div>
            )}


            <div className="flex flex-wrap gap-2 border-b">
                <button
                    onClick={() => {
                        setTab("purchases");
                        setSearch("");
                    }}
                    className={`border-b-2 px-4 py-3 text-sm font-semibold ${tab === "purchases"
                        ? "border-[#176b50] text-[#176b50]"
                        : "border-transparent text-gray-500"
                        }`}
                >
                    Purchase Orders
                </button>
                <button
                    onClick={() => {
                        setTab("suppliers");
                        setSearch("");
                    }}
                    className={`border-b-2 px-4 py-3 text-sm font-semibold ${tab === "suppliers"
                        ? "border-[#176b50] text-[#176b50]"
                        : "border-transparent text-gray-500"
                        }`}
                >
                    Suppliers
                </button>
            </div>

            <section className="rounded-xl border bg-white p-5">
                <div className="purchase-search">
                    <div className="sr-only">
                        <h2 className="text-lg font-semibold">
                            {tab === "purchases" ? "Purchase Orders" : "Supplier Directory"}
                        </h2>
                        <p className="text-sm text-gray-500">
                            {tab === "purchases"
                                ? "Review and manage purchasing activity."
                                : "View and maintain supplier information."}
                        </p>
                    </div>

                    <input
                        aria-label={tab === "purchases" ? "Search purchase or supplier" : "Search supplier"}
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder={
                            tab === "purchases"
                                ? "Search purchase or supplier..."
                                : "Search supplier..."
                        }
                        className="w-full rounded-lg border px-4 py-2 text-sm sm:max-w-xs"
                    />
                </div>

                {tab === "purchases" && (
                    <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <select
                            value={statusFilter}
                            onChange={(event) => setStatusFilter(event.target.value)}
                            className="rounded-lg border px-3 py-2 text-sm"
                        >
                            <option value="all">All statuses</option>
                            <option value="Draft">Draft</option>
                            <option value="Submitted">Submitted</option>
                            <option value="Partially Received">Partially Received</option>
                            <option value="Received">Received</option>
                            <option value="Cancelled">Cancelled</option>
                        </select>

                        <select
                            value={supplierFilter}
                            onChange={(event) => setSupplierFilter(event.target.value)}
                            className="rounded-lg border px-3 py-2 text-sm"
                        >
                            <option value="all">All suppliers</option>
                            {suppliers.map((supplier) => (
                                <option key={supplier.id} value={String(supplier.id)}>
                                    {supplier.name}
                                </option>
                            ))}
                        </select>
                    </div>
                )}

                {loading ? (
                    <p className="py-10 text-center text-sm text-gray-500">
                        Loading records...
                    </p>
                ) : tab === "purchases" ? (
                    !can("purchases.view") ? (
                        <p className="py-10 text-center text-sm text-gray-500">
                            You do not have permission to view purchase orders.
                        </p>
                    ) : filteredPurchases.length === 0 ? (
                        <p className="py-10 text-center text-sm text-gray-500">
                            No purchase orders found.
                        </p>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[720px] text-left text-sm">
                                <thead>
                                    <tr className="border-b text-gray-500">
                                        <th className="p-3">Purchase ID</th>
                                        <th className="p-3">Supplier</th>
                                        <th className="p-3">Date</th>
                                        <th className="p-3">Receiving</th>
                                        <th className="p-3">Total</th>
                                        <th className="p-3">Status</th>
                                        <th className="p-3">Action</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredPurchases.map((purchase) => (
                                        <tr key={purchase.id} className="border-b last:border-0">
                                            <td className="p-3 font-semibold">PO-{purchase.id}</td>
                                            <td className="p-3">
                                                {purchase.suppliers?.name || "Unknown supplier"}
                                            </td>
                                            <td className="p-3">{dateLabel(purchase.purchase_date)}</td>
                                            <td className="p-3">
                                                <Progress po={purchase}/>
                                            </td>
                                            <td className="p-3 font-medium">
                                                {money(purchaseTotal(purchase))}
                                            </td>
                                            <td className="p-3">
                                                <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold">
                                                    {purchase.status}
                                                </span>
                                            </td>
                                            <td className="p-3">
                                                <button
                                                    onClick={() => openPurchase(purchase)}
                                                    className="font-semibold text-[#176b50] hover:underline"
                                                >
                                                    View details
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )
                ) : !can("suppliers.view") ? (
                    <p className="py-10 text-center text-sm text-gray-500">
                        You do not have permission to view suppliers.
                    </p>
                ) : filteredSuppliers.length === 0 ? (
                    <p className="py-10 text-center text-sm text-gray-500">
                        No suppliers found.
                    </p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[700px] text-left text-sm">
                            <thead>
                                <tr className="border-b text-gray-500">
                                    <th className="p-3">Supplier</th>
                                    <th className="p-3">Contact Person</th>
                                    <th className="p-3">Phone</th>
                                    <th className="p-3">Email</th>
                                    <th className="p-3">Status</th>
                                    <th className="p-3">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredSuppliers.map((supplier) => (
                                    <tr key={supplier.id} className="border-b last:border-0">
                                        <td className="p-3 font-semibold">{supplier.name}</td>
                                        <td className="p-3">{supplier.contact_person || "—"}</td>
                                        <td className="p-3">{supplier.phone || "—"}</td>
                                        <td className="p-3">{supplier.email || "—"}</td>
                                        <td className="p-3">
                                            <span
                                                className={`rounded-full px-3 py-1 text-xs font-semibold ${supplier.is_active
                                                    ? "bg-green-100 text-green-700"
                                                    : "bg-gray-100 text-gray-600"
                                                    }`}
                                            >
                                                {supplier.is_active ? "Active" : "Archived"}
                                            </span>
                                        </td>
                                        <td className="p-3">
                                            <div className="flex gap-3">
                                                {can("suppliers.update") && (
                                                    <button
                                                        onClick={() => openSupplierForm(supplier)}
                                                        className="font-semibold text-[#176b50] hover:underline"
                                                    >
                                                        Edit
                                                    </button>
                                                )}
                                                {can("suppliers.archive") && (
                                                    <button
                                                        onClick={() => toggleSupplier(supplier)}
                                                        className="font-semibold text-gray-600 hover:underline"
                                                    >
                                                        {supplier.is_active ? "Archive" : "Activate"}
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>

            {showSupplierForm && (
                <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4">
                    <form
                        onSubmit={saveSupplier}
                        className="my-8 w-full max-w-xl space-y-4 rounded-xl bg-white p-6 shadow-xl"
                    >
                        <div className="flex items-center justify-between">
                            <h2 className="text-xl font-bold">
                                {editingSupplier ? "Edit Supplier" : "Add Supplier"}
                            </h2>
                            <button
                                type="button"
                                onClick={() => setShowSupplierForm(false)}
                                className="text-xl text-gray-500"
                            >
                                ×
                            </button>
                        </div>

                        {(
                            [
                                ["name", "Supplier Name", true],
                                ["contact_person", "Contact Person", false],
                                ["phone", "Phone Number", false],
                                ["email", "Email Address", false],
                            ] as const
                        ).map(([field, label, required]) => (
                            <label key={String(field)} className="block space-y-1">
                                <span className="text-sm font-medium">{String(label)}</span>
                                <input
                                    required={Boolean(required)}
                                    type={field === "email" ? "email" : "text"}
                                    value={supplierForm[field as keyof typeof supplierForm]}
                                    onChange={(event) =>
                                        setSupplierForm((current) => ({
                                            ...current,
                                            [field]: event.target.value,
                                        }))
                                    }
                                    className="w-full rounded-lg border px-3 py-2 text-sm"
                                />
                            </label>
                        ))}

                        <label className="block space-y-1">
                            <span className="text-sm font-medium">Address</span>
                            <textarea
                                rows={3}
                                value={supplierForm.address}
                                onChange={(event) =>
                                    setSupplierForm((current) => ({
                                        ...current,
                                        address: event.target.value,
                                    }))
                                }
                                className="w-full rounded-lg border px-3 py-2 text-sm"
                            />
                        </label>

                        <div className="flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setShowSupplierForm(false)}
                                className="rounded-lg border px-4 py-2 text-sm"
                            >
                                Cancel
                            </button>
                            <button
                                disabled={busy}
                                className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b] disabled:opacity-50"
                            >
                                {busy ? "Saving..." : "Save Supplier"}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {showPurchaseForm && (
                <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4">
                    <form
                        onSubmit={createPurchase}
                        className="my-8 max-h-[90vh] w-full max-w-3xl space-y-4 overflow-y-auto rounded-xl bg-white p-6 shadow-xl"
                    >
                        <div className="flex items-center justify-between">
                            <h2 className="text-xl font-bold">Create Draft Purchase</h2>
                            <button
                                type="button"
                                onClick={() => setShowPurchaseForm(false)}
                                className="text-xl text-gray-500"
                            >
                                ×
                            </button>
                        </div>

                        {(activeSuppliers.length === 0 || variants.length === 0) && <div role="status" className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                            <strong>Purchase prerequisites are missing</strong>
                            {activeSuppliers.length === 0 && <p>Add an active supplier before creating a purchase order.</p>}
                            {variants.length === 0 && <p>Add an active product variant before adding purchase items.</p>}
                        </div>}

                        <div className="grid gap-4 sm:grid-cols-2">
                            <label className="space-y-1">
                                <span className="text-sm font-medium">Supplier</span>
                                <select
                                    required
                                    value={purchaseSupplier}
                                    onChange={(event) => setPurchaseSupplier(event.target.value)}
                                    className="w-full rounded-lg border px-3 py-2 text-sm"
                                >
                                    <option value="">Select supplier</option>
                                    {activeSuppliers.map((supplier) => (
                                        <option key={supplier.id} value={String(supplier.id)}>
                                            {supplier.name}
                                        </option>
                                    ))}
                                </select>
                            </label>

                            <label className="space-y-1">
                                <span className="text-sm font-medium">Purchase Date</span>
                                <input
                                    type="date"
                                    required
                                    value={purchaseDate}
                                    onChange={(event) => setPurchaseDate(event.target.value)}
                                    className="w-full rounded-lg border px-3 py-2 text-sm"
                                />
                            </label>
                        </div>

                        <div className="space-y-3">
                            <div className="flex items-center justify-between">
                                <h3 className="font-semibold">Purchase Items</h3>
                                <button
                                    type="button"
                                    onClick={() =>
                                        setDraftItems((current) => [
                                            ...current,
                                            { variant_id: 0, quantity: 1, unit_cost: "" },
                                        ])
                                    }
                                    className="text-sm font-semibold text-[#176b50]"
                                >
                                    + Add Item
                                </button>
                            </div>

                            {draftItems.map((item, index) => (
                                <div
                                    key={index}
                                    className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_100px_130px_auto]"
                                >
                                    <select
                                        required
                                        value={item.variant_id || ""}
                                        onChange={(event) =>
                                            updateDraftItem(
                                                index,
                                                "variant_id",
                                                Number(event.target.value)
                                            )
                                        }
                                        className="min-w-0 rounded-lg border px-2 py-2 text-sm"
                                    >
                                        <option value="">Select product / SKU</option>
                                        {variants.map((variant) => (
                                            <option key={variant.id} value={variant.id}>
                                                {variant.products?.name || "Product"} — {variant.sku}
                                                {variant.size ? ` / ${variant.size}` : ""}
                                                {variant.color ? ` / ${variant.color}` : ""}
                                            </option>
                                        ))}
                                    </select>

                                    <input
                                        required
                                        type="number"
                                        min="1"
                                        value={item.quantity}
                                        onChange={(event) =>
                                            updateDraftItem(index, "quantity", Number(event.target.value))
                                        }
                                        className="rounded-lg border px-2 py-2 text-sm"
                                        placeholder="Qty"
                                    />

                                    <input
                                        required
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        value={item.unit_cost}
                                        onChange={(event) =>
                                            updateDraftItem(index, "unit_cost", event.target.value)
                                        }
                                        className="rounded-lg border px-2 py-2 text-sm"
                                        placeholder="Unit cost"
                                    />

                                    <button
                                        type="button"
                                        disabled={draftItems.length === 1}
                                        onClick={() =>
                                            setDraftItems((current) =>
                                                current.filter((_, i) => i !== index)
                                            )
                                        }
                                        className="px-2 text-sm text-red-600 disabled:opacity-30"
                                    >
                                        Remove
                                    </button>
                                </div>
                            ))}
                        </div>

                        <label className="block space-y-1">
                            <span className="text-sm font-medium">Notes</span>
                            <textarea
                                rows={2}
                                value={purchaseNotes}
                                onChange={(event) => setPurchaseNotes(event.target.value)}
                                className="w-full rounded-lg border px-3 py-2 text-sm"
                            />
                        </label>

                        <div className="flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setShowPurchaseForm(false)}
                                className="rounded-lg border px-4 py-2 text-sm"
                            >
                                Cancel
                            </button>
                            <button
                                disabled={busy || activeSuppliers.length === 0 || variants.length === 0}
                                className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b] disabled:opacity-50"
                            >
                                {busy ? "Creating..." : "Create Draft"}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {selectedPurchase && (
                <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4">
                    <div className="my-8 max-h-[90vh] w-full max-w-3xl space-y-5 overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <p className="text-xs font-semibold uppercase text-gray-500">
                                    Purchase Order
                                </p>
                                <h2 className="text-xl font-bold">PO-{selectedPurchase.id}</h2><Progress po={selectedPurchase}/>
                                <p className="text-sm text-gray-500">
                                    {selectedPurchase.suppliers?.name || "Supplier"} ·{" "}
                                    {dateLabel(selectedPurchase.purchase_date)}
                                </p>
                            </div>
                            <button
                                onClick={() => setSelectedPurchase(null)}
                                className="text-xl text-gray-500"
                            >
                                ×
                            </button>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <span className="rounded-full bg-gray-100 px-3 py-1 text-sm font-semibold">
                                {selectedPurchase.status}
                            </span>
                            <strong>{money(purchaseTotal(selectedPurchase))}</strong>
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[520px] text-left text-sm">
                                <thead>
                                    <tr className="border-b text-gray-500">
                                        <th className="p-2">Product / SKU</th>
                                        <th className="p-2">Quantity</th>
                                        <th className="p-2">Unit Cost</th>
                                        <th className="p-2">Subtotal</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {(selectedPurchase.purchase_items || []).map((item) => {
                                        const variant = variantById.get(item.variant_id);
                                        return (
                                            <tr key={item.id} className="border-b">
                                                <td className="p-2">
                                                    <p className="font-medium">
                                                        {variant?.products?.name || `Variant #${item.variant_id}`}
                                                    </p>
                                                    <p className="text-xs text-gray-500">
                                                        {variant?.sku || "SKU unavailable"}
                                                    </p>
                                                </td>
                                                <td className="p-2">{item.quantity}</td>
                                                <td className="p-2">{money(Number(item.unit_cost))}</td>
                                                <td className="p-2">
                                                    {money(item.quantity * Number(item.unit_cost))}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {selectedPurchase.notes && (
                            <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600">
                                Notes: {selectedPurchase.notes}
                            </p>
                        )}

                        {selectedPurchase.status === "Draft" && can("purchases.edit_draft") && (
                            <p className="text-sm text-gray-500">
                                This draft can be edited through the purchasing workflow. Submission locks the draft for editing.
                            </p>
                        )}

                        <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
                            {selectedPurchase.status === "Draft" &&
                                can("purchases.create") && (
                                    <button
                                        disabled={busy}
                                        onClick={() => purchaseAction(selectedPurchase, "submit")}
                                        className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b]"
                                    >
                                        Submit Purchase
                                    </button>
                                )}

                            {["Submitted", "Partially Received"].includes(
                                selectedPurchase.status
                            ) &&
                                can("purchases.receive") && (
                                    <button
                                        disabled={busy}
                                        onClick={() => openReceiveForm(selectedPurchase)}
                                        className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b]"
                                    >
                                        Receive Items
                                    </button>
                                )}

                            {["Draft", "Submitted"].includes(selectedPurchase.status) &&
                                can("purchases.cancel") && (
                                    <button
                                        disabled={busy}
                                        onClick={() => purchaseAction(selectedPurchase, "cancel")}
                                        className="rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-600"
                                    >
                                        Cancel Purchase
                                    </button>
                                )}
                        </div>
                    </div>
                </div>
            )}

        </div>
    );
}
