"use client";

import { useState, type ReactNode } from "react";
import ProductsPage from "../products/ProductsPage";
import { supabase } from "../../lib/supabase";
import InventoryPage from "../inventory/InventoryPage";
import POSPage from "../sales/POSPage";
import PaymentsPage from "../payments/PaymentsPage";
import ReturnsCancellationsPage from "../returns/ReturnsCancellationsPage";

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
      { label: "Online Orders", icon: "orders" },
      { label: "Fulfillment", icon: "fulfillment" },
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
  "Online Orders": ["orders.fulfillment.view"],
  Fulfillment: ["orders.fulfillment.view"],
  "Payments & Refunds": ["payments.collect", "returns.view"],
  "Returns & Cancellations": [
    "returns.view",
    "orders.cancellations.view",
  ],
  Customers: ["customers.view"],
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
  "Online Orders": "Review customer orders placed through the online storefront.",
  Fulfillment: "Manage order preparation, dispatch, and delivery progress.",
  "Payments & Refunds": "Review payment collection, payment status, and refunds.",
  "Returns & Cancellations": "Process customer return and cancellation requests.",
  Customers: "View and manage ProGear customer records.",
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

function MetricCard({ label, icon, helper }: { label: string; icon: IconName; helper: string }) {
  return (
    <article className="metric-card">
      <div className="metric-top"><span>{label}</span><span className="metric-icon"><Icon name={icon} /></span></div>
      <div className="metric-value">—</div>
      <div className="metric-helper">{helper}</div>
      <div className="metric-status"><span className="status-dot" /> Awaiting live data connection</div>
    </article>
  );
}

function Dashboard({ onNavigate }: { onNavigate: (page: string) => void }) {
  return (
    <div className="dashboard-content">
      <div className="welcome-row">
        <div>
          <div className="eyebrow">WORKSPACE OVERVIEW</div>
          <h2>Dashboard</h2>
          <p className="page-subtitle">A live overview of ProGear operations will appear here once connected.</p>
        </div>
        <div className="date-chip"><Icon name="calendar" size={16} /> <span>Live reporting period</span></div>
      </div>

      <div className="metrics-grid">
        <MetricCard label="TOTAL SALES" icon="sales" helper="Sales within selected period" />
        <MetricCard label="SALES TRANSACTIONS" icon="orders" helper="Completed and recorded sales" />
        <MetricCard label="ACTIVE PRODUCTS" icon="products" helper="Currently active catalog items" />
        <MetricCard label="LOW STOCK ITEMS" icon="inventory" helper="Items at or below reorder level" />
      </div>

      <div className="dashboard-grid">
        <section className="panel sales-panel">
          <div className="panel-heading">
            <div><h3>Sales performance</h3><p>Sales totals and trends over time</p></div>
            <span className="panel-tag">DATA CONNECTION PENDING</span>
          </div>
          <div className="chart-empty">
            <div className="chart-empty-icon"><Icon name="reports" size={25} /></div>
            <strong>No sales data to display yet</strong>
            <p>This chart will use recorded ProGear sales from the database.</p>
          </div>
        </section>
        <section className="panel alerts-panel">
          <div className="panel-heading">
            <div><h3>Inventory attention</h3><p>Stock that may need action</p></div>
            <button className="text-link" onClick={() => onNavigate("Inventory")}>View inventory <Icon name="arrow" size={14} /></button>
          </div>
          <div className="empty-state compact-empty">
            <div className="empty-icon"><Icon name="inventory" size={21} /></div>
            <strong>Inventory alerts will appear here</strong>
            <p>Low-stock and out-of-stock items will be listed after API integration.</p>
          </div>
        </section>
      </div>

      <section className="panel activity-panel">
        <div className="panel-heading">
          <div><h3>Recent transactions</h3><p>Latest sales recorded by ProGear</p></div>
          <button className="text-link" onClick={() => onNavigate("Sales & POS")}>View sales <Icon name="arrow" size={14} /></button>
        </div>
        <div className="table-empty">
          <div className="empty-icon"><Icon name="sales" size={21} /></div>
          <div><strong>No transactions loaded</strong><p>Recent transactions will appear here when the sales API is connected.</p></div>
        </div>
      </section>

      <div className="quick-links">
        <button onClick={() => onNavigate("Products")}><span className="quick-icon"><Icon name="plus" /></span><span><strong>Products</strong><small>Manage catalog items</small></span><Icon name="arrow" size={16} /></button>
        <button onClick={() => onNavigate("Inventory")}><span className="quick-icon"><Icon name="inventory" /></span><span><strong>Inventory</strong><small>Review stock levels</small></span><Icon name="arrow" size={16} /></button>
        <button onClick={() => onNavigate("Online Orders")}><span className="quick-icon"><Icon name="orders" /></span><span><strong>Online orders</strong><small>Review customer orders</small></span><Icon name="arrow" size={16} /></button>
        <button onClick={() => onNavigate("Reports & Analytics")}><span className="quick-icon"><Icon name="reports" /></span><span><strong>Reports</strong><small>View business reports</small></span><Icon name="arrow" size={16} /></button>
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
          ) : (
            <ModulePlaceholder page={activePage} />
          )}
        </main>
        <footer className="app-footer"><span>ProGear PH Sports Center</span><span>Management workspace</span></footer>
      </div>
    </div>
  );
}
