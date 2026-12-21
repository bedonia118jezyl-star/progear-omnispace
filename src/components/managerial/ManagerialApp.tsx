"use client";

import { useEffect, useState, type ReactNode } from "react";
import "./operations.css";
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
import Analytics from "../reports/Analytics";
import SettingsPage from "./SettingsPage";
import ReviewsPage from "../reviews/ReviewsPage";

type IconName =
  | "dashboard" | "products" | "inventory" | "purchasing" | "sales"
  | "orders" | "fulfillment" | "payments" | "returns" | "customers"
  | "staff" | "reports" | "settings" | "search" | "bell" | "chevron"
  | "menu" | "close" | "arrow" | "plus" | "alert" | "calendar" | "reviews";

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
  reviews: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z" />,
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
    heading: "CATALOG & STOCK", items: [
      { label: "Products", icon: "products" },
      { label: "Inventory", icon: "inventory" },
      { label: "Suppliers & Purchasing", icon: "purchasing" },
    ]
  },
  {
    heading: "SALES & SERVICE", items: [
      { label: "Sales & POS", icon: "sales" },
      { label: "Online Orders & Fulfillment", icon: "orders" },
      { label: "Payments & Refunds", icon: "payments" },
      { label: "Returns & Cancellations", icon: "returns" },
      { label: "Reviews & Feedback", icon: "reviews" },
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
  "Sales & POS": ["sales.create"],
  "Online Orders & Fulfillment": ["orders.fulfillment.view"],
  "Payments & Refunds": ["payments.collect"],
  "Returns & Cancellations": [
    "returns.view",
    "orders.cancellations.view",
  ],
  "Reviews & Feedback": ["reviews.view"],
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
  "Reviews & Feedback": "Review and moderate customer product feedback.",
  "Customers": "Manage customer profiles, contact information, and purchase history.",
  "Staff & Permissions": "Manage staff accounts, roles, and access permissions.",
  "Reports & Analytics": "Review sales, inventory, purchasing, and business performance.",
  Settings: "Review and configure the active tax and checkout values.",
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
        <nav id="managerial-navigation" className="nav-groups" aria-label="Main navigation">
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
                  <button key={item.label} title={item.label} aria-label={item.label}
                    className={`nav-item ${active === item.label ? "nav-active" : ""}`}
                    aria-current={active === item.label ? "page" : undefined}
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
          <div><strong>Staging · Synthetic data</strong><span>Authorized access only</span></div>
        </div>
      </aside>
    </>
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

  const [activePage, setActivePage] = useState("Dashboard");
  const [compact, setCompact] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [workspaceSearch, setWorkspaceSearch] = useState("");

  useEffect(() => {
    function handleWorkspaceKeys(event: KeyboardEvent) {
      const target = event.target;
      const isTyping = target instanceof HTMLElement
        && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

      if (event.key === "Escape") {
        setSidebarOpen(false);
        setSearchOpen(false);
        setWorkspaceSearch("");
        return;
      }

      if (!isTyping && (event.key === "/" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k"))) {
        event.preventDefault();
        setSearchOpen(true);
      }
    }

    window.addEventListener("keydown", handleWorkspaceKeys);
    return () => window.removeEventListener("keydown", handleWorkspaceKeys);
  }, []);

  useEffect(() => {
    if (!sidebarOpen) return;
    const trigger = document.querySelector<HTMLButtonElement>(".operations .mobile-menu");
    const desktop = window.matchMedia("(min-width: 981px)");
    const closeDrawer = () => setSidebarOpen(false);
    desktop.addEventListener("change", closeDrawer);
    document.querySelector<HTMLButtonElement>(".operations .mobile-close")?.focus();
    return () => {
      desktop.removeEventListener("change", closeDrawer);
      trigger?.focus({ preventScroll: true });
    };
  }, [sidebarOpen]);

  function navigateToPage(page: string) {
    const requiredPermissions = navigationPermissions[page] || [];

    if (hasPermission(staffUser.permissions, requiredPermissions)) {
      setActivePage(page);
      window.scrollTo(0, 0);
      setSidebarOpen(false);
      setSearchOpen(false);
      setWorkspaceSearch("");
    }
  }

  async function handleSignOut() {
    const { error } = await supabase.auth.signOut();

    if (error) {
      console.error("Sign-out failed:", error.message);
    }
  }

  return (
    <div className={compact ? "app-shell operations compact" : "app-shell operations"}>
      <Sidebar

        active={activePage}
        onNavigate={navigateToPage}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        permissions={staffUser.permissions}
      />
      <div className="main-area" inert={sidebarOpen}>
        <header className="topbar">
          <div className="topbar-left">
            <button type="button" className="rail-toggle" aria-controls="managerial-navigation"
              aria-expanded={!compact} aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
              title={compact ? "Expand sidebar" : "Collapse sidebar"} onClick={() => setCompact(!compact)}>
              <Icon name="menu" />
            </button>
            <button className="mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="Open navigation" aria-expanded={sidebarOpen} aria-controls="managerial-navigation"><Icon name="menu" /></button>
            <div className="breadcrumb"><span>ProGear PH</span><b>/</b><strong>{activePage}</strong></div>
          </div>
          <div className="topbar-actions">
            {searchOpen && (
              <div className="workspace-search-wrap">
                <input
                  className="search-input"
                  autoFocus
                  value={workspaceSearch}
                  onChange={(event) => setWorkspaceSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setSearchOpen(false);
                    if (event.key === "Enter") {
                      const first = navigation.flatMap((section) => section.items)
                        .find((item) => item.label.toLowerCase().includes(workspaceSearch.trim().toLowerCase())
                          && hasPermission(staffUser.permissions, navigationPermissions[item.label] || []));
                      if (first) navigateToPage(first.label);
                    }
                  }}
                  placeholder="Find a workspace section..."
                  aria-label="Find a workspace section"
                  aria-controls="workspace-search-results"
                />
                {workspaceSearch.trim() && <div id="workspace-search-results" className="workspace-search-results" role="listbox" aria-label="Matching sections">
                  {navigation.flatMap((section) => section.items)
                    .filter((item) => item.label.toLowerCase().includes(workspaceSearch.trim().toLowerCase())
                      && hasPermission(staffUser.permissions, navigationPermissions[item.label] || []))
                    .map((item) => <button key={item.label} type="button" role="option" aria-selected={activePage === item.label} onClick={() => navigateToPage(item.label)}><Icon name={item.icon} size={16} />{item.label}</button>)}
                  {!navigation.flatMap((section) => section.items).some((item) => item.label.toLowerCase().includes(workspaceSearch.trim().toLowerCase()) && hasPermission(staffUser.permissions, navigationPermissions[item.label] || [])) && <p>No accessible sections match.</p>}
                </div>}
              </div>
            )}
            <button className="top-icon" onClick={() => setSearchOpen(!searchOpen)} aria-label="Search workspace" aria-expanded={searchOpen} title="Search modules (/ or Ctrl+K)"><Icon name="search" /></button>
            <span className="ops-stage">Staging · Synthetic data</span>
            <div className="account-chip">
              <div className="account-avatar" aria-label={`${staffUser.role} account`} title={`${staffUser.name} · ${staffUser.role}`}>{staffUser.name.trim().slice(0, 1).toUpperCase() || "P"}</div>

              <div className="account-text">
                <strong>{staffUser.name}</strong>
                <span>{staffUser.role} · ProGear PH</span>
              </div>

              <button
                type="button"
                onClick={handleSignOut}
                className="sign-out"
              >
                Sign out
              </button>
            </div>
          </div>
        </header>
        <main className="main-content" aria-label={activePage}>
          {activePage === "Dashboard" ? (
            <Analytics key="dashboard" onNavigate={navigateToPage} permissions={staffUser.permissions} />
          ) : activePage === "Products" ? (
            <ProductsPage
              canCreate={hasPermission(
                staffUser.permissions,
                ["products.create"]
              )}
              canUpdate={hasPermission(
                staffUser.permissions,
                ["products.update"]
              )}
              canManageLifecycle={hasPermission(
                staffUser.permissions,
                ["products.lifecycle"]
              )}
            />
          ) : activePage === "Inventory" ? (
            <InventoryPage permissions={staffUser.permissions} />
          ) : activePage === "Sales & POS" ? (
            <POSPage lookup={hasPermission(staffUser.permissions, ["customers.view"])} />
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
          ) : activePage === "Reviews & Feedback" ? (
            <ReviewsPage permissions={staffUser.permissions} />
          ) : activePage === "Staff & Permissions" ? (
            <StaffPage permissions={staffUser.permissions} />
          ) : activePage === "Reports & Analytics" ? (
            <Analytics key="reports" permissions={staffUser.permissions} />
          ) : activePage === "Settings" ? (
            <><aside className="ops-info"><strong>System information · ProGear-Staging-v2</strong><p>Academic demonstration environment with synthetic historical transactions and reviews. Isolated from OmniSpace. Reporting time zone is Asia/Manila.</p></aside><SettingsPage canUpdate={hasPermission(staffUser.permissions, ["settings.update"])} /></>
          ) : (
            <ModulePlaceholder page={activePage} />
          )}
        </main>
        <footer className="app-footer"><span>ProGear PH Sports Center</span><span>Management workspace</span></footer>
      </div>
    </div>
  );
}
