"use client";
/* Product image URLs are supplied by the catalog and can use customer-managed hosts. */
/* eslint-disable @next/next/no-img-element */

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { prepaid } from "../../lib/checkout-payment";
import { Vouchers } from "./Vouchers";
import Link from "next/link";
import type { Session } from "@supabase/supabase-js";
import { availableQuantity, bagKey, pendingKey, quantityIssue, mergeLines, merchandiseSubtotal, validQuantity, applyConfirmedPurchase } from "./purchase-state";
import ProductArtwork from "../../components/ProductArtwork";
import { customerSupabase as supabase } from "../../lib/customer-supabase";
import styles from "./customer.module.css";
import { OrderHistory, OrderDetails, Totals, type OrderDetail, type Quote } from "./OrderExperience";
import { ReviewProvider, MyReviews, ProductReviews, ProductRating } from "./Reviews";

const API_URL = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
const money = (value: number | string | null | undefined) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(Number(value || 0));

type Variant = { id: number; attributes?: Record<string,unknown> | null; sku?: string; size?: string | null; color?: string | null; material?: string | null; price: number; available?: boolean; available_quantity?: number; stock_quantity?: number };
type Product = { id: number; name: string; created_at?: string; department_id?: number; brand_id?: number; slug?: string; description?: string | null; image_url?: string | null; brands?: { name?: string } | null; departments?: { name?: string } | null; product_variants: Variant[]; product_audiences?: Array<{ audience: string }>; product_activities?: Array<{ activity_id: number }>; average_rating?: number; total_reviews?: number };
type CartLine = { variant_id: number; quantity: number; product: Product; variant: Variant };
type PurchaseMode = "bag" | "buy-now";
class RequestError extends Error {
  constructor(message:string,readonly status:number){super(message)}
}
type CheckoutBody={items:{variant_id:number;quantity:number}[];fulfillment_method:string;payment_method:string;shipping_address:string|null;discount_code:string|null};
type PendingAttempt={attempt_id:string;mode:PurchaseMode;body:CheckoutBody&{expected:Quote;attempt_id:string}};
function readEnvelope(owner:string):{lines:CartLine[];applied:string[]}{
  try{
    const value=JSON.parse(localStorage.getItem(bagKey(owner))||"[]");
    const raw=Array.isArray(value)?value:value?.lines;
    const lines=Array.isArray(raw)?raw.filter((line):line is CartLine=>!!line&&Number.isSafeInteger(line.variant_id)&&line.variant_id>0&&validQuantity(line.quantity)&&line.variant?.id===line.variant_id&&Number.isSafeInteger(line.product?.id)):[];
    const applied=Array.isArray(value?.applied)?value.applied.filter((x:unknown)=>typeof x==="string"):[];
    return {lines,applied};
  }catch{return {lines:[],applied:[]}}
}
function readBag(owner:string){return readEnvelope(owner).lines}
function persistBag(owner:string,lines:CartLine[]){
  try{localStorage.setItem(bagKey(owner),JSON.stringify({lines,applied:readEnvelope(owner).applied}))}catch{/* In-memory bag remains usable. */}
}
function readAttempt(owner:string):PendingAttempt|null{
  try{const x=JSON.parse(localStorage.getItem(pendingKey(owner))||"null");return x?.attempt_id&&x?.body?.attempt_id===x.attempt_id&&Array.isArray(x.body.items)?x:null}catch{return null}
}
type Section = "collection" | "shop" | "wishlist" | "orders" | "account" | "rewards" | "reviews";
const facets = ["size","color","material"] as const;
type Facet = typeof facets[number];
const emptyFacets = {size:"",color:"",material:""};
const clean = (s?: string|null) => (s||"").normalize("NFKC").trim().replace(/\s+/g," ").replace(/\s*\/\s*/g,"/");
const norm = (s?: string|null) => clean(s).toLowerCase();
const collator = new Intl.Collator("en",{numeric:true,sensitivity:"base"});
const labelFor = (key:string) => key.replace(/([a-z])([A-Z])/g,"$1 $2").replace(/[_-]+/g," ").replace(/^./,c=>c.toUpperCase()).replace(/\b(sku|uv|upf|eva|pvc|mm|cm|kg)\b/gi,word=>/^(mm|cm|kg)$/i.test(word)?word.toLowerCase():word.toUpperCase());
const validPrice = (value:Variant["price"]) => value != null && String(value).trim() !== "" && Number.isFinite(Number(value)) && Number(value)>=0;
const variantPrice = (variant:Variant) => validPrice(variant.price) ? money(variant.price) : "Price unavailable";
function facetValues(variants:Variant[],key:Facet) {
  const values=new Map<string,string>();
  for(const variant of variants){
    const value=clean(variant[key]);
    if(value&&!values.has(norm(value))) values.set(norm(value),value);
  }
  return [...values.values()].sort(collator.compare);
}
function optionName(v:Variant,variants:Variant[]){
 const base=(x:Variant)=>[x.size,x.color].map(clean).filter(Boolean).join(" — ");
 const peers=variants.filter(x=>base(x)===base(v));
 const label=[base(v),peers.length>1||!base(v)?v.material:null].filter(Boolean).join(" — ");
 return !label||peers.filter(x=>x.material===v.material).length>1?[label,v.sku||"Option "+v.id].filter(Boolean).join(" · "):label;
}

const variantLabel=(variant:Variant)=>[variant.size,variant.color,variant.material].map(clean).filter(Boolean).join(" · ")||variant.sku||`Option ${variant.id}`;
function priced(variants: Variant[]) {
  const inStock = variants.filter(v=>v.available);
  return (inStock.length ? inStock : variants).filter(v=>validPrice(v.price)).map(v=>Number(v.price));
}
function priceLabel(variants: Variant[]) {
  const prices=priced(variants);
  if(!prices.length) return "View options";
  return (new Set(prices).size>1 ? "From " : "")+money(Math.min(...prices));
}
function detailsFor(v:Variant|null) {
  if(!v) return [];
  const fields:Record<string,unknown>={size:v.size,color:v.color,material:v.material,sku:v.sku};
  const fieldKeys=new Set(Object.entries(fields).filter(([,value])=>value!=null&&value!=="").map(([key])=>key));
  for(const [key,value] of Object.entries(v.attributes??{})){
    const canonical=key.replace(/([a-z])([A-Z])/g,"$1_$2").toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"");
    if(canonical&&!fieldKeys.has(canonical)&&!/^(id|price|stock|quantity|cost|sku|image|internal)/.test(canonical)){
      fields[canonical]=value;
      fieldKeys.add(canonical);
    }
  }
  return Object.entries(fields).flatMap(([key,value])=>{
    const text=Array.isArray(value)?value.filter(x=>typeof x==="string"||typeof x==="number").join(", "):
      typeof value==="boolean"?(value?"Yes":"No"):typeof value==="number"||typeof value==="string"?String(value).trim():"";
    return text?[[key==="sku"?"SKU":labelFor(key),text]]:[];
  });
}

const activityImage = (name: string) =>
  `/images/activity-${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}.webp`;

const departmentFallbacks = [
  "Sports Equipment", "Sports Apparel", "Sports Footwear", "Fitness & Training",
  "Balls & Games Accessories", "Protective Gear", "Sports Bags & Accessories", "Camping & Outdoor Gear",
];

const departmentImage = (name: string) => {
  const value = name.toLowerCase();
  if (value.includes("apparel")) return "/images/department-sports-apparel.webp";
  if (value.includes("footwear")) return "/images/department-sports-footwear.webp";
  if (value.includes("fitness") || value.includes("training")) return "/images/department-fitness-training.webp";
  if (value.includes("balls") || value.includes("game")) return "/images/department-balls-games-accessories.webp";
  if (value.includes("protect")) return "/images/department-protective-gear.webp";
  if (value.includes("bag")) return "/images/department-sports-bags-accessories.webp";
  if (value.includes("camp") || value.includes("outdoor")) return "/images/department-camping-outdoor-gear.webp";
  return "/images/department-sports-equipment.webp";
};

export default function CustomerPage() {
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [recoveringPassword, setRecoveringPassword] = useState(false);
  const [authForm, setAuthForm] = useState({ name: "", email: "", password: "", phone: "" });
  const [authError, setAuthError] = useState("");
  const [busy, setBusy] = useState(false);
  const [section, setSection] = useState<Section>("shop");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [catalog,setProducts]=useState<Product[]>([]);
  const [filters,setFilters]=useState(emptyFacets);
  const [filtersOpen,setFiltersOpen]=useState(false);
  const [limit,setLimit]=useState(48);
  const [saving,setSaving]=useState<number|null>(null);
  const [detailStatus,setDetailStatus]=useState("");
  const detailSeq=useRef(0);
  const zoom=useRef<HTMLDialogElement>(null);
  const [cartReady,setCartReady]=useState(false);
  const [departments, setDepartments] = useState<Array<{ id: number; name: string }>>([]);
  const [brands, setBrands] = useState<Array<{ id: number; name: string }>>([]);
  const departmentsRef = useRef(departments);
  const brandsRef = useRef(brands);
  const [activityOptions, setActivityOptions] = useState<Array<{ id: number; name: string }>>([]);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [activityId, setActivityId] = useState("");
  const [brandId, setBrandId] = useState("");
  const [sort, setSort] = useState("name_asc");
  const [availableOnly, setAvailableOnly] = useState(false);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const matchingProducts=useMemo(()=>{
    const terms=norm(search).split(" ").filter(Boolean);
    return catalog.flatMap(p=>{
      if(departmentId && String(p.department_id)!==departmentId) return [];
      if(brandId && String(p.brand_id)!==brandId) return [];
      if(activityId && !p.product_activities?.some(a=>String(a.activity_id)===activityId)) return [];
      const haystack=norm([p.name,p.description,p.brands?.name,p.departments?.name].join(" "));
      const variants=p.product_variants.filter(v=>(!availableOnly||v.available)&&
        terms.every(t=>haystack.includes(t)||norm([v.sku,v.color,v.material,v.size].join(" ")).includes(t)));
      return variants.length?[{...p,product_variants:variants}]:[];
    });
  },[catalog,search,departmentId,brandId,activityId,availableOnly]);
  const options=useMemo(()=>facets.map(key=>{
    const variants=matchingProducts.flatMap(p=>p.product_variants.filter(v=>
      facets.every(k=>k===key||!filters[k]||norm(v[k])===norm(filters[k]))));
    const values=facetValues(variants,key);
    if(filters[key]&&!values.includes(filters[key])) {
      const existing=values.findIndex(value=>norm(value)===norm(filters[key]));
      if(existing>=0)values[existing]=filters[key];
      else values.push(filters[key]);
    }
    return {key,values:values.sort(collator.compare)};
  }),[matchingProducts,filters]);
  const results=useMemo(()=>{
    const list=matchingProducts.flatMap(p=>{
      const variants=p.product_variants.filter(v=>facets.every(k=>!filters[k]||norm(v[k])===norm(filters[k])));
      return variants.length?[{...p,product_variants:variants}]:[];
    });
    return list.sort((a,b)=>{
      const byName=collator.compare(a.name,b.name)||a.id-b.id;
      if(sort==="newest")return Date.parse(b.created_at||"")-Date.parse(a.created_at||"")||byName;
      if(sort.startsWith("price")){
        const ap=priced(a.product_variants),bp=priced(b.product_variants);
        if(!ap.length||!bp.length)return Number(!ap.length)-Number(!bp.length)||byName;
        return (sort==="price_asc"?1:-1)*(Math.min(...ap)-Math.min(...bp))||byName;
      }
      return sort==="name_desc"?-byName:byName;
    });
  },[matchingProducts,filters,sort]);
  const products=results.slice(0,limit);
  const chips=[
    {name:"Search",value:search,remove:()=>{setSearch("");setQuery("")}},
    {name:"Department",value:departments.find(d=>String(d.id)===departmentId)?.name,remove:()=>setDepartmentId("")},
    {name:"Activity",value:activityOptions.find(d=>String(d.id)===activityId)?.name,remove:()=>setActivityId("")},
    {name:"Brand",value:brands.find(d=>String(d.id)===brandId)?.name,remove:()=>setBrandId("")},
    ...facets.map(k=>({name:labelFor(k),value:filters[k],remove:()=>setFilters({...filters,[k]:""})})),
    {name:"Stock",value:availableOnly?"In stock":"",remove:()=>setAvailableOnly(false)}
  ].filter(c=>c.value);
  function changeFacet(key:Facet,value:string){setFilters({...filters,[key]:value});setLimit(48)}
  useEffect(()=>{
    const handle=window.setTimeout(()=>setSearch(query.trim()),220);
    return ()=>window.clearTimeout(handle);
  },[query]);

  const catalogRequestSequence = useRef(0);
  const catalogController = useRef<AbortController | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const cartRef=useRef<CartLine[]>([]);
  const ownerRef=useRef<string|null>(null);
  const pendingAuth=useRef<PurchaseMode|null>(null);
  const bagLock=useRef(false);
  const checkoutLock=useRef(false);
  const [bagBusy,setBagBusy]=useState(false);
  const [checkoutBusy,setCheckoutBusy]=useState(false);
  const [checkoutUncertain,setCheckoutUncertain]=useState(false);
  const [bagMessage,setBagMessage]=useState("");
  const [selectedIds,setSelectedIds]=useState<number[]>([]);
  const [purchaseMode,setPurchaseMode]=useState<PurchaseMode>("bag");
  const [buyNow,setBuyNow]=useState<CartLine|null>(null);
  const [detailQuantity,setDetailQuantity]=useState("1");
  const [detailPurchaseMessage,setDetailPurchaseMessage]=useState("");
  const writeCart=useCallback((owner:string,lines:CartLine[])=>{
    if(ownerRef.current!==owner)return false;
    cartRef.current=lines;setCart(lines);persistBag(owner,lines);return true;
  },[]);
  const [cartOpen, setCartOpen] = useState(false);
  const [step,setStep]=useState<"bag"|"checkout"|"review">("bag");
  const returnScroll=useRef(0);
  const move=useCallback((next:typeof step)=>{setStep(next);window.scrollTo(0,0)},[])
  useEffect(()=>{
    if(window.location.hash==="#collection")queueMicrotask(()=>setSection("collection"));
  },[]);
  const [selected, setSelected] = useState<Product | null>(null);
  const [selectedVariant, setSelectedVariant] = useState<Variant | null>(null);
  const [activityNames, setActivityNames] = useState<Array<{ id: number; name: string }>>([]);
  const [profile, setProfile] = useState<{ id: number; full_name: string; email: string; phone?: string | null; address?: string | null } | null>(null);
  const [profileForm, setProfileForm] = useState({ full_name: "", phone: "", address: "" });
  const [profileNotice, setProfileNotice] = useState("");
  const [orderDetail, setOrderDetail] = useState<OrderDetail | null>(null);
  const [orderLoading,setOrderLoading]=useState(false);
  const [orderError,setOrderError]=useState("");
  const [confirmation,setConfirmation]=useState(false);
  const [quoteState,setQuoteState]=useState<{key:string;quote:Quote}|null>(null);
  const [discountInput,setDiscountInput]=useState("");
  const [appliedCode,setAppliedCode]=useState("");
  const [quoteBusy,setQuoteBusy]=useState(false);
  const orderSeq=useRef(0);
  const [wishlist, setWishlist] = useState<Product[]>([]);
  const [wishStatus,setWishStatus]=useState("loading");
  const [wishRetry,retryWishlist]=useState(0);
  const [loyalty, setLoyalty] = useState<{ points_balance: number; points_debt?: number; redemption_value?: number } | null>(null);
  const [loyaltyTransactions, setLoyaltyTransactions] = useState<Array<{ transaction_type: string; points_change: number; description?: string; created_at: string }>>([]);
  const [checkoutForm, setCheckoutForm] = useState({ fulfillment_method: "Delivery", payment_method: "COD", shipping_address: "" });
  const [checkoutMessage, setCheckoutMessage] = useState("");
  const [notice, setNotice] = useState("");

  const request = useCallback(async <T,>(path: string, init: RequestInit = {}, requireAuth = true): Promise<T> => {
    if (!API_URL) throw new Error("The customer API URL is not configured.");
    const response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(requireAuth && token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new RequestError(typeof data.detail==="string"?data.detail:typeof data.message==="string"?data.message:"That request could not be completed.",response.status);
    return data as T;
  }, [token]);

  useEffect(() => {
    let alive=true;
    let observedSession=false;
    function applySession(session:Session|null){
      if(!alive)return;
      const next=session?.user.id?`user:${session.user.id}`:"guest";
      const previous=ownerRef.current;
      setToken(session?.access_token??null);setEmail(session?.user.email??"");
      if(previous===next)return;

      // Never read the old unowned shared cart: its original owner cannot be verified.
      // Only an explicit guest -> authenticated transition can transfer guest items.
      const continuation=previous==="guest"&&next!=="guest"?pendingAuth.current:null;
      const guestLines=previous==="guest"&&next!=="guest"?cartRef.current:[];
      let lines=readBag(next);
      if(guestLines.length){
        lines=mergeLines(lines,guestLines);
        persistBag(next,lines);
        try{localStorage.removeItem(bagKey("guest"))}catch{/* Storage may be unavailable. */}
      }
      ownerRef.current=next;
      if(previous!==null)setNotice("");
      cartRef.current=lines;setCart(lines);setCartReady(true);
      setSelectedIds(continuation==="bag"?[]:lines.map(line=>line.variant_id));
      setCheckoutMessage("");setBagMessage(continuation==="bag"?"Signed in. Review and select the items you want to purchase.":"");
      try{setCheckoutUncertain(!!localStorage.getItem(pendingKey(next)))}catch{setCheckoutUncertain(false)}
      orderSeq.current++;setQuoteState(null);setDiscountInput("");setAppliedCode("");setConfirmation(false);setOrderLoading(false);setOrderError("");setProfile(null);setProfileForm({full_name:"",phone:"",address:""});setOrderDetail(null);setWishlist([]);setWishStatus("loading");setLoyalty(null);setLoyaltyTransactions([]);
      setCheckoutForm({fulfillment_method:"Delivery",payment_method:"COD",shipping_address:""});
      if(continuation){move(continuation==="bag"?"bag":"checkout");setPurchaseMode(continuation);setCartOpen(true)}
      else{setBuyNow(null);setPurchaseMode("bag");setCartOpen(false)}
      pendingAuth.current=null;
    }
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>{
      observedSession=true;applySession(session);
    });
    void supabase.auth.getSession().then(({data})=>{if(!observedSession)applySession(data.session)});
    return()=>{alive=false;subscription.unsubscribe()};
  }, [move]);

  const loadCatalog = useCallback(async () => {
    catalogController.current?.abort();
    const controller = new AbortController();
    catalogController.current = controller;
    const sequence = ++catalogRequestSequence.current;
    const timeout = window.setTimeout(() => controller.abort(), 45000);
    setLoadingCatalog(true); setCatalogError("");
    try {

      const lookups: Promise<unknown>[] = [];
      if (!departmentsRef.current.length) {
        lookups.push(request<Array<{ id: number; name: string }>>("/departments/", { signal: controller.signal }, false)
          .then((items) => {
            if (sequence === catalogRequestSequence.current && Array.isArray(items)) {
              departmentsRef.current = items;
              setDepartments(items);
            }
          })
          .catch(() => { /* Department browsing can use its editorial fallbacks without blocking products. */ }));
      }
      if (!brandsRef.current.length) {
        lookups.push(request<Array<{ id: number; name: string }>>("/brands/", { signal: controller.signal }, false)
          .then((items) => {
            if (sequence === catalogRequestSequence.current && Array.isArray(items)) {
              brandsRef.current = items;
              setBrands(items);
            }
          })
          .catch(() => { /* Brand filters remain unavailable until the lookup can be loaded. */ }));
      }
      void Promise.allSettled(lookups);
      const all=new Map<number,Product>();
      // Load every catalog page so one matching variant satisfies every facet.
      for(let offset=0;;offset+=100){
        const page=await request<Product[]>(`/products/?sort=name_asc&page_size=100&offset=${offset}`,{signal:controller.signal},false);
        if(sequence!==catalogRequestSequence.current)return;
        if(!Array.isArray(page))throw new Error("Unexpected catalog response.");
        const previous=all.size;
        page.forEach(p=>all.set(p.id,p));
        if(page.length<100)break;
        if(previous===all.size)throw new Error("Catalog pagination did not advance. Please retry.");
      }
      setProducts([...all.values()]);

    } catch (err) {
      if (sequence !== catalogRequestSequence.current) return;
      setProducts([]);
      setCatalogError(controller.signal.aborted
        ? "The catalog request timed out. The service may be starting; please try again."
        : err instanceof TypeError
          ? "We couldn’t reach the catalog service. Please try again in a moment."
          : err instanceof Error ? err.message : "The product catalog is temporarily unavailable. Check your connection and try again.");
    } finally {
      window.clearTimeout(timeout);
      if (sequence === catalogRequestSequence.current) {
        catalogController.current = null;
        setLoadingCatalog(false);
      }
    }
  }, [request]);

  useEffect(() => {
    let active = true;
    request<Array<{ id: number; name: string }>>("/activities/", {}, false).then((items) => {
      if (active) setActivityOptions(items);
    }).catch(() => { /* Activity filtering is optional when the endpoint is unavailable. */ });
    return () => { active = false; };
  }, [request]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadCatalog(), 0);
    return () => {
      window.clearTimeout(timer);
      catalogRequestSequence.current += 1;
      catalogController.current?.abort();
    };
  }, [loadCatalog]);

  useEffect(()=>{
    if(!token)return;
    const controller=new AbortController();
    const timer=window.setTimeout(async()=>{
      setWishStatus("loading");
      try{
        const response=await request<{items:{product:Product}[]}>("/wishlist/",{signal:controller.signal});
        if(!controller.signal.aborted){
          setWishlist(response.items.map(i=>i.product).filter(Boolean));
          setWishStatus("ready");
        }
      } catch {
        if(!controller.signal.aborted)setWishStatus("error");
      }
    },0);
    return ()=>{window.clearTimeout(timer);controller.abort()};
  },[request,token,wishRetry]);

  const loadAccountData = useCallback(async () => {
    if (!token) { setWishStatus("loading"); setProfile(null);  setWishlist([]); setLoyalty(null); return; }
    const owner=ownerRef.current;
    try {
      const [profileData, loyaltyData, transactionsData] = await Promise.all([
        request<{ id: number; full_name: string; email: string; phone?: string | null; address?: string | null }>("/customers/me"),
        request<{ account: { points_balance: number; points_debt?: number }; redemption_value: number }>("/loyalty/account"),
        request<{ items: Array<{ transaction_type: string; points_change: number; description?: string; created_at: string }> }>("/loyalty/transactions"),
      ]);
      if(ownerRef.current!==owner)return;
      setProfile(profileData); setProfileForm({ full_name: profileData.full_name || "", phone: profileData.phone || "", address: profileData.address || "" });
      setCheckoutForm((current) => ({ ...current, shipping_address: current.shipping_address || profileData.address || "" }));
      
      setLoyalty({ ...loyaltyData.account, redemption_value: loyaltyData.redemption_value }); setLoyaltyTransactions(transactionsData.items || []);
    } catch (err) { if(ownerRef.current===owner)setNotice(err instanceof Error ? err.message : "Unable to load your account."); }
  }, [request, token]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadAccountData(), 0);
    return () => window.clearTimeout(timer);
  }, [loadAccountData]);

  const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  const cartTotal=merchandiseSubtotal(cart);
  const checkoutLines=purchaseMode==="buy-now"?(buyNow?[buyNow]:[]):cart.filter(line=>selectedIds.includes(line.variant_id));
  const checkoutSubtotal=merchandiseSubtotal(checkoutLines);
  const checkoutBody:CheckoutBody={items:checkoutLines.map(({variant_id,quantity})=>({variant_id,quantity})).sort((a,b)=>a.variant_id-b.variant_id),fulfillment_method:checkoutForm.fulfillment_method,payment_method:checkoutForm.payment_method,shipping_address:checkoutForm.fulfillment_method==="Delivery"?checkoutForm.shipping_address.trim():null,discount_code:discountInput.trim()||null};
  const quoteKey=JSON.stringify(checkoutBody);
  const quote=quoteState?.key===quoteKey?quoteState.quote:null;
  const detailsDisabled=checkoutBusy||quoteBusy||checkoutUncertain;

  // Preview costs only for complete inputs. Discounts require explicit application.
  useEffect(()=>{
    if(!cartOpen||step!=="checkout"||!token||checkoutUncertain||!profile||quote||quoteBusy||checkoutBusy)return;
    const body:CheckoutBody=JSON.parse(quoteKey);
    if(!body.items.length||(body.discount_code&&body.discount_code!==appliedCode)||(body.fulfillment_method==="Delivery"&&(body.shipping_address?.length??0)<10))return;
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      void request<Quote>("/checkout/quote",{method:"POST",body:quoteKey,signal:controller.signal})
        .then(result=>{if(!controller.signal.aborted)setQuoteState({key:quoteKey,quote:result})})
        .catch(()=>{/* Review runs the same validation and reports any failure. */});
    },550);
    return ()=>{clearTimeout(timer);controller.abort()};
  },[cartOpen,step,token,checkoutUncertain,profile,quote,quoteBusy,checkoutBusy,quoteKey,request,appliedCode]);
  const purchaseDisabled=!cartReady||bagBusy||checkoutBusy||quoteBusy;
  const detailIssue=selectedVariant?quantityIssue(selectedVariant,Number(detailQuantity)):"Choose a variant first.";
  const categoryNames = useMemo(() => {
    const actual = departments.slice(0, 8);
    if (actual.length === 8) return actual.map((department) => ({ ...department, isCatalogDepartment: true }));
    const names = new Set(actual.map((department) => department.name.trim().toLowerCase()));
    return [
      ...actual.map((department) => ({ ...department, isCatalogDepartment: true })),
      ...departmentFallbacks.filter((name) => !names.has(name.toLowerCase())).map((name) => ({ id: null, name, isCatalogDepartment: false })),
    ].slice(0, 8);
  }, [departments]);

  const [activityPage, setActivityPage] = useState(0);
  const pageCount = Math.ceil(activityOptions.length / 8);
  const currentPage = activityPage < pageCount ? activityPage : 0;
  const activityTiles = activityOptions.slice(currentPage * 8, currentPage * 8 + 8);

  function browseDepartment(department: { id: number | null; name: string; isCatalogDepartment: boolean }) {
    setActivityId(""); setBrandId(""); setSearch(""); setQuery(""); setFilters(emptyFacets); setLimit(48);
    if (department.isCatalogDepartment && department.id !== null) setDepartmentId(String(department.id));
    else {
      setDepartmentId("");
      setNotice(`${department.name} imagery is available. Product filtering will work when this department is present in the staging catalog.`);
    }
    goToSection("collection");
    if(chips.length)setNotice("New collection opened. Previous search, category, brand and variant filters cleared.");
  }

  function browseActivity(activity: { id: number }) {
    setDepartmentId(""); setBrandId(""); setSearch(""); setQuery(""); setFilters(emptyFacets); setLimit(48);
    setActivityId(String(activity.id));
    goToSection("collection");
    if(chips.length)setNotice("New collection opened. Previous search, category, brand and variant filters cleared.");
  }

  function clearCatalogFilters() {
    setQuery(""); setSearch(""); setDepartmentId(""); setActivityId(""); setBrandId(""); setAvailableOnly(false); setFilters(emptyFacets); setSort("name_asc"); setLimit(48);
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setAuthError(""); setBusy(true);
    try {
      if (authMode === "signup") {
        const { error } = await supabase.auth.signUp({ email: authForm.email.trim(), password: authForm.password, options: { data: { full_name: authForm.name.trim(), phone: authForm.phone.trim() } } });
        if (error) throw error;
        setNotice("Account created. If email confirmation is enabled, verify your email before signing in.");
        setAuthMode("login");
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({ email: authForm.email.trim(), password: authForm.password });
        if (error) throw error;
        if (!data.session) throw new Error("No active session was returned. Please sign in again.");
        setAuthForm(current => ({ ...current, password: "" }));
        setSection("account");
      }
    } catch (err) { setAuthError(err instanceof Error ? err.message : "Unable to authenticate."); }
    finally { setBusy(false); }
  }

  async function requestPasswordRecovery() {
    setAuthError("");
    setNotice("");
    const recoveryEmail = authForm.email.trim();
    if (!recoveryEmail) {
      setAuthError("Enter your account email first.");
      return;
    }
    setBusy(true);
    try {
      const result = await request<{ message: string }>("/auth/password-recovery", {
        method: "POST",
        body: JSON.stringify({ email: recoveryEmail }),
      }, false);
      setNotice(result.message || "If this account is eligible, a recovery link will be sent. Check your inbox.");
      setRecoveringPassword(false);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Unable to request a reset link.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) { setNotice(error.message || "Unable to sign out. Please try again."); return; }
    clearOrderRoute();setSection("shop"); setOrderDetail(null); setNotice("You have signed out.");
  }

  async function freshProduct(id:number){
    return request<Product>(`/products/${id}`,{cache:"no-store"},false);
  }
  function freshLine(product:Product,variantId:number,quantity:number):CartLine{
    const variant=product.product_variants.find(v=>v.id===variantId);
    if(!variant)throw Error(`${product.name}: this variant is no longer available.`);
    const issue=quantityIssue(variant,quantity);
    if(issue)throw Error(`${product.name}: ${issue}`);
    return {variant_id:variant.id,quantity,product,variant};
  }
  function startAction(){
    if(!ownerRef.current||!cartReady||bagLock.current||checkoutLock.current)return null;
    bagLock.current=true;setBagBusy(true);return ownerRef.current;
  }
  function finishAction(){bagLock.current=false;setBagBusy(false)}
  function closeBag(){
    if(checkoutLock.current||bagLock.current||quoteBusy)return;
    setQuoteState(null);setDiscountInput("");setAppliedCode("");
    pendingAuth.current=null;setCartOpen(false);setBuyNow(null);setPurchaseMode("bag");setCheckoutMessage("");setBagMessage("");
  }
  function signInForPurchase(mode:PurchaseMode){
    pendingAuth.current=mode;setCartOpen(false);setSection("account");setMobileMenuOpen(false);
    setNotice("Sign in with your customer account to continue checkout.");
  }
  async function purchaseFromDetail(mode:PurchaseMode,product:Product,variant:Variant){
    const owner=startAction();if(!owner)return;
    setDetailPurchaseMessage("");setBagMessage("");setCheckoutMessage("");
    try{
      const quantity=Number(detailQuantity);
      if(!validQuantity(quantity))throw Error("Enter a positive whole-number quantity.");
      const currentProduct=await freshProduct(product.id);
      if(ownerRef.current!==owner)return;
      const currentVariant=currentProduct.product_variants.find(v=>v.id===variant.id);
      if(!currentVariant)throw Error("This variant is no longer available.");
      setSelected(currentProduct);setSelectedVariant(currentVariant);
      if(Number(currentVariant.price)!==Number(variant.price))throw Error("The price changed. Review the new price before continuing.");
      const old=cartRef.current.find(line=>line.variant_id===variant.id);
      const combined=mode==="bag"?quantity+(old?.quantity??0):quantity;
      const line=freshLine(currentProduct,variant.id,combined);
      if(mode==="bag"){
        const next=old?cartRef.current.map(item=>item.variant_id===line.variant_id?line:item):[...cartRef.current,line];
        writeCart(owner,next);setSelectedIds(ids=>[...new Set([...ids,line.variant_id])]);
        setNotice(`${product.name} added to your bag.`);closeDetail();
      }else{
        if(owner!=="guest")await request("/customers/me");
        if(ownerRef.current!==owner)return;
        setBuyNow(line);setPurchaseMode("buy-now");closeDetail(false);move("checkout");
        if(owner==="guest")signInForPurchase("buy-now");else setCartOpen(true);
      }
    }catch(err){if(ownerRef.current===owner)setDetailPurchaseMessage(err instanceof Error?err.message:"Could not verify this item.")}
    finally{finishAction()}
  }
  async function refreshBag(){
    const owner=startAction();if(!owner)return;
    setBagMessage("");
    try{
      const snapshot=cartRef.current;
      const updated=await Promise.all(snapshot.map(async line=>{
        try{
          const product=await freshProduct(line.product.id);
          const variant=product.product_variants.find(v=>v.id===line.variant_id);
          return variant?{...line,product,variant}:{...line,product,variant:{...line.variant,available:false,available_quantity:0}};
        }catch{return {...line,variant:{...line.variant,available_quantity:undefined}}}
      }));
      if(ownerRef.current!==owner)return;
      writeCart(owner,updated);
      if(updated.some(line=>quantityIssue(line.variant,line.quantity)))setBagMessage("Some items need a stock or quantity check. Review them before checkout.");
    }finally{finishAction()}
  }
  function openBag(){
    if(!cartReady||checkoutLock.current||bagLock.current||quoteBusy)return;
    closeDetail(false);
    setBuyNow(null);setPurchaseMode("bag");move("bag");setCartOpen(true);setCheckoutMessage("");setQuoteState(null);setDiscountInput("");setAppliedCode("");
    const owner=ownerRef.current;if(owner){try{setCheckoutUncertain(!!localStorage.getItem(pendingKey(owner)))}catch{/* Storage unavailable. */}}setMobileMenuOpen(false);
    void refreshBag();
  }
  function removeLine(id:number){
    const owner=ownerRef.current;
    if(!owner||bagLock.current||checkoutLock.current||purchaseMode!=="bag")return;
    writeCart(owner,cartRef.current.filter(line=>line.variant_id!==id));setSelectedIds(ids=>ids.filter(value=>value!==id));setBagMessage("");setCheckoutMessage("");
  }
  async function editLine(line:CartLine,variantId:number,quantity:number){
    const owner=startAction();if(!owner)return;
    const mode=purchaseMode;
    setBagMessage("");setCheckoutMessage("");
    try{
      if(!validQuantity(quantity))throw Error("Enter a positive whole-number quantity.");
      const product=await freshProduct(line.product.id);
      if(ownerRef.current!==owner)return;
      const variant=product.product_variants.find(v=>v.id===variantId);
      if(!variant)throw Error("That variant is no longer available.");
      if(mode==="buy-now"){
        setBuyNow(freshLine(product,variantId,quantity));
      }else{
        const other=cartRef.current.find(item=>item.variant_id===variantId&&item.variant_id!==line.variant_id);
        const updated=freshLine(product,variantId,quantity+(other?.quantity??0));
        const keepId=other?variantId:line.variant_id;
        const next=cartRef.current.filter(item=>!(other&&item.variant_id===line.variant_id)).map(item=>item.variant_id===keepId?updated:item);
        const wasSelected=selectedIds.includes(line.variant_id)||selectedIds.includes(variantId);
        if(writeCart(owner,next))setSelectedIds(ids=>[...ids.filter(id=>id!==line.variant_id&&id!==variantId),...(wasSelected?[variantId]:[])]);
      }
    }catch(err){if(ownerRef.current===owner)setBagMessage(err instanceof Error?err.message:"Unable to update item.")}
    finally{finishAction()}
  }

  async function toggleWishlist(product: Product) {
    if (!token) { setNotice("Sign in to save items to your wishlist."); closeDetail(false); goToSection("account"); return; }
    if(wishStatus!=="ready"){setNotice("Please reload your wishlist before saving.");closeDetail(false);goToSection("wishlist");return}
    if(saving!==null)return; setSaving(product.id);
    const exists = wishlist.some((item) => item.id === product.id);
    try {
      await request(exists ? `/wishlist/${product.id}` : `/wishlist/${product.id}`, { method: exists ? "DELETE" : "POST" });
      setWishlist((items) => exists ? items.filter((item) => item.id !== product.id) : [product, ...items]);
      setNotice(exists ? "Removed from your wishlist." : "Saved to your wishlist.");
    } catch (err) { setNotice(err instanceof Error ? err.message : "Unable to update wishlist."); } finally { setSaving(null); }
  }

  function closeDetail(restore=true){
    detailSeq.current++;setSelected(null);
    if(restore)requestAnimationFrame(()=>window.scrollTo(0,returnScroll.current));
  }
  async function openProduct(product:Product) {
    if(!selected)returnScroll.current=window.scrollY;window.scrollTo(0,0);
    const seq=++detailSeq.current;
    const preferred=product.product_variants?.find(v=>!quantityIssue(v,1))?.id;
    setDetailStatus("Checking options…");setDetailQuantity("1");setDetailPurchaseMessage("");
    setSelected(product); setSelectedVariant(null);
    try {
      const optionalDetails = Promise.allSettled([
        request<Array<{ id: number; name: string }>>("/activities/", {}, false),
      ]);
      const details = await request<Product>(`/products/${product.id}`, {}, false);
      if(seq!==detailSeq.current)return;
      setSelected(details);setDetailStatus("");
      setSelectedVariant(details.product_variants.find(v=>v.id===preferred&&!quantityIssue(v,1))??details.product_variants.find(v=>!quantityIssue(v,1))??details.product_variants[0]??null);

      const [activityResult] = await optionalDetails;
      if(seq!==detailSeq.current)return;
      if (activityResult.status === "fulfilled") setActivityNames(activityResult.value);
    } catch { if(seq===detailSeq.current)setDetailStatus("Couldn’t check availability."); }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setProfileNotice("");
    try { const data = await request<typeof profile>("/customers/me", { method: "PATCH", body: JSON.stringify(profileForm) }); setProfile(data); setProfileNotice("Your profile has been updated."); }
    catch (err) { setProfileNotice(err instanceof Error ? err.message : "Unable to save your profile."); }
    finally { setBusy(false); }
  }

  function changeCode(code:string){
    setAppliedCode("");setDiscountInput(code);setCheckoutMessage("");setQuoteState(null);
  }

  async function reviewCheckout(advance=true,code=discountInput){
    if(checkoutLock.current||bagLock.current||!token||checkoutUncertain||quoteBusy)return;
    if(!checkoutLines.length||checkoutLines.length>100){setCheckoutMessage("Select 1 to 100 variants.");return}
    if(checkoutBody.fulfillment_method==="Delivery"&&(checkoutBody.shipping_address||"").length<10){setCheckoutMessage("Enter a complete delivery address with street, barangay, city and province.");return}
    const owner=ownerRef.current;
    const body={...checkoutBody,discount_code:code.trim()||null};
    const key=JSON.stringify(body);
    setQuoteBusy(true);setCheckoutMessage("");setQuoteState(null);
    try{
      const result=await request<Quote>("/checkout/quote",{method:"POST",body:key});
      if(ownerRef.current===owner){if(advance)move("review");setAppliedCode(body.discount_code||"");setDiscountInput(body.discount_code||"");setQuoteState({key,quote:result});setCheckoutMessage(result.discount_code?"Discount applied. Review your final total.":"Review your final total before placing the order.")}
    }catch(err){if(ownerRef.current===owner)setCheckoutMessage(err instanceof Error?err.message:"Unable to review checkout.")}
    finally{setQuoteBusy(false)}
  }
  function orderRoute(id:number,confirm=false,payment=false){
    window.history.replaceState(null,"",window.location.pathname+window.location.search+"#"+(payment?"payment-":confirm?"confirmation-":"order-")+id);
  }
  function clearOrderRoute(){if(/^#(?:confirmation|payment|order)-[0-9]+$/.test(window.location.hash))window.history.replaceState(null,"",window.location.pathname+window.location.search)}
  async function showOrder(orderId:number,confirm=false,updateRoute=true){
    const owner=ownerRef.current;const seq=++orderSeq.current;setSection("orders");setOrderLoading(true);setOrderError("");setOrderDetail(null);setConfirmation(confirm);
    window.scrollTo(0,0);    if(updateRoute)orderRoute(orderId,confirm);
    try{const data=await request<OrderDetail>("/orders/"+orderId);if(ownerRef.current===owner&&seq===orderSeq.current)setOrderDetail(data)}
    catch(err){if(ownerRef.current===owner&&seq===orderSeq.current)setOrderError(err instanceof Error?err.message:"Unable to load order details.")}
    finally{if(ownerRef.current===owner&&seq===orderSeq.current)setOrderLoading(false)}
  }
  async function refreshOrder(){
    if(!orderDetail)return;
    const owner=ownerRef.current;const id=orderDetail.order.id;const seq=orderSeq.current;
    try{const data=await request<OrderDetail>("/orders/"+id);if(ownerRef.current===owner&&seq===orderSeq.current)setOrderDetail(data)}
    catch(err){if(ownerRef.current===owner)setNotice(err instanceof Error?err.message:"Unable to refresh order.")}
  }
  function allOrders(){goToSection("orders")}
  function finishConfirmed(owner:string,attempt:PendingAttempt,saleId:number){
    // Write bag + applied-attempt marker together: recovery after refresh cannot
    // consume the same selected quantities twice. Buy Now never removes bag items.
    const next=applyConfirmedPurchase(readEnvelope(owner),attempt.body.items,attempt.attempt_id,attempt.mode);
    localStorage.setItem(bagKey(owner),JSON.stringify(next));
    localStorage.removeItem(pendingKey(owner));
    if(ownerRef.current===owner){
      cartRef.current=next.lines;setCart(next.lines);setSelectedIds(ids=>ids.filter(id=>!attempt.body.items.some(i=>i.variant_id===id)||attempt.mode==="buy-now"));
      setBuyNow(null);setPurchaseMode("bag");setCartOpen(false);setQuoteState(null);setDiscountInput("");setAppliedCode("");setCheckoutUncertain(false);setCheckoutMessage("");
      orderRoute(saleId,true,prepaid(attempt.body.payment_method));void showOrder(saleId,true,false);void loadAccountData();
    }
  }
  async function sendAttempt(owner:string,attempt:PendingAttempt){
    try{
      const result=await request<{order:{sale_id:number}}>("/checkout/confirm",{method:"POST",body:JSON.stringify(attempt.body)});
      if(!result.order?.sale_id)throw Error("Order result could not be confirmed.");
      finishConfirmed(owner,attempt,result.order.sale_id)
    }catch(err){
      const rejected=err instanceof RequestError&&[400,409,422].includes(err.status)&&!err.message.includes("does not match the original");
      // A known DB validation rejection rolls back; other failures must retain
      // the exact request and key so retry/recovery cannot create a second sale.
      if(rejected){
        try{localStorage.removeItem(pendingKey(owner))}catch{/* Preserve unresolved marker if storage failed. */}
        if(ownerRef.current===owner){setCheckoutUncertain(false);setQuoteState(null);setCheckoutMessage(err.message)}
      }else if(ownerRef.current===owner){setCheckoutUncertain(true);setCheckoutMessage("The order result is not confirmed yet. Retry the same checkout to check its outcome. Your bag remains saved.")}
    }
  }
  async function placeOrder(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(step!=="review"||checkoutLock.current||bagLock.current||!cartReady||!quote||checkoutUncertain)return;
    const owner=ownerRef.current;if(!token||!owner||owner==="guest"){signInForPurchase(purchaseMode);return}
    checkoutLock.current=true;setCheckoutBusy(true);setCheckoutMessage("");
    try{
      const submit=async()=>{
        if(ownerRef.current!==owner)return;
        const existing=localStorage.getItem(pendingKey(owner));
        if(existing){setCheckoutUncertain(true);setCheckoutMessage("Resolve your previous checkout before placing another order.");return}
        const attempt_id=crypto.randomUUID();
        const attempt:PendingAttempt={attempt_id,mode:purchaseMode,body:{...checkoutBody,expected:quote,attempt_id}};
        localStorage.setItem(pendingKey(owner),JSON.stringify(attempt));
        setCheckoutUncertain(true);
        await sendAttempt(owner,attempt);
      };
      // Cross-tab locking where supported; same durable key survives refresh/retry.
      if(navigator.locks)await navigator.locks.request("progear-checkout:"+owner,submit);
      else await submit();
    }catch{if(ownerRef.current===owner)setCheckoutMessage("Checkout needs browser storage to protect against duplicate orders. Please enable storage and try again.")}
    finally{checkoutLock.current=false;setCheckoutBusy(false)}
  }
  async function recoverAttempt(retry=false){
    const owner=ownerRef.current;if(!owner||!token||checkoutLock.current)return;
    const attempt=readAttempt(owner);
    if(!attempt){setCheckoutMessage("A previous version left a checkout pending. Review order history before requesting assistance.");return}
    checkoutLock.current=true;setCheckoutBusy(true);
    try{
      const resolve=async()=>{
        const current=readAttempt(owner);
        if(!current||current.attempt_id!==attempt.attempt_id)return;
        const found=await request<{order:{sale_id:number}|null}>("/checkout/attempts/"+current.attempt_id);
        if(found.order?.sale_id)finishConfirmed(owner,current,found.order.sale_id);
        else if(retry)await sendAttempt(owner,current);
        else if(ownerRef.current===owner)setCheckoutMessage("This checkout has not been confirmed yet. Retry the original request to safely continue.")
      };
      if(navigator.locks)await navigator.locks.request("progear-checkout:"+owner,resolve);else await resolve()
    }catch(err){if(ownerRef.current===owner)setCheckoutMessage(err instanceof Error?err.message:"Unable to check the previous checkout.")}
    finally{checkoutLock.current=false;setCheckoutBusy(false)}
  }
  useEffect(()=>{
    if(!token||!cartReady)return;
    const match=window.location.hash.match(/^#(confirmation|payment|order)-([0-9]+)$/);
    const timer=window.setTimeout(()=>{
    if(match){void showOrder(Number(match[2]),match[1]!=="order",false)}
    // A reload checks the durable attempt rather than placing a new order.
    const owner=ownerRef.current;if(owner&&readAttempt(owner))void recoverAttempt(false);
    },0);
    return ()=>window.clearTimeout(timer);
    // Run only when authenticated owner is initialized. The request captures its session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[token,cartReady]);
  async function buyAgain(detail:OrderDetail){
    const owner=startAction();if(!owner)return;
    const added:CartLine[]=[];const skipped:string[]=[];
    try{
      for(const item of detail.items){
        try{
          if(!item.product)throw Error("Product unavailable");
          const product=await freshProduct(item.product.id);
          const existing=cartRef.current.find(line=>line.variant_id===item.variant_id);
          const checked=freshLine(product,item.variant_id,item.quantity+(existing?.quantity??0));
          added.push({...checked,quantity:item.quantity});
        }catch{skipped.push(item.product?.name||"Unavailable item")}
      }
      if(ownerRef.current!==owner)return;
      if(added.length){writeCart(owner,mergeLines(cartRef.current,added));setSelectedIds(added.map(l=>l.variant_id));setPurchaseMode("bag");setBuyNow(null);setQuoteState(null);setDiscountInput("");setAppliedCode("");move("bag");setCartOpen(true);setBagMessage(skipped.length?"Added available items at today's price. Not added: "+skipped.join(", "):"Items added at current prices. Review your bag before checkout.")}
      else setNotice("The purchased variants are not currently available. Explore alternatives in the shop.")
    }finally{finishAction()}
  }

  const sectionTitle: Record<Section, string> = { collection:"Shop collection", shop: "Find your next favorite", wishlist: "Your saved gear", orders: "Orders & delivery", account: "Your account", rewards: "ProGear Rewards", reviews: "My Reviews" };

  function openProductSearch() {
    goToSection("collection");
    setMobileMenuOpen(false);
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth", block: "start" });
      searchInputRef.current?.focus({ preventScroll: true });
    }));
  }

  function goToSection(nextSection: Section) {
    if(checkoutLock.current||bagLock.current||quoteBusy)return;
    closeDetail(false);closeBag();
    window.history.replaceState(null,"",nextSection==="collection"?"#collection":window.location.pathname+window.location.search);
    clearOrderRoute();orderSeq.current++;setOrderLoading(false);setOrderError("");setConfirmation(false);
    setSection(nextSection);
    setOrderDetail(null);
    window.scrollTo({top:0});
    setMobileMenuOpen(false);
  }

  function renderCard(item:Product,savedPage=false){
    const product=savedPage ? catalog.find(p=>p.id===item.id)??item : item;
    const variants=product.product_variants??[];
    const saved=wishlist.some(i=>i.id===product.id);
    const available=variants.some(v=>v.available);
    return <article className={styles.productCard} key={product.id}>
      <button className={styles.productImageButton} onClick={()=>void openProduct(product)} aria-label={`View ${product.name}`}>
        <div className={styles.productImage}><ProductArtwork product={product}/>
          {variants.length>0 && <span className={styles.productBadge} data-stock={available}>{available?"In stock":"Sold out"}</span>}
        </div>
      </button>
      <div className={styles.productCardInfo}>
        <div><span className={styles.productBrand}>{product.brands?.name||product.departments?.name}</span>
          <button className={styles.wishIcon} disabled={saving!==null} aria-pressed={saved}
            aria-label={`${saved?"Remove from wishlist":"Add to wishlist"}: ${product.name}`}
            onClick={()=>void toggleWishlist(product)}>{saving===product.id?"…":saved?"♥":"♡"}</button>
        </div>
        <button className={styles.productName} onClick={()=>void openProduct(product)}>{product.name}</button>
        <ProductRating id={product.id}/>
        <strong>{priceLabel(variants)}</strong>
        <button className={styles.optionLink} onClick={()=>void openProduct(product)}>{available?"Choose options":"View details"} <span aria-hidden="true">↗</span></button>
      </div>
    </article>
  }

  return <ReviewProvider token={token}><main className={styles.store} onKeyDown={event=>{
    if(event.key!=="Escape"||zoom.current?.open)return;
    if(selected&&!bagLock.current)closeDetail();else if(cartOpen&&step==="review")move("checkout");else if(cartOpen)closeBag();else setMobileMenuOpen(false);
  }}>
    <div className={styles.announcement}>Delivery and Click & Collect options are available at checkout</div>
    <header className={styles.header}>
      <Link href="/customer" className={styles.logo} aria-label="ProGear home"><span className={styles.logoMark}><img src="/images/progear-mark.svg" alt="" /></span><span><strong>PROGEAR</strong><small>PH SPORTS CENTER</small></span></Link>
      <nav className={styles.nav} aria-label="Customer navigation">
        <button className={section === "collection" ? styles.navActive : ""} onClick={() => goToSection("collection")}>Shop</button>
        <button className={section === "wishlist" ? styles.navActive : ""} onClick={() => goToSection("wishlist")}>Wishlist</button>
        {token && <button className={section === "orders" ? styles.navActive : ""} onClick={()=>goToSection("orders")}>Orders</button>}
      </nav>
      <div className={styles.headerActions}>
        <button type="button" className={styles.searchButton} onClick={openProductSearch} aria-label="Search products" title="Search products">⌕</button>
        <button type="button" className={styles.mobileMenuToggle} onClick={() => setMobileMenuOpen((open) => !open)} aria-label={mobileMenuOpen ? "Close menu" : "Open menu"} aria-expanded={mobileMenuOpen} aria-controls="customer-mobile-menu">{mobileMenuOpen ? "×" : "☰"}</button>
        <button className={styles.accountButton} onClick={() => goToSection("account")} aria-label="Account">{token ? (profile?.full_name?.slice(0, 1).toUpperCase() || "A") : "Sign in"}</button>
        {token && <button className={styles.rewardButton} onClick={() => goToSection("rewards")}>Rewards</button>}
        <button className={styles.bagButton} onClick={openBag} disabled={!cartReady||checkoutBusy||bagBusy} aria-label={`Shopping bag, ${cartCount} items`}>Bag <span>{cartCount}</span></button>
      </div>
    </header>
    <nav id="customer-mobile-menu" className={styles.mobileMenu} aria-label="Customer menu" hidden={!mobileMenuOpen}>
      <button type="button" aria-current={section === "collection" ? "page" : undefined} onClick={() => goToSection("collection")}>Shop</button>
      <button type="button" aria-current={section === "wishlist" ? "page" : undefined} onClick={() => goToSection("wishlist")}>Wishlist</button>
      {token && <button type="button" aria-current={section === "orders" ? "page" : undefined} onClick={() => goToSection("orders")}>Orders & delivery</button>}
      <button type="button" aria-current={section === "account" ? "page" : undefined} onClick={() => goToSection("account")}>{token ? "Account" : "Sign in"}</button>
      {token && <button type="button" aria-current={section === "rewards" ? "page" : undefined} onClick={() => goToSection("rewards")}>Rewards</button>}
    </nav>

    {checkoutUncertain&&token&&!cartOpen&&<div className={styles.pendingBanner}><span>A checkout is awaiting confirmation.</span><button type="button" onClick={()=>void recoverAttempt(true)} disabled={checkoutBusy}>Check / retry checkout</button></div>}
    {notice && <div className={styles.toast} role="status">{notice}<button onClick={() => setNotice("")} aria-label="Dismiss">×</button></div>}

    {!cartOpen&&!selected&&<>
    {section === "shop" && <>
      <section className={styles.hero}>
        <div className={styles.heroContent}><span className={styles.kicker}>MADE FOR THE NEXT PLAY</span><h1>Find your<br/><em>game.</em></h1><p>Equipment, apparel, and footwear to help you show up ready—wherever you play.</p><a href="#collection" onClick={e=>{e.preventDefault();goToSection("collection")}} className={styles.primaryLink}>Shop the collection <span>↗</span></a></div>
        <div className={styles.heroArt} aria-hidden="true"><img src="/images/progear-home-hero.webp" alt="" fetchPriority="high" /></div>
        <div className={styles.heroFoot}><span>PERFORMANCE STARTS HERE</span><span>PROGEAR PH · SPORTS RETAIL</span></div>
      </section>
      <section className={styles.departmentSection} aria-labelledby="department-heading"><div className={styles.departmentHeading}><span className={styles.kicker}>FIND YOUR SPORT</span><h2 id="department-heading">Shop by department</h2><p>Browse the eight ProGear shopping departments.</p></div><div className={styles.departmentGrid}>{categoryNames.map((department) => <button type="button" key={`${department.name}-${department.id ?? "editorial"}`} className={styles.departmentCard} aria-label={`Browse ${department.name}`} onClick={() => browseDepartment(department)}><img src={departmentImage(department.name)} alt="" loading="lazy"/><span>{department.name}</span><b aria-hidden="true">↗</b></button>)}</div></section>
      <section className={styles.activitySection} aria-labelledby="activity-heading">
        <div className={styles.activityHeading}><span className={styles.kicker}>PLAY YOUR WAY</span><h2 id="activity-heading">Shop by activity</h2><p>Explore gear for the sports and training you enjoy.</p></div>
        <div className={styles.activityGrid}>
          {activityTiles.map(activity => (
            <button type="button" key={activity.id} className={styles.activityCard}
              aria-label={`Browse ${activity.name}`} onClick={() => browseActivity(activity)}>
              <img src={activityImage(activity.name)} alt="" loading="lazy" decoding="async" />
              <span>{activity.name}</span><b aria-hidden="true">↗</b>
            </button>
          ))}
        </div>
        {pageCount > 1 && (
          <nav className={styles.activityPager} aria-label="Activity pages">
            <button type="button" aria-label="Previous activities" onClick={() => setActivityPage((currentPage + pageCount - 1) % pageCount)}>←</button>
            <span aria-live="polite">{currentPage + 1} / {pageCount}</span>
            <button type="button" aria-label="Next activities" onClick={() => setActivityPage((currentPage + 1) % pageCount)}>→</button>
          </nav>
        )}
      </section>
    </>}
    {section==="collection"&&<>
      <section className={styles.catalog} id="catalog" aria-busy={loadingCatalog}>
        <div className={styles.catalogHeading}><div><span className={styles.kicker}>THE PROGEAR EDIT</span><h2>{departmentId ? departments.find((d) => String(d.id) === departmentId)?.name || "Shop gear" : "Shop collection"}</h2><p>Pick your sport. We’ll help you find the right fit.</p></div><span className={styles.resultCount} aria-live="polite">{loadingCatalog ? "Loading products…" : catalogError ? "Catalog unavailable" : `${results.length} ${results.length === 1 ? "item" : "items"}`}</span></div>
        <div className={styles.filterBar}>
          <form className={styles.searchForm} onSubmit={(event) => { event.preventDefault(); setSearch(query.trim()); }}><input type="search" ref={searchInputRef} value={query} onChange={(event) => {setQuery(event.target.value);setLimit(48)}} placeholder="Search products, brands or SKUs" aria-label="Search products"/><button aria-label="Search">Search</button></form>
          <select aria-label="Sort products" value={sort} onChange={(event) => { setSort(event.target.value); setLimit(48) }}><option value="name_asc">Name: A–Z</option><option value="name_desc">Name: Z–A</option><option value="newest">Newest</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option></select>
          <button type="button" className={styles.filterToggle} aria-expanded={filtersOpen} aria-controls="catalog-filters" onClick={()=>setFiltersOpen(open=>!open)}>{filtersOpen?"Hide filters":"Filters"}{chips.length>0?` (${chips.length})`:""} <span aria-hidden="true">{filtersOpen?"−":"+"}</span></button>
          <div id="catalog-filters" className={styles.filterControls} data-open={filtersOpen}>
          <select aria-label="Filter by department" value={departmentId} onChange={(event) => { setDepartmentId(event.target.value); setLimit(48) }}><option value="">All departments</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select>
          {activityOptions.length > 0 && <select aria-label="Filter by activity" value={activityId} onChange={(event) => { setActivityId(event.target.value); setLimit(48) }}><option value="">All activities</option>{activityOptions.map((activity) => <option key={activity.id} value={activity.id}>{activity.name}</option>)}</select>}
          <select aria-label="Filter by brand" value={brandId} onChange={(event) => { setBrandId(event.target.value); setLimit(48) }}><option value="">All brands</option>{brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}</select>

          <label className={styles.stockFilter}><input type="checkbox" checked={availableOnly} onChange={(event) => setAvailableOnly(event.target.checked)}/> In stock</label>
          {options.map(({key,values})=><select key={key} aria-label={"Filter by "+key} value={filters[key]} onChange={event=>changeFacet(key,event.target.value)}>
            <option value="">{`All ${key}s`}</option>{values.map(value=><option key={value}>{value}</option>)}
          </select>)}
          </div>
        </div>
        {(chips.length>0||sort!=="name_asc")&&<div className={styles.chips}>
          {chips.map(c=><button key={c.name} onClick={c.remove} aria-label={"Remove "+c.name+" filter"}>{c.name}: {c.value} ×</button>)}
          <button onClick={clearCatalogFilters}>Clear all</button>
        </div>}
        {loadingCatalog ? <div className={styles.loadingGrid} role="status" aria-label="Loading products">{Array.from({ length: 8 }, (_, i) => <div key={i} className={styles.skeleton}/>)}</div> : catalogError ? <div className={styles.errorPanel} role="alert"><strong>We couldn’t load the catalog.</strong><span>{catalogError}</span><button type="button" onClick={() => void loadCatalog()}>Try again</button></div> : products.length ? <div className={styles.productGrid}>{products.map(p=>renderCard(p))}

        </div> : chips.length ? <div className={styles.emptyState}><img src="/images/empty-search.svg" alt=""/><h3>No products match these filters</h3><p>Try changing your search, size, color, material or stock filters.</p><button type="button" onClick={clearCatalogFilters}>Clear filters</button></div> : <div className={styles.emptyState}><img src="/images/empty-catalog.svg" alt=""/><h3>No active products to show</h3><p>The catalog is currently empty. Products will appear here when they are available.</p></div>}
        {limit<results.length&&!loadingCatalog&&!catalogError&&<button type="button" className={styles.secondaryButton} onClick={()=>setLimit(n=>n+48)}>Load more products</button>}
        <div className={styles.catalogFoot}>Showing {products.length} of {results.length} products. Checkout will recheck availability before confirming an order.</div>
      </section>
      <section className={styles.serviceBand}><div><span>01</span><strong>Find your fit</strong><p>Explore product details and variant options.</p></div><div><span>02</span><strong>Choose how you get it</strong><p>Delivery or Click & Collect, at checkout.</p></div><div><span>03</span><strong>Track your order</strong><p>See payment and fulfillment updates in your account.</p></div></section>
    </>}

    {section !== "shop" && section!=="collection" && <section className={styles.accountPage}>{!(orderDetail&&section==="orders")&&<div className={styles.pageHeading}><span className={styles.kicker}>YOUR PROGEAR</span><h1>{sectionTitle[section]}</h1><p>{section === "reviews" ? "Manage your feedback and review completed purchases." : section === "orders" ? "Follow every order from checkout through fulfillment." : section === "account" ? "Manage your profile and shopping preferences." : section === "rewards" ? "Your points balance and rewards activity." : "The gear you’ve saved for later."}</p></div>}
      {section === "account" && (!token ? <div className={styles.authLayout}><div className={styles.authIntro}><span className={styles.kicker}>WELCOME TO PROGEAR</span><h2>{authMode === "login" ? "Good to see you again." : "Create your ProGear account."}</h2><p>Sign in to check out, track orders, save gear, and see your rewards.</p><div className={styles.authPerks}><span>✓ Secure checkout</span><span>✓ Order updates</span><span>✓ Member rewards</span></div></div><form className={styles.authForm} onSubmit={submitAuth}>
        <div className={styles.authTabs}><button type="button" className={authMode === "login" ? styles.authTabActive : ""} onClick={() => { setAuthMode("login"); setRecoveringPassword(false); setAuthError(""); }}>Sign in</button><button type="button" className={authMode === "signup" ? styles.authTabActive : ""} onClick={() => { setAuthMode("signup"); setRecoveringPassword(false); setAuthError(""); }}>Create account</button></div>
        {authMode === "signup" && <label>Full name<input required value={authForm.name} onChange={(event) => setAuthForm({ ...authForm, name: event.target.value })} autoComplete="name"/></label>}
        <label>Email address<input required type="email" value={authForm.email} onChange={(event) => setAuthForm({ ...authForm, email: event.target.value })} autoComplete="email"/></label>
        {authMode === "signup" && <label>Phone number <span className={styles.optional}>(optional)</span><input type="tel" value={authForm.phone} onChange={(event) => setAuthForm({ ...authForm, phone: event.target.value })} autoComplete="tel"/></label>}
        {!recoveringPassword && <label>Password{authMode === "signup" ? " (at least 12 characters)" : ""}<input required type="password" minLength={authMode === "signup" ? 12 : undefined} value={authForm.password} onChange={(event) => setAuthForm({ ...authForm, password: event.target.value })} autoComplete={authMode === "login" ? "current-password" : "new-password"}/></label>}
        {authMode === "login" && <button type="button" className={styles.textButton} onClick={() => { setAuthError(""); setRecoveringPassword((current) => !current); }}>{recoveringPassword ? "Back to sign in" : "Forgot password?"}</button>}
        {authError && <div className={styles.formError} role="alert">{authError}</div>}{notice && <div className={styles.formNotice} role="status">{notice}</div>}
        {recoveringPassword ? <button type="button" className={styles.primaryButton} disabled={busy} onClick={() => void requestPasswordRecovery()}>{busy ? "Please wait…" : "Send reset link"}</button> : <button className={styles.primaryButton} disabled={busy}>{busy ? "Please wait…" : authMode === "login" ? "Sign in" : "Create account"}</button>}
      </form></div> : <div className={styles.profileLayout}><form className={styles.profileCard} onSubmit={saveProfile}><div className={styles.cardHeader}><div><span className={styles.kicker}>PROFILE DETAILS</span><h2>Personal information</h2></div><button type="button" className={styles.textButton} onClick={() => void signOut()}>Sign out</button></div><label>Full name<input required value={profileForm.full_name} onChange={(event) => setProfileForm({ ...profileForm, full_name: event.target.value })}/></label><label>Email address<input value={profile?.email || email} readOnly/><small>Email changes are managed through your verified sign-in identity.</small></label><label>Phone<input type="tel" value={profileForm.phone} onChange={(event) => setProfileForm({ ...profileForm, phone: event.target.value })}/></label><label>Default delivery address<textarea rows={3} value={profileForm.address} onChange={(event) => setProfileForm({ ...profileForm, address: event.target.value })}/></label>{profileNotice && <div className={styles.formNotice}>{profileNotice}</div>}<button className={styles.primaryButton} disabled={busy}>{busy ? "Saving…" : "Save profile"}</button></form><div className={styles.profileAside}><button type="button" className={styles.primaryButton} onClick={()=>goToSection("reviews")}>My Reviews</button><div className={styles.pointsCard}><span>YOUR POINTS</span><strong>{loyalty?.points_balance ?? "—"}</strong><p>Current rewards balance</p><button onClick={() => setSection("rewards")}>View rewards →</button></div><div className={styles.accountEmail}><span>Signed in as</span><strong>{profile?.email || email}</strong></div></div></div>)}
      {section === "reviews" && <><button className={styles.textButton} onClick={()=>goToSection("account")}>{token?"Back to account":"Sign in"}</button>{token && <MyReviews/>}</>}
      {section === "wishlist" && (!token ? <div className={styles.emptyState}><span>♡</span><h3>Save gear for later</h3><p>Sign in to keep your wishlist across devices.</p><button onClick={() => setSection("account")}>Sign in</button></div> : wishStatus==="loading" ? <p role="status">Loading saved gear…</p> : wishStatus==="error"? <div className={styles.errorPanel} role="alert">Unable to load your wishlist. <button onClick={()=>retryWishlist(n=>n+1)}>Try again</button></div> : wishlist.length ? <div className={styles.productGrid}>{wishlist.map(p=>renderCard(p,true))}</div> : <div className={styles.emptyState}><span>♡</span><h3>Your wishlist is ready</h3><p>Tap the heart on anything you like and find it here.</p><button onClick={() => setSection("shop")}>Explore the shop</button></div>)}
      {section==="orders"&&(!token?<div className={styles.emptyState}><h3>Sign in to view orders</h3><p>Your order history is private to your account.</p><button onClick={()=>goToSection("account")}>Sign in</button></div>:orderLoading?<p className={styles.orderFeedback} role="status">Loading order…</p>:orderError?<div className={styles.orderFeedback} role="alert">{orderError}<button className={styles.secondaryButton} onClick={allOrders}>All orders</button></div>:orderDetail?<OrderDetails resume={()=>{orderRoute(orderDetail.order.id,true,true);setConfirmation(true);window.scrollTo(0,0)}} view={()=>{orderRoute(orderDetail.order.id);setConfirmation(false);window.scrollTo(0,0)}} key={orderDetail.order.id} detail={orderDetail} confirmation={confirmation} request={request} refresh={refreshOrder} back={allOrders} shop={()=>goToSection("collection")} buyAgain={()=>void buyAgain(orderDetail)} reviews={()=>goToSection("reviews")}/>:<OrderHistory request={request} open={id=>void showOrder(id)}/>)}
      {section === "rewards" && (!token ? <div className={styles.emptyState}><h3>Sign in to see rewards</h3><button onClick={() => setSection("account")}>Sign in</button></div> : <div className={styles.rewardsLayout}><div className={styles.rewardsHero}><span className={styles.kicker}>PROGEAR REWARDS</span><h2>Every play<br/>counts.</h2><p>Your points balance is managed from completed purchases and returns.</p><div><strong>{loyalty?.points_balance ?? 0}</strong><span>POINTS BALANCE</span></div><small>Estimated redemption value {money(loyalty?.redemption_value)}</small></div><div className={styles.rewardsLedger}><h3>Recent activity</h3>{loyaltyTransactions.length ? loyaltyTransactions.map((item, index) => <div className={styles.ledgerRow} key={`${item.created_at}-${index}`}><span><strong>{item.description || item.transaction_type}</strong><small>{new Date(item.created_at).toLocaleDateString("en-PH")}</small></span><b className={item.points_change < 0 ? styles.negativePoints : ""}>{item.points_change > 0 ? "+" : ""}{item.points_change}</b></div>) : <p className={styles.mutedText}>Your rewards activity will appear here.</p>}</div></div>)}
    </section>}

    </>}

    {cartOpen&&<section className={styles.purchasePage} aria-busy={purchaseDisabled}>
      <button className={styles.backButton} disabled={purchaseDisabled} onClick={()=>step==="review"?move("checkout"):step==="checkout"&&purchaseMode==="bag"?move("bag"):goToSection("collection")}>← {step==="review"?"Edit checkout":step==="checkout"&&purchaseMode==="bag"?"Shopping bag":"Continue shopping"}</button>
      <h1>{step==="bag"?`Shopping bag · ${cartCount}`:step==="review"?"Review your order":purchaseMode==="buy-now"?"Buy now checkout":"Checkout"}</h1>
      {purchaseMode==="buy-now"&&<p>Your saved bag items will stay untouched.</p>}
      <div className={styles.purchaseGrid}>
      {step==="bag"&&<div>

      {purchaseMode==="bag"&&cart.length>0&&<label className={styles.selectAll}><input type="checkbox" checked={selectedIds.length===cart.length} disabled={purchaseDisabled} onChange={event=>setSelectedIds(event.target.checked?cart.map(line=>line.variant_id):[])}/> Select all · {checkoutLines.length} of {cart.length} variants</label>}
      <div className={styles.cartLines}>{cart.length?cart.map(line=>{
        const issue=quantityIssue(line.variant,line.quantity);
        return <div className={styles.bagRow} key={line.variant_id}>
          {purchaseMode==="bag"&&<input type="checkbox" aria-label={`Select ${line.product.name} ${variantLabel(line.variant)} for checkout`} checked={selectedIds.includes(line.variant_id)} disabled={purchaseDisabled} onChange={event=>setSelectedIds(ids=>event.target.checked?[...new Set([...ids,line.variant_id])]:ids.filter(id=>id!==line.variant_id))}/>}
          <div className={styles.cartThumb}><ProductArtwork product={line.product}/></div>
          <div className={styles.cartLineBody}><strong>{line.product.name}</strong>
            <span>{variantLabel(line.variant)}{line.variant.sku?` · ${line.variant.sku}`:""}</span>
            <label className={styles.bagVariant}>Variant<select aria-label={`Change variant for ${line.product.name}`} value={line.variant_id} disabled={purchaseDisabled} onChange={event=>void editLine(line,Number(event.target.value),line.quantity)}>
              {!line.product.product_variants.some(v=>v.id===line.variant_id)&&<option value={line.variant_id}>{variantLabel(line.variant)} · unavailable</option>}
              {line.product.product_variants.map(v=><option value={v.id} key={v.id} disabled={!v.available&&v.id!==line.variant_id}>{variantLabel(v)} · {variantPrice(v)}{!v.available?" · Sold out":""}</option>)}
            </select></label>
            <span>Unit price: <b>{variantPrice(line.variant)}</b></span>
            <span>Line subtotal: <b>{money(merchandiseSubtotal([line]))}</b></span>
            <div className={styles.bagQty}><button type="button" disabled={purchaseDisabled||line.quantity<=1} onClick={()=>void editLine(line,line.variant_id,line.quantity-1)} aria-label={`Decrease quantity for ${line.product.name}`}>−</button><input key={`${line.variant_id}:${line.quantity}`} type="number" min="1" step="1" max={availableQuantity(line.variant)??undefined} aria-label={`Quantity for ${line.product.name}`} defaultValue={line.quantity} disabled={purchaseDisabled} onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();event.currentTarget.blur()}}} onBlur={event=>{const quantity=Number(event.currentTarget.value);if(quantity!==line.quantity){event.currentTarget.value=String(line.quantity);void editLine(line,line.variant_id,quantity)}}}/><button type="button" disabled={purchaseDisabled||availableQuantity(line.variant)===null||line.quantity>=(availableQuantity(line.variant)??0)} onClick={()=>void editLine(line,line.variant_id,line.quantity+1)} aria-label={`Increase quantity for ${line.product.name}`}>+</button>
              {purchaseMode==="bag"&&<button type="button" className={styles.removeItem} disabled={purchaseDisabled} onClick={()=>removeLine(line.variant_id)}>Remove</button>}
            </div>{issue?<p className={styles.purchaseError}>{issue}</p>:<span>{availableQuantity(line.variant)} available for one order</span>}
          </div>
        </div>
      }):<div className={styles.emptyState}><img src="/images/empty-catalog.svg" alt=""/><h3>Your bag is empty</h3><p>Choose a product and variant to get started.</p><button onClick={()=>{goToSection("collection")}}>Explore gear</button></div>}</div>
      {bagBusy&&<p className={styles.purchaseStatus} role="status">Checking current prices and stock…</p>}
      {bagMessage&&<p className={styles.purchaseError} role="alert">{bagMessage}</p>}
      </div>}
      {step==="bag"&&cart.length>0&&<aside className={styles.summaryPanel}>
        <div className={styles.cartSummary}>{purchaseMode==="bag"&&<div><span>Bag merchandise subtotal</span><strong>{money(cartTotal)}</strong></div>}<div><span>{purchaseMode==="buy-now"?"Merchandise subtotal":"Selected merchandise subtotal"}</span><strong>{money(checkoutSubtotal)}</strong></div><p>Review the server-calculated discount, delivery fee, tax and payable amount before confirming.</p></div>
        {checkoutUncertain&&token?<div className={styles.checkoutForm}><h3>Previous checkout</h3><p className={styles.mutedText}>Retry the original checkout safely. Confirmed orders will be recovered without another sale.</p><button type="button" className={styles.primaryButton} disabled={checkoutBusy} onClick={()=>void recoverAttempt(true)}>{checkoutBusy?"Checking…":"Check / retry previous checkout"}</button><button type="button" className={styles.secondaryButton} onClick={()=>{setCartOpen(false);allOrders()}}>View orders</button>{checkoutMessage&&<p role="alert">{checkoutMessage}</p>}</div>:checkoutLines.length===0?<p className={styles.purchaseStatus}>Select the items you want to purchase. Other items will stay in your bag.</p>:!token?<div className={styles.checkoutForm}><button type="button" className={styles.primaryButton} disabled={purchaseDisabled} onClick={()=>signInForPurchase(purchaseMode)}>Sign in to checkout</button></div>:<button className={styles.primaryButton} disabled={purchaseDisabled||checkoutLines.some(l=>!!quantityIssue(l.variant,l.quantity))} onClick={()=>{setQuoteState(null);setCheckoutMessage("");move("checkout")}}>Checkout selected items</button>}
      </aside>}
      {step!=="bag"&&<form className={styles.checkoutForm} id="purchase" onSubmit={step==="review"&&quote?placeOrder:e=>{e.preventDefault();void reviewCheckout()}}>
          <h3>Contact information</h3>{profile?<div className={styles.contactSummary}><b>{profile.full_name}</b><span>{profile.email}</span><span>{profile.phone||"Phone number not saved"}</span></div>:<p>Loading contact information…</p>}
          {step==="review"&&quote?<><h3>{checkoutForm.fulfillment_method}</h3><p>{checkoutBody.shipping_address||"Wait for pickup confirmation."}</p><h3>Payment</h3><p>{checkoutForm.payment_method}</p><button type="button" className={styles.secondaryButton} onClick={()=>move("checkout")}>Edit details</button></>:<>
          <h3>Fulfillment</h3><label>How would you like to receive your order?<select disabled={detailsDisabled} value={checkoutForm.fulfillment_method} onChange={event=>{const method=event.target.value;setCheckoutForm({...checkoutForm,fulfillment_method:method,payment_method:method==="Click & Collect"&&checkoutForm.payment_method==="COD"?"Cash":method==="Delivery"&&checkoutForm.payment_method==="Cash"?"COD":checkoutForm.payment_method})}}><option>Delivery</option><option>Click &amp; Collect</option></select></label>
          {checkoutForm.fulfillment_method==="Delivery"?<>{profile?.address&&<button type="button" className={styles.textButton} disabled={detailsDisabled} onClick={()=>setCheckoutForm({...checkoutForm,shipping_address:profile.address||""})}>Use saved delivery address</button>}<label>Delivery address<textarea required minLength={10} rows={3} maxLength={1000} disabled={detailsDisabled} value={checkoutForm.shipping_address} onChange={e=>setCheckoutForm({...checkoutForm,shipping_address:e.target.value})} placeholder="House / street, barangay, city, province"/></label></>:<p className={styles.mutedText}>Collect after ProGear confirms that your order is ready for pickup.</p>}
          <h3>Payment</h3><label>Payment method<select value={checkoutForm.payment_method} disabled={detailsDisabled} onChange={event=>setCheckoutForm({...checkoutForm,payment_method:event.target.value})}>{checkoutForm.fulfillment_method==="Delivery"?<option>COD</option>:<option>Cash</option>}<option>E-wallet</option><option>Card</option><option>Bank Transfer</option><option>QR Payment</option><option>Over-the-Counter</option></select></label>
          <p className={styles.mutedText}>{["Cash","COD"].includes(checkoutForm.payment_method)?"Payment is recorded upon delivery or store collection.":"Online payments are simulated. No real payment or card credentials are collected."}</p>
          <Vouchers context={JSON.stringify({p_items:checkoutBody.items,p_fulfillment:checkoutBody.fulfillment_method,
            p_payment:checkoutBody.payment_method,p_address:checkoutBody.shipping_address})}
            selected={quote?.discount_code} busy={detailsDisabled} choose={code=>void reviewCheckout(false,code)}/>
          {discountInput&&<button className={styles.textButton} type="button" disabled={detailsDisabled} onClick={()=>changeCode("")}>Remove code</button>}
          <div><label htmlFor="promo">Discount code (optional)</label><div className={styles.discountInput}><input id="promo" value={discountInput} maxLength={100} disabled={detailsDisabled} onChange={e=>changeCode(e.target.value)} placeholder="Enter code"/><button type="button" className={styles.secondaryButton} onClick={()=>void reviewCheckout(false)} disabled={purchaseDisabled||!discountInput.trim()}>Apply</button></div></div>
          </>}
        </form>}
        {step!=="bag"&&<aside className={styles.summaryPanel}>
          {!quote&&<><h3>Order summary</h3>{checkoutLines.map(l=><div className={styles.reviewLine} key={l.variant_id}><div className={styles.orderThumb}><ProductArtwork product={l.product}/></div><div>{l.product.name}<small>{variantLabel(l.variant)} × {l.quantity}</small></div><b>{money(merchandiseSubtotal([l]))}</b></div>)}<strong>Subtotal {money(checkoutSubtotal)}</strong><p>Discount, delivery and tax are verified at review.</p></>}
          {quote&&<section className={styles.finalReview}><h3>Order summary</h3>{quote.lines.map(row=>{const line=checkoutLines.find(i=>i.variant_id===row.variant_id);return <div key={row.variant_id} className={styles.reviewLine}><div className={styles.orderThumb}><ProductArtwork product={line?.product}/></div><div><b>{line?.product.name||"Product"}</b><small>{line&&variantLabel(line.variant)} · {row.quantity} × {money(row.unit_price)}</small></div><b>{money(row.subtotal)}</b></div>})}<Totals value={quote}/><p>{quote.fulfillment_method} · {quote.payment_method}{quote.discount_code?" · Discount "+quote.discount_code:""}</p><p className={styles.mutedText}>Prices and stock are checked again when you confirm.</p></section>}
          {checkoutMessage&&<div className={styles.formNotice} role="status">{checkoutMessage}</div>}
          <button form="purchase" className={styles.primaryButton} disabled={purchaseDisabled||checkoutLines.some(line=>!!quantityIssue(line.variant,line.quantity))||!profile}>{checkoutBusy?"Placing order…":quoteBusy?"Checking totals…":step==="review"&&quote?(prepaid(quote.payment_method)&&Number(quote.total_amount)>0?"Proceed to Payment":"Place Order")+" · "+money(quote.total_amount):"Review order & totals"}</button>
        </aside>}
      </div>
    </section>}

    {selected && <section className={styles.productPage}><button className={styles.backButton} disabled={bagBusy} onClick={()=>closeDetail()}>← Back to {section==="wishlist"?"wishlist":"collection"}</button><div className={styles.productDialog}><button type="button" className={styles.detailImage} onClick={()=>zoom.current?.showModal()} aria-label="Enlarge product image"><ProductArtwork product={selected}/><span>Enlarge ↗</span></button>
      <dialog className={styles.zoom} ref={zoom} aria-label={selected.name+" enlarged image"} onClick={()=>zoom.current?.close()}>
        <button type="button" aria-label="Close enlarged image">×</button><ProductArtwork product={selected}/>
      </dialog><div className={styles.detailBody}><span className={styles.kicker}>{selected.brands?.name || selected.departments?.name || "PROGEAR"}</span><h2>{selected.name}</h2><ProductRating id={selected.id}/><div className={styles.detailVariantTitle}><b>Choose a variant</b><span aria-live="polite">{selectedVariant ? variantPrice(selectedVariant) : "Choose options"}</span></div>{detailStatus&&<p role="status">{detailStatus} {detailStatus.startsWith("Could")&&<button className={styles.inlineAction} onClick={()=>void openProduct(selected)}>Retry</button>}</p>}
      {!detailStatus&&<div className={styles.variantChoices}>

        {(selected.product_variants??[]).length>0&&<label className={styles.exactVariant}>Exact variant
          <select aria-label="Exact variant" disabled={bagBusy} value={selectedVariant?.id??""} onChange={event=>{const next=selected.product_variants.find(v=>String(v.id)===event.target.value);if(next){setSelectedVariant(next);setDetailQuantity("1");setDetailPurchaseMessage("")}}}>
            {!selectedVariant&&<option value="">Select an option</option>}
            {selected.product_variants.map(v=><option key={v.id} value={v.id} disabled={!v.available||!!quantityIssue(v,1)}>{optionName(v,selected.product_variants)}{!v.available||quantityIssue(v,1)?" · Unavailable":""}</option>)}
          </select>
        </label>}
        <p className={styles.variantAvailability} data-stock={!!selectedVariant?.available} role="status">{selectedVariant?.available?availableQuantity(selectedVariant)===null?"Availability not yet verified":`${availableQuantity(selectedVariant)} available for one order`:selectedVariant?"This variant is out of stock":"No variants available"}</p>
        <label className={styles.detailQuantity}>Quantity<input aria-label="Purchase quantity" type="number" min="1" step="1" max={selectedVariant?availableQuantity(selectedVariant)??undefined:undefined} value={detailQuantity} disabled={bagBusy} onChange={event=>{setDetailQuantity(event.target.value);setDetailPurchaseMessage("")}}/></label>
        {(detailPurchaseMessage||detailIssue)&&<p className={styles.purchaseError} role="status">{detailPurchaseMessage||detailIssue}</p>}
      </div>}
      <div className={styles.detailActions}><button className={styles.primaryButton} disabled={purchaseDisabled||!!detailStatus||!!detailIssue} onClick={()=>selectedVariant&&void purchaseFromDetail("buy-now",selected,selectedVariant)}>{bagBusy?"Checking…":"Buy now"}</button><button className={styles.secondaryButton} disabled={purchaseDisabled||!!detailStatus||!!detailIssue} onClick={()=>selectedVariant&&void purchaseFromDetail("bag",selected,selectedVariant)}>Add to bag</button><button className={styles.secondaryButton} disabled={saving!==null||bagBusy} onClick={() => void toggleWishlist(selected)}>{wishlist.some((item) => item.id === selected.id) ? "♥ Saved" : "♡ Save"}</button></div><p className={styles.mutedText}>Representative product image. Color and finish may vary by option.</p></div></div><p className={styles.detailDescription}>{selected.description?.trim() || "A detailed product description has not been added yet. Please contact the store team if you need more information before choosing."}</p><div className={styles.specGrid}>{[["Department", selected.departments?.name], ["Brand", selected.brands?.name], ["For", selected.product_audiences?.map((item) => item.audience).join(", ")], ["Activities", selected.product_activities?.map((item) => activityNames.find((activity) => activity.id === item.activity_id)?.name).filter(Boolean).join(", ")], ["Materials", [...new Set((selected.product_variants??[]).map((variant) => variant.material).filter(Boolean))].join(", ")]].filter((item) => item[1]).map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>{selectedVariant&&<section className={styles.specSection}><h3>{selected.departments?.name} specifications</h3>
      <dl>{detailsFor(selectedVariant).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>}
      <ProductReviews key={selected.id} id={selected.id} signIn={()=>{closeDetail(false);goToSection("account")}}/></section>}
    <footer className={styles.footer}><Link href="/customer" className={styles.logo}><span className={styles.logoMark}><img src="/images/progear-mark.svg" alt="" /></span><span><strong>PROGEAR</strong><small>PH SPORTS CENTER</small></span></Link><span className={styles.footerTagline}>Gear for every game. © 2026 ProGear PH.</span><nav className={styles.footerLinks} aria-label="Customer links"><button type="button" onClick={() => goToSection("collection")}>Shop</button><button type="button" onClick={() => goToSection("wishlist")}>Wishlist</button><button type="button" onClick={() => goToSection("orders")}>My orders</button><button type="button" onClick={() => goToSection("account")}>My account</button></nav>
      <p className="customer-demo-notice" role="note">Academic demonstration environment &middot; Contains synthetic project data &middot; Isolated from OmniSpace</p>
    </footer>

  </main></ReviewProvider>;
}


