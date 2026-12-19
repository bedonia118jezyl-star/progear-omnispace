"use client";
/* Product image URLs are supplied by the catalog and can use customer-managed hosts. */
/* eslint-disable @next/next/no-img-element */

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import ProductArtwork from "../../components/ProductArtwork";
import Link from "next/link";
import { supabase } from "../../lib/supabase";
import styles from "./customer.module.css";

const API_URL = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
const money = (value: number | string | null | undefined) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(Number(value || 0));

type Variant = { id: number; sku?: string; size?: string | null; color?: string | null; material?: string | null; price: number; available?: boolean };
type Product = { id: number; name: string; slug?: string; description?: string | null; image_url?: string | null; brands?: { name?: string } | null; departments?: { name?: string } | null; product_variants: Variant[]; product_audiences?: Array<{ audience: string }>; product_activities?: Array<{ activity_id: number }>; average_rating?: number; total_reviews?: number };
type Order = { id: number; order_number?: string; status: string; payment_status: string; payment_method: string; subtotal: number; discount: number; delivery_fee: number; tax_amount: number; total_amount: number; fulfillment_method: string; created_at: string };
type OrderDetail = { order: Order & { shipping_address?: string }; items: Array<{ id: number; variant_id: number; quantity: number; unit_price: number; subtotal: number; discount_amount: number; product?: Product; variant?: Variant }>; payment?: { id: number; status: string; amount: number; expires_at?: string; payment_method: string } | null; fulfillment?: { status: string; tracking_number?: string | null; fulfillment_method: string } | null; fulfillment_history: Array<{ previous_status?: string; new_status: string; event_type: string; created_at: string }> };
type CartLine = { variant_id: number; quantity: number; product: Product; variant: Variant };
type Section = "shop" | "wishlist" | "orders" | "account" | "rewards";

const activityTile = (name: string) => {
  const value = name.toLowerCase();
  if (value.includes("basket")) return { backgroundImage: "url('/images/activity-editorial-grid.png')", backgroundPosition: "100% 0%" };
  if (value.includes("football") || value.includes("soccer")) return { backgroundImage: "url('/images/activity-editorial-grid.png')", backgroundPosition: "0% 100%" };
  if (value.includes("run") || value.includes("jog")) return { backgroundImage: "url('/images/activity-editorial-grid.png')", backgroundPosition: "0% 0%" };
  if (["fitness", "gym", "strength", "training", "weight"].some((term) => value.includes(term))) return { backgroundImage: "url('/images/activity-editorial-grid.png')", backgroundPosition: "100% 100%" };
  return { backgroundImage: "linear-gradient(135deg, #315f43, #173f31)" };
};

const departmentFallbacks = [
  "Sports Equipment", "Sports Apparel", "Sports Footwear", "Fitness & Training",
  "Balls & Games Accessories", "Protective Gear", "Sports Bags & Accessories", "Camping & Outdoor Gear",
];
const activityFallbacks = ["Running", "Basketball", "Football & Soccer", "Fitness & Strength"];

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
  const [sessionToken, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [recoveringPassword, setRecoveringPassword] = useState(false);
  const [authForm, setAuthForm] = useState({ name: "", email: "", password: "", phone: "" });
  const [authError, setAuthError] = useState("");
  const [busy, setBusy] = useState(false);
  const [section, setSection] = useState<Section>("shop");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [products, setProducts] = useState<Product[]>([]);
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
  const [hasMoreProducts, setHasMoreProducts] = useState(false);
  const [loadingMoreProducts, setLoadingMoreProducts] = useState(false);
  const catalogRequestSequence = useRef(0);
  const catalogController = useRef<AbortController | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [selected, setSelected] = useState<Product | null>(null);
  const [selectedVariant, setSelectedVariant] = useState<Variant | null>(null);
  const [detailReviews, setDetailReviews] = useState<Array<{ rating: number; review_text?: string; created_at: string }>>([]);
  const [activityNames, setActivityNames] = useState<Array<{ id: number; name: string }>>([]);
  const [profile, setProfile] = useState<{ id: number; full_name: string; email: string; phone?: string | null; address?: string | null } | null>(null);
  const [profileForm, setProfileForm] = useState({ full_name: "", phone: "", address: "" });
  const [profileNotice, setProfileNotice] = useState("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderDetail, setOrderDetail] = useState<OrderDetail | null>(null);
  const [wishlist, setWishlist] = useState<Product[]>([]);
  const [loyalty, setLoyalty] = useState<{ points_balance: number; points_debt?: number; redemption_value?: number } | null>(null);
  const [loyaltyTransactions, setLoyaltyTransactions] = useState<Array<{ transaction_type: string; points_change: number; description?: string; created_at: string }>>([]);
  const [checkoutForm, setCheckoutForm] = useState({ fulfillment_method: "Delivery", payment_method: "COD", shipping_address: "" });
  const [checkoutMessage, setCheckoutMessage] = useState("");
  const [reviewDraft, setReviewDraft] = useState<{ product_id: number; sale_item_id: number; rating: number; review_text: string } | null>(null);
  const [notice, setNotice] = useState("");

  const token = profile ? sessionToken : null;
  const request = useCallback(async <T,>(path: string, init: RequestInit = {}, requireAuth = true): Promise<T> => {
    if (!API_URL) throw new Error("The customer API URL is not configured.");
    const response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(requireAuth && sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}), ...init.headers },
    });
    const data = await response.json().catch(() => ({}));
    if (path === "/customers/me" && response.status === 403) throw new Error("Sign in with a customer account to shop. Staff accounts use the managerial portal.");
    if (!response.ok) throw new Error(data.detail || data.message || "That request could not be completed.");
    return data as T;
  }, [sessionToken]);

  const currentToken = useRef<string | null>(null);
  useEffect(() => {
    let userId: string | undefined;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (userId !== session?.user.id || event === "SIGNED_OUT") {
        userId = session?.user.id;
        setProfile(null); setOrders([]); setOrderDetail(null); setWishlist([]);
        setLoyalty(null); setLoyaltyTransactions([]); setProfileNotice("");
        setProfileForm({ full_name: "", phone: "", address: "" });
        setCheckoutForm(current => ({ ...current, shipping_address: "" }));
        setAuthForm({ name: "", email: "", password: "", phone: "" });
      }
      currentToken.current = session?.access_token ?? null;
      setToken(currentToken.current);
      setEmail(session?.user.email ?? "");
      if (event === "INITIAL_SESSION" && new URLSearchParams(window.location.search).has("account")) {
        setSection("account");
        if (window.location.hash.includes("error=")) setNotice("This confirmation link is invalid or expired.");
        window.history.replaceState(window.history.state, "", "/customer");
      }
    });
    const cartTimer = window.setTimeout(() => {
      try {
        const stored = localStorage.getItem("progear-customer-cart");
        if (stored) setCart(JSON.parse(stored) as CartLine[]);
      } catch { localStorage.removeItem("progear-customer-cart"); }
    }, 0);
    return () => { currentToken.current = null; window.clearTimeout(cartTimer); subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    try { localStorage.setItem("progear-customer-cart", JSON.stringify(cart)); } catch { /* Cart remains usable for this session. */ }
  }, [cart]);

  const loadCatalog = useCallback(async () => {
    catalogController.current?.abort();
    const controller = new AbortController();
    catalogController.current = controller;
    const sequence = ++catalogRequestSequence.current;
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    setLoadingCatalog(true); setCatalogError(""); setHasMoreProducts(false); setLoadingMoreProducts(false);
    try {
      const params = new URLSearchParams({ sort, offset: "0", page_size: "48", available_only: String(availableOnly) });
      if (search) params.set("search", search);
      if (departmentId) params.set("department_id", departmentId);
      if (activityId) params.set("activity_id", activityId);
      if (brandId) params.set("brand_id", brandId);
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
      const catalog = await request<Product[]>(`/products/?${params.toString()}`, { signal: controller.signal }, false);
      if (sequence !== catalogRequestSequence.current) return;
      if (!Array.isArray(catalog)) throw new Error("The catalog service returned an unexpected product response.");
      setProducts(catalog);
      setHasMoreProducts(catalog.length === 48);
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
  }, [activityId, availableOnly, brandId, departmentId, request, search, sort]);

  const loadMoreProducts = useCallback(async () => {
    if (!hasMoreProducts || loadingCatalog || loadingMoreProducts) return;
    const sequence = catalogRequestSequence.current;
    setLoadingMoreProducts(true);
    try {
      const params = new URLSearchParams({
        sort,
        offset: String(products.length),
        page_size: "48",
        available_only: String(availableOnly),
      });
      if (search) params.set("search", search);
      if (departmentId) params.set("department_id", departmentId);
      if (activityId) params.set("activity_id", activityId);
      if (brandId) params.set("brand_id", brandId);
      const nextPage = await request<Product[]>(`/products/?${params.toString()}`, {}, false);
      if (sequence !== catalogRequestSequence.current) return;
      if (!Array.isArray(nextPage)) throw new Error("The catalog service returned an unexpected product response.");
      setProducts((current) => {
        const knownIds = new Set(current.map((product) => product.id));
        return [...current, ...nextPage.filter((product) => !knownIds.has(product.id))];
      });
      setHasMoreProducts(nextPage.length === 48);
    } catch (err) {
      if (sequence === catalogRequestSequence.current) {
        setNotice(err instanceof Error ? err.message : "More products could not be loaded. Please try again.");
      }
    } finally {
      setLoadingMoreProducts(false);
    }
  }, [activityId, availableOnly, brandId, departmentId, hasMoreProducts, loadingCatalog, loadingMoreProducts, products.length, request, search, sort]);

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

  const loadAccountData = useCallback(async () => {
    if (!sessionToken) { setProfile(null); setOrders([]); setWishlist([]); setLoyalty(null); return; }
    try {
      const profileData = await request<{ id: number; full_name: string; email: string; phone?: string | null; address?: string | null }>("/customers/me");
      if (currentToken.current !== sessionToken) return;
      setProfile(profileData); setProfileForm({ full_name: profileData.full_name || "", phone: profileData.phone || "", address: profileData.address || "" });
      setCheckoutForm((current) => ({ ...current, shipping_address: current.shipping_address || profileData.address || "" }));
      const [ordersData, wishlistData, loyaltyData, transactionsData] = await Promise.all([
        request<{ orders: Order[] }>("/orders/?offset=0&page_size=50"),
        request<{ items: Array<{ product: Product }> }>("/wishlist/"),
        request<{ account: { points_balance: number; points_debt?: number }; redemption_value: number }>("/loyalty/account"),
        request<{ items: Array<{ transaction_type: string; points_change: number; description?: string; created_at: string }> }>("/loyalty/transactions"),
      ]);
      if (currentToken.current !== sessionToken) return;
      setOrders(ordersData.orders || []); setWishlist((wishlistData.items || []).map((item) => item.product));
      setLoyalty({ ...loyaltyData.account, redemption_value: loyaltyData.redemption_value }); setLoyaltyTransactions(transactionsData.items || []);
    } catch (err) { if (currentToken.current === sessionToken) setNotice(err instanceof Error ? err.message : "Unable to load your account."); }
  }, [request, sessionToken]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadAccountData(), 0);
    return () => window.clearTimeout(timer);
  }, [loadAccountData]);

  const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  const cartTotal = cart.reduce((sum, line) => sum + line.variant.price * line.quantity, 0);
  const categoryNames = useMemo(() => {
    const actual = departments.slice(0, 8);
    if (actual.length === 8) return actual.map((department) => ({ ...department, isCatalogDepartment: true }));
    const names = new Set(actual.map((department) => department.name.trim().toLowerCase()));
    return [
      ...actual.map((department) => ({ ...department, isCatalogDepartment: true })),
      ...departmentFallbacks.filter((name) => !names.has(name.toLowerCase())).map((name) => ({ id: null, name, isCatalogDepartment: false })),
    ].slice(0, 8);
  }, [departments]);

  const activityTiles = useMemo(() => {
    const actual = activityOptions.slice(0, 8);
    const names = new Set(actual.map((activity) => activity.name.trim().toLowerCase()));
    return [
      ...actual.map((activity) => ({ ...activity, isCatalogActivity: true })),
      ...activityFallbacks.filter((name) => !names.has(name.toLowerCase())).map((name) => ({ id: null, name, isCatalogActivity: false })),
    ].slice(0, 8);
  }, [activityOptions]);

  function browseDepartment(department: { id: number | null; name: string; isCatalogDepartment: boolean }) {
    setActivityId(""); setBrandId(""); setSearch(""); setQuery("");
    if (department.isCatalogDepartment && department.id !== null) setDepartmentId(String(department.id));
    else {
      setDepartmentId("");
      setNotice(`${department.name} imagery is available. Product filtering will work when this department is present in the staging catalog.`);
    }
    document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth" });
  }

  function browseActivity(activity: { id: number | null; name: string; isCatalogActivity: boolean }) {
    setDepartmentId(""); setBrandId(""); setSearch(""); setQuery("");
    if (activity.isCatalogActivity && activity.id !== null) setActivityId(String(activity.id));
    else {
      setActivityId("");
      setNotice(`${activity.name} browsing will be available when activity records are loaded in staging.`);
    }
    document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth" });
  }

  function clearCatalogFilters() {
    setQuery(""); setSearch(""); setDepartmentId(""); setActivityId(""); setBrandId(""); setAvailableOnly(false);
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (recoveringPassword) return requestPasswordRecovery();
    setNotice(""); setAuthError(""); setBusy(true);
    try {
      if (authMode === "signup") {
        if (!authForm.name.trim()) throw new Error("Enter your full name.");
        const { data, error } = await supabase.auth.signUp({ email: authForm.email.trim(), password: authForm.password, options: { emailRedirectTo: window.location.origin + "/customer?account=1", data: { full_name: authForm.name.trim(), phone: authForm.phone.trim() } } });
        if (error) throw error;
        setNotice(data.session ? "Account created." : "Check your email to confirm your account before signing in.");
        setAuthMode("login");
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: authForm.email.trim(), password: authForm.password });
        if (error) throw error;
        setSection("account");
      }
      setAuthForm(current => ({ ...current, password: "" }));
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
    try {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
      setSection("shop"); setNotice("You have signed out.");
    } catch { setNotice("Sign-out failed. Please try again."); }
  }

  function addToCart(product: Product, variant: Variant) {
    if (!variant.available) return;
    setCart((current) => {
      const existing = current.find((line) => line.variant_id === variant.id);
      if (existing) return current.map((line) => line.variant_id === variant.id ? { ...line, quantity: line.quantity + 1 } : line);
      return [...current, { variant_id: variant.id, quantity: 1, product, variant }];
    });
    setNotice(`${product.name} added to your bag.`); setSelected(null);
  }

  function updateQuantity(variantId: number, quantity: number) {
    setCart((current) => quantity < 1 ? current.filter((line) => line.variant_id !== variantId) : current.map((line) => line.variant_id === variantId ? { ...line, quantity: Math.min(quantity, 20) } : line));
  }

  async function toggleWishlist(product: Product) {
    if (!token) { setNotice("Sign in to save items to your wishlist."); setSection("account"); return; }
    const exists = wishlist.some((item) => item.id === product.id);
    try {
      await request(exists ? `/wishlist/${product.id}` : `/wishlist/${product.id}`, { method: exists ? "DELETE" : "POST" });
      setWishlist((items) => exists ? items.filter((item) => item.id !== product.id) : [product, ...items]);
      setNotice(exists ? "Removed from your wishlist." : "Saved to your wishlist.");
    } catch (err) { setNotice(err instanceof Error ? err.message : "Unable to update wishlist."); }
  }

  async function openProduct(product: Product) {
    setSelected(product); setSelectedVariant(product.product_variants?.[0] || null); setDetailReviews([]);
    try {
      const optionalDetails = Promise.allSettled([
        request<{ items: typeof detailReviews }>(`/reviews/product/${product.id}`, {}, false),
        request<Array<{ id: number; name: string }>>("/activities/", {}, false),
      ]);
      const details = await request<Product>(`/products/${product.id}`, {}, false);
      setSelected(details); setSelectedVariant(details.product_variants?.[0] || null);

      const [reviewResult, activityResult] = await optionalDetails;
      if (reviewResult.status === "fulfilled") setDetailReviews(reviewResult.value.items || []);
      if (activityResult.status === "fulfilled") setActivityNames(activityResult.value);
    } catch { /* Keep the product card data if the required detail request fails. */ }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setProfileNotice("");
    try { const data = await request<typeof profile>("/customers/me", { method: "PATCH", body: JSON.stringify(profileForm) }); setProfile(data); setProfileNotice("Your profile has been updated."); }
    catch (err) { setProfileNotice(err instanceof Error ? err.message : "Unable to save your profile."); }
    finally { setBusy(false); }
  }

  async function placeOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!token) { setCheckoutMessage("Please sign in before placing your order."); setSection("account"); return; }
    setBusy(true); setCheckoutMessage("");
    try {
      const result = await request<{ order: { sale_id: number; order_number?: string; total_amount: number }; payment?: { simulation: boolean; payment_flow: string } | null }>("/checkout/", { method: "POST", body: JSON.stringify({ items: cart.map(({ variant_id, quantity }) => ({ variant_id, quantity })), fulfillment_method: checkoutForm.fulfillment_method, payment_method: checkoutForm.payment_method, shipping_address: checkoutForm.fulfillment_method === "Delivery" ? checkoutForm.shipping_address : null }) });
      setCart([]); setCartOpen(false); setNotice(`Order ${result.order.order_number || `#${result.order.sale_id}`} placed. Total ${money(result.order.total_amount)}. Payment and fulfillment status will appear in your order history.${result.payment?.payment_flow === "simulated" ? " Online payment is simulated in this project." : ""}`);
      setOrderDetail(null); setSection("orders");
      await Promise.all([loadAccountData(), showOrder(result.order.sale_id)]);
    } catch (err) { setCheckoutMessage(err instanceof Error ? err.message : "Checkout could not be completed."); }
    finally { setBusy(false); }
  }

  async function simulatePayment(detail: OrderDetail) {
    const payment = detail.payment;
    if (busy || !payment?.id || payment.status !== "Pending" || ["COD", "Cash"].includes(payment.payment_method)) return;
    setBusy(true);
    try {
      await request(`/payments/${payment.id}/simulate-success`, { method: "POST" });
      setNotice("Simulated payment successful. No real money was transferred.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Check payment status before retrying.");
    } finally {
      await Promise.all([loadAccountData(), showOrder(detail.order.id)]);
      setBusy(false);
    }
  }

  async function showOrder(orderId: number) {
    try { const data = await request<OrderDetail>(`/orders/${orderId}`); setOrderDetail(data); setReviewDraft(null); }
    catch (err) { setNotice(err instanceof Error ? err.message : "Unable to load order details."); }
  }

  async function submitReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!reviewDraft) return; setBusy(true);
    try { await request("/reviews/", { method: "POST", body: JSON.stringify(reviewDraft) }); setNotice("Review submitted for moderation."); setReviewDraft(null); }
    catch (err) { setNotice(err instanceof Error ? err.message : "Unable to submit review."); }
    finally { setBusy(false); }
  }

  const sectionTitle: Record<Section, string> = { shop: "Find your next favorite", wishlist: "Your saved gear", orders: "Orders & delivery", account: "Your account", rewards: "ProGear Rewards" };

  function openProductSearch() {
    setSection("shop");
    setMobileMenuOpen(false);
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth", block: "start" });
      searchInputRef.current?.focus({ preventScroll: true });
    }));
  }

  function goToSection(nextSection: Section) {
    setSection(nextSection);
    setOrderDetail(null);
    setMobileMenuOpen(false);
  }

  return <main className={styles.store}>
    <div className={styles.announcement}>Delivery and Click & Collect options are available at checkout</div>
    <header className={styles.header}>
      <Link href="/customer" className={styles.logo} aria-label="ProGear home"><span className={styles.logoMark}><img src="/images/progear-mark.svg" alt="" /></span><span><strong>PROGEAR</strong><small>PH SPORTS CENTER</small></span></Link>
      <nav className={styles.nav} aria-label="Customer navigation">
        <button className={section === "shop" ? styles.navActive : ""} onClick={() => { setSection("shop"); setOrderDetail(null); }}>Shop</button>
        <button className={section === "wishlist" ? styles.navActive : ""} onClick={() => { setSection("wishlist"); setOrderDetail(null); }}>Wishlist</button>
        {token && <button className={section === "orders" ? styles.navActive : ""} onClick={() => { setSection("orders"); setOrderDetail(null); }}>Orders</button>}
      </nav>
      <div className={styles.headerActions}>
        <button type="button" className={styles.searchButton} onClick={openProductSearch} aria-label="Search products" title="Search products">⌕</button>
        <button type="button" className={styles.mobileMenuToggle} onClick={() => setMobileMenuOpen((open) => !open)} aria-label={mobileMenuOpen ? "Close menu" : "Open menu"} aria-expanded={mobileMenuOpen} aria-controls="customer-mobile-menu">{mobileMenuOpen ? "×" : "☰"}</button>
        <button className={styles.accountButton} onClick={() => setSection("account")} aria-label="Account">{token ? (profile?.full_name?.slice(0, 1).toUpperCase() || "A") : "Sign in"}</button>
        {token && <button className={styles.rewardButton} onClick={() => setSection("rewards")}>Rewards</button>}
        <button className={styles.bagButton} onClick={() => setCartOpen(true)} aria-label={`Shopping bag, ${cartCount} items`}>Bag <span>{cartCount}</span></button>
      </div>
    </header>
    <nav id="customer-mobile-menu" className={styles.mobileMenu} aria-label="Customer menu" hidden={!mobileMenuOpen}>
      <button type="button" aria-current={section === "shop" ? "page" : undefined} onClick={() => goToSection("shop")}>Shop</button>
      <button type="button" aria-current={section === "wishlist" ? "page" : undefined} onClick={() => goToSection("wishlist")}>Wishlist</button>
      {token && <button type="button" aria-current={section === "orders" ? "page" : undefined} onClick={() => goToSection("orders")}>Orders & delivery</button>}
      <button type="button" aria-current={section === "account" ? "page" : undefined} onClick={() => goToSection("account")}>{token ? "Account" : "Sign in"}</button>
      {token && <button type="button" aria-current={section === "rewards" ? "page" : undefined} onClick={() => goToSection("rewards")}>Rewards</button>}
    </nav>

    {notice && <div className={styles.toast} role="status">{notice}<button onClick={() => setNotice("")} aria-label="Dismiss">×</button></div>}

    {section === "shop" && <>
      <section className={styles.hero}>
        <div className={styles.heroContent}><span className={styles.kicker}>MADE FOR THE NEXT PLAY</span><h1>Find your<br/><em>game.</em></h1><p>Equipment, apparel, and footwear to help you show up ready—wherever you play.</p><a href="#catalog" className={styles.primaryLink}>Shop the collection <span>↗</span></a></div>
        <div className={styles.heroArt} aria-hidden="true"><img src="/images/progear-home-hero.webp" alt="" fetchPriority="high" /></div>
        <div className={styles.heroFoot}><span>PERFORMANCE STARTS HERE</span><span>PROGEAR PH · SPORTS RETAIL</span></div>
      </section>
      <section className={styles.departmentSection} aria-labelledby="department-heading"><div className={styles.departmentHeading}><span className={styles.kicker}>FIND YOUR SPORT</span><h2 id="department-heading">Shop by department</h2><p>Browse the eight ProGear shopping departments.</p></div><div className={styles.departmentGrid}>{categoryNames.map((department) => <button type="button" key={`${department.name}-${department.id ?? "editorial"}`} className={styles.departmentCard} aria-label={`Browse ${department.name}`} onClick={() => browseDepartment(department)}><img src={departmentImage(department.name)} alt="" loading="lazy"/><span>{department.name}</span><b aria-hidden="true">↗</b></button>)}</div></section>
      <section className={styles.activitySection} aria-labelledby="activity-heading">
        <div className={styles.activityHeading}><span className={styles.kicker}>PLAY YOUR WAY</span><h2 id="activity-heading">Shop by activity</h2><p>Explore gear for the sports and training you enjoy.</p></div>
        <div className={styles.activityGrid}>{activityTiles.map((activity) => <button type="button" key={`${activity.name}-${activity.id ?? "editorial"}`} className={styles.activityCard} style={activityTile(activity.name)} aria-label={`Browse ${activity.name}`} onClick={() => browseActivity(activity)}><span>{activity.name}</span><b aria-hidden="true">↗</b></button>)}</div>
      </section>
      <section className={styles.catalog} id="catalog" aria-busy={loadingCatalog}>
        <div className={styles.catalogHeading}><div><span className={styles.kicker}>THE PROGEAR EDIT</span><h2>{departmentId ? departments.find((d) => String(d.id) === departmentId)?.name || "Shop gear" : "Gear up for more"}</h2><p>Pick your sport. We’ll help you find the right fit.</p></div><span className={styles.resultCount} aria-live="polite">{loadingCatalog ? "Loading products…" : catalogError ? "Catalog unavailable" : `${products.length} ${products.length === 1 ? "item" : "items"}`}</span></div>
        <div className={styles.filterBar}>
          <form className={styles.searchForm} onSubmit={(event) => { event.preventDefault(); setSearch(query.trim()); }}><input ref={searchInputRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search product, brand, SKU..." aria-label="Search products"/><button aria-label="Search">⌕</button></form>
          <select aria-label="Filter by department" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}><option value="">All departments</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select>
          {activityOptions.length > 0 && <select aria-label="Filter by activity" value={activityId} onChange={(event) => setActivityId(event.target.value)}><option value="">All activities</option>{activityOptions.map((activity) => <option key={activity.id} value={activity.id}>{activity.name}</option>)}</select>}
          <select aria-label="Filter by brand" value={brandId} onChange={(event) => setBrandId(event.target.value)}><option value="">All brands</option>{brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}</select>
          <select aria-label="Sort products" value={sort} onChange={(event) => setSort(event.target.value)}><option value="name_asc">Featured</option><option value="newest">Newest</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option></select>
          <label className={styles.stockFilter}><input type="checkbox" checked={availableOnly} onChange={(event) => setAvailableOnly(event.target.checked)}/> In stock</label>
          {(search || departmentId || activityId || brandId || availableOnly) && <button type="button" className={styles.clearFilters} onClick={clearCatalogFilters}>Clear filters</button>}
        </div>
        {loadingCatalog ? <div className={styles.loadingGrid} role="status" aria-label="Loading products">{Array.from({ length: 8 }, (_, i) => <div key={i} className={styles.skeleton}/>)}</div> : catalogError ? <div className={styles.errorPanel} role="alert"><strong>We couldn’t load the catalog.</strong><span>{catalogError}</span><button type="button" onClick={() => void loadCatalog()}>Try again</button></div> : products.length ? <div className={styles.productGrid}>{products.map((product) => <article className={styles.productCard} key={product.id}>
          <button className={styles.productImageButton} onClick={() => void openProduct(product)} aria-label={`View ${product.name}`}><div className={styles.productImage}><ProductArtwork product={product} /><span className={styles.productBadge}>{product.product_variants.some((variant) => variant.available) ? "IN STOCK" : "SOLD OUT"}</span></div></button>
          <div className={styles.productCardInfo}><div><span className={styles.productBrand}>{product.brands?.name || product.departments?.name || "PROGEAR"}</span><button className={styles.wishIcon} onClick={() => void toggleWishlist(product)} aria-label={wishlist.some((item) => item.id === product.id) ? "Remove from wishlist" : "Add to wishlist"}>{wishlist.some((item) => item.id === product.id) ? "♥" : "♡"}</button></div><button className={styles.productName} onClick={() => void openProduct(product)}>{product.name}</button><span className={styles.productRating}>{product.total_reviews ? `★ ${Number(product.average_rating).toFixed(1)} · ${product.total_reviews} reviews` : "View details & reviews"}</span><strong>{product.product_variants?.length ? money(Math.min(...product.product_variants.map((variant) => Number(variant.price)))) : "View options"}</strong></div>
        </article>)}</div> : (search || departmentId || activityId || brandId || availableOnly) ? <div className={styles.emptyState}><img src="/images/empty-search.svg" alt=""/><h3>No products match these filters</h3><p>Try a different activity, department, brand, or search term.</p><button type="button" onClick={clearCatalogFilters}>Clear filters</button></div> : <div className={styles.emptyState}><img src="/images/empty-catalog.svg" alt=""/><h3>No active products to show</h3><p>The catalog is currently empty. Products will appear here when they are available.</p></div>}
        {hasMoreProducts && !loadingCatalog && !catalogError && <button type="button" className={styles.secondaryButton} onClick={() => void loadMoreProducts()} disabled={loadingMoreProducts} aria-busy={loadingMoreProducts}>{loadingMoreProducts ? "Loading more products…" : "Load more products"}</button>}
        <div className={styles.catalogFoot}>Showing {products.length} products. Checkout will recheck availability before confirming an order.</div>
      </section>
      <section className={styles.serviceBand}><div><span>01</span><strong>Find your fit</strong><p>Explore product details and variant options.</p></div><div><span>02</span><strong>Choose how you get it</strong><p>Delivery or Click & Collect, at checkout.</p></div><div><span>03</span><strong>Track your order</strong><p>See payment and fulfillment updates in your account.</p></div></section>
    </>}

    {section !== "shop" && <section className={styles.accountPage}><div className={styles.pageHeading}><span className={styles.kicker}>YOUR PROGEAR</span><h1>{sectionTitle[section]}</h1><p>{section === "orders" ? "Follow every order from checkout through fulfillment." : section === "account" ? "Manage your profile and shopping preferences." : section === "rewards" ? "Your points balance and rewards activity." : "The gear you’ve saved for later."}</p></div>
      {section === "account" && (!token ? <div className={styles.authLayout}><div className={styles.authIntro}><span className={styles.kicker}>WELCOME TO PROGEAR</span><h2>{authMode === "login" ? "Good to see you again." : "Create your ProGear account."}</h2><p>Sign in to check out, track orders, save gear, and see your rewards.</p><div className={styles.authPerks}><span>✓ Secure checkout</span><span>✓ Order updates</span><span>✓ Member rewards</span></div></div><form className={styles.authForm} onSubmit={submitAuth}>
        <div className={styles.authTabs}><button type="button" className={authMode === "login" ? styles.authTabActive : ""} onClick={() => { setAuthForm(current => ({ ...current, password: "" })); setAuthMode("login"); setRecoveringPassword(false); setAuthError(""); }}>Sign in</button><button type="button" className={authMode === "signup" ? styles.authTabActive : ""} onClick={() => { setAuthForm(current => ({ ...current, password: "" })); setAuthMode("signup"); setRecoveringPassword(false); setAuthError(""); }}>Create account</button></div>
        {authMode === "signup" && <label>Full name<input required value={authForm.name} onChange={(event) => setAuthForm({ ...authForm, name: event.target.value })} autoComplete="name"/></label>}
        <label>Email address<input required type="email" value={authForm.email} onChange={(event) => setAuthForm({ ...authForm, email: event.target.value })} autoComplete="email"/></label>
        {authMode === "signup" && <label>Phone number <span className={styles.optional}>(optional)</span><input type="tel" value={authForm.phone} onChange={(event) => setAuthForm({ ...authForm, phone: event.target.value })} autoComplete="tel"/></label>}
        {!recoveringPassword && <label>Password{authMode === "signup" ? " (at least 12 characters)" : ""}<input required type="password" minLength={authMode === "signup" ? 12 : undefined} value={authForm.password} onChange={(event) => setAuthForm({ ...authForm, password: event.target.value })} autoComplete={authMode === "login" ? "current-password" : "new-password"}/></label>}
        {authMode === "login" && <button type="button" className={styles.textButton} onClick={() => { setAuthError(""); setAuthForm(current => ({ ...current, password: "" })); setRecoveringPassword((current) => !current); }}>{recoveringPassword ? "Back to sign in" : "Forgot password?"}</button>}
        {authError && <div className={styles.formError} role="alert">{authError}</div>}{notice && <div className={styles.formNotice} role="status">{notice}</div>}
        {recoveringPassword ? <button type="submit" className={styles.primaryButton} disabled={busy}>{busy ? "Please wait…" : "Send reset link"}</button> : <button className={styles.primaryButton} disabled={busy}>{busy ? "Please wait…" : authMode === "login" ? "Sign in" : "Create account"}</button>}
      </form></div> : <div className={styles.profileLayout}><form className={styles.profileCard} onSubmit={saveProfile}><div className={styles.cardHeader}><div><span className={styles.kicker}>PROFILE DETAILS</span><h2>Personal information</h2></div><button type="button" className={styles.textButton} onClick={() => void signOut()}>Sign out</button></div><label>Full name<input required value={profileForm.full_name} onChange={(event) => setProfileForm({ ...profileForm, full_name: event.target.value })}/></label><label>Email address<input value={profile?.email || email} readOnly/><small>Email changes are managed through your verified sign-in identity.</small></label><label>Phone<input type="tel" value={profileForm.phone} onChange={(event) => setProfileForm({ ...profileForm, phone: event.target.value })}/></label><label>Default delivery address<textarea rows={3} value={profileForm.address} onChange={(event) => setProfileForm({ ...profileForm, address: event.target.value })}/></label>{profileNotice && <div className={styles.formNotice}>{profileNotice}</div>}<button className={styles.primaryButton} disabled={busy}>{busy ? "Saving…" : "Save profile"}</button></form><div className={styles.profileAside}><div className={styles.pointsCard}><span>YOUR POINTS</span><strong>{loyalty?.points_balance ?? "—"}</strong><p>Current rewards balance</p><button onClick={() => setSection("rewards")}>View rewards →</button></div><div className={styles.accountEmail}><span>Signed in as</span><strong>{profile?.email || email}</strong></div></div></div>)}
      {section === "wishlist" && (!token ? <div className={styles.emptyState}><span>♡</span><h3>Save gear for later</h3><p>Sign in to keep your wishlist across devices.</p><button onClick={() => setSection("account")}>Sign in</button></div> : wishlist.length ? <div className={styles.productGrid}>{wishlist.map((product) => <article className={styles.productCard} key={product.id}><button className={styles.productImageButton} onClick={() => void openProduct(product)}><div className={styles.productImage}><ProductArtwork product={product} /></div></button><div className={styles.productCardInfo}><div><span className={styles.productBrand}>{product.brands?.name || "PROGEAR"}</span><button className={styles.wishIcon} onClick={() => void toggleWishlist(product)}>♥</button></div><button className={styles.productName} onClick={() => void openProduct(product)}>{product.name}</button><strong>{product.product_variants?.length ? money(Math.min(...product.product_variants.map((variant) => Number(variant.price)))) : "View options"}</strong><button className={styles.inlineAction} onClick={() => void openProduct(product)}>Choose options</button></div></article>)}</div> : <div className={styles.emptyState}><span>♡</span><h3>Your wishlist is ready</h3><p>Tap the heart on anything you like and find it here.</p><button onClick={() => setSection("shop")}>Explore the shop</button></div>)}
      {section === "orders" && (!token ? <div className={styles.emptyState}><h3>Sign in to view orders</h3><p>Your order history is private to your account.</p><button onClick={() => setSection("account")}>Sign in</button></div> : orderDetail ? <div className={styles.orderDetail}><button className={styles.backButton} onClick={() => setOrderDetail(null)}>← All orders</button><div className={styles.orderTitle}><div><span className={styles.kicker}>ORDER DETAILS</span><h2>{orderDetail.order.order_number || `Order #${orderDetail.order.id}`}</h2><p>Placed {new Date(orderDetail.order.created_at).toLocaleDateString("en-PH", { dateStyle: "long" })}</p></div><span className={styles.statusPill}>{orderDetail.fulfillment?.status || orderDetail.order.status}</span></div><div className={styles.orderColumns}><div className={styles.orderCard}><h3>Items</h3>{orderDetail.items.map((item) => <div className={styles.orderLine} key={item.id}><div className={styles.orderThumb}><ProductArtwork product={item.product} /></div><div><strong>{item.product?.name || "Product"}</strong><span>{item.variant?.sku || `Variant ${item.variant_id}`} · Qty {item.quantity}</span><button className={styles.textButton} onClick={() => setReviewDraft({ product_id: item.product?.id || 0, sale_item_id: item.id, rating: 5, review_text: "" })}>Write a review</button></div><b>{money(item.subtotal - item.discount_amount)}</b></div>)}<p>Subtotal · {money(orderDetail.order.subtotal)}</p>{orderDetail.order.discount > 0 && <p>Discount · −{money(orderDetail.order.discount)}</p>}<p>Delivery fee · {money(orderDetail.order.delivery_fee)}</p><p>Tax · {money(orderDetail.order.tax_amount)}</p><div className={styles.orderTotal}><span>Order total</span><strong>{money(orderDetail.order.total_amount)}</strong></div></div><div className={styles.orderCard}><h3>Delivery & payment</h3><p><b>Fulfillment</b><br/>{orderDetail.fulfillment?.fulfillment_method || orderDetail.order.fulfillment_method} · {orderDetail.fulfillment?.status || orderDetail.order.status}</p>{orderDetail.fulfillment?.tracking_number && <p><b>Tracking number</b><br/>{orderDetail.fulfillment.tracking_number}</p>}<p><b>Payment</b><br/>{orderDetail.payment?.payment_method || orderDetail.order.payment_method} · {orderDetail.payment?.status || orderDetail.order.payment_status}</p>{orderDetail.payment?.id && orderDetail.payment.status === "Pending" && !["COD", "Cash"].includes(orderDetail.payment.payment_method) && <button type="button" className={styles.primaryButton} disabled={busy} onClick={() => void simulatePayment(orderDetail)}>{busy ? "Processing…" : "Simulate successful payment"}</button>}{orderDetail.order.shipping_address && <p><b>Delivery address</b><br/>{orderDetail.order.shipping_address}</p>}<div className={styles.timeline}>{orderDetail.fulfillment_history.map((event, index) => <div key={`${event.created_at}-${index}`}><i/><span><b>{event.new_status.replaceAll("_", " ")}</b><small>{new Date(event.created_at).toLocaleString("en-PH")}</small></span></div>)}</div></div></div></div> : orders.length ? <div className={styles.ordersList}>{orders.map((order) => <button className={styles.orderRow} key={order.id} onClick={() => void showOrder(order.id)}><span className={styles.orderGlyph}>PG</span><span className={styles.orderMain}><strong>{order.order_number || `Order #${order.id}`}</strong><small>{new Date(order.created_at).toLocaleDateString("en-PH", { dateStyle: "medium" })} · {order.payment_method}</small></span><span className={styles.statusPill}>{order.status}</span><strong>{money(order.total_amount)}</strong><span className={styles.arrow}>→</span></button>)}</div> : <div className={styles.emptyState}><span>▤</span><h3>No orders yet</h3><p>Your orders and their updates will show up here.</p><button onClick={() => setSection("shop")}>Start shopping</button></div>)}
      {section === "rewards" && (!token ? <div className={styles.emptyState}><h3>Sign in to see rewards</h3><button onClick={() => setSection("account")}>Sign in</button></div> : <div className={styles.rewardsLayout}><div className={styles.rewardsHero}><span className={styles.kicker}>PROGEAR REWARDS</span><h2>Every play<br/>counts.</h2><p>Your points balance is managed from completed purchases and returns.</p><div><strong>{loyalty?.points_balance ?? 0}</strong><span>POINTS BALANCE</span></div><small>Estimated redemption value {money(loyalty?.redemption_value)}</small></div><div className={styles.rewardsLedger}><h3>Recent activity</h3>{loyaltyTransactions.length ? loyaltyTransactions.map((item, index) => <div className={styles.ledgerRow} key={`${item.created_at}-${index}`}><span><strong>{item.description || item.transaction_type}</strong><small>{new Date(item.created_at).toLocaleDateString("en-PH")}</small></span><b className={item.points_change < 0 ? styles.negativePoints : ""}>{item.points_change > 0 ? "+" : ""}{item.points_change}</b></div>) : <p className={styles.mutedText}>Your rewards activity will appear here.</p>}</div></div>)}
    </section>}

    <footer className={styles.footer}><Link href="/customer" className={styles.logo}><span className={styles.logoMark}><img src="/images/progear-mark.svg" alt="" /></span><span><strong>PROGEAR</strong><small>PH SPORTS CENTER</small></span></Link><span className={styles.footerTagline}>Gear for every game. © 2026 ProGear PH.</span><nav className={styles.footerLinks} aria-label="Customer links"><button type="button" onClick={() => goToSection("shop")}>Shop</button><button type="button" onClick={() => goToSection("wishlist")}>Wishlist</button><button type="button" onClick={() => goToSection("orders")}>My orders</button><button type="button" onClick={() => goToSection("account")}>My account</button></nav></footer>

    {cartOpen && <div className={styles.overlay} onMouseDown={(event) => { if (event.target === event.currentTarget) setCartOpen(false); }}><aside className={styles.cartDrawer} aria-label="Shopping bag"><div className={styles.drawerHeader}><div><span className={styles.kicker}>YOUR BAG</span><h2>{cartCount} {cartCount === 1 ? "item" : "items"}</h2></div><button className={styles.closeButton} onClick={() => setCartOpen(false)} aria-label="Close bag">×</button></div>
      <div className={styles.cartLines}>{cart.length ? cart.map((line) => <div className={styles.cartLine} key={line.variant_id}><div className={styles.cartThumb}><ProductArtwork product={line.product} /></div><div className={styles.cartLineBody}><strong>{line.product.name}</strong><span>{line.variant.color || ""} {line.variant.size || ""} · {money(line.variant.price)}</span><div className={styles.quantityControl}><button onClick={() => updateQuantity(line.variant_id, line.quantity - 1)} aria-label="Decrease quantity">−</button><span>{line.quantity}</span><button onClick={() => updateQuantity(line.variant_id, line.quantity + 1)} aria-label="Increase quantity">+</button><button className={styles.removeItem} onClick={() => updateQuantity(line.variant_id, 0)}>Remove</button></div></div><b>{money(line.variant.price * line.quantity)}</b></div>) : <div className={styles.emptyState}><span>✳</span><h3>Your bag is empty</h3><button onClick={() => { setCartOpen(false); setSection("shop"); }}>Explore gear</button></div>}</div>
      {cart.length > 0 && <><div className={styles.cartSummary}><div><span>Subtotal</span><strong>{money(cartTotal)}</strong></div><p>Delivery, discount, and tax are calculated at checkout.</p></div><form className={styles.checkoutForm} onSubmit={placeOrder}><h3>Delivery & payment</h3><label>How would you like to receive it?<select value={checkoutForm.fulfillment_method} onChange={(event) => setCheckoutForm({ ...checkoutForm, fulfillment_method: event.target.value })}><option>Delivery</option><option>Click &amp; Collect</option></select></label>{checkoutForm.fulfillment_method === "Delivery" && <label>Delivery address<textarea required rows={2} value={checkoutForm.shipping_address} onChange={(event) => setCheckoutForm({ ...checkoutForm, shipping_address: event.target.value })} placeholder="Street, barangay, city, province"/></label>}<label>Payment method<select value={checkoutForm.payment_method} onChange={(event) => setCheckoutForm({ ...checkoutForm, payment_method: event.target.value })}><option>COD</option><option>E-wallet</option><option>Card</option><option>Bank Transfer</option><option>QR Payment</option><option>Over-the-Counter</option><option>Cash</option></select></label>{checkoutMessage && <div className={styles.formNotice}>{checkoutMessage}</div>}<button className={styles.primaryButton} disabled={busy}>{!token ? "Sign in to checkout" : busy ? "Placing order…" : `Place order · ${money(cartTotal)} subtotal`}</button>{!token && <button type="button" className={styles.secondaryButton} onClick={() => { setCartOpen(false); setSection("account"); }}>Sign in or create an account</button>}</form></>}
    </aside></div>}

    {selected && <div className={styles.overlay} onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}><section className={styles.productDialog} role="dialog" aria-modal="true" aria-label={`${selected.name} details`}><button className={styles.closeButton} onClick={() => setSelected(null)} aria-label="Close details">×</button><div className={styles.detailImage}><ProductArtwork product={selected} /></div><div className={styles.detailBody}><span className={styles.kicker}>{selected.brands?.name || selected.departments?.name || "PROGEAR"}</span><h2>{selected.name}</h2><span className={styles.productRating}>{selected.total_reviews ? `★ ${Number(selected.average_rating).toFixed(1)} · ${selected.total_reviews} reviews` : "Be the first to review"}</span><p className={styles.detailDescription}>{selected.description?.trim() || "A detailed product description has not been added yet. Please contact the store team if you need more information before choosing."}</p><div className={styles.specGrid}>{[["Department", selected.departments?.name], ["Brand", selected.brands?.name], ["For", selected.product_audiences?.map((item) => item.audience).join(", ")], ["Activities", selected.product_activities?.map((item) => activityNames.find((activity) => activity.id === item.activity_id)?.name).filter(Boolean).join(", ")], ["Materials", [...new Set(selected.product_variants.map((variant) => variant.material).filter(Boolean))].join(", ")]].filter((item) => item[1]).map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div><div className={styles.detailVariantTitle}><b>Choose a size or option</b><span>{selectedVariant ? money(selectedVariant.price) : "Unavailable"}</span></div><div className={styles.variantList}>{selected.product_variants.map((variant) => <button key={variant.id} className={selectedVariant?.id === variant.id ? styles.variantSelected : ""} disabled={!variant.available} onClick={() => setSelectedVariant(variant)}><span>{[variant.size, variant.color, variant.material].filter(Boolean).join(" · ") || variant.sku || `Option ${variant.id}`}</span><small>{variant.available ? money(variant.price) : "Out of stock"}</small></button>)}</div><div className={styles.detailActions}><button className={styles.primaryButton} disabled={!selectedVariant?.available} onClick={() => selectedVariant && addToCart(selected, selectedVariant)}>{selectedVariant?.available ? "Add to bag" : "Currently unavailable"}</button><button className={styles.secondaryButton} onClick={() => void toggleWishlist(selected)}>{wishlist.some((item) => item.id === selected.id) ? "♥ Saved" : "♡ Save"}</button></div><div className={styles.reviewsPreview}><h3>Customer reviews <span>{detailReviews.length}</span></h3>{detailReviews.length ? detailReviews.slice(0, 3).map((review, index) => <div key={`${review.created_at}-${index}`} className={styles.reviewLine}><strong>{"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)}</strong><p>{review.review_text || "Verified purchase"}</p><small>{new Date(review.created_at).toLocaleDateString("en-PH", { dateStyle: "medium" })}</small></div>) : <p className={styles.mutedText}>Reviews from verified purchases will appear here after moderation.</p>}</div></div></section></div>}

    {reviewDraft && <div className={styles.overlay} onMouseDown={(event) => { if (event.target === event.currentTarget) setReviewDraft(null); }}><form className={styles.reviewDialog} onSubmit={submitReview}><button type="button" className={styles.closeButton} onClick={() => setReviewDraft(null)} aria-label="Close review">×</button><span className={styles.kicker}>SHARE YOUR EXPERIENCE</span><h2>Review this gear</h2><label>Rating<select value={reviewDraft.rating} onChange={(event) => setReviewDraft({ ...reviewDraft, rating: Number(event.target.value) })}>{[5,4,3,2,1].map((rating) => <option key={rating} value={rating}>{rating} stars</option>)}</select></label><label>Your review <span className={styles.optional}>(optional)</span><textarea maxLength={2000} rows={5} value={reviewDraft.review_text} onChange={(event) => setReviewDraft({ ...reviewDraft, review_text: event.target.value })}/></label><p className={styles.mutedText}>Reviews are checked before they appear on the product page.</p><button className={styles.primaryButton} disabled={busy}>{busy ? "Submitting…" : "Submit review"}</button></form></div>}
  </main>;
}
