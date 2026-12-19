"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import ManagerDialog from "@/components/ui/ManagerDialog";

const API_URL = process.env.NEXT_PUBLIC_API_URL;

type BusinessSettings = {
  id: number;
  currency_code: string;
  delivery_fee: number | string | null;
  tax_rate: number | string | null;
  is_active: boolean;
  updated_at: string | null;
};

type SettingsResponse = { configuration: BusinessSettings | null };

type SettingsDraft = {
  deliveryFee: string;
  taxRatePercent: string;
};

const emptyDraft: SettingsDraft = { deliveryFee: "", taxRatePercent: "" };

function formatMoney(value: number | string | null, currency: string) {
  if (value === null || value === "") return "Not configured";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "Not configured";

  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function formatRate(value: number | string | null) {
  if (value === null || value === "") return "Not configured";
  const rate = Number(value);
  if (!Number.isFinite(rate)) return "Not configured";

  return new Intl.NumberFormat("en-PH", {
    style: "percent",
    maximumFractionDigits: 2,
  }).format(rate);
}

async function getAuthHeaders() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!data.session?.access_token) {
    throw new Error("Your session has expired. Please sign in again.");
  }
  return {
    Authorization: `Bearer ${data.session.access_token}`,
    "Content-Type": "application/json",
  };
}

async function readResponse<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      payload?.detail ? `${payload.detail} (HTTP ${response.status})` : `The settings request failed (HTTP ${response.status}).`,
    );
  }
  return payload as T;
}

export default function SettingsPage({ canUpdate = false }: { canUpdate?: boolean }) {
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [draft, setDraft] = useState<SettingsDraft>(emptyDraft);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [success, setSuccess] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const loadSettings = useCallback(async (isRefresh = false) => {
    await Promise.resolve();
    setLoadFailed(false);
    if (!API_URL) {
      setLoadFailed(true);
      setError("Backend API URL is not configured.");
      setLoading(false);
      setRefreshing(false);
      return;
    }

    setError("");
    setSuccess("");
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const response = await fetch(`${API_URL}/settings/business`, {
        headers: await getAuthHeaders(),
        cache: "no-store",
      });
      const result = await readResponse<SettingsResponse>(response);
      const configuration = result.configuration;
      setSettings(configuration);
      setDraft(configuration ? {
        deliveryFee: configuration.delivery_fee == null ? "" : String(configuration.delivery_fee),
        taxRatePercent: configuration.tax_rate == null ? "" : String(Number(configuration.tax_rate) * 100),
      } : emptyDraft);
    } catch (loadError) {
      setLoadFailed(true);
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Unable to load business settings.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const task = window.setTimeout(() => void loadSettings(), 0);
    return () => window.clearTimeout(task);
  }, [loadSettings]);

  function requestSettingsSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canUpdate || !API_URL) return;

    const deliveryFee = Number(draft.deliveryFee);
    const taxRatePercent = Number(draft.taxRatePercent);
    if (!Number.isFinite(deliveryFee) || deliveryFee < 0) {
      setError("Enter a delivery fee of PHP 0.00 or more.");
      return;
    }
    if (!Number.isFinite(taxRatePercent) || taxRatePercent < 0 || taxRatePercent > 100) {
      setError("Enter a tax rate between 0% and 100%.");
      return;
    }
    if (!/^\d+(\.\d{1,2})?$/.test(draft.deliveryFee) || !/^\d+(\.\d{1,2})?$/.test(draft.taxRatePercent)) {
      setError("Use no more than two decimal places for the fee and tax rate.");
      return;
    }

    setConfirmOpen(true);
  }

  async function saveSettings() {
    if (!canUpdate || !API_URL) return;
    const deliveryFee = Number(draft.deliveryFee);
    const taxRatePercent = Number(draft.taxRatePercent);
    setConfirmOpen(false);
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const response = await fetch(`${API_URL}/settings/business`, {
        method: "PUT",
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          currency_code: "PHP",
          delivery_fee: deliveryFee,
          tax_rate: taxRatePercent / 100,
        }),
      });
      const result = await readResponse<SettingsResponse>(response);
      if (!result.configuration) {
        throw new Error("The backend saved the request but returned no active configuration.");
      }
      setSettings(result.configuration);
      setDraft({
        deliveryFee: String(result.configuration.delivery_fee ?? ""),
        taxRatePercent: result.configuration.tax_rate == null
          ? ""
          : String(Number(result.configuration.tax_rate) * 100),
      });
      setSuccess("Business settings saved.");
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Unable to save business settings.",
      );
    } finally {
      setSaving(false);
    }
  }

  const updatedAt = settings?.updated_at
    ? new Date(settings.updated_at).toLocaleString("en-PH", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Manila",
      })
    : "Not saved yet";

  return (
    <section className="settings-page" aria-labelledby="settings-title">
      <div className="settings-page-heading">
        <div>
          <div className="eyebrow">PROGEAR MANAGEMENT</div>
          <h2 id="settings-title">Business settings</h2>
          <p className="page-subtitle">
            Manage the currency and checkout values used by ProGear.
          </p>
        </div>
        <button
          type="button"
          className="settings-refresh"
          onClick={() => void loadSettings(true)}
          disabled={loading || refreshing || saving}
        >
          {refreshing ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {error && !loadFailed && <div className="settings-state settings-error" role="alert"><strong>Settings request failed</strong><p>{error}</p></div>}
      {success && <div className="settings-state settings-success" role="status">{success}</div>}
      <aside className="settings-readonly-note" aria-label="Data provenance">
        <strong>Data provenance</strong>
        <p>This academic environment uses synthetic operational records and is not connected to OmniSpace. Keep its records separate from production and central synchronization.</p>
      </aside>
      {loading ? (
        <div className="settings-state" role="status" aria-live="polite">Loading business settings...</div>
      ) : loadFailed ? (
        <div className="settings-state settings-error" role="alert">
          <strong>Configuration status is unknown</strong>
          <p>{error} No configuration changes are available until the request succeeds.</p>
          <button type="button" className="settings-refresh" onClick={() => void loadSettings(true)} disabled={refreshing || saving}>
            {refreshing ? "Retrying..." : "Retry request"}
          </button>
        </div>
      ) : (
        <>
          <div className={`settings-summary ${settings ? "" : "settings-summary-warning"}`}>
            <span className="settings-status-dot" />
            <div>
              <strong>{settings ? "Active configuration" : "Configuration needed"}</strong>
              <span>{settings ? `Last updated ${updatedAt}` : "No active checkout configuration has been saved."}</span>
            </div>
            <span className="settings-readonly-tag">{canUpdate ? "Admin access" : "Read only"}</span>
          </div>

          <div className="settings-values">
            <article className="settings-value-card">
              <span>Currency</span>
              <strong>{settings?.currency_code || "PHP"}</strong>
              <small>ProGear uses Philippine Peso</small>
            </article>
            <article className="settings-value-card">
              <span>Online delivery fee</span>
              <strong>{formatMoney(settings?.delivery_fee ?? null, settings?.currency_code || "PHP")}</strong>
              <small>Applied to online orders</small>
            </article>
            <article className="settings-value-card">
              <span>Tax rate</span>
              <strong>{formatRate(settings?.tax_rate ?? null)}</strong>
              <small>Stored separately and used in checkout calculations</small>
            </article>
          </div>

          {canUpdate ? (
            <form className="settings-form" onSubmit={requestSettingsSave}>
              <div className="settings-form-heading">
                <div><h3>Checkout configuration</h3><p>Updates apply to new checkouts. Existing sales keep their recorded amounts.</p></div>
              </div>
              <div className="settings-form-grid">
                <label>
                  Currency
                  <input value="PHP" readOnly aria-readonly="true" />
                  <small>Currency is fixed to PHP by the database.</small>
                </label>
                <label>
                  Online delivery fee (₱)
                  <input type="number" min="0" step="0.01" required value={draft.deliveryFee} onChange={(event) => { setDraft((current) => ({ ...current, deliveryFee: event.target.value })); setError(""); setSuccess(""); }} />
                  <small>Enter ₱0.00 if ProGear does not charge a delivery fee.</small>
                </label>
                <label>
                  Tax rate (%)
                  <input type="number" min="0" max="100" step="0.01" required value={draft.taxRatePercent} onChange={(event) => { setDraft((current) => ({ ...current, taxRatePercent: event.target.value })); setError(""); setSuccess(""); }} />
                  <small>Enter a percentage; the API stores it as a decimal rate.</small>
                </label>
              </div>
              <div className="settings-form-actions">
                <span>Tax is added to the taxable checkout amount. Existing sales keep their recorded totals.</span>
                <button type="submit" className="settings-save" disabled={saving || refreshing || loading}>
                  Save Configuration
                </button>
              </div>
            </form>
          ) : (
            <aside className="settings-readonly-note">
              <strong>Administrator access required to change settings</strong>
              <p>Your role can review business settings. Only an Admin can update delivery fees and tax rates.</p>
            </aside>
          )}
        </>
      )}
      {confirmOpen && <ManagerDialog title="Confirm checkout configuration" onClose={() => setConfirmOpen(false)} widthClass="max-w-lg">
        <p className="text-sm leading-6 text-slate-600">These values will be used for new checkouts. Existing sales keep the tax, fees, and totals already recorded.</p>
        <dl className="mt-5 grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-2">
          <div><dt className="text-xs font-medium text-slate-500">Online delivery fee</dt><dd className="mt-1 font-semibold text-slate-900">{formatMoney(draft.deliveryFee, "PHP")}</dd></div>
          <div><dt className="text-xs font-medium text-slate-500">Tax rate</dt><dd className="mt-1 font-semibold text-slate-900">{draft.taxRatePercent === "" ? "Not configured" : `${Number(draft.taxRatePercent).toLocaleString("en-PH", { maximumFractionDigits: 2 })}%`}</dd></div>
        </dl>
        <p className="mt-4 text-xs leading-5 text-slate-500">Tax is calculated separately and added to the taxable checkout amount. Online checkout includes configured delivery fees in that amount.</p>
        <div className="mt-6 flex justify-end gap-2 border-t border-slate-100 pt-4"><button type="button" onClick={() => setConfirmOpen(false)} disabled={saving} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50">Review values</button><button type="button" onClick={() => void saveSettings()} disabled={saving} className="rounded-lg bg-[#176b50] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#104c3b] disabled:opacity-50">{saving ? "Saving…" : "Confirm and save"}</button></div>
      </ManagerDialog>}
    </section>
  );
}
