"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";

const API_URL = process.env.NEXT_PUBLIC_API_URL;

type Location = { id: number; name: string; code: string; location_type: string };
type Variant = {
  id: number; sku: string; size: string | null; color: string | null;
  price: number; is_active?: boolean;
};
type Product = {
  id: number; name: string; image_url: string | null;
  brands?: { name: string } | null;
  product_variants: Variant[];
};
type StockRow = {
  variant_id: number; location_id: number; quantity_on_hand: number;
  quantity_reserved: number;
};
type CartLine = { variant: Variant; productName: string; quantity: number };
type Receipt = {
  sale_id: number; receipt_number: string; subtotal: number; tax_rate: number;
  tax_amount: number; total_amount: number; payment_method: string; change_due: number;
};

const money = (value: number) => new Intl.NumberFormat("en-PH", {
  style: "currency", currency: "PHP",
}).format(value);

export default function POSPage() {
  const [locations, setLocations] = useState<Location[]>([]);
  const [locationId, setLocationId] = useState("");
  const [locationScope, setLocationScope] = useState<"organization" | "assigned">("assigned");
  const [products, setProducts] = useState<Product[]>([]);
  const [stock, setStock] = useState<StockRow[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [search, setSearch] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const [amountTendered, setAmountTendered] = useState("");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const token = useCallback(async () => {
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    const value = data.session?.access_token;
    if (!value) throw new Error("Your session has expired. Please sign in again.");
    return value;
  }, []);

  const loadData = useCallback(async () => {
    if (!API_URL) throw new Error("NEXT_PUBLIC_API_URL is not configured.");
    const accessToken = await token();
    const response = await fetch(`${API_URL}/pos/catalog`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.detail || "Unable to load POS catalog.");
    }
    const data = await response.json();
    const availableLocations: Location[] = Array.isArray(data.locations)
      ? data.locations
      : data.location ? [data.location] : [];
    setLocations(availableLocations);
    setLocationScope(data.location_scope === "organization" ? "organization" : "assigned");
    setProducts(Array.isArray(data.products) ? data.products : []);
    setStock(Array.isArray(data.stock) ? data.stock : []);
    setLocationId((current) => current || String(availableLocations[0]?.id ?? ""));
    setError("");
  }, [token]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        setLoading(true);
        await loadData();
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Unable to load POS.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [loadData]);

  const availableFor = useCallback((variantId: number) => {
    const row = stock.find((x) =>
      x.variant_id === variantId && String(x.location_id) === locationId
    );
    return row ? row.quantity_on_hand - row.quantity_reserved : 0;
  }, [stock, locationId]);

  const visibleProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    return products.filter((p) =>
      (!term || p.name.toLowerCase().includes(term) ||
        p.product_variants.some((v) => v.sku.toLowerCase().includes(term))) &&
      p.product_variants.some((v) => v.is_active !== false && availableFor(v.id) > 0)
    );
  }, [products, search, availableFor]);
  const locationUnavailable = locations.length === 0;

  // Match create_pos_sale: tax-exclusive prices, rounded once per sale.
  const subtotalCents = cart.reduce((sum, line) =>
    sum + Math.round(Number(line.variant.price) * 100) * line.quantity, 0);
  const taxPercent = 12;
  const taxCents = Math.round(subtotalCents * taxPercent / 100);
  const totalCents = subtotalCents + taxCents;
  const cash = Number(amountTendered || 0);
  const cashCents = Math.round(cash * 100);
  const canSubmit = cart.length > 0 && !!locationId &&
    (paymentMethod !== "Cash" || (Number.isFinite(cash) && cash === cashCents / 100 && cashCents >= totalCents));

  function addToCart(product: Product, variant: Variant) {
    setReceipt(null);
    setCart((current) => {
      const found = current.find((line) => line.variant.id === variant.id);
      if (found) {
        if (found.quantity >= availableFor(variant.id)) return current;
        return current.map((line) => line.variant.id === variant.id
          ? { ...line, quantity: line.quantity + 1 } : line);
      }
      return [...current, { variant, productName: product.name, quantity: 1 }];
    });
  }

  function changeQuantity(variantId: number, quantity: number) {
    if (quantity < 1) {
      setCart((current) => current.filter((line) => line.variant.id !== variantId));
      return;
    }
    if (quantity > availableFor(variantId)) return;
    setCart((current) => current.map((line) =>
      line.variant.id === variantId ? { ...line, quantity } : line
    ));
  }

  async function completeSale() {
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const accessToken = await token();
      const response = await fetch(`${API_URL}/pos/sales`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          location_id: Number(locationId),
          items: cart.map((line) => ({
            variant_id: line.variant.id, quantity: line.quantity,
          })),
          payment_method: paymentMethod,
          amount_tendered: paymentMethod === "Cash" ? cash : null,
          customer_id: customerId.trim() ? Number(customerId) : null,
          reference_number: referenceNumber.trim() || null,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "POS transaction failed.");
      setReceipt(data);
      setCart([]);
      setAmountTendered("");
      setReferenceNumber("");
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to complete sale.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div className="p-8 text-sm text-slate-500">Loading point of sale…</div>;

  return (
    <div className="space-y-6 p-5 lg:p-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.18em] text-[#176b50]">Store operations</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Point of Sale</h1>
          <p className="mt-1 text-sm text-slate-500">Create an in-store sale and record payment.</p>
        </div>
        <label className="w-full text-sm font-medium text-slate-700 sm:w-auto">
          {locationScope === "organization" ? "Transaction location" : "Store location"}
          <select aria-label={locationScope === "organization" ? "Transaction location" : "Store location"} value={locationId} disabled={locationUnavailable} onChange={(e) => { setLocationId(e.target.value); setCart([]); }}
            className="mt-1 block w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5 disabled:cursor-not-allowed disabled:bg-slate-100 sm:w-auto sm:min-w-56">
            {locationUnavailable && <option value="">No active Store locations</option>}
            {locations.map((loc) => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
          </select>
        </label>
      </div>

      {locationUnavailable && !error && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-semibold">Store setup required</p>
        <p className="mt-1 leading-6">No active Store location is available. An Admin can select any active ProGear Store for a transaction once one is configured. POS sales remain unavailable until then.</p>
      </div>}
      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        <p className="font-semibold">{error}</p>
        {error.includes("no assigned store location") && <p className="mt-2 leading-6">This staff role needs an assigned operational Store. The Admin account remains organization-wide and selects an active Store per transaction.</p>}
      </div>}
      {receipt && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><p className="text-sm font-semibold text-emerald-800">Sale completed successfully</p>
              <p className="mt-1 text-xs text-emerald-700">Receipt {receipt.receipt_number}</p></div>
            <button onClick={() => setReceipt(null)} className="rounded-lg border border-emerald-300 px-3 py-2 text-sm font-medium text-emerald-800">New sale</button>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div><p className="text-xs text-emerald-700">Subtotal</p><p className="font-semibold">{money(receipt.subtotal)}</p></div>
            <div><p className="text-xs text-emerald-700">Tax</p><p className="font-semibold">{money(receipt.tax_amount)}</p></div>
            <div><p className="text-xs text-emerald-700">Total</p><p className="font-semibold">{money(receipt.total_amount)}</p></div>
            <div><p className="text-xs text-emerald-700">Change</p><p className="font-semibold">{money(receipt.change_due)}</p></div>
          </div>
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_390px]">
        <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="font-semibold text-slate-900">Product catalog</h2><p className="text-xs text-slate-500">Only variants with available stock at this store are shown.</p></div>
            <span aria-live="polite" aria-atomic="true" className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600">{visibleProducts.length} products</span>
          </div>
          <input aria-label="Search POS products by name or SKU" value={search} onChange={(e) => setSearch(e.target.value)} disabled={locationUnavailable}
            placeholder="Search product name or SKU…"
            className="mt-4 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-[#176b50] focus:ring-2 focus:ring-emerald-100 disabled:cursor-not-allowed disabled:bg-slate-100"/>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
            {visibleProducts.map((product) => (
              <article key={product.id} className="rounded-xl border border-slate-200 p-3">
                <div className="min-h-12">
                  <p className="font-semibold text-slate-900">{product.name}</p>
                  <p className="text-xs text-slate-500">{product.brands?.name || "Unbranded"}</p>
                </div>
                <div className="mt-3 space-y-2">
                  {product.product_variants.filter((v) => v.is_active !== false && availableFor(v.id) > 0).map((variant) => (
                    <div key={variant.id} className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                      <div className="min-w-0"><p className="text-sm font-medium">{money(Number(variant.price))}</p>
                        <p className="truncate text-xs text-slate-500">{variant.sku}{variant.size ? ` · ${variant.size}` : ""}{variant.color ? ` · ${variant.color}` : ""} · {availableFor(variant.id)} available</p></div>
                      <button aria-label={`Add ${product.name}, SKU ${variant.sku}, to sale`} onClick={() => addToCart(product, variant)} className="rounded-lg bg-[#176b50] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#104c3b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700">Add</button>
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </div>
          {!locationUnavailable && visibleProducts.length === 0 && <p className="py-12 text-center text-sm text-slate-500">{search.trim() ? "No available products match this search at the selected location." : "No active catalog products with available stock at this location."}</p>}
        </section>

        <aside className="h-fit rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 xl:sticky xl:top-5">
          <div className="flex items-center justify-between"><h2 className="font-semibold text-slate-900">Current sale</h2>
            <button onClick={() => setCart([])} disabled={cart.length === 0} className="text-xs font-medium text-slate-500 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-50">Clear cart</button></div>
          <div className="mt-4 max-h-[360px] space-y-3 overflow-y-auto">
            {cart.map((line) => (
              <div key={line.variant.id} className="border-b border-slate-100 pb-3">
                <div className="flex justify-between gap-2"><div><p className="text-sm font-medium">{line.productName}</p><p className="text-xs text-slate-500">{line.variant.sku}</p></div>
                  <p className="text-sm font-semibold">{money(Number(line.variant.price) * line.quantity)}</p></div>
                <div className="mt-2 flex items-center gap-2">
                  <button aria-label={`Decrease ${line.productName} quantity`} onClick={() => changeQuantity(line.variant.id, line.quantity - 1)} className="h-7 w-7 rounded-md border">−</button>
                  <span className="w-6 text-center text-sm">{line.quantity}</span>
                  <button aria-label={`Increase ${line.productName} quantity`} onClick={() => changeQuantity(line.variant.id, line.quantity + 1)} className="h-7 w-7 rounded-md border">+</button>
                  <span className="ml-auto text-xs text-slate-500">{availableFor(line.variant.id)} available</span>
                </div>
              </div>
            ))}
            {cart.length === 0 && <p className="py-10 text-center text-sm text-slate-400">Add products to begin a sale.</p>}
          </div>
          <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
            <label className="block text-xs font-medium text-slate-600">Customer ID (optional)
              <input value={customerId} onChange={(e) => setCustomerId(e.target.value)} inputMode="numeric" placeholder="Customer ID" disabled={locationUnavailable}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-100"/></label>
            <label className="block text-xs font-medium text-slate-600">Payment method
              <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} disabled={locationUnavailable}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-100">
                {["Cash","Card","E-wallet","Bank Transfer","QR Payment","Other"].map((m) => <option key={m}>{m}</option>)}
              </select></label>
            {paymentMethod === "Cash" ? (
              <label className="block text-xs font-medium text-slate-600">Amount tendered
                <input value={amountTendered} onChange={(e) => setAmountTendered(e.target.value)} type="number" min="0" step="0.01" placeholder="0.00" disabled={locationUnavailable}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-100"/></label>
            ) : (
              <label className="block text-xs font-medium text-slate-600">Payment reference (optional)
                <input value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)} placeholder="Reference number" disabled={locationUnavailable}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-100"/></label>
            )}
            <div className="flex justify-between text-sm"><span className="text-slate-500">Subtotal</span><span>{money(subtotalCents / 100)}</span></div>
            <div className="flex justify-between text-sm"><span className="text-slate-500">Tax ({taxPercent}%)</span><span>{money(taxCents / 100)}</span></div>
            <div className="flex justify-between text-lg font-bold"><span>Total</span><span>{money(totalCents / 100)}</span></div>
            {paymentMethod === "Cash" && amountTendered && <div className="flex justify-between text-sm"><span className="text-slate-500">{cashCents < totalCents ? "Amount due" : "Estimated change"}</span><span>{money(Math.abs(cashCents - totalCents) / 100)}</span></div>}
            <button disabled={!canSubmit || submitting} onClick={completeSale}
              className="w-full rounded-xl bg-[#176b50] px-4 py-3 font-semibold text-white hover:bg-[#104c3b] disabled:cursor-not-allowed disabled:bg-slate-300">
              {submitting ? "Processing…" : "Complete sale"}
            </button>
            <p className="text-[11px] leading-4 text-slate-400">Final prices, tax, stock availability and FIFO cost layers are validated by the database transaction.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
