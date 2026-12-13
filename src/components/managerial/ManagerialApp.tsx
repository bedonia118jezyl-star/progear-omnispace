"use client";

import { useEffect, useState, type ReactNode } from "react";
import ProductsPage from "../products/ProductsPage";
import { supabase } from "../../lib/supabase";
import InventoryPage from "../inventory/InventoryPage";
import POSPage from "../sales/POSPage";
import PaymentsPage from "../payments/PaymentsPage";
import ReturnsCancellationsPage from "../returns/ReturnsCancellationsPage";
import SuppliersPurchasingPage from "../purchasing/SuppliersPurchasingPage";
import OnlineOrdersPage from "../orders/OnlineOrdersPage";
import CustomersPage from "../customers/CustomersPage";
import StaffPage from "../staff/StaffPage";
import ReportsPage from "../reports/ReportsPage";

type IconName =
  | "dashboard" | "products" | "inventory" | "purchasing" | "sales"
  | "orders" | "fulfillment" | "payments" | "returns" | "customers"
  | "staff" | "reports" | "settings" | "search" | "bell" | "chevron"
  | "menu" | "close" | "arrow" | "plus" | "alert" | "calendar";

const iconPaths: Record<IconName, ReactNode> = {
  dashboard: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="13" width="7" height="8" rx="1.5" /></>,
  products: <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" /><path d="m4.5 7.8 7.5 4.3 7.5-4.3M12 12v9" /></>,
  inventory: <><path d="M4 7h16v14H4zM3 3h18v4H3z" /><path d="M9 12h6" /></>,
  purchasing: <><path d="M3 5h12v12H3zM15 9h4l3 4v4h-7z" /><circle cx="7.5" cy="19" r="2" /><circle cx="18" cy="19" r="2" /></>,
  sales: <><path d="M4 4h16v16H4z" /><path d="M8 9h8M8 13h4M8 17h6" /></>,
  orders: <><path d="M5 3h14v18H5z" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
  fulfillment: <><path d="m3 12 6 6L21 6" /><path d="M21 12v7H3V5h12" /></>,
  payments: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h4" /></>,
  returns: <><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-2" /></>,
  customers: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.5-3.7 2.8-5.5 6.5-5.5s6 1.8 6.5 5.5" /><path d="M16 5.2a3.5 3.5 0 0 1 0 6.6M17 14.5c2.5.7 4 2.5 4.5 5.5" /></>,
  staff: <><circle cx="12" cy="8" r="3.5" /><path d="M4 21c.5-4.2 3.2-6.5 8-6.5s7.5 2.3 8 6.5" /><path d="m17 5 1.5 1.5L21 4" /></>,
  reports: <><path d="M4 20V4M4 20h17" /><path d="m7 15 4-4 3 2 5-7" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.6.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.6-.9l-1.7.6-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.9l-1.4-1.1 1.4-2.4 1.7.6a8 8 0 0 1 1.6-.9l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.6.9l1.7-.6 1.4 2.4-1.4 1.1a7 7 0 0 1-.1 1.9Z" /></>,
  search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></>,
  bell: <><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></>,
  chevron: <path d="m7 10 5 5 5-5" />,
  menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
  close: <><path d="m6 6 12 12M18 6 6 18" /></>,
  arrow: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  alert: <><path d="M12 3 2.8 20h18.4L12 3Z" /><path d="M12 9v4M12 17h.01" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></>,
};

function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {iconPaths[name]}
    </svg>
  );
}

const navigation: { heading: string; items: { label: string; icon: IconName }[] }[] = [
  { heading: "OVERVIEW", items: [{ label: "Dashboard", icon: "dashboard" }] },
  {
    heading: "OPERATIONS", items: [
      { label: "Products", icon: "products" },
      { label: "Inventory", icon: "inventory" },
      { label: "Suppliers & Purchasing", icon: "purchasing" },
      { label: "Sales & POS", icon: "sales" },
      { label: "Online Orders & Fulfillment", icon: "orders" },
      { label: "Payments & Refunds", icon: "payments" },
      { label: "Returns & Cancellations", icon: "returns" },
    ]
  },
  {
    heading: "MANAGEMENT", items: [
      { label: "Customers", icon: "customers" },
      { label: "Staff & Permissions", icon: "staff" },
      { label: "Reports & Analytics", icon: "reports" },
      { label: "Settings", icon: "settings" },
    ]
  },
];

const navigationPermissions: Record<string, string[]> = {
  Dashboard: ["dashboard.view"],
  Products: ["products.view"],
  Inventory: ["inventory.view"],
  "Suppliers & Purchasing": ["suppliers.view", "purchases.view"],
  "Sales & POS": ["sales.view"],
  "Online Orders & Fulfillment": ["orders.fulfillment.view"],
  "Payments & Refunds": ["payments.collect", "returns.view"],
  "Returns & Cancellations": [
    "returns.view",
    "orders.cancellations.view",
  ],
  "Customers": ["customers.view"],
  "Staff & Permissions": ["staff.view"],
  "Reports & Analytics": [
    "reports.dashboard.view",
    "reports.sales.view",
    "reports.inventory.view",
    "reports.purchases.view",
    "reports.customers.view",
    "reports.financial_summary.view",
    "reports.profit_loss.view",
  ],
  Settings: ["settings.view"],
};

function hasPermission(
  permissions: string[],
  required: string[]
) {
  return (
    permissions.includes("*") ||
    required.some((permission) => permissions.includes(permission))
  );
}

const pageDescriptions: Record<string, string> = {
  Products: "Manage the product catalog, variants, brands, and classifications.",
  Inventory: "Monitor stock levels, adjustments, transfers, and movement history.",
  "Suppliers & Purchasing": "Manage suppliers, purchase orders, and receiving.",
  "Sales & POS": "Review in-store sales and point-of-sale transactions.",
  "Online Orders": "Manage incoming online orders and their fulfillment process.",
  "Payments & Refunds": "Review payment collection, payment status, and refunds.",
  "Returns & Cancellations": "Process customer return and cancellation requests.",
  "Customers": "Manage customer profiles, contact information, and purchase history.",
  "Staff & Permissions": "Manage staff accounts, roles, and access permissions.",
  "Reports & Analytics": "Review sales, inventory, purchasing, and business performance.",
  Settings: "Configure ProGear workspace preferences.",
};

function Sidebar({
  active, onNavigate, open, onClose, permissions,
}: {
  active: string;
  onNavigate: (page: string) => void;
  open: boolean;
  onClose: () => void;
  permissions: string[];
}) {
  return (
    <>
      {open && <button aria-label="Close navigation overlay" className="sidebar-overlay" onClick={onClose} />}
      <aside className={`sidebar ${open ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">PG</div>
          <div className="brand-copy"><strong>ProGear PH</strong><span>SPORTS CENTER</span></div>
          <button className="mobile-close" onClick={onClose} aria-label="Close menu"><Icon name="close" /></button>
        </div>
        <div className="workspace-label"><span className="workspace-dot" /><span>MANAGEMENT WORKSPACE</span></div>
        <nav className="nav-groups" aria-label="Main navigation">
          {navigation
            .map((group) => ({
              ...group,
              items: group.items.filter((item) =>
                hasPermission(
                  permissions,
                  navigationPermissions[item.label] || []
                )
              ),
            }))
            .filter((group) => group.items.length > 0)
            .map((group) => (
              <div className="nav-group" key={group.heading}>
                <p className="nav-heading">{group.heading}</p>
                {group.items.map((item) => (
                  <button key={item.label}
                    className={`nav-item ${active === item.label ? "nav-active" : ""}`}
                    onClick={() => { onNavigate(item.label); onClose(); }}>
                    <Icon name={item.icon} />
                    <span>{item.label}</span>
                    {active === item.label && <span className="active-indicator" />}
                  </button>
                ))}
              </div>
            ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="secure-icon"><Icon name="staff" size={17} /></div>
          <div><strong>ProGear workspace</strong><span>Authorized access only</span></div>
        </div>
      </aside>
    </>
  );
}


type DashboardSale = {
  id: number;
  sale_id: number;
  amount: number | string;
  paid_at: string | null;
  created_at: string;
  refunded_amount?: number | string;
  order?: {
    id: number;
    order_number?: string;
    status?: string;
    payment_status?: string;
    total_amount?: number | string;
    created_at?: string;
  } | null;
};

type DashboardStock = {
  quantity_on_hand?: number;
  quantity_reserved?: number;
  product_variants?: {
    id?: number;
    sku?: string;
    products?: { id?: number; name?: string };
  } | null;
};

type DashboardData = {
  products: number;
  outOfStock: number;
  sales: DashboardSale[];
  salesAccess: boolean;
};

function MetricCard({
  label,
  icon,
  helper,
  value,
  loading,
}: {
  label: string;
  icon: IconName;
  helper: string;
  value: string;
  loading: boolean;
}) {
  return (
    <article className="metric-card">
      <div className="metric-top">
        <span>{label}</span>
        <span className="metric-icon"><Icon name={icon} /></span>
      </div>
      <div className="metric-value">{loading ? "..." : value}</div>
      <div className="metric-helper">{helper}</div>
      <div className="metric-status">
        <span className="status-dot" />
        {loading ? "Loading data..." : "Database data"}
      </div>
    </article>
  );
}

function Dashboard({ onNavigate }: { onNavigate: (page: string) => void }) {
  const [data, setData] = useState<DashboardData>({
    products: 0,
    outOfStock: 0,
    sales: [],
    salesAccess: false,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function loadDashboard() {
      setLoading(true);
      setError("");

      try {
        const {
          data: { session },
          error: sessionError,
        } = await supabase.auth.getSession();

        if (sessionError) throw sessionError;
        if (!session?.access_token) {
          throw new Error("Your session has expired. Please sign in again.");
        }

        const apiUrl = process.env.NEXT_PUBLIC_API_URL;
        if (!apiUrl) {
          throw new Error("The backend API URL is not configured.");
        }

        const headers = {
          Authorization: `Bearer ${session.access_token}`,
        };

        const [productsResponse, stockResponse, paymentsResponse] =
          await Promise.all([
            fetch(`${apiUrl}/products/`, { headers }),
            fetch(`${apiUrl}/inventory/stock`, { headers }),
            fetch(`${apiUrl}/payments/staff/transactions?limit=200`, {
              headers,
            }),
          ]);

        if (!productsResponse.ok) {
          throw new Error(
            `Products request failed (${productsResponse.status}).`
          );
        }

        if (!stockResponse.ok) {
          throw new Error(
            `Inventory request failed (${stockResponse.status}).`
          );
        }

        const productsData = await productsResponse.json();
        const stockData: DashboardStock[] = await stockResponse.json();

        const products = Array.isArray(productsData)
          ? productsData
          : productsData.products ?? [];

        const stock = Array.isArray(stockData)
          ? stockData
          : [];

        const outOfStock = stock.filter((item) => {
          const available =
            Number(item.quantity_on_hand ?? 0) -
            Number(item.quantity_reserved ?? 0);

          return available <= 0;
        }).length;

        let sales: DashboardSale[] = [];
        let salesAccess = false;

        if (paymentsResponse.ok) {
          const paymentsData = await paymentsResponse.json();
          sales = Array.isArray(paymentsData.transactions)
            ? paymentsData.transactions
            : [];
          salesAccess = true;
        } else if (
          paymentsResponse.status !== 403 &&
          paymentsResponse.status !== 401
        ) {
          throw new Error(
            `Sales request failed (${paymentsResponse.status}).`
          );
        }

        if (!cancelled) {
          setData({
            products: products.length,
            outOfStock,
            sales,
            salesAccess,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load dashboard data."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadDashboard();

    return () => {
      cancelled = true;
    };
  }, []);

  const paidSales = data.sales.filter(
    (sale) => sale.paid_at && sale.order
  );

  const uniqueSales = Array.from(
    new Map(paidSales.map((sale) => [sale.sale_id, sale])).values()
  );

  const totalSales = uniqueSales.reduce((total, sale) => {
    const saleAmount = Number(
      sale.order?.total_amount ?? sale.amount ?? 0
    );
    const refunded = Number(sale.refunded_amount ?? 0);

    return total + Math.max(0, saleAmount - refunded);
  }, 0);

  const weeklySales = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));

    const daySales = uniqueSales.filter((sale) => {
      const saleDate = new Date(
        sale.order?.created_at ?? sale.created_at
      );
      return saleDate.toDateString() === date.toDateString();
    });

    const amount = daySales.reduce((sum, sale) => {
      const saleAmount = Number(
        sale.order?.total_amount ?? sale.amount ?? 0
      );
      return sum + Math.max(
        0,
        saleAmount - Number(sale.refunded_amount ?? 0)
      );
    }, 0);

    return {
      label: date.toLocaleDateString("en-PH", { weekday: "short" }),
      amount,
    };
  });

  const maxDailySales = Math.max(
    ...weeklySales.map((day) => day.amount),
    1
  );

  const recentSales = [...data.sales]
    .sort((a, b) => {
      const dateA = new Date(
        a.order?.created_at ?? a.created_at
      ).getTime();
      const dateB = new Date(
        b.order?.created_at ?? b.created_at
      ).getTime();
      return dateB - dateA;
    })
    .slice(0, 5);

  return (
    <div className="dashboard-content">
      <div className="welcome-row">
        <div>
          <div className="eyebrow">WORKSPACE OVERVIEW</div>
          <h2>Dashboard</h2>
          <p className="page-subtitle">
            Overview of recorded ProGear operations.
          </p>
        </div>
        <div className="date-chip">
          <Icon name="calendar" size={16} />
          <span>Last 7 days</span>
        </div>
      </div>

      {error && (
        <div className="module-notice" role="alert">
          {error}
        </div>
      )}

      <div className="metrics-grid">
        <MetricCard
          label="NET SALES"
          icon="sales"
          helper="Paid sales less recorded refunds"
          value={
            data.salesAccess
              ? `₱${totalSales.toLocaleString("en-PH", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}`
              : "Restricted"
          }
          loading={loading}
        />
        <MetricCard
          label="SALES TRANSACTIONS"
          icon="orders"
          helper="Unique sales with recorded payment"
          value={
            data.salesAccess
              ? uniqueSales.length.toLocaleString("en-PH")
              : "Restricted"
          }
          loading={loading}
        />
        <MetricCard
          label="ACTIVE PRODUCTS"
          icon="products"
          helper="Products in the active catalog"
          value={data.products.toLocaleString("en-PH")}
          loading={loading}
        />
        <MetricCard
          label="OUT-OF-STOCK VARIANTS"
          icon="inventory"
          helper="Variants with no available stock"
          value={data.outOfStock.toLocaleString("en-PH")}
          loading={loading}
        />
      </div>

      <div className="dashboard-grid">
        <section className="panel sales-panel">
          <div className="panel-heading">
            <div>
              <h3>Sales performance</h3>
              <p>Recorded paid sales over the last 7 days</p>
            </div>
            <span className="panel-tag">
              {data.salesAccess ? "LIVE DATA" : "RESTRICTED"}
            </span>
          </div>

          {!data.salesAccess ? (
            <div className="chart-empty">
              <strong>Sales data is restricted</strong>
              <p>Your account does not have permission to view payment records.</p>
            </div>
          ) : (
            <div className="chart-empty">
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-end",
                  justifyContent: "space-around",
                  gap: "12px",
                  height: "180px",
                  width: "100%",
                  padding: "12px 4px",
                }}
              >
                {weeklySales.map((day) => (
                  <div
                    key={day.label}
                    style={{
                      flex: 1,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "flex-end",
                      height: "100%",
                      gap: "8px",
                    }}
                  >
                    <div
                      title={`₱${day.amount.toLocaleString("en-PH")}`}
                      style={{
                        width: "100%",
                        maxWidth: "42px",
                        height: `${Math.max(
                          4,
                          (day.amount / maxDailySales) * 130
                        )}px`,
                        background: "var(--primary, #2563eb)",
                        borderRadius: "6px 6px 0 0",
                      }}
                    />
                    <small>{day.label}</small>
                  </div>
                ))}
              </div>
              <p>
                Net sales are calculated from paid sales less recorded refunds.
              </p>
            </div>
          )}
        </section>

        <section className="panel alerts-panel">
          <div className="panel-heading">
            <div>
              <h3>Inventory attention</h3>
              <p>Variants with no available stock</p>
            </div>
            <button
              className="text-link"
              onClick={() => onNavigate("Inventory")}
            >
              View inventory <Icon name="arrow" size={14} />
            </button>
          </div>

          <div className="empty-state compact-empty">
            <div className="empty-icon">
              <Icon name="inventory" size={21} />
            </div>
            <strong>
              {loading
                ? "Loading inventory..."
                : `${data.outOfStock.toLocaleString("en-PH")} out-of-stock variants`}
            </strong>
            <p>
              Based on on-hand stock minus reserved stock.
            </p>
          </div>
        </section>
      </div>

      <section className="panel activity-panel">
        <div className="panel-heading">
          <div>
            <h3>Recent transactions</h3>
            <p>Latest recorded payment transactions</p>
          </div>
          <button
            className="text-link"
            onClick={() => onNavigate("Sales & POS")}
          >
            View sales <Icon name="arrow" size={14} />
          </button>
        </div>

        {!data.salesAccess ? (
          <div className="table-empty">
            <div>
              <strong>Transaction data is restricted</strong>
              <p>Your account does not have permission to view payment records.</p>
            </div>
          </div>
        ) : recentSales.length === 0 ? (
          <div className="table-empty">
            <div>
              <strong>
                {loading ? "Loading transactions..." : "No transactions found"}
              </strong>
              <p>Recorded transactions will appear here.</p>
            </div>
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={{ textAlign: "left", padding: "12px" }}>Order</th>
                  <th style={{ textAlign: "left", padding: "12px" }}>Date</th>
                  <th style={{ textAlign: "left", padding: "12px" }}>Status</th>
                  <th style={{ textAlign: "right", padding: "12px" }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {recentSales.map((sale) => (
                  <tr key={sale.id}>
                    <td style={{ padding: "12px" }}>
                      {sale.order?.order_number ?? `Sale #${sale.sale_id}`}
                    </td>
                    <td style={{ padding: "12px" }}>
                      {new Date(
                        sale.order?.created_at ?? sale.created_at
                      ).toLocaleDateString("en-PH")}
                    </td>
                    <td style={{ padding: "12px" }}>
                      {sale.order?.payment_status ?? "Recorded"}
                    </td>
                    <td style={{ padding: "12px", textAlign: "right" }}>
                      ₱{Number(
                        sale.order?.total_amount ?? sale.amount ?? 0
                      ).toLocaleString("en-PH", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="quick-links">
        <button onClick={() => onNavigate("Products")}>
          <span className="quick-icon"><Icon name="plus" /></span>
          <span><strong>Products</strong><small>Manage catalog items</small></span>
          <Icon name="arrow" size={16} />
        </button>
        <button onClick={() => onNavigate("Inventory")}>
          <span className="quick-icon"><Icon name="inventory" /></span>
          <span><strong>Inventory</strong><small>Review stock levels</small></span>
          <Icon name="arrow" size={16} />
        </button>
        <button onClick={() => onNavigate("Online Orders & Fulfillment")}>
          <span className="quick-icon"><Icon name="orders" /></span>
          <span><strong>Online orders</strong><small>Review customer orders</small></span>
          <Icon name="arrow" size={16} />
        </button>
        <button onClick={() => onNavigate("Reports & Analytics")}>
          <span className="quick-icon"><Icon name="reports" /></span>
          <span><strong>Reports</strong><small>View business reports</small></span>
          <Icon name="arrow" size={16} />
        </button>
      </div>
    </div>
  );
}


function ModulePlaceholder({ page }: { page: string }) {
  return (
    <div className="module-placeholder">
      <div className="eyebrow">PROGEAR MANAGEMENT</div>
      <h2>{page}</h2>
      <p>{pageDescriptions[page]}</p>
      <div className="module-notice">
        <div className="notice-icon"><Icon name="alert" /></div>
        <div><strong>Module foundation</strong><p>This section is reserved for the redesigned {page.toLowerCase()} workflow. We will connect it to the existing FastAPI endpoints and Supabase data rather than use sample records.</p></div>
      </div>
    </div>
  );
}

type StaffUser = {
  user_id: string;
  staff_id: number;
  account_type: "staff";
  role: "Admin" | "Manager" | "Inventory Staff" | "Sales Staff";
  name: string;
  email: string;
  permissions: string[];
};

export default function ManagerialApp({
  staffUser,
}: {
  staffUser: StaffUser;
}) {
  console.log("Current staff role:", staffUser.role);
  console.log("Current staff permissions:", staffUser.permissions);

  const [activePage, setActivePage] = useState("Dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  function navigateToPage(page: string) {
    const requiredPermissions = navigationPermissions[page] || [];

    if (hasPermission(staffUser.permissions, requiredPermissions)) {
      setActivePage(page);
      setSidebarOpen(false);
    }
  }

  async function handleSignOut() {
    const { error } = await supabase.auth.signOut();

    if (error) {
      console.error("Sign-out failed:", error.message);
    }
  }

  return (
    <div className="app-shell">
      <Sidebar
        active={activePage}
        onNavigate={navigateToPage}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        permissions={staffUser.permissions}
      />
      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button className="mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="Open navigation"><Icon name="menu" /></button>
            <div className="breadcrumb"><span>ProGear PH</span><b>/</b><strong>{activePage}</strong></div>
          </div>
          <div className="topbar-actions">
            {searchOpen && <input className="search-input" autoFocus placeholder="Search workspace..." aria-label="Search workspace" />}
            <button className="top-icon" onClick={() => setSearchOpen(!searchOpen)} aria-label="Toggle search"><Icon name="search" /></button>
            <button className="top-icon notification-button" aria-label="Notifications"><Icon name="bell" /><i /></button>
            <div className="topbar-divider" />
            <div className="account-chip">
              <div className="account-avatar">PG</div>

              <div className="account-text">
                <strong>Management</strong>
                <span>ProGear workspace</span>
              </div>

              <button
                type="button"
                onClick={handleSignOut}
                className="ml-3 rounded-md border px-3 py-2 text-sm hover:bg-gray-100"
              >
                Sign out
              </button>
            </div>
          </div>
        </header>
        <main className="main-content">
          {activePage === "Dashboard" ? (
            <Dashboard onNavigate={navigateToPage} />
          ) : activePage === "Products" ? (
            <ProductsPage
              canCreate={hasPermission(
                staffUser.permissions,
                ["products.create"]
              )}
            />
          ) : activePage === "Inventory" ? (
            <InventoryPage />
          ) : activePage === "Sales & POS" ? (
            <POSPage />
          ) : activePage === "Payments & Refunds" ? (
            <PaymentsPage />
          ) : activePage === "Returns & Cancellations" ? (
            <ReturnsCancellationsPage permissions={staffUser.permissions} />
          ) : activePage === "Suppliers & Purchasing" ? (
            <SuppliersPurchasingPage permissions={staffUser.permissions} />
          ) : activePage === "Online Orders & Fulfillment" ? (
            <OnlineOrdersPage permissions={staffUser.permissions} />
          ) : activePage === "Customers" ? (
            <CustomersPage permissions={staffUser.permissions} />
          ) : activePage === "Staff & Permissions" ? (
            <StaffPage permissions={staffUser.permissions} />
          ) : activePage === "Reports & Analytics" ? (
            <ReportsPage />
          ) : (
            <ModulePlaceholder page={activePage} />
          )}
        </main>
        <footer className="app-footer"><span>ProGear PH Sports Center</span><span>Management workspace</span></footer>
      </div>
    </div>
  );
}
