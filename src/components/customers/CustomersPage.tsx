
"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import ManagerDialog from "@/components/ui/ManagerDialog";

const API_URL = process.env.NEXT_PUBLIC_API_URL;

type Customer = {
  id: number;
  full_name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  created_at: string | null;
};

type Sale = {
  id: number;
  order_number: string | null;
  sales_channel: string | null;
  status: string | null;
  payment_status: string | null;
  payment_method: string | null;
  subtotal: number | null;
  discount: number | null;
  delivery_fee: number | null;
  tax_amount: number | null;
  total_amount: number | null;
  created_at: string | null;
};

type CustomerForm = {
  full_name: string;
  email: string;
  phone: string;
  address: string;
};

type Props = {
  permissions: string[];
};

const emptyForm: CustomerForm = {
  full_name: "",
  email: "",
  phone: "",
  address: "",
};
const PAGE_SIZE = 50;

export default function CustomersPage({ permissions }: Props) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(0);
  const [selectedCustomer, setSelectedCustomer] =
    useState<Customer | null>(null);
  const [history, setHistory] = useState<Sale[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [form, setForm] = useState<CustomerForm>(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const canCreate = permissions.includes("*") ||
    permissions.includes("customers.create");

  const canUpdate = permissions.includes("*") ||
    permissions.includes("customers.update");

  const canViewHistory = permissions.includes("*") ||
    permissions.includes("customers.history.view");
  const pageCount = Math.max(1, Math.ceil(customers.length / PAGE_SIZE));
  const [order,setOrder]=useState("Name");
  const completed=history.filter(x=>x.status==="Completed"&&x.payment_status==="Paid");
  const visibleCustomers = [...customers].sort((a,b)=>order==="Name"?a.full_name.localeCompare(b.full_name):order==="Newest"?(b.created_at||"").localeCompare(a.created_at||""):a.id-b.id).slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  const getHeaders = useCallback(async () => {
    const { data, error } = await supabase.auth.getSession();

    if (error || !data.session?.access_token) {
      throw new Error("Your session has expired. Please sign in again.");
    }

    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${data.session.access_token}`,
    };
  }, []);

  const loadCustomers = useCallback(async (term = "") => {
    await Promise.resolve();
    try {
      setLoading(true);
      setError("");

      const headers = await getHeaders();
      const query = term.trim()
        ? `?search=${encodeURIComponent(term.trim())}`
        : "";

      const response = await fetch(
        `${API_URL}/customers/${query}`,
        { headers }
      );

      if (!response.ok) {
        throw new Error("Unable to load customers.");
      }

      const data = await response.json();
      setCustomers(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong."
      );
    } finally {
      setLoading(false);
    }
  }, [getHeaders]);

  useEffect(() => {
    const task = window.setTimeout(() => void loadCustomers(search), search ? 250 : 0);
    return () => window.clearTimeout(task);
  }, [loadCustomers, search]);

  async function openCustomer(customer: Customer) {
    setSelectedCustomer(customer);
    setShowHistory(false);
    setShowForm(false);
  }

  function openCreateForm() {
    setError("");
    setSuccess("");
    setSelectedCustomer(null);
    setEditingId(null);
    setForm(emptyForm);
    setShowForm(true);
    setShowHistory(false);
  }

  function openEditForm(customer: Customer) {
    setError("");
    setSuccess("");
    setEditingId(customer.id);
    setForm({
      full_name: customer.full_name ?? "",
      email: customer.email ?? "",
      phone: customer.phone ?? "",
      address: customer.address ?? "",
    });
    setSelectedCustomer(customer);
    setShowForm(true);
    setShowHistory(false);
  }

  async function submitCustomer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!form.full_name.trim()) {
      setError("Customer name is required.");
      return;
    }

    try {
      setSaving(true);
      setError("");

      const headers = await getHeaders();
      const isEditing = editingId !== null;

      const response = await fetch(
        isEditing
          ? `${API_URL}/customers/${editingId}`
          : `${API_URL}/customers/`,
        {
          method: isEditing ? "PATCH" : "POST",
          headers,
          body: JSON.stringify({
            full_name: form.full_name.trim(),
            email: form.email.trim() || null,
            phone: form.phone.trim() || null,
            address: form.address.trim() || null,
          }),
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.detail || "Unable to save customer.");
      }

      setShowForm(false);
      setEditingId(null);
      setForm(emptyForm);
      setSelectedCustomer(null);
      setSuccess(isEditing ? "Customer details updated." : "Customer added.");
      await loadCustomers(search);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to save customer."
      );
    } finally {
      setSaving(false);
    }
  }

  async function loadHistory(customer: Customer) {
    try {
      setError("");
      setHistoryError("");
      setHistoryLoading(true);
      setSelectedCustomer(customer);
      setShowHistory(true);
      setShowForm(false);
      setHistory([]);

      const headers = await getHeaders();
      const response = await fetch(
        `${API_URL}/customers/${customer.id}/history`,
        { headers }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.detail || "Unable to load purchase history.");
      }

      setHistory(result);
    } catch (err) {
      setHistoryError(
        err instanceof Error ? err.message : "Unable to load history."
      );
    } finally {
      setHistoryLoading(false);
    }
  }

  function closePanel() {
    setSelectedCustomer(null);
    setShowForm(false);
    setShowHistory(false);
    setEditingId(null);
    setForm(emptyForm);
    setError("");
  }

  const peso = (value: number | null) =>
    `₱${Number(value ?? 0).toLocaleString("en-PH", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Customers</h1>
          <p className="mt-1 text-sm text-gray-500">
            Manage customer information and purchase history.
          </p>
        </div>

        {canCreate && (
          <button
            onClick={openCreateForm}
            className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#104c3b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            Add Customer
          </button>
        )}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <select aria-label="Customer order" value={order} onChange={e=>{setOrder(e.target.value);setCurrentPage(0)}}><option>Name</option><option>Newest</option><option>Customer ID</option></select>
        <input
          type="search"
          aria-label="Name, email, phone or #ID"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setCurrentPage(0);
          }}
          placeholder="Name, email, phone or #ID..."
          className="w-full rounded-lg border px-4 py-2 text-sm"
        />

        <div className="rounded-lg border px-4 py-2 text-sm text-gray-600">
          {customers.length} {customers.length === 1 ? "customer" : "customers"} found
        </div>
      </div>

      {error && !showForm && !showHistory && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}
      {success && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{success}</div>}

      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-left text-sm">
          <thead className="bg-gray-50 text-gray-600">
            <tr>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Phone</th>
              <th className="px-4 py-3">Registered</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>

          <tbody>
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-gray-500">
                  Loading customers...
                </td>
              </tr>
            ) : customers.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-gray-500">
                  {search.trim() ? "No customers match your search." : "No customer records are available yet."}
                </td>
              </tr>
            ) : (
              visibleCustomers.map((customer) => (
                <tr key={customer.id} className="border-t">
                  <td className="px-4 py-3 font-medium">
                    <span className="buyer-initial">{customer.full_name.trim().slice(0,1)}</span>{customer.full_name} <small>#{customer.id}</small>
                  </td>
                  <td className="px-4 py-3">
                    {customer.email || "—"}
                  </td>
                  <td className="px-4 py-3">
                    {customer.phone || "—"}
                  </td>
                  <td className="px-4 py-3">
                    {customer.created_at
                      ? new Date(customer.created_at).toLocaleDateString("en-PH", {dateStyle:"medium", timeZone:"Asia/Manila"})
                      : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => openCustomer(customer)}
                        className="text-[#176b50] hover:underline"
                      >
                        View
                      </button>

                      {canUpdate && (
                        <button
                          onClick={() => openEditForm(customer)}
                          className="text-[#176b50] hover:underline"
                        >
                          Edit
                        </button>
                      )}

                      {canViewHistory && (
                        <button
                          onClick={() => loadHistory(customer)}
                          className="text-[#176b50] hover:underline"
                        >
                          History
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {!loading && !error && customers.length > PAGE_SIZE && <nav aria-label="Customer pages" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
        <span className="text-slate-600">Showing {currentPage * PAGE_SIZE + 1}–{Math.min((currentPage + 1) * PAGE_SIZE, customers.length)} of {customers.length} matching records</span>
        <div className="flex gap-2"><button type="button" disabled={currentPage === 0} onClick={() => setCurrentPage((page) => Math.max(0, page - 1))} className="rounded-lg border border-slate-300 px-3 py-2 font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-50">Previous</button><span className="px-2 py-2 text-slate-600">Page {currentPage + 1} of {pageCount}</span><button type="button" disabled={currentPage + 1 >= pageCount} onClick={() => setCurrentPage((page) => Math.min(pageCount - 1, page + 1))} className="rounded-lg border border-slate-300 px-3 py-2 font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-50">Next</button></div>
      </nav>}

      {(selectedCustomer || showForm) && (
        <ManagerDialog
          title={showForm ? editingId ? "Edit customer" : "Add customer" : showHistory ? "Purchase history" : "Customer details"}
          onClose={() => { if (!saving) closePanel(); }}
        >
          {error && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
          {showForm ? (
            <form onSubmit={submitCustomer} className="space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium">
                  Full Name *
                </label>
                <input
                  required
                  value={form.full_name}
                  onChange={(event) =>
                    setForm({ ...form, full_name: event.target.value })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium">
                  Email
                </label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(event) =>
                    setForm({ ...form, email: event.target.value })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium">
                  Phone
                </label>
                <input
                  value={form.phone}
                  onChange={(event) =>
                    setForm({ ...form, phone: event.target.value })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium">
                  Address
                </label>
                <textarea
                  value={form.address}
                  onChange={(event) =>
                    setForm({ ...form, address: event.target.value })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-100"
                  rows={3}
                />
              </div>

              <p className="text-xs leading-5 text-slate-500">This creates or updates a customer record only. It does not create a customer sign-in account or send an invitation.</p>
              <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
                <button type="button" onClick={closePanel} disabled={saving} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50">Cancel</button>
                <button type="submit" disabled={saving} className="rounded-lg bg-[#176b50] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#104c3b] disabled:opacity-50">
                  {saving ? "Saving…" : editingId ? "Save changes" : "Add customer"}
                </button>
              </div>
            </form>
          ) : showHistory && selectedCustomer ? (
            <div className="space-y-4">
              <p className="text-sm text-gray-500">
                Purchase records for {selectedCustomer.full_name}
              </p>

              {!historyLoading&&!historyError&&<p className="bi-note">{completed.length} paid completed orders · {peso(completed.reduce((a,x)=>a+Number(x.total_amount),0))} total {completed[0]?.created_at&&" · Latest "+new Date(completed[0].created_at).toLocaleDateString("en-PH",{timeZone:"Asia/Manila"})}</p>}
              {historyError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{historyError}</div>}
              {historyLoading ? (
                <p role="status" className="py-6 text-center text-sm text-gray-500">Loading purchase history…</p>
              ) : historyError ? null : history.length === 0 ? (
                <p className="py-6 text-center text-sm text-gray-500">
                  No purchase history found.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-gray-50">
                      <tr>
                        <th className="px-3 py-2">Order</th>
                        <th className="px-3 py-2">Channel</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Payment</th>
                        <th className="px-3 py-2">Total</th>
                        <th className="px-3 py-2">Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((sale) => (
                        <tr key={sale.id} className="border-t">
                          <td className="px-3 py-2">
                            {sale.order_number || `#${sale.id}`}
                          </td>
                          <td className="px-3 py-2">
                            {sale.sales_channel || "—"}
                          </td>
                          <td className="px-3 py-2">
                            {sale.status || "—"}
                          </td>
                          <td className="px-3 py-2">
                            {sale.payment_status || "—"}
                          </td>
                          <td className="px-3 py-2">
                            {peso(sale.total_amount)}
                          </td>
                          <td className="px-3 py-2">
                            {sale.created_at
                              ? new Date(sale.created_at).toLocaleDateString("en-PH", {dateStyle:"medium", timeZone:"Asia/Manila"})
                              : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : selectedCustomer ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-xs text-gray-500">Full Name</p>
                <p className="font-medium">{selectedCustomer.full_name}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">Email</p>
                <p>{selectedCustomer.email || "—"}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">Phone</p>
                <p>{selectedCustomer.phone || "—"}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">Registered</p>
                <p>
                  {selectedCustomer.created_at
                    ? new Date(selectedCustomer.created_at).toLocaleDateString("en-PH", {dateStyle:"medium", timeZone:"Asia/Manila"})
                    : "—"}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-xs text-gray-500">Address</p>
                <p>{selectedCustomer.address || "—"}</p>
              </div>
            </div>
          ) : null}
        </ManagerDialog>
      )}
    </div>
  );
}
