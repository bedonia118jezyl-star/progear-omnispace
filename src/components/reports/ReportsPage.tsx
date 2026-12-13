
"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import "./ReportsPage.css";

const API_URL = process.env.NEXT_PUBLIC_API_URL;

type SalesReport = {
    period: {
        start_date: string;
        end_date: string;
    };
    transaction_count: number;
    gross_sales: number;
    successful_refunds: number;
    net_sales_after_refunds: number;
    refund_sale_count: number;
    sales_by_channel: Record<string, number>;
    sales_by_payment_method: Record<string, number>;
    data_note: string;
};


type InventoryReport = {
    period: {
        start_date: string;
        end_date: string;
    };
    stock_snapshot: {
        total_on_hand: number;
        total_reserved: number;
        total_available: number;
        stock_records: number;
        low_stock_count: number;
        out_of_stock_count: number;
        low_stock_threshold: number;
    };
    movement_summary: {
        movement_count: number;
        quantity_in: number;
        quantity_out: number;
        net_quantity_change: number;
        by_type: Record<
            string,
            {
                movement_count: number;
                quantity_in: number;
                quantity_out: number;
                net_quantity: number;
            }
        >;
    };
    low_stock_items: {
        variant_id: number;
        location_id: number;
        product_name: string;
        sku: string;
        location_name: string;
        quantity_on_hand: number;
        quantity_reserved: number;
        quantity_available: number;
    }[];
    recent_movements: {
        id: number;
        product_name: string;
        sku: string;
        location_name: string;
        movement_type: string;
        quantity_change: number;
        notes: string | null;
        created_at: string;
    }[];
    data_note: string;
};


type PurchasingReport = {
    period: {
        start_date: string;
        end_date: string;
    };
    summary: {
        purchase_count: number;
        ordered_units: number;
        received_units: number;
        outstanding_units: number;
        ordered_cost: number;
        received_cost: number;
        outstanding_cost: number;
    };
    by_status: Record<string, {
        purchase_count: number;
        ordered_units: number;
        received_units: number;
        ordered_cost: number;
        received_cost: number;
    }>;
    purchase_orders: {
        purchase_id: number;
        purchase_number: string;
        supplier_id: number;
        purchase_date: string;
        status: string;
        item_count: number;
        ordered_units: number;
        received_units: number;
        outstanding_units: number;
        ordered_cost: number;
        received_cost: number;
    }[];
    data_note: string;
};


function getLocalDate(date: Date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
}

function formatCurrency(value: number) {
    return Number(value || 0).toLocaleString("en-PH", {
        style: "currency",
        currency: "PHP",
        minimumFractionDigits: 2,
    });
}

function BreakdownTable({
    title,
    description,
    data,
}: {
    title: string;
    description: string;
    data: Record<string, number>;
}) {
    const entries = Object.entries(data).sort(
        (a, b) => b[1] - a[1]
    );

    return (
        <section className="panel reports-panel">
            <div className="reports-panel-heading">
                <div>
                    <h3>{title}</h3>
                    <p>{description}</p>
                </div>
            </div>

            {entries.length === 0 ? (
                <div className="reports-empty">
                    No records available for this period.
                </div>
            ) : (
                <div className="reports-table-wrapper">
                    <table className="reports-table">
                        <thead>
                            <tr>
                                <th>Category</th>
                                <th>Amount</th>
                                <th>Share</th>
                            </tr>
                        </thead>
                        <tbody>
                            {entries.map(([name, amount]) => {
                                const total = entries.reduce(
                                    (sum, entry) => sum + entry[1],
                                    0
                                );

                                const percentage =
                                    total > 0 ? (amount / total) * 100 : 0;

                                return (
                                    <tr key={name}>
                                        <td>{name}</td>
                                        <td>{formatCurrency(amount)}</td>
                                        <td>
                                            <div className="reports-share">
                                                <div className="reports-share-track">
                                                    <div
                                                        className="reports-share-fill"
                                                        style={{ width: `${percentage}%` }}
                                                    />
                                                </div>
                                                <span>{percentage.toFixed(1)}%</span>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}

export default function ReportsPage() {
    const today = getLocalDate(new Date());

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 29);

    const [startDate, setStartDate] = useState(
        getLocalDate(thirtyDaysAgo)
    );
    const [endDate, setEndDate] = useState(today);

    const [report, setReport] = useState<SalesReport | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [hasLoaded, setHasLoaded] = useState(false);
    const [inventoryReport, setInventoryReport] =
        useState<InventoryReport | null>(null);
    const [inventoryLoading, setInventoryLoading] = useState(false);
    const [inventoryError, setInventoryError] = useState("");
    const [purchasingReport, setPurchasingReport] =
        useState<PurchasingReport | null>(null);
    const [purchasingLoading, setPurchasingLoading] = useState(false);
    const [purchasingError, setPurchasingError] = useState("");

    const loadReport = useCallback(async () => {
        if (!API_URL) {
            setError("Backend API URL is not configured.");
            return;
        }

        if (!startDate || !endDate) {
            setError("Please select both report dates.");
            return;
        }

        if (startDate > endDate) {
            setError("Start date cannot be later than end date.");
            return;
        }

        setLoading(true);
        setError("");

        try {
            const {
                data: { session },
                error: sessionError,
            } = await supabase.auth.getSession();

            if (sessionError) throw sessionError;

            if (!session?.access_token) {
                throw new Error(
                    "Your session has expired. Please sign in again."
                );
            }

            const params = new URLSearchParams({
                start_date: startDate,
                end_date: endDate,
            });

            const response = await fetch(
                `${API_URL}/reports/sales?${params.toString()}`,
                {
                    headers: {
                        Authorization: `Bearer ${session.access_token}`,
                    },
                    cache: "no-store",
                }
            );

            if (!response.ok) {
                const responseData = await response.json().catch(() => null);

                throw new Error(
                    responseData?.detail ||
                    `Unable to retrieve sales report (${response.status}).`
                );
            }

            const data: SalesReport = await response.json();

            setReport(data);
            setHasLoaded(true);
        } catch (err) {
            setReport(null);
            setError(
                err instanceof Error
                    ? err.message
                    : "Unable to load sales report."
            );
        } finally {
            setLoading(false);
        }
    }, [startDate, endDate]);


    const loadInventoryReport = useCallback(async () => {
        if (!API_URL || !startDate || !endDate || startDate > endDate) {
            setInventoryError("Please check the reporting dates and API configuration.");
            return;
        }

        setInventoryLoading(true);
        setInventoryError("");

        try {
            const {
                data: { session },
                error: sessionError,
            } = await supabase.auth.getSession();

            if (sessionError) throw sessionError;

            if (!session?.access_token) {
                throw new Error("Your session has expired. Please sign in again.");
            }

            const params = new URLSearchParams({
                start_date: startDate,
                end_date: endDate,
            });

            const response = await fetch(
                `${API_URL}/reports/inventory?${params.toString()}`,
                {
                    headers: {
                        Authorization: `Bearer ${session.access_token}`,
                    },
                    cache: "no-store",
                }
            );

            if (!response.ok) {
                const responseData = await response.json().catch(() => null);

                throw new Error(
                    responseData?.detail ||
                    `Unable to retrieve inventory report (${response.status}).`
                );
            }

            const data: InventoryReport = await response.json();
            setInventoryReport(data);
        } catch (err) {
            setInventoryReport(null);
            setInventoryError(
                err instanceof Error
                    ? err.message
                    : "Unable to load inventory report."
            );
        } finally {
            setInventoryLoading(false);
        }
    }, [startDate, endDate]);

    const loadPurchasingReport = useCallback(async () => {
        if (!API_URL || !startDate || !endDate || startDate > endDate) {
            setPurchasingError(
                "Please check the reporting dates and API configuration."
            );
            return;
        }

        setPurchasingLoading(true);
        setPurchasingError("");

        try {
            const {
                data: { session },
                error: sessionError,
            } = await supabase.auth.getSession();

            if (sessionError) throw sessionError;

            if (!session?.access_token) {
                throw new Error("Your session has expired. Please sign in again.");
            }

            const params = new URLSearchParams({
                start_date: startDate,
                end_date: endDate,
            });

            const response = await fetch(
                `${API_URL}/reports/purchasing?${params.toString()}`,
                {
                    headers: {
                        Authorization: `Bearer ${session.access_token}`,
                    },
                    cache: "no-store",
                }
            );

            if (!response.ok) {
                const responseData = await response.json().catch(() => null);

                throw new Error(
                    responseData?.detail ||
                    `Unable to retrieve purchasing report (${response.status}).`
                );
            }

            const data: PurchasingReport = await response.json();
            setPurchasingReport(data);
        } catch (err) {
            setPurchasingReport(null);
            setPurchasingError(
                err instanceof Error
                    ? err.message
                    : "Unable to load purchasing report."
            );
        } finally {
            setPurchasingLoading(false);
        }
    }, [startDate, endDate]);

    useEffect(() => {
        loadReport();
    }, [loadReport]);

    useEffect(() => {
        loadInventoryReport();
    }, [loadInventoryReport]);

    useEffect(() => {
        loadPurchasingReport();
    }, [loadPurchasingReport]);

    function exportCSV() {
        if (!report) return;

        const rows = [
            ["ProGear PH Sports Center - Sales Report"],
            ["Start Date", report.period.start_date],
            ["End Date", report.period.end_date],
            [],
            ["Metric", "Amount"],
            ["Transaction Count", report.transaction_count],
            ["Gross Sales", report.gross_sales],
            ["Successful Refunds", report.successful_refunds],
            ["Net Sales After Refunds", report.net_sales_after_refunds],
            [],
            ["Sales by Channel"],
            ["Channel", "Amount"],
            ...Object.entries(report.sales_by_channel),
            [],
            ["Sales by Payment Method"],
            ["Payment Method", "Amount"],
            ...Object.entries(report.sales_by_payment_method),
        ];

        const csv = rows
            .map((row) =>
                row
                    .map((value) => {
                        const text = String(value ?? "");
                        return `"${text.replace(/"/g, '""')}"`;
                    })
                    .join(",")
            )
            .join("\n");

        const blob = new Blob([csv], {
            type: "text/csv;charset=utf-8;",
        });

        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = url;
        link.download = `progear-sales-report-${startDate}-to-${endDate}.csv`;

        document.body.appendChild(link);
        link.click();
        link.remove();

        URL.revokeObjectURL(url);
    }

    return (
        <div className="reports-page">
            <div className="reports-heading">
                <div>
                    <div className="eyebrow">BUSINESS INTELLIGENCE</div>
                    <h2>Reports & Analytics</h2>
                    <p className="page-subtitle">
                        Monitor business performance using ProGear database records.
                    </p>
                </div>

                <button
                    className="reports-export-button"
                    onClick={exportCSV}
                    disabled={!report || loading}
                >
                    Export CSV
                </button>
            </div>

            <section className="panel reports-filter-panel">
                <div className="reports-filter-heading">
                    <div>
                        <h3>Reporting period</h3>
                        <p>Select the dates covered by your sales report.</p>
                    </div>

                    <button
                        className="reports-refresh-button"
                        onClick={loadReport}
                        disabled={loading}
                    >
                        {loading ? "Loading..." : "Refresh report"}
                    </button>
                </div>

                <div className="reports-date-controls">
                    <label>
                        Start date
                        <input
                            type="date"
                            value={startDate}
                            max={endDate || today}
                            onChange={(event) => setStartDate(event.target.value)}
                        />
                    </label>

                    <label>
                        End date
                        <input
                            type="date"
                            value={endDate}
                            min={startDate}
                            max={today}
                            onChange={(event) => setEndDate(event.target.value)}
                        />
                    </label>
                </div>
            </section>

            {error && (
                <div className="reports-error" role="alert">
                    <strong>Unable to load report</strong>
                    <p>{error}</p>
                </div>
            )}

            {loading && (
                <div className="reports-loading">
                    Retrieving sales report data...
                </div>
            )}

            {!loading && report && (
                <>
                    <div className="reports-summary-grid">
                        <article className="reports-metric">
                            <span>Gross sales</span>
                            <strong>{formatCurrency(report.gross_sales)}</strong>
                            <small>Fully paid and refunded orders</small>
                        </article>

                        <article className="reports-metric">
                            <span>Successful refunds</span>
                            <strong>
                                {formatCurrency(report.successful_refunds)}
                            </strong>
                            <small>Refunds processed in the selected period</small>
                        </article>

                        <article className="reports-metric">
                            <span>Net sales after refunds</span>
                            <strong>
                                {formatCurrency(report.net_sales_after_refunds)}
                            </strong>
                            <small>Gross sales less processed refunds</small>
                        </article>

                        <article className="reports-metric">
                            <span>Transactions</span>
                            <strong>
                                {report.transaction_count.toLocaleString("en-PH")}
                            </strong>
                            <small>Eligible sales orders</small>
                        </article>
                    </div>

                    <div className="reports-breakdown-grid">
                        <BreakdownTable
                            title="Sales by channel"
                            description="Sales distribution by sales channel."
                            data={report.sales_by_channel}
                        />

                        <BreakdownTable
                            title="Sales by payment method"
                            description="Sales distribution by recorded payment method."
                            data={report.sales_by_payment_method}
                        />
                    </div>

                    <section className="reports-note">
                        <strong>Reporting methodology</strong>
                        <p>{report.data_note}</p>
                    </section>
                </>
            )}


            <section className="reports-panel">
                <div className="reports-panel-heading">
                    <div>
                        <h3>Inventory Performance</h3>
                        <p>
                            Current stock position and inventory movement activity.
                        </p>
                    </div>
                </div>

                {inventoryError && (
                    <div className="reports-error" role="alert">
                        <strong>Unable to load inventory report</strong>
                        <p>{inventoryError}</p>
                    </div>
                )}

                {inventoryLoading && (
                    <div className="reports-loading">
                        Retrieving inventory report data...
                    </div>
                )}

                {!inventoryLoading && inventoryReport && (
                    <>
                        <div className="reports-summary-grid">
                            <article className="reports-metric">
                                <span>Stock on hand</span>
                                <strong>
                                    {inventoryReport.stock_snapshot.total_on_hand.toLocaleString("en-PH")}
                                </strong>
                                <small>Current physical stock quantity</small>
                            </article>

                            <article className="reports-metric">
                                <span>Reserved stock</span>
                                <strong>
                                    {inventoryReport.stock_snapshot.total_reserved.toLocaleString("en-PH")}
                                </strong>
                                <small>Currently reserved quantities</small>
                            </article>

                            <article className="reports-metric">
                                <span>Available stock</span>
                                <strong>
                                    {inventoryReport.stock_snapshot.total_available.toLocaleString("en-PH")}
                                </strong>
                                <small>On hand less reserved quantities</small>
                            </article>

                            <article className="reports-metric">
                                <span>Low-stock records</span>
                                <strong>
                                    {inventoryReport.stock_snapshot.low_stock_count.toLocaleString("en-PH")}
                                </strong>
                                <small>
                                    {inventoryReport.stock_snapshot.out_of_stock_count} out of stock
                                </small>
                            </article>
                        </div>

                        <div className="reports-summary-grid">
                            <article className="reports-metric">
                                <span>Movement records</span>
                                <strong>
                                    {inventoryReport.movement_summary.movement_count.toLocaleString("en-PH")}
                                </strong>
                                <small>Selected reporting period</small>
                            </article>

                            <article className="reports-metric">
                                <span>Stock received</span>
                                <strong>
                                    {inventoryReport.movement_summary.quantity_in.toLocaleString("en-PH")}
                                </strong>
                                <small>Total positive movement quantity</small>
                            </article>

                            <article className="reports-metric">
                                <span>Stock moved out</span>
                                <strong>
                                    {inventoryReport.movement_summary.quantity_out.toLocaleString("en-PH")}
                                </strong>
                                <small>Total negative movement quantity</small>
                            </article>

                            <article className="reports-metric">
                                <span>Net quantity change</span>
                                <strong>
                                    {inventoryReport.movement_summary.net_quantity_change.toLocaleString("en-PH")}
                                </strong>
                                <small>Movement inflow less outflow</small>
                            </article>
                        </div>

                        <section className="reports-panel">
                            <div className="reports-panel-heading">
                                <div>
                                    <h3>Inventory movements by type</h3>
                                    <p>Movement activity during the selected period.</p>
                                </div>
                            </div>

                            {Object.keys(inventoryReport.movement_summary.by_type).length === 0 ? (
                                <div className="reports-empty">
                                    No inventory movements recorded for this period.
                                </div>
                            ) : (
                                <div className="reports-table-wrapper">
                                    <table className="reports-table">
                                        <thead>
                                            <tr>
                                                <th>Movement type</th>
                                                <th>Records</th>
                                                <th>Stock in</th>
                                                <th>Stock out</th>
                                                <th>Net change</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {Object.entries(inventoryReport.movement_summary.by_type)
                                                .sort((a, b) => b[1].movement_count - a[1].movement_count)
                                                .map(([type, summary]) => (
                                                    <tr key={type}>
                                                        <td>{type}</td>
                                                        <td>{summary.movement_count}</td>
                                                        <td>{summary.quantity_in}</td>
                                                        <td>{summary.quantity_out}</td>
                                                        <td>{summary.net_quantity}</td>
                                                    </tr>
                                                ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </section>

                        <section className="reports-panel">
                            <div className="reports-panel-heading">
                                <div>
                                    <h3>Low-stock items</h3>
                                    <p>
                                        Items with available stock at or below{" "}
                                        {inventoryReport.stock_snapshot.low_stock_threshold} units.
                                    </p>
                                </div>
                            </div>

                            {inventoryReport.low_stock_items.length === 0 ? (
                                <div className="reports-empty">
                                    No low-stock items found.
                                </div>
                            ) : (
                                <div className="reports-table-wrapper">
                                    <table className="reports-table">
                                        <thead>
                                            <tr>
                                                <th>Product</th>
                                                <th>SKU</th>
                                                <th>Location</th>
                                                <th>On hand</th>
                                                <th>Reserved</th>
                                                <th>Available</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {inventoryReport.low_stock_items.map((item) => (
                                                <tr key={`${item.variant_id}-${item.location_id}`}>
                                                    <td>{item.product_name}</td>
                                                    <td>{item.sku}</td>
                                                    <td>{item.location_name}</td>
                                                    <td>{item.quantity_on_hand}</td>
                                                    <td>{item.quantity_reserved}</td>
                                                    <td>{item.quantity_available}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </section>

                        <section className="reports-panel">
                            <div className="reports-panel-heading">
                                <div>
                                    <h3>Recent inventory movements</h3>
                                    <p>Latest recorded inventory activity in the selected period.</p>
                                </div>
                            </div>

                            {inventoryReport.recent_movements.length === 0 ? (
                                <div className="reports-empty">
                                    No recent movements found.
                                </div>
                            ) : (
                                <div className="reports-table-wrapper">
                                    <table className="reports-table">
                                        <thead>
                                            <tr>
                                                <th>Date</th>
                                                <th>Product</th>
                                                <th>SKU</th>
                                                <th>Location</th>
                                                <th>Movement</th>
                                                <th>Quantity</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {inventoryReport.recent_movements.map((movement) => (
                                                <tr key={movement.id}>
                                                    <td>
                                                        {new Date(movement.created_at).toLocaleString("en-PH")}
                                                    </td>
                                                    <td>{movement.product_name}</td>
                                                    <td>{movement.sku}</td>
                                                    <td>{movement.location_name}</td>
                                                    <td>{movement.movement_type}</td>
                                                    <td>
                                                        {movement.quantity_change > 0 ? "+" : ""}
                                                        {movement.quantity_change}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </section>

                        <section className="reports-note">
                            <strong>Inventory reporting methodology</strong>
                            <p>{inventoryReport.data_note}</p>
                        </section>
                    </>
                )}
            </section>

            <section className="reports-section">
                <div className="reports-section-heading">
                    <div>
                        <h2>Purchasing Performance</h2>
                        <p>Purchase orders and supplier procurement activity.</p>
                    </div>
                </div>

                {purchasingError && (
                    <div className="reports-error">{purchasingError}</div>
                )}

                {purchasingLoading && (
                    <div className="reports-loading">
                        Loading purchasing report...
                    </div>
                )}

                {!purchasingLoading && purchasingReport && (
                    <>
                        <div className="reports-summary-grid">
                            <div className="reports-metric">
                                <span>Total Purchase Orders</span>
                                <strong>
                                    {purchasingReport.summary.purchase_count}
                                </strong>
                            </div>

                            <div className="reports-metric">
                                <span>Ordered Units</span>
                                <strong>
                                    {purchasingReport.summary.ordered_units.toLocaleString()}
                                </strong>
                            </div>

                            <div className="reports-metric">
                                <span>Received Units</span>
                                <strong>
                                    {purchasingReport.summary.received_units.toLocaleString()}
                                </strong>
                            </div>

                            <div className="reports-metric">
                                <span>Outstanding Units</span>
                                <strong>
                                    {purchasingReport.summary.outstanding_units.toLocaleString()}
                                </strong>
                            </div>

                            <div className="reports-metric">
                                <span>Ordered Cost</span>
                                <strong>
                                    {formatCurrency(purchasingReport.summary.ordered_cost)}
                                </strong>
                            </div>

                            <div className="reports-metric">
                                <span>Received Cost</span>
                                <strong>
                                    {formatCurrency(purchasingReport.summary.received_cost)}
                                </strong>
                            </div>

                            <div className="reports-metric">
                                <span>Outstanding Cost</span>
                                <strong>
                                    {formatCurrency(purchasingReport.summary.outstanding_cost)}
                                </strong>
                            </div>
                        </div>

                        <div className="reports-panel">
                            <h3 className="reports-panel-heading">
                                Purchase Orders by Status
                            </h3>

                            <div className="reports-table-wrapper">
                                <table className="reports-table">
                                    <thead>
                                        <tr>
                                            <th>Status</th>
                                            <th>Orders</th>
                                            <th>Ordered Units</th>
                                            <th>Received Units</th>
                                            <th>Ordered Cost</th>
                                            <th>Received Cost</th>
                                        </tr>
                                    </thead>

                                    <tbody>
                                        {Object.entries(purchasingReport.by_status).map(
                                            ([status, summary]) => (
                                                <tr key={status}>
                                                    <td>{status}</td>
                                                    <td>{summary.purchase_count}</td>
                                                    <td>{summary.ordered_units.toLocaleString()}</td>
                                                    <td>{summary.received_units.toLocaleString()}</td>
                                                    <td>{formatCurrency(summary.ordered_cost)}</td>
                                                    <td>{formatCurrency(summary.received_cost)}</td>
                                                </tr>
                                            )
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        <div className="reports-panel">
                            <h3 className="reports-panel-heading">
                                Purchase Order Details
                            </h3>

                            <div className="reports-table-wrapper">
                                <table className="reports-table">
                                    <thead>
                                        <tr>
                                            <th>Purchase No.</th>
                                            <th>Date</th>
                                            <th>Status</th>
                                            <th>Items</th>
                                            <th>Ordered</th>
                                            <th>Received</th>
                                            <th>Outstanding</th>
                                            <th>Ordered Cost</th>
                                            <th>Received Cost</th>
                                        </tr>
                                    </thead>

                                    <tbody>
                                        {purchasingReport.purchase_orders.length > 0 ? (
                                            purchasingReport.purchase_orders.map((purchase) => (
                                                <tr key={purchase.purchase_id}>
                                                    <td>{purchase.purchase_number}</td>
                                                    <td>{purchase.purchase_date}</td>
                                                    <td>{purchase.status}</td>
                                                    <td>{purchase.item_count}</td>
                                                    <td>{purchase.ordered_units}</td>
                                                    <td>{purchase.received_units}</td>
                                                    <td>{purchase.outstanding_units}</td>
                                                    <td>{formatCurrency(purchase.ordered_cost)}</td>
                                                    <td>{formatCurrency(purchase.received_cost)}</td>
                                                </tr>
                                            ))
                                        ) : (
                                            <tr>
                                                <td colSpan={9}>No purchase orders found.</td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        <p className="reports-note">
                            {purchasingReport.data_note}
                        </p>
                    </>
                )}
            </section>

            {!loading && !error && !report && hasLoaded && (
                <div className="reports-empty">
                    No report data available.
                </div>
            )}
        </div>
    );
}
