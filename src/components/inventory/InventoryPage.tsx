"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import ProductArtwork from "../ProductArtwork";
import ManagerDialog from "../ui/ManagerDialog";

const API_URL = process.env.NEXT_PUBLIC_API_URL;
const NO_PERMISSIONS: string[] = [];

type InventoryLocation = {
    id: number;
    name: string;
    code: string;
    location_type: "Warehouse" | "Store";
    address: string | null;
    is_active: boolean;
};

type InventoryStock = {
    variant_id: number;
    location_id: number;
    quantity_on_hand: number;
    quantity_reserved: number;
    updated_at: string;
    inventory_locations: InventoryLocation;
    product_variants: {
        id: number;
        sku: string;
        size: string | null;
        color: string | null;
        products: {
            id: number;
            name: string;
            slug: string;
        };
    };
};

type InventoryMovement = {
    id: number;
    variant_id: number;
    location_id: number;
    movement_type: string;
    quantity_change: number;
    notes: string | null;
    created_at: string;
};

type InventoryVariantOption = { image_url?:string; id: number; sku: string; name: string; is_active?: boolean };

export default function InventoryPage({ permissions = NO_PERMISSIONS }: { permissions?: string[] }) {
    const [locations, setLocations] = useState<InventoryLocation[]>([]);
    const [stock, setStock] = useState<InventoryStock[]>([]);
    const [movements, setMovements] = useState<InventoryMovement[]>([]);
    const [catalogVariants, setCatalogVariants] = useState<InventoryVariantOption[]>([]);

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [searchTerm, setSearchTerm] = useState("");
    const [selectedLocation, setSelectedLocation] = useState("all");
    const [stockStatus, setStockStatus] = useState("all");
    const [notice, setNotice] = useState("");
    const [busy, setBusy] = useState(false);
    const [action, setAction] = useState<"adjust" | "transfer" | null>(null);
    const [variantId, setVariantId] = useState("");
    const [locationId, setLocationId] = useState("");
    const [sourceLocationId, setSourceLocationId] = useState("");
    const [destinationLocationId, setDestinationLocationId] = useState("");
    const [quantity, setQuantity] = useState("");
    const [movementType, setMovementType] = useState<"Adjustment" | "Damage">("Adjustment");
    const [notes, setNotes] = useState("");

    const loadInventory = useCallback(async () => {
            await Promise.resolve();
            try {
                setLoading(true);
                setError("");

                if (!API_URL) {
                    throw new Error("API URL is not configured.");
                }

                const { data: sessionData, error: sessionError } =
                    await supabase.auth.getSession();

                if (sessionError) throw sessionError;

                const token = sessionData.session?.access_token;

                if (!token) {
                    throw new Error("Authentication required.");
                }

                const headers = {
                    Authorization: `Bearer ${token}`,
                };

                const [locationsResponse, stockResponse] = await Promise.all([
                    fetch(`${API_URL}/inventory/locations`, { headers }),
                    fetch(`${API_URL}/inventory/stock`, { headers }),
                ]);

                if (
                    !locationsResponse.ok ||
                    !stockResponse.ok
                ) {
                    throw new Error("Unable to retrieve inventory data.");
                }

                const [locationsData, stockData] = await Promise.all([
                    locationsResponse.json(),
                    stockResponse.json(),
                ]);

                const catalog: { image_url?:string; product_variants?: { id: number; sku: string; is_active?: boolean }[]; name: string }[] = [];
                for (let offset = 0; ; offset += 100) {
                    const productsResponse = await fetch(`${API_URL}/products/?offset=${offset}&page_size=100`, { cache: "no-store" });
                    if (!productsResponse.ok) throw new Error("Unable to retrieve product variants for inventory.");
                    const page = await productsResponse.json();
                    if (!Array.isArray(page)) break;
                    catalog.push(...page);
                    if (page.length < 100) break;
                }

                let movementsData: InventoryMovement[] = [];
                if (permissions.includes("*") || permissions.includes("inventory.movements.view")) {
                    const movementsResponse = await fetch(`${API_URL}/inventory/movements?limit=100`, { headers });
                    if (movementsResponse.ok) movementsData = await movementsResponse.json();
                }

                setLocations(locationsData);
                setStock(stockData);
                setMovements(movementsData);
                setCatalogVariants(catalog.flatMap(product => (product.product_variants || []).filter(variant => variant.is_active !== false).map(variant => ({ id: variant.id, sku: variant.sku, name: product.name,image_url:product.image_url, is_active: variant.is_active }))));
            } catch (err) {
                setError(
                    err instanceof Error
                        ? err.message
                        : "Failed to load inventory."
                );
            } finally {
                setLoading(false);
            }
        }, [permissions]);

    useEffect(() => {
        const task = window.setTimeout(() => void loadInventory(), 0);
        return () => window.clearTimeout(task);
    }, [loadInventory]);

    const variants = useMemo(() => {
        return [...catalogVariants].sort((a, b) => a.name.localeCompare(b.name) || a.sku.localeCompare(b.sku));
    }, [catalogVariants]);
    const stockedLocationIds = useMemo(() => new Set(stock.filter(item => String(item.variant_id) === variantId).map(item => item.location_id)), [stock, variantId]);

    async function submitStockAction(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!action || !API_URL) return;
        setBusy(true); setError(""); setNotice("");
        try {
            const { data, error: sessionError } = await supabase.auth.getSession();
            if (sessionError) throw sessionError;
            const token = data.session?.access_token;
            if (!token) throw new Error("Authentication required.");
            const isTransfer = action === "transfer";
            const payload = isTransfer
                ? { variant_id: Number(variantId), source_location_id: Number(sourceLocationId), destination_location_id: Number(destinationLocationId), quantity: Number(quantity), notes: notes.trim() || null }
                : { variant_id: Number(variantId), location_id: Number(locationId), quantity_change: Number(quantity), movement_type: movementType, notes: notes.trim() || null };
            const actionLabel = isTransfer
                ? `Transfer ${quantity} units from ${locations.find(item => String(item.id) === sourceLocationId)?.name} to ${locations.find(item => String(item.id) === destinationLocationId)?.name}`
                : `${movementType === "Damage" ? "Record damage of" : "Adjust stock by"} ${quantity} units`;
            if (!window.confirm(`${actionLabel} for ${variants.find(item => String(item.id) === variantId)?.sku}?`)) return;
            const response = await fetch(`${API_URL}/inventory/${action}`, {
                method: "POST",
                headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            const body = await response.json();
            if (!response.ok) throw new Error(body.detail || "Unable to update stock.");
            setAction(null); setQuantity(""); setNotes("");
            setNotice(isTransfer ? "Stock transfer recorded." : "Stock adjustment recorded.");
            await loadInventory();
        } catch (err) {
            setError(err instanceof Error ? err.message : "Unable to update stock.");
        } finally { setBusy(false); }
    }

    const [page,setPage]=useState(0);
    const [order,setOrder]=useState("Availability");
    const [expanded,setExpanded]=useState(false);
    const [movementFilter,setMovementFilter]=useState("");
    const active=new Map(catalogVariants.map(v=>[v.id,v]));
    const free=(row:InventoryStock)=>row.quantity_on_hand-row.quantity_reserved;
    const actionable=(row:InventoryStock)=>active.has(row.variant_id)&&row.inventory_locations?.is_active;
    const sources=new Map<number,InventoryStock>();
    for(const row of stock)if(actionable(row)&&free(row)>5)sources.set(row.variant_id,row);
    const advice=(row:InventoryStock)=>{
        const donor=sources.get(row.variant_id);
        return donor?"Check transfer from "+donor.inventory_locations.name+" · "+(free(donor)-5)+" above threshold":"Review replenishment";
    };
    const filteredStock = stock.filter((item) => {
        const productName = item.product_variants?.products?.name || "";
        const sku = item.product_variants?.sku || "";
        const available = item.quantity_on_hand - item.quantity_reserved;

        const matchesSearch =
            productName.toLowerCase().includes(searchTerm.toLowerCase()) ||
            sku.toLowerCase().includes(searchTerm.toLowerCase());

        const matchesLocation =
            selectedLocation === "all" ||
            String(item.location_id) === selectedLocation;

        const matchesStatus =
            stockStatus === "all" ||
            (stockStatus === "in-stock" && available > 0) ||
            (stockStatus === "low-stock" && available > 0 && available <= 5) ||
            (stockStatus === "out-of-stock" && available <= 0);

        return matchesSearch && matchesLocation && matchesStatus && (stockStatus==="all"||actionable(item));
    });

    filteredStock.sort((a,b)=>order==="Availability"?free(a)-free(b):String(a.product_variants?.sku).localeCompare(String(b.product_variants?.sku)));
    const cursor=Math.min(page,Math.max(0,Math.ceil(filteredStock.length/25)-1));
    const lowStockItems = stock.filter((item) => {
        const available =
            item.quantity_on_hand - item.quantity_reserved;

        return actionable(item)&&available <= 5;
    });

    const totalStock = stock.reduce(
        (sum, item) => sum + item.quantity_on_hand,
        0
    );

    const totalReserved = stock.reduce(
        (sum, item) => sum + item.quantity_reserved,
        0
    );

    const totalAvailable = totalStock - totalReserved;

    return (
        <div className="space-y-6 p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold">Inventory Management</h1>
                <p className="text-sm text-gray-500">
                    Monitor stock levels and inventory movements.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(permissions.includes("*") || permissions.includes("inventory.adjust")) && <button type="button" onClick={() => { setAction("adjust"); setVariantId(""); setLocationId(""); }} className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b]">Adjust stock</button>}
                {(permissions.includes("*") || permissions.includes("inventory.transfer")) && <button type="button" onClick={() => { setAction("transfer"); setVariantId(""); setSourceLocationId(""); setDestinationLocationId(""); }} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Transfer stock</button>}
                <button type="button" onClick={() => void loadInventory()} disabled={loading} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">Refresh</button>
              </div>
            </div>

            {error && (
                <div className="rounded-lg bg-red-50 p-4 text-red-700">
                    {error}
                </div>
            )}
            {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

            {action && <ManagerDialog title={action === "adjust" ? "Adjust stock" : "Transfer stock"} onClose={() => setAction(null)} widthClass="max-w-xl">
              <form onSubmit={submitStockAction} className="space-y-4">
                <div><p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Inventory control</p><p className="mt-1 text-sm text-slate-500">This action updates the stock ledger and records a movement.</p>{!locations.length && <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="status">No active inventory locations are configured. Add an approved location before recording stock movements.</p>}{locations.length > 0 && !variants.length && <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="status">No active product variants are available. Add catalog variants before recording stock movements.</p>}</div>
                <label className="block space-y-1 text-sm font-medium">Product variant<select required value={variantId} onChange={e => setVariantId(e.target.value)} className="w-full rounded-lg border px-3 py-2"><option value="">Choose SKU</option>{variants.map(variant => <option key={variant.id} value={variant.id}>{variant.sku} · {variant.name}</option>)}</select></label>
                {variantId && stockedLocationIds.size === 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">No inventory record exists for this SKU yet. Receive it through a purchase order before adjusting or transferring stock.</p>}
                {action === "adjust" ? <>
                  <label className="block space-y-1 text-sm font-medium">Location<select required value={locationId} onChange={e => setLocationId(e.target.value)} className="w-full rounded-lg border px-3 py-2"><option value="">Choose location</option>{locations.filter(location => stockedLocationIds.has(location.id)).map(location => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
                  <label className="block space-y-1 text-sm font-medium">Movement type<select value={movementType} onChange={e => setMovementType(e.target.value as "Adjustment" | "Damage")} className="w-full rounded-lg border px-3 py-2"><option value="Adjustment">Stock correction</option><option value="Damage">Damaged goods</option></select></label>
                  <label className="block space-y-1 text-sm font-medium">Quantity change<input required type="number" step="1" value={quantity} onChange={e => setQuantity(e.target.value)} placeholder={movementType === "Damage" ? "Use a negative number" : "Positive to add, negative to remove"} className="w-full rounded-lg border px-3 py-2"/><span className="text-xs font-normal text-slate-500">{movementType === "Damage" ? "Enter a negative quantity for damaged stock." : "Use a positive value to add stock or a negative value to remove it."}</span></label>
                </> : <>
                  <label className="block space-y-1 text-sm font-medium">From location<select required value={sourceLocationId} onChange={e => setSourceLocationId(e.target.value)} className="w-full rounded-lg border px-3 py-2"><option value="">Choose source</option>{locations.filter(location => stockedLocationIds.has(location.id)).map(location => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
                  <label className="block space-y-1 text-sm font-medium">To location<select required value={destinationLocationId} onChange={e => setDestinationLocationId(e.target.value)} className="w-full rounded-lg border px-3 py-2"><option value="">Choose destination</option>{locations.filter(location => stockedLocationIds.has(location.id) && String(location.id) !== sourceLocationId).map(location => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
                  <label className="block space-y-1 text-sm font-medium">Quantity<input required type="number" min="1" step="1" value={quantity} onChange={e => setQuantity(e.target.value)} className="w-full rounded-lg border px-3 py-2"/></label>
                </>}
                <label className="block space-y-1 text-sm font-medium">Notes <span className="font-normal text-slate-500">(optional)</span><textarea value={notes} onChange={e => setNotes(e.target.value)} maxLength={500} rows={3} className="w-full rounded-lg border px-3 py-2"/></label>
                <div className="flex justify-end gap-2"><button type="button" onClick={() => setAction(null)} className="rounded-lg border px-4 py-2 text-sm font-semibold">Cancel</button><button type="submit" disabled={busy || !variantId || (action === "adjust" ? !locationId || !quantity || Number(quantity) === 0 || (movementType === "Damage" && Number(quantity) >= 0) : !sourceLocationId || !destinationLocationId || !quantity || Number(quantity) <= 0 || sourceLocationId === destinationLocationId)} className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b] disabled:opacity-50">{busy ? "Saving…" : action === "adjust" ? "Save adjustment" : "Record transfer"}</button></div>
              </form>
            </ManagerDialog>}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
                {[
                    { label: "Total Stock", value: totalStock },
                    { label: "Reserved Stock", value: totalReserved },
                    { label: "Available Stock", value: totalAvailable },
                    { label: "Active Locations", value: locations.length },
                ].map((item) => (
                    <div key={item.label} className="rounded-xl border bg-white p-5">
                        <p className="text-sm text-gray-500">{item.label}</p>
                        <p className="mt-2 text-2xl font-bold">
                            {loading ? "—" : item.value.toLocaleString("en-PH")}
                        </p>
                    </div>
                ))}
            </div>

            <div className="rounded-xl border bg-white p-5">
                <div className="mb-4 flex items-center justify-between">
                    <div>
                        <h2 className="text-lg font-semibold">Stock Alerts</h2>
                        <p className="text-sm text-gray-500">
                            Active variants with 0–5 free units per location. Check other sites before reordering.
                        </p>
                    </div>

                    <span className="rounded-full bg-red-100 px-3 py-1 text-sm font-medium text-red-700">
                        {loading ? "—" : lowStockItems.length} Location alerts
                    </span>
                </div>

                {loading ? (
                    <p className="text-sm text-gray-500">Checking stock levels...</p>
                ) : stock.length === 0 ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="status">
                        <strong>No inventory records yet.</strong> Receive sellable product variants into an active location before this panel can assess stock health.
                    </div>
                ) : lowStockItems.length === 0 ? (
                    <div className="rounded-lg bg-green-50 p-4 text-sm text-green-700">
                        No active variant-location alerts.
                    </div>
                ) : (
                    <div className="space-y-3">
                        {lowStockItems.length>3&&<button className="ops-link" onClick={()=>setExpanded(!expanded)}>{expanded?"Show fewer":"Browse all alerts"}</button>}
                        <div className="stock-exceptions" style={expanded ? {maxHeight:360,overflow:"auto"} : undefined}>{lowStockItems.slice(0,expanded?undefined:3).map((item) => {
                            const available =
                                item.quantity_on_hand - item.quantity_reserved;

                            return (
                                <div
                                    key={`${item.variant_id}-${item.location_id}`}
                                    className="flex items-center justify-between rounded-lg border p-3"
                                >
                                    <div>
                                        <p className="font-medium">
                                            {item.product_variants?.products?.name || "Unknown Product"}
                                        </p>
                                        <p className="text-sm text-gray-500">
                                            {item.product_variants?.sku || "—"} ·{" "}
                                            {item.inventory_locations?.name || "Unknown Location"} · {advice(item)}
                                        </p>
                                    </div>

                                    <span
                                        className={`rounded-full px-3 py-1 text-xs font-semibold ${available <= 0
                                                ? "bg-red-100 text-red-700"
                                                : "bg-amber-100 text-amber-700"
                                            }`}
                                    >
                                        {available <= 0
                                            ? "Out of Stock"
                                            : `${available} Available`}
                                    </span>
                                </div>
                            );
                        })}</div>
                    </div>
                )}
            </div>

            <div className="rounded-xl border bg-white p-5">
                <h2 className="mb-4 text-lg font-semibold">Stock Levels</h2>
                <div className="ops-strip"><select aria-label="Stock order" value={order} onChange={e=>{setOrder(e.target.value);setPage(0)}}><option>Availability</option><option>SKU</option></select>
                {filteredStock.length} records · Page {cursor+1} of {Math.max(1,Math.ceil(filteredStock.length/25))}
                <button disabled={!cursor} onClick={()=>setPage(cursor-1)}>Previous</button>
                <button disabled={(cursor+1)*25>=filteredStock.length} onClick={()=>setPage(cursor+1)}>Next</button></div>
                <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-3">
                    <input
                        type="text"
                        placeholder="Search product or SKU..."
                        aria-label="Product or SKU" value={searchTerm}
                        onChange={(e) => {setPage(0);setSearchTerm(e.target.value)}}
                        className="rounded-lg border px-4 py-2 text-sm"
                    />

                    <select
                        aria-label="Location filter" value={selectedLocation}
                        onChange={(e) => {setPage(0);setSelectedLocation(e.target.value)}}
                        className="rounded-lg border px-4 py-2 text-sm"
                    >
                        <option value="all">All Locations</option>
                        {locations.map((location) => (
                            <option key={location.id} value={String(location.id)}>
                                {location.name}
                            </option>
                        ))}
                    </select>

                    <select
                        aria-label="Active stock status" value={stockStatus}
                        onChange={(e) => {setPage(0);setStockStatus(e.target.value)}}
                        className="rounded-lg border px-4 py-2 text-sm"
                    >
                        <option value="all">All Stock Status</option>
                        <option value="in-stock">In Stock</option>
                        <option value="low-stock">Low Stock (5 or fewer)</option>
                        <option value="out-of-stock">Out of Stock</option>
                    </select>
                </div>

                {loading ? (
                    <p>Loading inventory...</p>
                ) : filteredStock.length === 0 ? (
                    <p className="text-gray-500">No inventory records found.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b text-gray-500">
                                    <th className="p-3">Product</th>
                                    <th className="p-3">SKU</th>
                                    <th className="p-3">Location</th>
                                    <th className="p-3">On Hand</th>
                                    <th className="p-3">Reserved</th>
                                    <th className="p-3">Available</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredStock.slice(cursor*25,cursor*25+25).map((item) => (
                                    <tr
                                        key={`${item.variant_id}-${item.location_id}`}
                                        className="border-b"
                                    >
                                        <td className="p-3 font-medium">
                                            <ProductArtwork className="ops-thumb" product={{...item.product_variants?.products,image_url:active.get(item.variant_id)?.image_url}}/>
                                            {item.product_variants?.products?.name || "Unknown"}
                                            <small className="block">{[item.product_variants?.size,item.product_variants?.color].filter(Boolean).join(" / ")} {!actionable(item)?"Outside active catalog or location":free(item)<=5?advice(item):""}</small>
                                        </td>
                                        <td className="p-3">
                                            {item.product_variants?.sku || "—"}
                                        </td>
                                        <td className="p-3">
                                            {item.inventory_locations?.name || "Unknown"}
                                        </td>
                                        <td className="p-3">{item.quantity_on_hand}</td>
                                        <td className="p-3">{item.quantity_reserved}</td>
                                        <td className="p-3">
                                            {item.quantity_on_hand - item.quantity_reserved}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            <div className="rounded-xl border bg-white p-5">
                <h2 className="mb-4 text-lg font-semibold">
                    Recent Inventory Movements · latest 100
                </h2>

                <select aria-label="Movement type" value={movementFilter} onChange={e=>setMovementFilter(e.target.value)}><option value="">All movements</option>{Array.from(new Set(movements.map(m=>m.movement_type))).map(t=><option key={t}>{t}</option>)}</select>
                {movements.length === 0 ? (
                    <p className="text-gray-500">No inventory movements found.</p>
                ) : (
                    <div className="space-y-3 max-h-96 overflow-auto">
                        {movements.filter(m=>!movementFilter||movementFilter===m.movement_type).map((movement) => (
                            <div
                                key={movement.id}
                                className="flex justify-between border-b pb-3 text-sm"
                            >
                                <div>
                                    <p className="font-medium">{movement.movement_type} · {active.get(movement.variant_id)?.sku||"Variant #"+movement.variant_id} · {locations.find(l=>l.id===movement.location_id)?.name||"Site #"+movement.location_id}</p><small>{new Date(movement.created_at).toLocaleString("en-PH",{timeZone:"Asia/Manila"})}</small>
                                    <p className="text-gray-500">
                                        {movement.notes || "No notes"}
                                    </p>
                                </div>
                                <span className="font-semibold">
                                    {movement.quantity_change > 0 ? "+" : ""}
                                    {movement.quantity_change}
                                </span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );



}
