
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import ManagerDialog from "../ui/ManagerDialog";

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
  job_title: string | null;
  location_id: number | null;
  employment_start_date: string | null;
  employment_end_date: string | null;
  is_active: boolean;
  provisioning_status: "invited" | "active" | "cancelled";
  access_status: "active" | "suspended";
  created_at: string | null;
  auth_user_id: string | null;
};
type StaffLocation = { id: number; name: string; code: string; location_type: "Store" | "Warehouse"; is_active: boolean };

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
const POSITIONS: { title: string; role: StaffRole; locationType: StaffLocation["location_type"] | null }[] = [
  { title: "Administrator", role: "Admin", locationType: null },
  { title: "Store Manager", role: "Manager", locationType: "Store" },
  { title: "Warehouse Manager", role: "Manager", locationType: "Warehouse" },
  { title: "Warehouse Inventory Staff", role: "Inventory Staff", locationType: "Warehouse" },
  { title: "Store Inventory Staff", role: "Inventory Staff", locationType: "Store" },
  { title: "Sales Staff", role: "Sales Staff", locationType: "Store" },
];

const ROLE_ACCESS: Record<StaffRole, { view: string[]; operate: string[] }> = {
  Admin: {
    view: ["ProGear organization records across all modules"],
    operate: ["Organization-wide administration of ProGear operations, staff, and settings"],
  },
  Manager: {
    view: ["Dashboard, catalog, stock, suppliers, purchasing, sales, payments, customers, returns, reports, staff directory, orders, reviews, and loyalty"],
    operate: ["Catalog, inventory, purchasing and receiving, sales and collections, customer records, returns and refunds, fulfillment and cancellations, review moderation, and loyalty"],
  },
  "Inventory Staff": {
    view: ["Dashboard, catalog, inventory, suppliers, purchasing, orders, inventory reports, and purchasing reports"],
    operate: ["Product maintenance, stock receiving and adjustments, transfers, supplier and purchase records, receiving, and order fulfillment"],
  },
  "Sales Staff": {
    view: ["Dashboard, catalog, sales, payments, customers, returns, orders, cancellations, sales reports, and customer reports"],
    operate: ["POS sales and payment collection, customer records, return requests and refund processing, and order fulfillment"],
  },
};

export default function StaffPage({ permissions }: Props) {
  const canManage = permissions.includes("*");

  const [staff, setStaff] = useState<StaffRecord[]>([]);
  const [locations, setLocations] = useState<StaffLocation[]>([]);
  const [locationsError, setLocationsError] = useState("");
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
  const [formTitle, setFormTitle] = useState("Sales Staff");
  const [formLocationId, setFormLocationId] = useState("");
  const [formStartDate, setFormStartDate] = useState("");
  const [editTitle, setEditTitle] = useState("Sales Staff");
  const [editLocationId, setEditLocationId] = useState("");
  const [editStartDate, setEditStartDate] = useState("");
  const [saving, setSaving] = useState(false);
  const formLocationUnavailable = formRole !== "Admin" && (
    locationsError !== "" || !locations.some((location) =>
      POSITIONS.find((position) => position.title === formTitle)?.locationType === location.location_type
    )
  );
  const editLocationUnavailable = selectedRole !== "Admin" && (
    locationsError !== "" || !locations.some((location) =>
      POSITIONS.find((position) => position.title === editTitle)?.locationType === location.location_type
    )
  );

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
    await Promise.resolve();
    setLoading(true);
    setError("");

    try {
      const headers = await getHeaders();
      const [response, locationResponse] = await Promise.all([
        fetch(`${API_URL}/staff/`, { headers }),
        fetch(`${API_URL}/inventory/locations`, { headers }),
      ]);

      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(
          result?.detail || `Unable to load staff (${response.status}).`
        );
      }

      const result = await response.json();
      setStaff(Array.isArray(result) ? result : []);
      if (locationResponse.ok) {
        const locationRows = await locationResponse.json();
        setLocations(Array.isArray(locationRows) ? locationRows.filter((row: StaffLocation) => row.is_active) : []);
        setLocationsError("");
      } else {
        setLocations([]);
        setLocationsError("Workplace options could not be loaded. Refresh before inviting or editing staff assignments.");
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load staff records."
      );
    } finally {
      setLoading(false);
    }
  }, [getHeaders]);

  useEffect(() => {
    const task = window.setTimeout(() => void loadStaff(), 0);
    return () => window.clearTimeout(task);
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
  const eligibleAdminCount = staff.filter((person) => person.role === "Admin" && person.is_active && person.provisioning_status === "active" && person.access_status === "active").length;
  const isLastEligibleAdmin = (person: StaffRecord) => person.role === "Admin" && person.is_active && person.provisioning_status === "active" && person.access_status === "active" && eligibleAdminCount <= 1;
  async function submitCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const allowedLocations = locations.filter((location) => POSITIONS.find((position) => position.title === formTitle)?.locationType === location.location_type);
    if (formRole !== "Admin" && !formLocationId && allowedLocations.length === 0) {
      setError("No active workplace of the required type is configured. Ask a ProGear Admin to set up an active Store or Warehouse first.");
      return;
    }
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
          job_title: formTitle,
          location_id: formLocationId ? Number(formLocationId) : null,
          employment_start_date: formStartDate || null,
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
      setFormTitle("Sales Staff");
      setFormLocationId("");
      setFormStartDate("");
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
    const allowedLocations = locations.filter((location) => POSITIONS.find((position) => position.title === editTitle)?.locationType === location.location_type);
    if (selectedRole !== "Admin" && !editLocationId && allowedLocations.length === 0) {
      setError("No active workplace of the required type is configured. Ask a ProGear Admin to set up an active Store or Warehouse first.");
      return;
    }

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
            job_title: editTitle,
            location_id: editLocationId ? Number(editLocationId) : null,
            employment_start_date: editStartDate || null,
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
    if (!person.is_active) {
      setError("Former employee records are preserved for transaction history. Rehiring is not supported by the current employment history model.");
      return;
    }
    const action = "end employment for";

    if (
      !window.confirm(
        `Are you sure you want to ${action} ${person.full_name}? This also revokes staff access.`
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
        `${person.full_name}'s employment has ended and their staff access has been revoked.`
      );

      await loadStaff();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to update account status."
      );
    }
  }

  async function updateAccess(person: StaffRecord) {
    const nextStatus = person.access_status === "active" ? "suspended" : "active";
    const action = nextStatus === "suspended" ? "suspend access for" : "restore access for";
    if (!window.confirm(`Are you sure you want to ${action} ${person.full_name}?`)) return;

    setError("");
    setSuccess("");
    try {
      const headers = await getHeaders();
      const response = await fetch(`${API_URL}/staff/${person.id}/access`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ access_status: nextStatus }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.detail || "Unable to update staff access.");
      setSuccess(`System access ${nextStatus === "suspended" ? "suspended" : "restored"} for ${person.full_name}.`);
      await loadStaff();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update staff access.");
    }
  }

  async function invitationAction(person: StaffRecord, action: "resend" | "cancel") {
    if (action === "cancel" && !window.confirm(`Cancel ${person.full_name}'s pending invitation?`)) return;
    setError("");
    setSuccess("");
    try {
      const headers = await getHeaders();
      const response = await fetch(`${API_URL}/staff/${person.id}/${action}-invitation`, {
        method: "POST",
        headers,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.detail || `Unable to ${action} invitation.`);
      setSuccess(result?.message || `Invitation ${action === "resend" ? "resend requested" : "cancelled"}.`);
      await loadStaff();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Unable to ${action} invitation.`);
    }
  }

  async function requestRecovery(person: StaffRecord) {
    if (!window.confirm(`Send a password recovery link to ${person.full_name}'s registered work email?`)) return;
    setError("");
    setSuccess("");
    try {
      const headers = await getHeaders();
      const response = await fetch(`${API_URL}/staff/${person.id}/password-recovery`, { method: "POST", headers });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.detail || "Unable to request password recovery.");
      setSuccess(result?.message || "Password recovery request submitted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to request password recovery.");
    }
  }

  function openEdit(person: StaffRecord) {
    setEditingStaff(person);
    setSelectedName(person.full_name);
    setSelectedRole(person.role);
    setEditTitle(person.job_title || POSITIONS.find((position) => position.role === person.role)?.title || "Sales Staff");
    setEditLocationId(person.role === "Admin" ? "" : person.location_id ? String(person.location_id) : "");
    setEditStartDate(person.employment_start_date || "");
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
            className="rounded-lg bg-[#176b50] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#104c3b]"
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
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-[#176b50]"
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
            <table className="w-full min-w-[1000px] text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3">Staff member</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Employment</th>
                  <th className="px-4 py-3">Employment dates</th>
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
                      <div className="mt-1 text-xs text-gray-500">{person.job_title || "Position not set"}{person.location_id ? ` · ${locations.find((location) => location.id === person.location_id)?.name || "Assigned location"}` : " · Organization-wide"}</div>
                    </td>
                    <td className="px-4 py-4">
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                          person.is_active
                            ? "bg-green-50 text-green-700"
                            : "bg-gray-100 text-gray-600"
                        }`}
                      >
                        {person.is_active ? "Employed" : "Former employee"}
                      </span>
                      <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                        <span className={`rounded-full px-2 py-1 ${person.provisioning_status === "active" ? "bg-blue-50 text-blue-700" : person.provisioning_status === "invited" ? "bg-amber-50 text-amber-700" : "bg-gray-100 text-gray-600"}`}>
                          {person.provisioning_status === "invited" ? "Invitation pending" : person.provisioning_status === "active" ? "Onboarded" : "Invitation cancelled"}
                        </span>
                        <span className={`rounded-full px-2 py-1 ${person.access_status === "active" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>
                          {person.access_status === "active" ? "Access enabled" : "Access suspended"}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-4 text-gray-600">
                      <div>Start: {person.employment_start_date ? new Date(`${person.employment_start_date}T00:00:00`).toLocaleDateString("en-PH") : "Not recorded"}</div>
                      <div className="mt-1 text-xs text-slate-500">End: {person.employment_end_date ? new Date(`${person.employment_end_date}T00:00:00`).toLocaleDateString("en-PH") : person.is_active ? "Current" : "Not recorded"}</div>
                    </td>
                    {canManage && (
                      <td className="px-4 py-4 text-right">
                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEdit(person)}
                            className="rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium hover:bg-gray-100"
                          >
                            Edit
                          </button>
                          {person.is_active ? (
                            <button
                              type="button"
                              disabled={isLastEligibleAdmin(person)}
                              title={isLastEligibleAdmin(person) ? "The last eligible ProGear Admin cannot have employment ended." : undefined}
                              onClick={() => toggleStatus(person)}
                              className="rounded-md border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                            >End employment</button>
                          ) : (
                            <span className="rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600" title="Employment has ended. Historical records are retained and account access cannot be restored from this row.">Former employee · access unavailable</span>
                          )}
                          {person.is_active && <details className="relative text-left">
                            <summary className="list-none rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700">More actions <span aria-hidden="true">⌄</span></summary>
                            <div className="absolute right-0 z-20 mt-2 flex min-w-48 flex-col gap-1 rounded-xl border border-slate-200 bg-white p-2 text-left shadow-xl">
                              {person.provisioning_status === "invited" ? <>
                                <button type="button" onClick={() => invitationAction(person, "resend")} className="rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50">Resend invitation</button>
                                <button type="button" onClick={() => invitationAction(person, "cancel")} className="rounded-lg px-3 py-2 text-left text-xs font-medium text-red-700 hover:bg-red-50">Cancel invitation</button>
                              </> : <>
                                <button type="button" disabled={person.provisioning_status !== "active" || (person.access_status === "active" && isLastEligibleAdmin(person))} title={person.provisioning_status !== "active" ? "Complete staff onboarding before changing account access." : isLastEligibleAdmin(person) ? "The last eligible ProGear Admin cannot be suspended." : undefined} onClick={() => updateAccess(person)} className={`rounded-lg px-3 py-2 text-left text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${person.access_status === "active" ? "text-amber-800 hover:bg-amber-50" : "text-emerald-800 hover:bg-emerald-50"}`}>
                                  {person.access_status === "active" ? "Suspend access" : "Restore access"}
                                </button>
                                <button type="button" disabled={person.provisioning_status !== "active"} title={person.provisioning_status !== "active" ? "Complete staff onboarding before sending a recovery link." : undefined} onClick={() => requestRecovery(person)} className="rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">Request password recovery</button>
                              </>}
                            </div>
                          </details>}
                          {isLastEligibleAdmin(person) && <p className="mt-2 max-w-52 text-left text-[11px] leading-4 text-amber-800">This is the last active ProGear Admin. Keep their employment and access active.</p>}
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
                  <span className="rounded-full bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800">
                    ProGear-wide
                  </span>
                )}
              </div>
              {role === "Admin" && <p className="mt-2 text-xs leading-5 text-slate-500">This grants authority within ProGear only. It does not grant OmniSpace platform administration or access to other organizations.</p>}
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                {([['View / review', ROLE_ACCESS[role].view], ['Operational actions', ROLE_ACCESS[role].operate]] as const).map(([heading, items]) => <div key={heading} className="rounded-lg bg-slate-50 p-3">
                  <h5 className="text-xs font-bold uppercase tracking-wide text-slate-600">{heading}</h5>
                  <ul className="mt-2 space-y-2">{items.map((item) => <li key={item} className="flex items-start gap-2 text-sm leading-5 text-gray-700"><span aria-hidden="true" className="mt-0.5 text-emerald-700">✓</span><span>{item}</span></li>)}</ul>
                </div>)}
              </div>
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
                onChange={(event) => {
                  const role = event.target.value as StaffRole;
                  setFormRole(role);
                  const nextPosition = POSITIONS.find((position) => position.role === role)!;
                  setFormTitle(nextPosition.title);
                  setFormLocationId("");
                }}
                className={inputClass}
              >
                {ROLES.map((role) => (
                  <option key={role} value={role} disabled={!!editingStaff && isLastEligibleAdmin(editingStaff) && role !== "Admin"}>
                    {role}
                  </option>
                ))}
              </select>
            </Field>
            {editingStaff && isLastEligibleAdmin(editingStaff) && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">This is the last eligible ProGear Admin. The backend prevents removing or suspending the final active Admin.</p>}

            <Field label="Job position">
              <select value={formTitle} onChange={(event) => setFormTitle(event.target.value)} className={inputClass}>
                {POSITIONS.filter((position) => position.role === formRole).map((position) => <option key={position.title} value={position.title}>{position.title}</option>)}
              </select>
            </Field>

            <Field label="Workplace assignment">
              <select required={formRole !== "Admin"} disabled={locationsError !== "" || (formRole !== "Admin" && !locations.some((location) => POSITIONS.find((position) => position.title === formTitle)?.locationType === location.location_type))} value={formLocationId} onChange={(event) => setFormLocationId(event.target.value)} className={`${inputClass} disabled:cursor-not-allowed disabled:bg-slate-100`}>
                {formRole === "Admin" && <option value="">Organization-wide</option>}
                {locations.filter((location) => POSITIONS.find((position) => position.title === formTitle)?.locationType === location.location_type).map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                {formRole !== "Admin" && !locationsError && !locations.some((location) => POSITIONS.find((position) => position.title === formTitle)?.locationType === location.location_type) && <option value="">No active {POSITIONS.find((position) => position.title === formTitle)?.locationType || "workplace"} configured</option>}
              </select>
            </Field>
            {formRole !== "Admin" && <p className={`-mt-3 text-xs leading-5 ${locationsError ? "text-red-700" : "text-amber-800"}`}>{locationsError || (locations.some((location) => POSITIONS.find((position) => position.title === formTitle)?.locationType === location.location_type) ? "Assign this employee to an active workplace matching their position." : `No active ${POSITIONS.find((position) => position.title === formTitle)?.locationType || "workplace"} is configured. Set one up before inviting this role.`)}</p>}

            <Field label="Employment start date">
              <input type="date" value={formStartDate} onChange={(event) => setFormStartDate(event.target.value)} className={inputClass} />
            </Field>

            <p className="text-xs text-gray-500">
              An invitation email will be sent to this address. The employee
              must accept it before signing in.
            </p>

            <ModalActions
              saving={saving}
              blockedReason={formLocationUnavailable ? locationsError || `Add an active ${POSITIONS.find((position) => position.title === formTitle)?.locationType || "workplace"} before inviting this role.` : undefined}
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
                onChange={(event) => {
                  const role = event.target.value as StaffRole;
                  setSelectedRole(role);
                  const nextPosition = POSITIONS.find((position) => position.role === role)!;
                  setEditTitle(nextPosition.title);
                  setEditLocationId("");
                }}
                className={inputClass}
              >
                {ROLES.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Job position">
              <select value={editTitle} onChange={(event) => setEditTitle(event.target.value)} className={inputClass}>
                {POSITIONS.filter((position) => position.role === selectedRole).map((position) => <option key={position.title} value={position.title}>{position.title}</option>)}
              </select>
            </Field>

            <Field label="Workplace assignment">
              <select required={selectedRole !== "Admin"} disabled={locationsError !== "" || (selectedRole !== "Admin" && !locations.some((location) => POSITIONS.find((position) => position.title === editTitle)?.locationType === location.location_type))} value={editLocationId} onChange={(event) => setEditLocationId(event.target.value)} className={`${inputClass} disabled:cursor-not-allowed disabled:bg-slate-100`}>
                {selectedRole === "Admin" && <option value="">Organization-wide</option>}
                {locations.filter((location) => POSITIONS.find((position) => position.title === editTitle)?.locationType === location.location_type).map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                {selectedRole !== "Admin" && !locationsError && !locations.some((location) => POSITIONS.find((position) => position.title === editTitle)?.locationType === location.location_type) && <option value="">No active {POSITIONS.find((position) => position.title === editTitle)?.locationType || "workplace"} configured</option>}
              </select>
            </Field>
            {selectedRole !== "Admin" && <p className={`-mt-3 text-xs leading-5 ${locationsError ? "text-red-700" : "text-amber-800"}`}>{locationsError || (locations.some((location) => POSITIONS.find((position) => position.title === editTitle)?.locationType === location.location_type) ? "The workplace must match the selected job position." : `No active ${POSITIONS.find((position) => position.title === editTitle)?.locationType || "workplace"} is configured. Set one up before assigning this role.`)}</p>}

            <Field label="Employment start date">
              <input type="date" value={editStartDate} onChange={(event) => setEditStartDate(event.target.value)} className={inputClass} />
            </Field>


            <ModalActions
              saving={saving}
              blockedReason={editLocationUnavailable ? locationsError || `Add an active ${POSITIONS.find((position) => position.title === editTitle)?.locationType || "workplace"} before assigning this role.` : undefined}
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
  "w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm outline-none focus:border-[#176b50]";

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
    <ManagerDialog title={title} onClose={onClose} widthClass="max-w-lg">
        {children}
    </ManagerDialog>
  );
}

function ModalActions({
  saving,
  blockedReason,
  submitLabel,
  onCancel,
}: {
  saving: boolean;
  blockedReason?: string;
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
        disabled={saving || !!blockedReason}
        title={blockedReason}
        className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {saving ? "Saving..." : submitLabel}
      </button>
    </div>
  );
}
