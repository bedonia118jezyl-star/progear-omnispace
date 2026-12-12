"use client";

import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";

const API_URL = process.env.NEXT_PUBLIC_API_URL;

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

export default function InventoryPage() {
    const [locations, setLocations] = useState<InventoryLocation[]>([]);
    const [stock, setStock] = useState<InventoryStock[]>([]);
    const [movements, setMovements] = useState<InventoryMovement[]>([]);

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [searchTerm, setSearchTerm] = useState("");
    const [selectedLocation, setSelectedLocation] = useState("all");
    const [stockStatus, setStockStatus] = useState("all");

    useEffect(() => {
        async function loadInventory() {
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

                const [locationsResponse, stockResponse, movementsResponse] =
                    await Promise.all([
                        fetch(`${API_URL}/inventory/locations`, { headers }),
                        fetch(`${API_URL}/inventory/stock`, { headers }),
                        fetch(`${API_URL}/inventory/movements`, { headers }),
                    ]);

                if (
                    !locationsResponse.ok ||
                    !stockResponse.ok ||
                    !movementsResponse.ok
                ) {
                    throw new Error("Unable to retrieve inventory data.");
                }

                const [locationsData, stockData, movementsData] =
                    await Promise.all([
                        locationsResponse.json(),
                        stockResponse.json(),
                        movementsResponse.json(),
                    ]);

                setLocations(locationsData);
                setStock(stockData);
                setMovements(movementsData);
            } catch (err) {
                setError(
                    err instanceof Error
                        ? err.message
                        : "Failed to load inventory."
                );
            } finally {
                setLoading(false);
            }
        }

        loadInventory();
    }, []);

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
            (stockStatus === "out-of-stock" && available === 0);

        return matchesSearch && matchesLocation && matchesStatus;
    });

    const lowStockItems = stock.filter((item) => {
        const available =
            item.quantity_on_hand - item.quantity_reserved;

        return available <= 5;
    });

    const outOfStockItems = lowStockItems.filter((item) => {
        const available =
            item.quantity_on_hand - item.quantity_reserved;

        return available === 0;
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
            <div>
                <h1 className="text-2xl font-bold">Inventory Management</h1>
                <p className="text-sm text-gray-500">
                    Monitor stock levels and inventory movements.
                </p>
            </div>

            {error && (
                <div className="rounded-lg bg-red-50 p-4 text-red-700">
                    {error}
                </div>
            )}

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
                            Products that need inventory attention.
                        </p>
                    </div>

                    <span className="rounded-full bg-red-100 px-3 py-1 text-sm font-medium text-red-700">
                        {loading ? "—" : lowStockItems.length} Alerts
                    </span>
                </div>

                {loading ? (
                    <p className="text-sm text-gray-500">Checking stock levels...</p>
                ) : lowStockItems.length === 0 ? (
                    <div className="rounded-lg bg-green-50 p-4 text-sm text-green-700">
                        All stock levels are healthy. No alerts at this time.
                    </div>
                ) : (
                    <div className="space-y-3">
                        {lowStockItems.map((item) => {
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
                                            {item.inventory_locations?.name || "Unknown Location"}
                                        </p>
                                    </div>

                                    <span
                                        className={`rounded-full px-3 py-1 text-xs font-semibold ${available === 0
                                                ? "bg-red-100 text-red-700"
                                                : "bg-amber-100 text-amber-700"
                                            }`}
                                    >
                                        {available === 0
                                            ? "Out of Stock"
                                            : `${available} Available`}
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            <div className="rounded-xl border bg-white p-5">
                <h2 className="mb-4 text-lg font-semibold">Stock Levels</h2>
                <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-3">
                    <input
                        type="text"
                        placeholder="Search product or SKU..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="rounded-lg border px-4 py-2 text-sm"
                    />

                    <select
                        value={selectedLocation}
                        onChange={(e) => setSelectedLocation(e.target.value)}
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
                        value={stockStatus}
                        onChange={(e) => setStockStatus(e.target.value)}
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
                                {filteredStock.map((item) => (
                                    <tr
                                        key={`${item.variant_id}-${item.location_id}`}
                                        className="border-b"
                                    >
                                        <td className="p-3 font-medium">
                                            {item.product_variants?.products?.name || "Unknown"}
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
                    Recent Inventory Movements
                </h2>

                {movements.length === 0 ? (
                    <p className="text-gray-500">No inventory movements found.</p>
                ) : (
                    <div className="space-y-3">
                        {movements.slice(0, 5).map((movement) => (
                            <div
                                key={movement.id}
                                className="flex justify-between border-b pb-3 text-sm"
                            >
                                <div>
                                    <p className="font-medium">{movement.movement_type}</p>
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