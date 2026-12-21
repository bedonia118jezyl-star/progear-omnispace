"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import ProductArtwork from "../ProductArtwork";
import ManagerDialog from "../ui/ManagerDialog";
import "./register.css";
import { supabase } from "../../lib/supabase";

const API_URL = process.env.NEXT_PUBLIC_API_URL;

type Location = { id: number; name: string; code: string; location_type: string };
type Variant = {
  id: number; sku: string; size: string | null; color: string | null;
  material?: string; attributes?: Record<string,unknown>; price: number; is_active?: boolean;
};
type Product = {
  id: number; name: string; image_url: string | null;
  slug?: string; department_name?: string; brands?: { name: string } | null;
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

type Buyer = {id:number;full_name:string;email?:string;phone?:string};
const description=(v:Variant)=>Array.from(new Set([v.size,v.color,v.material,...Object.values(v.attributes||{}).filter(x=>typeof x==="string"||typeof x==="number")].filter(Boolean))).join(" / ");
export default function POSPage({lookup}:{lookup:boolean}) {
  const [dept,setDept]=useState("");
  const [choice,setChoice]=useState<Product|null>(null);
  const [sku,setSku]=useState(0);
  const [units,setUnits]=useState("1");
  const [buyer,setBuyer]=useState<Buyer|null>(null);
  const [term,setTerm]=useState("");
  const [matches,setMatches]=useState<Buyer[]>([]);
  const [hint,setHint]=useState("");
  const [sold,setSold]=useState<CartLine[]>([]);
  const [notice,setNotice]=useState("");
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

  useEffect(()=>{
    if(!lookup||!term.trim())return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try{
        const res=await fetch(API_URL+"/customers/?search="+encodeURIComponent(term.trim()),{signal:controller.signal,headers:{Authorization:"Bearer "+await token()}});
        if(!res.ok)throw Error();
        const rows:Buyer[]=await res.json();
        if(controller.signal.aborted)return;
        setMatches(rows.slice(0,8));
        setHint(rows.length>8?"First eight matches. Narrow your search.":rows.length?"":"No customers found.");
      }catch{if(!controller.signal.aborted)setHint("Customer lookup unavailable. Try again.");}
    },300);
    return ()=>{clearTimeout(timer);controller.abort()};
  },[term,token,lookup]);
  const visibleProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    return products.filter((p) =>
      (!dept||p.department_name===dept) && (!term || p.name.toLowerCase().includes(term) ||
        p.product_variants.some((v) => v.sku.toLowerCase().includes(term))) &&
      p.product_variants.some((v) => v.is_active !== false && availableFor(v.id) > 0)
    );
  }, [products, search, availableFor,dept]);
  const locationUnavailable = locations.length === 0;

  const subtotal = Math.round(100*cart.reduce((sum, line) =>
    sum + Number(line.variant.price) * line.quantity, 0))/100;
  const cash = Number(amountTendered || 0);
  const canSubmit = cart.length > 0 && !!locationId &&
    (paymentMethod !== "Cash" || cash >= subtotal);

  const remaining=(v:Variant)=>availableFor(v.id)-(cart.find(l=>l.variant.id===v.id)?.quantity||0);
  const selected=choice?.product_variants.find(v=>v.id===sku&&v.is_active!==false);
  function add(product:Product,v:Variant,n:number){
    if(!Number.isInteger(n)||n<1||n>remaining(v)||submitting||v.is_active===false)return;
    setReceipt(null);
    setNotice(product.name+" · "+v.sku+" × "+n+" added");
    setCart(lines=>lines.some(l=>l.variant.id===v.id)?lines.map(l=>l.variant.id===v.id?{...l,quantity:l.quantity+n}:l):[...lines,{variant:v,quantity:n,productName:product.name}]);
    setChoice(null);setSearch("");
  }
  function resetBuyer(){setBuyer(null);setTerm("");setHint("");setMatches([])}
  function clearSale(){setCart([]);resetBuyer();setAmountTendered("");setReferenceNumber("");setNotice("");setPaymentMethod("Cash")}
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
    if (!canSubmit || submitting || term.trim() || !confirm("Complete "+money(subtotal)+" sale for "+(buyer?.full_name||"walk-in")+" via "+paymentMethod+"?")) return;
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
          customer_id: buyer?.id ?? null,
          reference_number: referenceNumber.trim() || null,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "POS transaction failed.");
      setSold(cart); setReceipt(data);clearSale();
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
          <select aria-label={locationScope === "organization" ? "Transaction location" : "Store location"} value={locationId} disabled={locationUnavailable||submitting} onChange={e=>{if(!cart.length||confirm("Changing store clears this sale. Continue?")){setLocationId(e.target.value);clearSale();setReceipt(null)}}}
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
      {receipt && (<section className="sale-proof"><strong>ProGear · {receipt.payment_method}</strong>{sold.map(l=><p key={l.variant.id}>{l.productName} · {l.variant.sku} × {l.quantity}</p>)}<button onClick={()=>window.print()}>Print receipt</button>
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
      </section>)}
      <fieldset disabled={submitting||locationUnavailable||!!receipt} className="register">
        <section>
          <div className="reg-filter">
            <input type="search" aria-label="Scan SKU or search products" placeholder="Scan SKU or search products" value={search} onChange={e=>{setSearch(e.target.value);setNotice("")}} onKeyDown={e=>{
              if(e.key!=="Enter"||e.repeat)return;
              e.preventDefault();
              const found=visibleProducts.flatMap(p=>p.product_variants.filter(v=>v.is_active!==false&&v.sku.toLowerCase()===search.trim().toLowerCase()).map(v=>({p,v})));
              if(found.length!==1)return setNotice("No unique available SKU in this department.");
              const {p,v}=found[0];
              if(remaining(v)<1)return setNotice("No more units available here.");
              add(p,v,1);
            }}/>
            <select value={dept} aria-label="Department" onChange={e=>setDept(e.target.value)}><option value="">All departments</option>{Array.from(new Set(products.map(p=>p.department_name).filter(Boolean))).sort().map(d=><option key={d}>{d}</option>)}</select>
          </div>
          <div role="status">{visibleProducts.length} products · {notice||"Available at this store"}</div>
          <a className="reg-jump" href="#sale" onClick={e=>{e.preventDefault();document.getElementById("sale")?.scrollIntoView()}}>Current sale · {money(subtotal)}</a>
          <div className="reg-grid">{visibleProducts.map(p=>{
            const variants=p.product_variants.filter(v=>v.is_active!==false);
            const ready=variants.filter(v=>remaining(v)>0);
            const prices=ready.map(v=>Number(v.price));
            return <button key={p.id} disabled={!ready.length} onClick={()=>{
              if(variants.length===1)return add(p,variants[0],1);
              setChoice(p);setUnits("1");setSku(0);
            }}><ProductArtwork product={p}/><small>{p.brands?.name}</small><strong>{p.name}</strong>
            {ready.length?<><span>{new Set(prices).size>1?"From ":""}{money(Math.min(...prices))}</span><small>{ready.reduce((n,v)=>n+remaining(v),0)} available</small><b>{variants.length>1?"Select variant":"＋ Add"}</b></>:"All units in cart"}</button>
          })}</div>
          {!visibleProducts.length&&<p>No available items. Check your filters or store.</p>}
        </section>
        <aside id="sale">
          <header><h2>Current sale</h2><button disabled={!cart.length} onClick={()=>confirm("Clear this sale?")&&clearSale()}>Clear</button></header>
          <div className="reg-lines">{!cart.length&&<p>Select a product to begin.</p>}{cart.map(({variant:v,quantity:n,productName:name})=><article key={v.id}>
            <ProductArtwork product={products.find(p=>p.product_variants.some(x=>x.id===v.id))}/>
            <div><strong>{name}</strong><small>{v.sku} · {description(v)}</small>
            <small>{money(Number(v.price))} each · {availableFor(v.id)} in store</small>
            <header><button aria-label={"Decrease "+v.sku} disabled={n===1} onClick={()=>changeQuantity(v.id,n-1)}>−</button>{n}<button aria-label={"Increase "+v.sku} disabled={remaining(v)<1} onClick={()=>changeQuantity(v.id,n+1)}>+</button><strong>{money(n*Number(v.price))}</strong><button onClick={()=>changeQuantity(v.id,0)}>Remove</button></header></div>
          </article>)}</div>
          {lookup?<div>{buyer?<header>{buyer.full_name} #{buyer.id}<button onClick={resetBuyer}>Use walk-in</button></header>:<><label>Customer · {term?"select a match":"walk-in"}<input type="search" placeholder="Name, email or phone" value={term} onChange={e=>{setTerm(e.target.value);setMatches([]);setHint(e.target.value.trim()?"Searching…":"")}}/></label>
          {term&&<button onClick={resetBuyer}>Use walk-in</button>}
          {matches.map(m=><button className="block" key={m.id} onClick={()=>{resetBuyer();setBuyer(m)}}>{m.full_name} #{m.id} · {m.email||m.phone}</button>)}<small role="status">{hint}</small></>}</div>:<p>Walk-in</p>}
          <label>Payment<select value={paymentMethod} onChange={e=>{setPaymentMethod(e.target.value);setReferenceNumber("");setAmountTendered("")}}>{["Cash","Card","E-wallet","Bank Transfer","QR Payment","Other"].map(m=><option key={m}>{m}</option>)}</select></label>
          {paymentMethod==="Cash"?<label>Tendered<input type="number" min="0" step=".01" value={amountTendered} onChange={e=>setAmountTendered(e.target.value)}/></label>:<label>Reference (optional)<input placeholder="Transaction reference only" value={referenceNumber} onChange={e=>setReferenceNumber(e.target.value)}/></label>}
          <header>Total<strong>{money(subtotal)}</strong></header>
          {paymentMethod==="Cash"&&<header>{cash>=subtotal?"Change":"Balance"}<strong>{money(Math.abs(cash-subtotal))}</strong></header>}
          <button className="reg-pay" disabled={!canSubmit||!!term.trim()||submitting} onClick={completeSale}>{submitting?"Processing…":"Complete sale"}</button>
          {error&&<p role="alert">{error}</p>}
        </aside>
      </fieldset>
      {choice&&<ManagerDialog title={choice.name} onClose={()=>setChoice(null)}>
        <p>{locations.find(l=>String(l.id)===locationId)?.name} · Select a variant</p>
        <div className="reg-options">{choice.product_variants.filter(v=>v.is_active!==false).map(v=><button key={v.id} aria-pressed={sku===v.id} disabled={remaining(v)<1} onClick={()=>{setSku(v.id);setUnits("1")}}><strong>{description(v)||v.sku}</strong> · {money(Number(v.price))}<small>{v.sku} · {remaining(v)} available</small></button>)}</div>
        {selected&&<label>Quantity<input type="number" min={1} max={remaining(selected)} value={units} onChange={e=>setUnits(e.target.value)}/></label>}
        <button className="reg-pay" disabled={!selected||!Number.isInteger(+units)||+units<1||+units>remaining(selected)} onClick={()=>selected&&add(choice,selected,+units)}>Add to sale</button>
      </ManagerDialog>}
    </div>
  );
}
