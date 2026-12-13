
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";

type StaffRole =
  | "Admin"
  | "Manager"
  | "Inventory Staff"
  | "Sales Staff";

type StaffRecord = {
  id: number;
  full_name: string;
  email: string;
  role: StaffRole;
  is_active: boolean;
  created_at: string | null;
  auth_user_id: string | null;
};

type Props = {
  permissions: string[];
};

const API_URL = process.env.NEXT_PUBLIC_API_URL;

const ROLES: StaffRole[] = [
  "Admin",
  "Manager",
  "Inventory Staff",
  "Sales Staff",
];

const ROLE_ACCESS: Record<StaffRole, string[]> = {
  Admin: [
    "Full system access",
    "Dashboard",
    "Products and inventory",
    "Suppliers and purchasing",
    "Sales, POS and payments",
    "Orders and fulfillment",
    "Returns and cancellations",
    "Customers",
    "Staff management",
    "Reports and analytics",
    "Settings",
  ],
  Manager: [
    "Dashboard",
    "Products and inventory",
    "Suppliers and purchasing",
    "Sales and payments",
    "Orders and fulfillment",
    "Returns and cancellations",
    "Customers",
    "Staff directory (view only)",
    "Reports and analytics",
  ],
  "Inventory Staff": [
    "Dashboard",
    "Products and inventory",
    "Suppliers and purchasing",
    "Returns restocking",
    "Inventory and purchasing reports",
    "Orders and fulfillment",
  ],
  "Sales Staff": [
    "Dashboard",
    "Product viewing",
    "Sales, POS and payments",
    "Customers",
    "Returns and refunds",
    "Sales and customer reports",
    "Orders and fulfillment",
    "Cancellation viewing",
  ],
};

export default function StaffPage({ permissions }: Props) {
  const canManage = permissions.includes("*");

  const [staff, setStaff] = useState<StaffRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");

  const [showCreate, setShowCreate] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffRecord | null>(null);
  const [selectedRole, setSelectedRole] = useState<StaffRole>("Sales Staff");
  const [selectedName, setSelectedName] = useState("");

  const [formName, setFormName] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formRole, setFormRole] = useState<StaffRole>("Sales Staff");
  const [saving, setSaving] = useState(false);

  const getHeaders = useCallback(async () => {
    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();

    if (sessionError) throw sessionError;

    if (!session?.access_token) {
      throw new Error("Your session has expired. Please sign in again.");
    }

    if (!API_URL) {
      throw new Error("The backend API URL is not configured.");
    }

    return {
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    };
  }, []);

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const headers = await getHeaders();
      const response = await fetch(`${API_URL}/staff/`, { headers });

      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(
          result?.detail || `Unable to load staff (${response.status}).`
        );
      }

      const result = await response.json();
      setStaff(Array.isArray(result) ? result : []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load staff records."
      );
    } finally {
      setLoading(false);
    }
  }, [getHeaders]);

  useEffect(() => {
    loadStaff();
  }, [loadStaff]);

  const filteredStaff = useMemo(() => {
    return staff.filter((person) => {
      const searchMatch =
        person.full_name.toLowerCase().includes(search.toLowerCase()) ||
        person.email.toLowerCase().includes(search.toLowerCase());

      const roleMatch =
        roleFilter === "All" || person.role === roleFilter;

      const statusMatch =
        statusFilter === "All" ||
        (statusFilter === "Active" && person.is_active) ||
        (statusFilter === "Inactive" && !person.is_active);

      return searchMatch && roleMatch && statusMatch;
    });
  }, [staff, search, roleFilter, statusFilter]);

  const activeCount = staff.filter((person) => person.is_active).length;
  const inactiveCount = staff.length - activeCount;
  const adminCount = staff.filter(
    (person) => person.role === "Admin" && person.is_active
  ).length;

  async function submitCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");

    try {
      const headers = await getHeaders();
      const response = await fetch(`${API_URL}/staff/`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          full_name: formName.trim(),
          email: formEmail.trim().toLowerCase(),
          role: formRole,
        }),
      });

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(result?.detail || "Unable to invite staff member.");
      }

      setShowCreate(false);
      setFormName("");
      setFormEmail("");
      setFormRole("Sales Staff");
      setSuccess(
        "Staff invitation sent. The employee must accept the invitation before signing in."
      );

      await loadStaff();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Staff invitation failed."
      );
    } finally {
      setSaving(false);
    }
  }

  async function submitEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingStaff) return;

    setSaving(true);
    setError("");
    setSuccess("");

    try {
      const headers = await getHeaders();
      const response = await fetch(
        `${API_URL}/staff/${editingStaff.id}`,
        {
          method: "PUT",
          headers,
          body: JSON.stringify({
            full_name: selectedName.trim(),
            role: selectedRole,
          }),
        }
      );

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(result?.detail || "Unable to update staff member.");
      }

      setEditingStaff(null);
      setSuccess("Staff information updated successfully.");
      await loadStaff();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Staff update failed."
      );
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus(person: StaffRecord) {
    const action = person.is_active ? "deactivate" : "reactivate";

    if (
      !window.confirm(
        `Are you sure you want to ${action} ${person.full_name}'s account?`
      )
    ) {
      return;
    }

    setError("");
    setSuccess("");

    try {
      const headers = await getHeaders();
      const response = await fetch(
        `${API_URL}/staff/${person.id}/status`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            is_active: !person.is_active,
          }),
        }
      );

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          result?.detail || `Unable to ${action} staff account.`
        );
      }

      setSuccess(
        `${person.full_name}'s account has been ${
          person.is_active ? "deactivated" : "reactivated"
        }.`
      );

      await loadStaff();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to update account status."
      );
    }
  }

  function openEdit(person: StaffRecord) {
    setEditingStaff(person);
    setSelectedName(person.full_name);
    setSelectedRole(person.role);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-xs font-semibold tracking-widest text-gray-500">
            PEOPLE AND ACCESS
          </div>
          <h2 className="mt-1 text-2xl font-bold text-gray-900">
            Staff & Permissions
          </h2>
          <p className="mt-1 text-sm text-gray-500">
            Manage staff accounts and review role-based system access.
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() => {
              setError("");
              setSuccess("");
              setShowCreate(true);
            }}
            className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
          >
            + Invite staff
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {success && (
        <div
          role="status"
          className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700"
        >
          {success}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Metric title="Total staff" value={staff.length} />
        <Metric title="Active accounts" value={activeCount} />
        <Metric title="Inactive accounts" value={inactiveCount} />
      </div>

      <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 p-4">
          <div>
            <h3 className="font-semibold text-gray-900">Staff directory</h3>
            <p className="mt-1 text-xs text-gray-500">
              {filteredStaff.length} of {staff.length} staff records
            </p>
          </div>

          <button
            type="button"
            onClick={loadStaff}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm hover:bg-gray-50"
          >
            Refresh
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 border-b border-gray-200 p-4 md:grid-cols-3">
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name or email..."
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-blue-500"
          />

          <select
            value={roleFilter}
            onChange={(event) => setRoleFilter(event.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
          >
            <option value="All">All roles</option>
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
          >
            <option value="All">All account statuses</option>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </select>
        </div>

        {loading ? (
          <div className="p-10 text-center text-sm text-gray-500">
            Loading staff records...
          </div>
        ) : filteredStaff.length === 0 ? (
          <div className="p-10 text-center">
            <p className="font-medium text-gray-700">
              No staff records found.
            </p>
            <p className="mt-1 text-sm text-gray-500">
              Try changing your search or filters.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3">Staff member</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Date added</th>
                  {canManage && (
                    <th className="px-4 py-3 text-right">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredStaff.map((person) => (
                  <tr key={person.id} className="hover:bg-gray-50">
                    <td className="px-4 py-4">
                      <div className="font-medium text-gray-900">
                        {person.full_name}
                      </div>
                      <div className="mt-1 text-xs text-gray-500">
                        {person.email}
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-700">
                        {person.role}
                      </span>
                    </td>
                    <td className="px-4 py-4">
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                          person.is_active
                            ? "bg-green-50 text-green-700"
                            : "bg-gray-100 text-gray-600"
                        }`}
                      >
                        {person.is_active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td className="px-4 py-4 text-gray-600">
                      {person.created_at
                        ? new Date(person.created_at).toLocaleDateString(
                            "en-PH"
                          )
                        : "—"}
                    </td>
                    {canManage && (
                      <td className="px-4 py-4 text-right">
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEdit(person)}
                            className="rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium hover:bg-gray-100"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleStatus(person)}
                            className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                              person.is_active
                                ? "border border-red-200 text-red-700 hover:bg-red-50"
                                : "border border-green-200 text-green-700 hover:bg-green-50"
                            }`}
                          >
                            {person.is_active ? "Deactivate" : "Activate"}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-gray-200 bg-white">
        <div className="border-b border-gray-200 p-4">
          <h3 className="font-semibold text-gray-900">
            Role permissions
          </h3>
          <p className="mt-1 text-sm text-gray-500">
            Access is assigned by staff role, not individually.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-2">
          {ROLES.map((role) => (
            <div
              key={role}
              className="rounded-lg border border-gray-200 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-semibold text-gray-900">{role}</h4>
                {role === "Admin" && (
                  <span className="rounded-full bg-blue-50 px-2 py-1 text-xs font-medium text-blue-700">
                    Full access
                  </span>
                )}
              </div>
              <ul className="mt-3 space-y-2">
                {ROLE_ACCESS[role].map((item) => (
                  <li
                    key={item}
                    className="flex items-start gap-2 text-sm text-gray-600"
                  >
                    <span className="mt-0.5 text-green-600">✓</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <p className="border-t border-gray-200 px-4 py-3 text-xs text-gray-500">
          Role access is enforced by the backend permission system. This
          reference summarizes the configured role access; it does not
          change permissions.
        </p>
      </section>

      {showCreate && (
        <Modal title="Invite staff member" onClose={() => setShowCreate(false)}>
          <form onSubmit={submitCreate} className="space-y-4">
            <Field label="Full name">
              <input
                required
                value={formName}
                onChange={(event) => setFormName(event.target.value)}
                className={inputClass}
                placeholder="Enter full name"
              />
            </Field>

            <Field label="Email address">
              <input
                required
                type="email"
                value={formEmail}
                onChange={(event) => setFormEmail(event.target.value)}
                className={inputClass}
                placeholder="employee@example.com"
              />
            </Field>

            <Field label="Staff role">
              <select
                value={formRole}
                onChange={(event) =>
                  setFormRole(event.target.value as StaffRole)
                }
                className={inputClass}
              >
                {ROLES.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </Field>

            <p className="text-xs text-gray-500">
              An invitation email will be sent to this address. The employee
              must accept it before signing in.
            </p>

            <ModalActions
              saving={saving}
              submitLabel="Send invitation"
              onCancel={() => setShowCreate(false)}
            />
          </form>
        </Modal>
      )}

      {editingStaff && (
        <Modal
          title="Edit staff member"
          onClose={() => setEditingStaff(null)}
        >
          <form onSubmit={submitEdit} className="space-y-4">
            <Field label="Full name">
              <input
                required
                value={selectedName}
                onChange={(event) => setSelectedName(event.target.value)}
                className={inputClass}
              />
            </Field>

            <Field label="Email address">
              <input
                disabled
                value={editingStaff.email}
                className={`${inputClass} bg-gray-100`}
              />
            </Field>

            <Field label="Staff role">
              <select
                value={selectedRole}
                onChange={(event) =>
                  setSelectedRole(event.target.value as StaffRole)
                }
                className={inputClass}
              >
                {ROLES.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </Field>

            <ModalActions
              saving={saving}
              submitLabel="Save changes"
              onCancel={() => setEditingStaff(null)}
            />
          </form>
        </Modal>
      )}
    </div>
  );
}

const inputClass =
  "w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm outline-none focus:border-blue-500";

function Metric({ title, value }: { title: string; value: number }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
        {title}
      </p>
      <p className="mt-2 text-2xl font-bold text-gray-900">{value}</p>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium text-gray-700">{label}</span>
      {children}
    </label>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="staff-modal-title"
        className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl"
      >
        <div className="mb-5 flex items-center justify-between gap-3">
          <h3 id="staff-modal-title" className="text-lg font-semibold">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-md px-2 py-1 text-gray-500 hover:bg-gray-100"
          >
            ✕
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}

function ModalActions({
  saving,
  submitLabel,
  onCancel,
}: {
  saving: boolean;
  submitLabel: string;
  onCancel: () => void;
}) {
  return (
    <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
      <button
        type="button"
        disabled={saving}
        onClick={onCancel}
        className="rounded-lg border border-gray-300 px-4 py-2 text-sm hover:bg-gray-50 disabled:opacity-50"
      >
        Cancel
      </button>
      <button
        type="submit"
        disabled={saving}
        className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
      >
        {saving ? "Saving..." : submitLabel}
      </button>
    </div>
  );
}
