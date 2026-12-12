
"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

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

export default function CustomersPage({ permissions }: Props) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState("");
  const [selectedCustomer, setSelectedCustomer] =
    useState<Customer | null>(null);
  const [history, setHistory] = useState<Sale[]>([]);
  const [form, setForm] = useState<CustomerForm>(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const canCreate = permissions.includes("*") ||
    permissions.includes("customers.create");

  const canUpdate = permissions.includes("*") ||
    permissions.includes("customers.update");

  const canViewHistory = permissions.includes("*") ||
    permissions.includes("customers.history.view");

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
    loadCustomers();
  }, [loadCustomers]);

  async function openCustomer(customer: Customer) {
    setSelectedCustomer(customer);
    setShowHistory(false);
    setShowForm(false);
  }

  function openCreateForm() {
    setSelectedCustomer(null);
    setEditingId(null);
    setForm(emptyForm);
    setShowForm(true);
    setShowHistory(false);
  }

  function openEditForm(customer: Customer) {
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
      setSelectedCustomer(result);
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
      setError(
        err instanceof Error ? err.message : "Unable to load history."
      );
    }
  }

  function closePanel() {
    setSelectedCustomer(null);
    setShowForm(false);
    setShowHistory(false);
    setEditingId(null);
    setForm(emptyForm);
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
            className="rounded-lg bg-black px-4 py-2 text-sm font-medium text-white"
          >
            Add Customer
          </button>
        )}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <input
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            loadCustomers(event.target.value);
          }}
          placeholder="Search customers by name..."
          className="w-full rounded-lg border px-4 py-2 text-sm"
        />

        <div className="rounded-lg border px-4 py-2 text-sm text-gray-600">
          {customers.length} customers
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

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
                  No customers found.
                </td>
              </tr>
            ) : (
              customers.map((customer) => (
                <tr key={customer.id} className="border-t">
                  <td className="px-4 py-3 font-medium">
                    {customer.full_name}
                  </td>
                  <td className="px-4 py-3">
                    {customer.email || "—"}
                  </td>
                  <td className="px-4 py-3">
                    {customer.phone || "—"}
                  </td>
                  <td className="px-4 py-3">
                    {customer.created_at
                      ? new Date(customer.created_at).toLocaleDateString()
                      : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => openCustomer(customer)}
                        className="text-blue-600 hover:underline"
                      >
                        View
                      </button>

                      {canUpdate && (
                        <button
                          onClick={() => openEditForm(customer)}
                          className="text-blue-600 hover:underline"
                        >
                          Edit
                        </button>
                      )}

                      {canViewHistory && (
                        <button
                          onClick={() => loadHistory(customer)}
                          className="text-blue-600 hover:underline"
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

      {(selectedCustomer || showForm) && (
        <div className="rounded-xl border p-5">
          <div className="mb-5 flex items-center justify-between">
            <h2 className="text-lg font-semibold">
              {showForm
                ? editingId
                  ? "Edit Customer"
                  : "Add Customer"
                : showHistory
                  ? "Purchase History"
                  : "Customer Details"}
            </h2>

            <button
              onClick={closePanel}
              className="text-sm text-gray-500 hover:text-black"
            >
              Close
            </button>
          </div>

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
                  className="w-full rounded-lg border px-3 py-2"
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
                  className="w-full rounded-lg border px-3 py-2"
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
                  className="w-full rounded-lg border px-3 py-2"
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
                  className="w-full rounded-lg border px-3 py-2"
                  rows={3}
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-black px-5 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save Customer"}
              </button>
            </form>
          ) : showHistory && selectedCustomer ? (
            <div className="space-y-4">
              <p className="text-sm text-gray-500">
                Purchase records for {selectedCustomer.full_name}
              </p>

              {history.length === 0 ? (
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
                              ? new Date(sale.created_at).toLocaleDateString()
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
                    ? new Date(selectedCustomer.created_at).toLocaleDateString()
                    : "—"}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-xs text-gray-500">Address</p>
                <p>{selectedCustomer.address || "—"}</p>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
