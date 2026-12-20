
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
    merchandise_subtotal: number;
    discounts: number;
    completed_return_merchandise_value: number | null;
    completed_return_units: number;
    net_merchandise_sales: number | null;
    return_adjustment_complete: boolean;
    tax_collected: number;
    delivery_fees: number;
    order_total_including_tax_delivery: number;
    successful_payments_collected: number;
    successful_refunds_processed: number;
    refunds_for_selected_orders: number;
    net_collections_by_order_cohort: number;
    refund_sale_count: number;
    comparison: {
        start_date: string;
        end_date: string;
        transaction_count: number;
        net_merchandise_sales: number | null;
        successful_payments_collected: number;
    };
    sales_by_channel_before_returns: Record<string, number>;
    sales_by_payment_method: Record<string, number>;
    discounts_by_code: Record<string, number>;
    sales_by_day?: {
        date: string;
        merchandise_sales_before_returns: number;
        successful_refunds: number;
    }[];
    timezone?: string;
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
        units_sold_in_period: number;
        average_units_sold_per_day: number;
        days_of_stock_remaining: number | null;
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
    by_supplier: {
        supplier_id: number;
        supplier_name: string;
        purchase_count: number;
        ordered_units: number;
        received_units: number;
        unit_fill_rate_percent: number | null;
        ordered_cost: number;
        received_cost: number;
    }[];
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


type CustomerReport = {
    period: {
        start_date: string;
        end_date: string;
    };
    summary: {
        purchasing_customer_count: number;
        repeat_customer_count: number;
        new_customer_count: number;
        total_orders: number;
        total_customer_sales: number;
        average_orders_per_customer: number;
        average_customer_spend: number;
    };
    top_customers: {
        customer_id: number;
        full_name: string;
        email: string;
        order_count: number;
        total_spent: number;
        first_order_date: string | null;
        last_order_date: string | null;
    }[];
    data_note: string;
};

type ProductPerformanceReport = {
    period: { start_date: string; end_date: string };
    summary: {
        product_count: number;
        net_units_sold: number;
        net_merchandise_sales: number | null;
        costed_sale_lines: number;
        sale_line_count: number;
        discount_allocated_lines: number;
        discount_allocation_coverage_percent: number | null;
        cost_coverage_percent: number | null;
        cost_of_goods_sold: number | null;
        gross_profit: number | null;
        gross_margin_percent: number | null;
    };
    by_product: {
        product_id: number;
        product_name: string;
        brand: string;
        department: string;
        units_sold: number;
        units_returned: number;
        net_units_sold: number;
        net_merchandise_sales: number | null;
        cost_of_goods_sold: number | null;
        gross_profit: number | null;
        gross_margin_percent: number | null;
    }[];
    by_department: { department: string; units_sold: number; units_returned: number; net_units_sold: number; net_merchandise_sales: number | null }[];
    data_note: string;
};

type ReturnsReport = {
    period: { start_date: string; end_date: string };
    summary: { return_requests: number; returned_item_units: number; completed_returns: number; refunds_processed: number; successful_refund_count: number };
    by_reason: Record<string, { return_count: number; item_units: number }>;
    by_status: Record<string, number>;
    recent_returns: { return_number: string; date: string; status: string; reason: string; refund_amount: number }[];
    data_note: string;
};


function getLocalDate(date: Date) {
    const parts = new Intl.DateTimeFormat("en", {
        timeZone: "Asia/Manila",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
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

function DailySalesTrend({ days }: { days?: SalesReport["sales_by_day"] }) {
    if (!days) {
        return <div className="reports-empty">Daily trend data is unavailable from the connected backend.</div>;
    }
    if (days.length === 0) {
        return <div className="reports-empty">No daily sales data is available for this period.</div>;
    }

    const maxValue = Math.max(
        1,
        ...days.flatMap((day) => [day.merchandise_sales_before_returns, day.successful_refunds]),
    );

    return (
        <div className="reports-trend-wrap">
            <div className="reports-trend-legend" aria-label="Chart legend">
                <span><i className="reports-trend-sales" />Merchandise sales before returns by order date</span>
                <span><i className="reports-trend-refunds" />Refunds by processing date</span>
            </div>
            <div className="reports-trend-scroll">
                <div className="reports-trend-chart" role="img" aria-label="Daily gross sales and successful refunds for the selected period">
                    {days.map((day) => {
                        const date = new Date(`${day.date}T00:00:00+08:00`);
                        const label = date.toLocaleDateString("en-PH", {
                            timeZone: "Asia/Manila",
                            month: "short",
                            day: "numeric",
                        });
                        return (
                            <div className="reports-trend-day" key={day.date}>
                                <div className="reports-trend-bars">
                                    <span
                                        className="reports-trend-sales"
                                        title={`${day.date}: merchandise sales before returns ${formatCurrency(day.merchandise_sales_before_returns)}`}
                                        style={{ height: `${day.merchandise_sales_before_returns > 0 ? Math.max(2, (day.merchandise_sales_before_returns / maxValue) * 100) : 0}%` }}
                                    />
                                    <span
                                        className="reports-trend-refunds"
                                        title={`${day.date}: refunds ${formatCurrency(day.successful_refunds)}`}
                                        style={{ height: `${day.successful_refunds > 0 ? Math.max(2, (day.successful_refunds / maxValue) * 100) : 0}%` }}
                                    />
                                </div>
                                <small>{label}</small>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}

export default function ReportsPage({ permissions = [] }: { permissions?: string[] }) {
    const canSales = permissions.includes("*") || permissions.includes("reports.sales.view");
    const canInventory = permissions.includes("*") || permissions.includes("reports.inventory.view");
    const canPurchasing = permissions.includes("*") || permissions.includes("reports.purchases.view");
    const canCustomers = permissions.includes("*") || permissions.includes("reports.customers.view");
    const canFinancialSummary = permissions.includes("*")
        || permissions.includes("reports.financial_summary.view")
        || permissions.includes("reports.profit_loss.view");
    const canAnyReports = canSales || canInventory || canPurchasing || canCustomers || canFinancialSummary;
    const canExportSales = permissions.includes("*") || permissions.includes("reports.sales.export");
    const canExportInventory = permissions.includes("*") || permissions.includes("reports.inventory.export");
    const canExportPurchasing = permissions.includes("*") || permissions.includes("reports.purchases.export");
    const canExportCustomers = permissions.includes("*") || permissions.includes("reports.customers.export");
    const canExportAny = (canSales && canExportSales)
        || (canInventory && canExportInventory)
        || (canPurchasing && canExportPurchasing)
        || (canCustomers && canExportCustomers);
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
    const [customerReport, setCustomerReport] =
        useState<CustomerReport | null>(null);
    const [customerLoading, setCustomerLoading] = useState(false);
    const [customerError, setCustomerError] = useState("");
    const [productReport, setProductReport] = useState<ProductPerformanceReport | null>(null);
    const [productLoading, setProductLoading] = useState(false);
    const [productError, setProductError] = useState("");
    const [returnsReport, setReturnsReport] = useState<ReturnsReport | null>(null);
    const [returnsLoading, setReturnsLoading] = useState(false);
    const [returnsError, setReturnsError] = useState("");

    const loadReport = useCallback(async () => {
        await Promise.resolve();
        if (!canSales) return;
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
    }, [startDate, endDate, canSales]);


    const loadInventoryReport = useCallback(async () => {
        await Promise.resolve();
        if (!canInventory) return;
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
    }, [startDate, endDate, canInventory]);

    const loadPurchasingReport = useCallback(async () => {
        await Promise.resolve();
        if (!canPurchasing) return;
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
    }, [startDate, endDate, canPurchasing]);


    const loadCustomerReport = useCallback(async () => {
        await Promise.resolve();
        if (!canCustomers) return;
        if (!API_URL || !startDate || !endDate || startDate > endDate) {
            setCustomerError(
                "Please check the reporting dates and API configuration."
            );
            return;
        }

        setCustomerLoading(true);
        setCustomerError("");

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
                `${API_URL}/reports/customers?${params.toString()}`,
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
                    `Unable to retrieve customer report (${response.status}).`
                );
            }

            const data: CustomerReport = await response.json();
            setCustomerReport(data);
        } catch (err) {
            setCustomerReport(null);
            setCustomerError(
                err instanceof Error
                    ? err.message
                    : "Unable to load customer report."
            );
        } finally {
            setCustomerLoading(false);
        }
    }, [startDate, endDate, canCustomers]);

    const loadProductReport = useCallback(async () => {
        await Promise.resolve();
        if (!canSales) return;
        if (!API_URL || !startDate || !endDate || startDate > endDate) {
            setProductError("Please check the reporting dates and API configuration.");
            return;
        }
        setProductLoading(true);
        setProductError("");
        try {
            const { data: { session }, error: sessionError } = await supabase.auth.getSession();
            if (sessionError) throw sessionError;
            if (!session?.access_token) throw new Error("Your session has expired. Please sign in again.");
            const params = new URLSearchParams({ start_date: startDate, end_date: endDate });
            const response = await fetch(`${API_URL}/reports/products?${params}`, {
                headers: { Authorization: `Bearer ${session.access_token}` }, cache: "no-store",
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok) throw new Error(payload?.detail || `Unable to retrieve product report (${response.status}).`);
            setProductReport(payload as ProductPerformanceReport);
        } catch (err) {
            setProductReport(null);
            setProductError(err instanceof Error ? err.message : "Unable to load product report.");
        } finally {
            setProductLoading(false);
        }
    }, [startDate, endDate, canSales]);

    const loadReturnsReport = useCallback(async () => {
        await Promise.resolve();
        if (!canSales) return;
        if (!API_URL || !startDate || !endDate || startDate > endDate) {
            setReturnsError("Please check the reporting dates and API configuration.");
            return;
        }
        setReturnsLoading(true);
        setReturnsError("");
        try {
            const { data: { session }, error: sessionError } = await supabase.auth.getSession();
            if (sessionError) throw sessionError;
            if (!session?.access_token) throw new Error("Your session has expired. Please sign in again.");
            const params = new URLSearchParams({ start_date: startDate, end_date: endDate });
            const response = await fetch(`${API_URL}/reports/returns?${params}`, {
                headers: { Authorization: `Bearer ${session.access_token}` }, cache: "no-store",
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok) throw new Error(payload?.detail || `Unable to retrieve returns report (${response.status}).`);
            setReturnsReport(payload as ReturnsReport);
        } catch (err) {
            setReturnsReport(null);
            setReturnsError(err instanceof Error ? err.message : "Unable to load returns report.");
        } finally {
            setReturnsLoading(false);
        }
    }, [startDate, endDate, canSales]);

    const refreshAvailableReports = useCallback(async () => {
        const refreshes: Promise<void>[] = [];
        if (canSales) refreshes.push(loadReport());
        if (canInventory) refreshes.push(loadInventoryReport());
        if (canPurchasing) refreshes.push(loadPurchasingReport());
        if (canCustomers) refreshes.push(loadCustomerReport());
        if (canSales) refreshes.push(loadProductReport(), loadReturnsReport());
        await Promise.all(refreshes);
    }, [canSales, canInventory, canPurchasing, canCustomers, loadReport, loadInventoryReport, loadPurchasingReport, loadCustomerReport, loadProductReport, loadReturnsReport]);

    const anyLoading = loading || inventoryLoading || purchasingLoading || customerLoading || productLoading || returnsLoading;


    useEffect(() => {
        const task = window.setTimeout(() => { if (canSales) void loadReport(); }, 0);
        return () => window.clearTimeout(task);
    }, [canSales, loadReport]);

    useEffect(() => {
        const task = window.setTimeout(() => { if (canInventory) void loadInventoryReport(); }, 0);
        return () => window.clearTimeout(task);
    }, [canInventory, loadInventoryReport]);

    useEffect(() => {
        const task = window.setTimeout(() => { if (canPurchasing) void loadPurchasingReport(); }, 0);
        return () => window.clearTimeout(task);
    }, [canPurchasing, loadPurchasingReport]);

    useEffect(() => {
        const task = window.setTimeout(() => { if (canCustomers) void loadCustomerReport(); }, 0);
        return () => window.clearTimeout(task);
    }, [canCustomers, loadCustomerReport]);

    useEffect(() => {
        const task = window.setTimeout(() => { if (canSales) void loadProductReport(); }, 0);
        return () => window.clearTimeout(task);
    }, [canSales, loadProductReport]);

    useEffect(() => {
        const task = window.setTimeout(() => { if (canSales) void loadReturnsReport(); }, 0);
        return () => window.clearTimeout(task);
    }, [canSales, loadReturnsReport]);

    function exportCSV() {
        const rows: (string | number | null)[][] = [
            ["ProGear PH Sports Center - Reports and Analytics"],
            ["Start date", startDate],
            ["End date", endDate],
            ["Timezone", "Asia/Manila"],
            [],
        ];

        if (report && canSales && canExportSales) {
            rows.push(
                ["Sales summary"],
                ["Metric", "Value"],
                ["Transactions", report.transaction_count],
                ["Merchandise subtotal", report.merchandise_subtotal],
                ["Discounts", report.discounts],
                ["Completed return merchandise value", report.completed_return_merchandise_value],
                ["Completed return units", report.completed_return_units],
                ["Net merchandise sales", report.net_merchandise_sales],
                ["Tax collected", report.tax_collected],
                ["Delivery fees", report.delivery_fees],
                ["Order total incl. tax and delivery", report.order_total_including_tax_delivery],
                ["Successful payments collected", report.successful_payments_collected],
                ["Refunds processed in period", report.successful_refunds_processed],
                ["Refunds linked to selected orders", report.refunds_for_selected_orders],
                ["Net collections for selected order cohort", report.net_collections_by_order_cohort],
                [],
                ["Sales by channel"],
                ["Channel", "Amount"],
                ...Object.entries(report.sales_by_channel_before_returns),
                [],
                ["Sales by payment method"],
                ["Payment method", "Amount"],
                ...Object.entries(report.sales_by_payment_method),
                [],
                ["Discounts by redeemed code"],
                ["Code", "Discount amount"],
                ...Object.entries(report.discounts_by_code),
                [],
                ["Daily trend"],
                ["Date", "Merchandise sales before returns by order date", "Successful refunds by processing date"],
                ...(report.sales_by_day || []).map((day) => [day.date, day.merchandise_sales_before_returns, day.successful_refunds]),
                [],
                ["Previous equal-length period", report.comparison.start_date, report.comparison.end_date],
                ["Previous net merchandise sales", report.comparison.net_merchandise_sales],
                ["Previous successful payments collected", report.comparison.successful_payments_collected],
                [],
            );
        }

        if (productReport && canSales && canExportSales) {
            rows.push(
                ["Product performance"],
                ["Net units sold", "Net merchandise sales", "Discount allocation coverage %", "FIFO cost coverage %", "Cost of goods sold", "Gross profit", "Gross margin %"],
                [productReport.summary.net_units_sold, productReport.summary.net_merchandise_sales, productReport.summary.discount_allocation_coverage_percent, productReport.summary.cost_coverage_percent, productReport.summary.cost_of_goods_sold, productReport.summary.gross_profit, productReport.summary.gross_margin_percent],
                [],
                ["Product", "Brand", "Department", "Units sold", "Units returned", "Net units", "Net merchandise sales", "COGS", "Gross profit", "Gross margin %"],
                ...productReport.by_product.map((product) => [product.product_name, product.brand, product.department, product.units_sold, product.units_returned, product.net_units_sold, product.net_merchandise_sales, product.cost_of_goods_sold, product.gross_profit, product.gross_margin_percent]),
                [],
            );
        }

        if (returnsReport && canSales && canExportSales) {
            rows.push(
                ["Returns and refunds"],
                ["Return requests", returnsReport.summary.return_requests],
                ["Returned item units", returnsReport.summary.returned_item_units],
                ["Completed returns", returnsReport.summary.completed_returns],
                ["Successful return refunds processed", returnsReport.summary.refunds_processed],
                [],
                ["Return reason", "Requests", "Item units"],
                ...Object.entries(returnsReport.by_reason).map(([reason, summary]) => [reason, summary.return_count, summary.item_units]),
                [],
            );
        }

        if (inventoryReport && canInventory && canExportInventory) {
            rows.push(
                ["Inventory snapshot and movement"],
                ["Metric", "Value"],
                ["Current stock on hand", inventoryReport.stock_snapshot.total_on_hand],
                ["Current reserved stock", inventoryReport.stock_snapshot.total_reserved],
                ["Current available stock", inventoryReport.stock_snapshot.total_available],
                ["Low-stock records", inventoryReport.stock_snapshot.low_stock_count],
                ["Out-of-stock records", inventoryReport.stock_snapshot.out_of_stock_count],
                ["Movement records in period", inventoryReport.movement_summary.movement_count],
                ["Stock received in period", inventoryReport.movement_summary.quantity_in],
                ["Stock moved out in period", inventoryReport.movement_summary.quantity_out],
                [],
                ["Low-stock items by location"],
                ["Product", "SKU", "Location", "On hand", "Reserved", "Available", "Units sold in period", "Estimated days of stock remaining"],
                ...inventoryReport.low_stock_items.map((item) => [item.product_name, item.sku, item.location_name, item.quantity_on_hand, item.quantity_reserved, item.quantity_available, item.units_sold_in_period, item.days_of_stock_remaining]),
                [],
                ["Recent movements"],
                ["Date", "Product", "SKU", "Location", "Movement", "Quantity"],
                ...inventoryReport.recent_movements.map((movement) => [movement.created_at, movement.product_name, movement.sku, movement.location_name, movement.movement_type, movement.quantity_change]),
                [],
            );
        }

        if (purchasingReport && canPurchasing && canExportPurchasing) {
            rows.push(
                ["Purchasing summary"],
                ["Metric", "Value"],
                ["Purchase orders", purchasingReport.summary.purchase_count],
                ["Ordered units", purchasingReport.summary.ordered_units],
                ["Received units", purchasingReport.summary.received_units],
                ["Outstanding units", purchasingReport.summary.outstanding_units],
                ["Ordered cost", purchasingReport.summary.ordered_cost],
                ["Received cost", purchasingReport.summary.received_cost],
                ["Outstanding cost", purchasingReport.summary.outstanding_cost],
                [],
                ["Purchase orders"],
                ["Purchase number", "Date", "Status", "Items", "Ordered units", "Received units", "Outstanding units", "Ordered cost", "Received cost"],
                ...purchasingReport.purchase_orders.map((purchase) => [purchase.purchase_number, purchase.purchase_date, purchase.status, purchase.item_count, purchase.ordered_units, purchase.received_units, purchase.outstanding_units, purchase.ordered_cost, purchase.received_cost]),
                [],
                ["Supplier", "Purchase orders", "Ordered units", "Received units", "Unit fill rate %", "Ordered cost", "Received cost"],
                ...purchasingReport.by_supplier.map((supplier) => [supplier.supplier_name, supplier.purchase_count, supplier.ordered_units, supplier.received_units, supplier.unit_fill_rate_percent, supplier.ordered_cost, supplier.received_cost]),
                [],
            );
        }

        if (customerReport && canCustomers && canExportCustomers) {
            rows.push(
                ["Customer insights"],
                ["Metric", "Value"],
                ["Purchasing customers", customerReport.summary.purchasing_customer_count],
                ["Repeat customers", customerReport.summary.repeat_customer_count],
                ["New customers", customerReport.summary.new_customer_count],
                ["Total orders", customerReport.summary.total_orders],
                ["Total customer sales", customerReport.summary.total_customer_sales],
                ["Average customer spend", customerReport.summary.average_customer_spend],
                [],
                ["Top customers"],
                ["Customer", "Email", "Orders", "Total spent", "First order", "Last order"],
                ...customerReport.top_customers.map((customer) => [customer.full_name, customer.email, customer.order_count, customer.total_spent, customer.first_order_date, customer.last_order_date]),
            );
        }

        if (rows.length <= 5) return;

        const csv = rows
            .map((row) =>
                row
                    .map((value) => {
                        let text = String(value ?? "");
                        if (typeof value === "string" && /^[\t ]*[=+@-]/.test(text)) {
                            text = `'${text}`;
                        }
                        return `"${text.replace(/"/g, '""')}"`;
                    })
                    .join(",")
            )
            .join("\n");

        const blob = new Blob(["\uFEFF", csv], {
            type: "text/csv;charset=utf-8;",
        });

        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = url;
        link.download = `progear-reports-${startDate}-to-${endDate}.csv`;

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
                    disabled={!canExportAny || anyLoading}
                    hidden={!canExportAny}
                >
                    {anyLoading ? "Preparing reports..." : "Export CSV"}
                </button>
            </div>

            <nav className="reports-section-nav" aria-label="Report sections" hidden={!canAnyReports}>
                {canSales && <><a href="#reports-sales">Sales</a><a href="#reports-products">Product performance</a><a href="#reports-returns">Returns</a></>}
                {canInventory && <a href="#reports-inventory">Inventory</a>}
                {canPurchasing && <a href="#reports-purchasing">Purchasing</a>}
                {canCustomers && <a href="#reports-customers">Customers</a>}
            </nav>

            <section className="panel reports-filter-panel" hidden={!canAnyReports}>
                <div className="reports-filter-heading">
                    <div>
                        <h3>Reporting period</h3>
                        <p>Select a shared reporting period. Dates use Asia/Manila time.</p>
                    </div>

                    <button
                        className="reports-refresh-button"
                        onClick={refreshAvailableReports}
                        disabled={anyLoading}
                    >
                        {anyLoading ? "Loading..." : "Refresh available reports"}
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

            {canSales && error && (
                <div id="reports-sales" className="reports-error" role="alert">
                    <strong>Unable to load report</strong>
                    <p>{error}</p>
                </div>
            )}

            {canSales && loading && (
                <div className="reports-loading">
                    Retrieving sales report data...
                </div>
            )}

            {canSales && !loading && report && (
                <>
                    <div id="reports-sales" className="reports-summary-grid">
                        <article className="reports-metric">
                            <span>Net merchandise sales</span>
                            <strong>{report.net_merchandise_sales == null ? "Not tracked" : formatCurrency(report.net_merchandise_sales)}</strong>
                            <small>{report.return_adjustment_complete ? "After discounts and completed returns; excludes tax and delivery" : "Line discount allocation is incomplete for completed returns"}</small>
                        </article>

                        <article className="reports-metric">
                            <span>Change vs previous period</span>
                            <strong>{report.net_merchandise_sales != null && report.comparison.net_merchandise_sales != null && report.comparison.net_merchandise_sales > 0 ? `${(((report.net_merchandise_sales - report.comparison.net_merchandise_sales) / report.comparison.net_merchandise_sales) * 100).toFixed(1)}%` : "—"}</strong>
                            <small>{report.comparison.net_merchandise_sales == null ? "Comparison return value not tracked" : `${formatCurrency(report.comparison.net_merchandise_sales)} in ${report.comparison.start_date} to ${report.comparison.end_date}`}</small>
                        </article>

                        <article className="reports-metric">
                            <span>Discounts</span>
                            <strong>{formatCurrency(report.discounts)}</strong>
                            <small>Order discounts on included sales</small>
                        </article>

                        <article className="reports-metric">
                            <span>Completed returns</span>
                            <strong>{report.completed_return_merchandise_value == null ? "Not tracked" : formatCurrency(report.completed_return_merchandise_value)}</strong>
                            <small>{report.completed_return_units} item units returned, by original order date</small>
                        </article>

                        <article className="reports-metric">
                            <span>Orders</span>
                            <strong>
                                {report.transaction_count.toLocaleString("en-PH")}
                            </strong>
                            <small>Paid or fully refunded, non-cancelled orders</small>
                        </article>

                        <article className="reports-metric">
                            <span>Tax collected</span>
                            <strong>{formatCurrency(report.tax_collected)}</strong>
                            <small>Recorded separately from merchandise sales</small>
                        </article>

                        <article className="reports-metric">
                            <span>Delivery fees</span>
                            <strong>{formatCurrency(report.delivery_fees)}</strong>
                            <small>Recorded on included sales</small>
                        </article>

                        <article className="reports-metric">
                            <span>Order total</span>
                            <strong>{formatCurrency(report.order_total_including_tax_delivery)}</strong>
                            <small>Includes tax and delivery; order date basis</small>
                        </article>

                        <article className="reports-metric">
                            <span>Successful payments</span>
                            <strong>{formatCurrency(report.successful_payments_collected)}</strong>
                            <small>Successful payment transactions for selected orders</small>
                        </article>

                        <article className="reports-metric">
                            <span>Net recorded collections</span>
                            <strong>{formatCurrency(report.net_collections_by_order_cohort)}</strong>
                            <small>Successful payments less refunds linked to selected orders</small>
                        </article>

                        <article className="reports-metric">
                            <span>Refunds processed</span>
                            <strong>{formatCurrency(report.successful_refunds_processed)}</strong>
                            <small>{report.refund_sale_count} linked orders; processed during this period</small>
                        </article>
                    </div>

                    <div className="reports-breakdown-grid">
                        <BreakdownTable
                            title="Sales by channel"
                            description="Merchandise sales by channel before completed return adjustments; excludes tax and delivery."
                            data={report.sales_by_channel_before_returns}
                        />

                        <BreakdownTable
                            title="Sales by payment method"
                            description="Successful payments by tender method; includes amounts collected."
                            data={report.sales_by_payment_method}
                        />
                        <BreakdownTable
                            title="Discounts by code"
                            description="Recorded order discounts for successfully redeemed codes."
                            data={report.discounts_by_code}
                        />
                    </div>

                    <section className="panel reports-panel">
                        <div className="reports-panel-heading">
                            <div>
                                <h3>Sales by day</h3>
                                <p>Merchandise sales before completed returns follow order date; refunds follow successful processing date.</p>
                            </div>
                        </div>
                        <DailySalesTrend days={report.sales_by_day} />
                    </section>

                    <section className="reports-note">
                        <strong>Reporting methodology</strong>
                        <p>{report.data_note}</p>
                    </section>
                </>
            )}


            <section id="reports-products" className="reports-section" hidden={!canSales}>
                <div className="reports-section-heading">
                    <div><h2>Product Performance</h2><p>Sales, completed returns, and FIFO cost coverage by product.</p></div>
                </div>
                {productError && <div className="reports-error" role="alert">{productError}</div>}
                {productLoading && <div className="reports-loading">Loading product performance...</div>}
                {!productLoading && productReport && (
                    <>
                        <div className="reports-summary-grid">
                            <article className="reports-metric"><span>Net units sold</span><strong>{productReport.summary.net_units_sold.toLocaleString("en-PH")}</strong><small>Units sold less completed return quantities</small></article>
                            <article className="reports-metric"><span>Net merchandise sales</span><strong>{productReport.summary.net_merchandise_sales == null ? "Not tracked" : formatCurrency(productReport.summary.net_merchandise_sales)}</strong><small>After line discounts and completed returns</small></article>
                            <article className="reports-metric"><span>Discount allocation coverage</span><strong>{productReport.summary.discount_allocation_coverage_percent == null ? "—" : `${productReport.summary.discount_allocation_coverage_percent.toFixed(1)}%`}</strong><small>{productReport.summary.discount_allocated_lines} of {productReport.summary.sale_line_count} lines reconcile to order discounts</small></article>
                            <article className="reports-metric"><span>FIFO cost coverage</span><strong>{productReport.summary.cost_coverage_percent == null ? "—" : `${productReport.summary.cost_coverage_percent.toFixed(1)}%`}</strong><small>{productReport.summary.costed_sale_lines} of {productReport.summary.sale_line_count} sale lines fully costed</small></article>
                            <article className="reports-metric"><span>Gross profit</span><strong>{productReport.summary.gross_profit == null ? "Not tracked" : formatCurrency(productReport.summary.gross_profit)}</strong><small>{productReport.summary.gross_margin_percent == null ? "Requires complete discount and FIFO coverage" : `${productReport.summary.gross_margin_percent.toFixed(1)}% gross margin`}</small></article>
                        </div>
                        <div className="reports-panel">
                            <div className="reports-panel-heading"><div><h3>Product and department results</h3><p>Products sorted by net merchandise sales.</p></div></div>
                            <div className="reports-table-wrapper"><table className="reports-table">
                                <thead><tr><th>Product</th><th>Brand</th><th>Department</th><th>Units sold</th><th>Returned</th><th>Net units</th><th>Net sales</th><th>COGS</th><th>Gross profit</th></tr></thead>
                                <tbody>{productReport.by_product.length ? productReport.by_product.map((product) => <tr key={product.product_id}><td>{product.product_name}</td><td>{product.brand}</td><td>{product.department}</td><td>{product.units_sold}</td><td>{product.units_returned}</td><td>{product.net_units_sold}</td><td>{product.net_merchandise_sales == null ? "Not tracked" : formatCurrency(product.net_merchandise_sales)}</td><td>{product.cost_of_goods_sold == null ? "Not tracked" : formatCurrency(product.cost_of_goods_sold)}</td><td>{product.gross_profit == null ? "Not tracked" : formatCurrency(product.gross_profit)}</td></tr>) : <tr><td colSpan={9}>No product sales found for this period.</td></tr>}</tbody>
                            </table></div>
                        </div>
                        <p className="reports-note">{productReport.data_note}</p>
                    </>
                )}
            </section>


            <section id="reports-inventory" className="reports-panel" hidden={!canInventory}>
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
                                                <th>Sold in period</th>
                                                <th>Est. days of stock</th>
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
                                                    <td>{item.units_sold_in_period}</td>
                                                    <td>{item.days_of_stock_remaining == null ? "No sales in period" : item.days_of_stock_remaining}</td>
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
                                                        {new Date(movement.created_at).toLocaleString("en-PH", {dateStyle:"medium", timeStyle:"short", timeZone:"Asia/Manila"})}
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

            <section id="reports-returns" className="reports-section" hidden={!canSales}>
                <div className="reports-section-heading"><div><h2>Returns & Refunds</h2><p>Return reasons use request date; refunded amounts use successful processing date.</p></div></div>
                {returnsError && <div className="reports-error" role="alert">{returnsError}</div>}
                {returnsLoading && <div className="reports-loading">Loading returns and refunds...</div>}
                {!returnsLoading && returnsReport && (
                    <>
                        <div className="reports-summary-grid">
                            <article className="reports-metric"><span>Return requests</span><strong>{returnsReport.summary.return_requests}</strong><small>Requests entered in this period</small></article>
                            <article className="reports-metric"><span>Completed returns</span><strong>{returnsReport.summary.completed_returns}</strong><small>Return workflow completed</small></article>
                            <article className="reports-metric"><span>Items returned</span><strong>{returnsReport.summary.returned_item_units}</strong><small>Units on return requests</small></article>
                            <article className="reports-metric"><span>Refunds processed</span><strong>{formatCurrency(returnsReport.summary.refunds_processed)}</strong><small>{returnsReport.summary.successful_refund_count} successful return refunds</small></article>
                        </div>
                        <div className="reports-breakdown-grid">
                            <div className="reports-panel"><div className="reports-panel-heading"><div><h3>Returns by reason</h3><p>Uses the fixed reason category; uncategorized legacy entries are grouped.</p></div></div>
                                <div className="reports-table-wrapper"><table className="reports-table"><thead><tr><th>Reason</th><th>Requests</th><th>Item units</th></tr></thead><tbody>{Object.entries(returnsReport.by_reason).length ? Object.entries(returnsReport.by_reason).map(([reason, row]) => <tr key={reason}><td>{reason}</td><td>{row.return_count}</td><td>{row.item_units}</td></tr>) : <tr><td colSpan={3}>No return requests found.</td></tr>}</tbody></table></div>
                            </div>
                            <div className="reports-panel"><div className="reports-panel-heading"><div><h3>Returns by status</h3><p>Current status of requests entered during the period.</p></div></div>
                                <div className="reports-table-wrapper"><table className="reports-table"><thead><tr><th>Status</th><th>Requests</th></tr></thead><tbody>{Object.entries(returnsReport.by_status).length ? Object.entries(returnsReport.by_status).map(([status, count]) => <tr key={status}><td>{status}</td><td>{count}</td></tr>) : <tr><td colSpan={2}>No return requests found.</td></tr>}</tbody></table></div>
                            </div>
                        </div>
                        <div className="reports-panel"><div className="reports-panel-heading"><div><h3>Recent return requests</h3><p>Up to 20 requests, sorted by approval date when available.</p></div></div>
                            <div className="reports-table-wrapper"><table className="reports-table"><thead><tr><th>Return</th><th>Date</th><th>Status</th><th>Reason</th><th>Recorded refund</th></tr></thead><tbody>{returnsReport.recent_returns.length ? returnsReport.recent_returns.map((row) => <tr key={row.return_number}><td>{row.return_number}</td><td>{new Date(row.date).toLocaleDateString("en-PH", { timeZone: "Asia/Manila" })}</td><td>{row.status}</td><td>{row.reason}</td><td>{formatCurrency(row.refund_amount)}</td></tr>) : <tr><td colSpan={5}>No return requests found.</td></tr>}</tbody></table></div>
                        </div>
                        <p className="reports-note">{returnsReport.data_note}</p>
                    </>
                )}
            </section>

            {canFinancialSummary && (
                <section className="reports-note reports-not-tracked">
                    <strong>Financial measures not tracked</strong>
                    <p>Operating expenses and financial targets are not recorded in ProGear, so profit, budget variance, and target attainment are not calculated. No estimated values are shown.</p>
                    <p>Historical stock is not reconstructed. Inventory reporting shows the current stock snapshot and recorded movements only.</p>
                </section>
            )}

            <section id="reports-purchasing" className="reports-section" hidden={!canPurchasing}>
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
                                    {purchasingReport.summary.ordered_units.toLocaleString("en-PH")}
                                </strong>
                            </div>

                            <div className="reports-metric">
                                <span>Received Units</span>
                                <strong>
                                    {purchasingReport.summary.received_units.toLocaleString("en-PH")}
                                </strong>
                            </div>

                            <div className="reports-metric">
                                <span>Outstanding Units</span>
                                <strong>
                                    {purchasingReport.summary.outstanding_units.toLocaleString("en-PH")}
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
                                                    <td>{summary.ordered_units.toLocaleString("en-PH")}</td>
                                                    <td>{summary.received_units.toLocaleString("en-PH")}</td>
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

                        <div className="reports-panel">
                            <div className="reports-panel-heading"><div><h3>Supplier fulfillment</h3><p>Received units divided by ordered units; this is a quantity fill rate, not an on-time score.</p></div></div>
                            <div className="reports-table-wrapper"><table className="reports-table">
                                <thead><tr><th>Supplier</th><th>Orders</th><th>Ordered units</th><th>Received units</th><th>Unit fill rate</th><th>Ordered cost</th><th>Received cost</th></tr></thead>
                                <tbody>{purchasingReport.by_supplier.length ? purchasingReport.by_supplier.map((supplier) => <tr key={supplier.supplier_id}><td>{supplier.supplier_name}</td><td>{supplier.purchase_count}</td><td>{supplier.ordered_units}</td><td>{supplier.received_units}</td><td>{supplier.unit_fill_rate_percent == null ? "—" : `${supplier.unit_fill_rate_percent.toFixed(1)}%`}</td><td>{formatCurrency(supplier.ordered_cost)}</td><td>{formatCurrency(supplier.received_cost)}</td></tr>) : <tr><td colSpan={7}>No purchase orders found.</td></tr>}</tbody>
                            </table></div>
                        </div>

                        <p className="reports-note">
                            {purchasingReport.data_note}
                        </p>
                    </>
                )}
            </section>

            <section id="reports-customers" className="reports-section" hidden={!canCustomers}>
                <div className="reports-section-heading">
                    <div>
                        <h2>Customer Insights</h2>
                        <p>Customer purchasing activity and spending patterns.</p>
                    </div>
                </div>

                {customerError && (
                    <div className="reports-error">{customerError}</div>
                )}

                {customerLoading && (
                    <div className="reports-loading">
                        Loading customer insights...
                    </div>
                )}

                {!customerLoading && customerReport && (
                    <>
                        <div className="reports-summary-grid">
                            <div className="reports-metric">
                                <span>Purchasing Customers</span>
                                <strong>
                                    {customerReport.summary.purchasing_customer_count.toLocaleString("en-PH")}
                                </strong>
                            </div>

                            <div className="reports-metric">
                                <span>Repeat Customers</span>
                                <strong>
                                    {customerReport.summary.repeat_customer_count.toLocaleString("en-PH")}
                                </strong>
                                <small>Multiple paid orders within this reporting period</small>
                            </div>

                            <div className="reports-metric">
                                <span>New Customers</span>
                                <strong>
                                    {customerReport.summary.new_customer_count.toLocaleString("en-PH")}
                                </strong>
                            </div>

                            <div className="reports-metric">
                                <span>Total Orders</span>
                                <strong>
                                    {customerReport.summary.total_orders.toLocaleString("en-PH")}
                                </strong>
                            </div>

                            <div className="reports-metric">
                                <span>Paid Merchandise Sales</span>
                                <strong>
                                    {formatCurrency(customerReport.summary.total_customer_sales)}
                                </strong>
                                <small>Excludes tax and delivery; partial refunds are not deducted</small>
                            </div>

                            <div className="reports-metric">
                                <span>Average Orders per Customer</span>
                                <strong>
                                    {customerReport.summary.average_orders_per_customer.toFixed(2)}
                                </strong>
                            </div>

                            <div className="reports-metric">
                                <span>Average Customer Spend</span>
                                <strong>
                                    {formatCurrency(customerReport.summary.average_customer_spend)}
                                </strong>
                            </div>
                        </div>

                        <div className="reports-panel">
                            <h3 className="reports-panel-heading">
                                Top 10 Customers
                            </h3>

                            <div className="reports-table-wrapper">
                                <table className="reports-table">
                                    <thead>
                                        <tr>
                                            <th>Customer</th>
                                            <th>Email</th>
                                            <th>Orders</th>
                                            <th>Merchandise Sales</th>
                                            <th>First Order</th>
                                            <th>Last Order</th>
                                        </tr>
                                    </thead>

                                    <tbody>
                                        {customerReport.top_customers.length > 0 ? (
                                            customerReport.top_customers.map((customer) => (
                                                <tr key={customer.customer_id}>
                                                    <td>{customer.full_name}</td>
                                                    <td>{customer.email}</td>
                                                    <td>{customer.order_count}</td>
                                                    <td>{formatCurrency(customer.total_spent)}</td>
                                                    <td>{customer.first_order_date || "—"}</td>
                                                    <td>{customer.last_order_date || "—"}</td>
                                                </tr>
                                            ))
                                        ) : (
                                            <tr>
                                                <td colSpan={6}>No purchasing customers found.</td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        <p className="reports-note">
                            {customerReport.data_note}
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
