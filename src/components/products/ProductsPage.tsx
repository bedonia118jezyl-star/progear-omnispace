
"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import ProductArtwork from "../ProductArtwork";
import { supabase } from "../../lib/supabase";

const API_URL =
    process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

type FilterOption = {
    id: number;
    name: string;
};

type Variant = {
    id: number;
    sku: string;
    size: string | null;
    color: string | null;
    material: string | null;
    price: number;
    stock_quantity: number;
    is_active: boolean;
    available?: boolean;
    attributes?: Record<string, unknown> | null;
};

type Product = {
    id: number;
    name: string;
    slug: string;
    description: string | null;
    image_url: string | null;
    department_id: number;
    brand_id: number | null;
    is_active: boolean;
    departments?: { name?: string } | null;
    brands?: { name?: string } | null;
    product_variants?: Variant[];
    product_audiences?: { audience: string }[];
};

type ProductDetails = Product & {
    created_at: string;
    updated_at: string;
    product_variants: Variant[];
    product_activities: { activity_id: number }[];
};

type Activity = {
    id: number;
    name: string;
};

type VariantDraft = {
    id?: number;
    sku: string;
    size: string;
    color: string;
    material: string;
    price: string;
    is_active: boolean;
};

type ProductDraft = {
    name: string;
    slug: string;
    description: string;
    image_url: string;
    department_id: string;
    brand_id: string;
    audiences: string[];
    activity_ids: number[];
    variants: VariantDraft[];
};

const emptyDraft = (): ProductDraft => ({
    name: "", slug: "", description: "", image_url: "", department_id: "", brand_id: "",
    audiences: [], activity_ids: [],
    variants: [{ sku: "", size: "", color: "", material: "", price: "", is_active: true }],
});

const AUDIENCES = ["Men", "Women", "Kids", "Unisex"];
const PRODUCT_IMAGE_BUCKET = "product-images";
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_SOURCE_BYTES = 10 * 1024 * 1024;

async function optimizeProductImage(file: File): Promise<Blob> {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        throw new Error("Choose a JPEG, PNG, or WebP image.");
    }
    if (file.size > MAX_SOURCE_BYTES) {
        throw new Error("The selected image must be 10 MB or smaller before optimization.");
    }
    const bitmap = await createImageBitmap(file);
    try {
        const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Image processing is unavailable in this browser.");
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.82));
        if (!blob) throw new Error("The selected image could not be optimized.");
        if (blob.size > MAX_UPLOAD_BYTES) {
            throw new Error("The optimized image exceeds the 2 MB storage limit. Choose a smaller source image.");
        }
        return blob;
    } finally {
        bitmap.close();
    }
}

function productImageObjectPath(publicUrl: string | null | undefined): string | null {
    if (!publicUrl) return null;
    try {
        const url = new URL(publicUrl);
        const marker = `/storage/v1/object/public/${PRODUCT_IMAGE_BUCKET}/`;
        const index = url.pathname.indexOf(marker);
        return index < 0 ? null : decodeURIComponent(url.pathname.slice(index + marker.length));
    } catch {
        return null;
    }
}

export default function ProductsPage({
    canCreate,
    canUpdate = false,
    canManageLifecycle = false,
}: {
    canCreate: boolean;
    canUpdate?: boolean;
    canManageLifecycle?: boolean;
}) {
    const [products, setProducts] = useState<Product[]>([]);

    const [departments, setDepartments] = useState<FilterOption[]>([]);
    const [brands, setBrands] = useState<FilterOption[]>([]);
    const [classifications, setClassifications] =
        useState<FilterOption[]>([]);

    const [listPage,setListPage]=useState(0);
    const [search, setSearch] = useState("");
    const [departmentId, setDepartmentId] = useState("");
    const [brandId, setBrandId] = useState("");
    const [classificationId, setClassificationId] = useState("");
    const [audience, setAudience] = useState("");
    const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("active");
    const [statusUpdating, setStatusUpdating] = useState(false);

    const [loading, setLoading] = useState(true);
    const [filtersLoading, setFiltersLoading] = useState(true);
    const [error, setError] = useState("");
    const [filterError, setFilterError] = useState("");
    const [selectedProduct, setSelectedProduct] =
        useState<ProductDetails | null>(null);

    const [detailLoading, setDetailLoading] = useState(false);
    const [detailError, setDetailError] = useState("");
    const [activities, setActivities] = useState<Activity[]>([]);
    const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
    const [formProductId, setFormProductId] = useState<number | null>(null);
    const [draft, setDraft] = useState<ProductDraft>(emptyDraft);
    const [formError, setFormError] = useState("");
    const [saving, setSaving] = useState(false);
    const [pendingImage, setPendingImage] = useState<File | null>(null);
    const [pendingImagePreview, setPendingImagePreview] = useState("");
    const [imageError, setImageError] = useState("");
    const [imageRemoving, setImageRemoving] = useState(false);

    useEffect(() => () => {
        if (pendingImagePreview) URL.revokeObjectURL(pendingImagePreview);
    }, [pendingImagePreview]);

    async function openProductDetails(productId: number) {
        setSelectedProduct(null);
        setDetailLoading(true);
        setDetailError("");

        try {
            const productPath = canUpdate ? `${API_URL}/products/management/${productId}` : `${API_URL}/products/${productId}`;
            let productHeaders: HeadersInit | undefined;
            if (canUpdate) {
                const { data, error: authError } = await supabase.auth.getSession();
                if (authError) throw authError;
                const token = data.session?.access_token;
                if (!token) throw new Error("Your staff session has expired. Sign in again.");
                productHeaders = { Authorization: `Bearer ${token}` };
            }
            const [productResponse, activitiesResponse] = await Promise.all([
                fetch(productPath, {
                    cache: "no-store",
                    headers: productHeaders,
                }),
                fetch(`${API_URL}/activities/`, {
                    cache: "no-store",
                }),
            ]);

            if (!productResponse.ok) {
                throw new Error(productResponse.status === 401
                    ? "Your staff session has expired. Sign in again."
                    : productResponse.status === 403
                        ? "Your account is not authorized to view this product."
                        : "Unable to retrieve product details.");
            }

            if (!activitiesResponse.ok) {
                throw new Error("Unable to retrieve activity information.");
            }

            const productData: ProductDetails = await productResponse.json();
            const activityData: Activity[] = await activitiesResponse.json();

            setSelectedProduct(productData);
            setActivities(activityData);
        } catch (err) {
            setDetailError(
                err instanceof Error
                    ? err.message
                    : "Unable to retrieve product details."
            );
        } finally {
            setDetailLoading(false);
        }
    }

    const loadProducts = useCallback(async (term = "") => {
        setLoading(true);
        setError("");

        try {
            const params = new URLSearchParams();
            params.set("page_size", "100");

            if (term.trim()) params.set("search", term.trim());
            if (departmentId) params.set("department_id", departmentId);
            if (brandId) params.set("brand_id", brandId);
            if (classificationId)
                params.set("classification_id", classificationId);
            if (audience) params.set("audience", audience);
            if (canManageLifecycle) params.set("status", statusFilter);

            let managementHeaders: HeadersInit | undefined;
            if (canUpdate) {
                const { data, error: authError } = await supabase.auth.getSession();
                if (authError) throw authError;
                const token = data.session?.access_token;
                if (!token) throw new Error("Your staff session has expired. Sign in again.");
                managementHeaders = { Authorization: `Bearer ${token}` };
            }
            const result: Product[] = [];
            for (let offset = 0; ; offset += 100) {
                params.set("offset", String(offset));
                const endpoint = canUpdate ? "/products/management" : "/products/";
                const response = await fetch(`${API_URL}${endpoint}?${params.toString()}`, { cache: "no-store", headers: managementHeaders });
                if (!response.ok) {
                    if (response.status === 401) throw new Error("Your staff session has expired. Sign in again.");
                    if (response.status === 403) throw new Error("Your account is not authorized to view these products.");
                    throw new Error(`Unable to load products (${response.status}).`);
                }
                const page: Product[] = await response.json();
                result.push(...page);
                if (page.length < 100) break;
            }
            setListPage(0); setProducts(result);
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Something went wrong."
            );
        } finally {
            setLoading(false);
        }
    }, [departmentId, brandId, classificationId, audience, canUpdate, canManageLifecycle, statusFilter]);

    const loadFilterOptions = useCallback(async () => {
        setFiltersLoading(true);
        setFilterError("");

        try {
            const [departmentResponse, brandResponse, classificationResponse, activityResponse] =
                await Promise.all([
                    fetch(`${API_URL}/departments/`),
                    fetch(`${API_URL}/brands/`),
                    fetch(`${API_URL}/activities/classifications`),
                    fetch(`${API_URL}/activities/`),
                ]);

            if (
                !departmentResponse.ok ||
                !brandResponse.ok ||
                !classificationResponse.ok ||
                !activityResponse.ok
            ) {
                throw new Error("Unable to retrieve filter options.");
            }

            const [departmentData, brandData, classificationData, activityData] =
                await Promise.all([
                    departmentResponse.json(),
                    brandResponse.json(),
                    classificationResponse.json(),
                    activityResponse.json(),
                ]);

            setDepartments(departmentData);
            setBrands(brandData);
            setClassifications(classificationData);
            setActivities(activityData);
        } catch (err) {
            setFilterError(
                err instanceof Error
                    ? err.message
                    : "Unable to load filter options."
            );
        } finally {
            setFiltersLoading(false);
        }
    }, []);

    useEffect(() => {
        const timer = window.setTimeout(() => void loadFilterOptions(), 0);
        return () => window.clearTimeout(timer);
    }, [loadFilterOptions]);

    useEffect(() => {
        const timer = window.setTimeout(() => void loadProducts(), 0);
        return () => window.clearTimeout(timer);
    }, [loadProducts]);

    function handleSearch(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        loadProducts(search);
    }

    function resetFilters() {
        setSearch("");
        setDepartmentId("");
        setBrandId("");
        setClassificationId("");
        setAudience("");
    }

    async function changeProductStatus(product: Product) {
        const nextStatus = !product.is_active;
        const warning = nextStatus
            ? "Reactivate this product? Its historical records and each variant's current status will be preserved."
            : "Deactivate this product from public shopping and POS selection? Historical transactions, variants, and stock will be preserved.";
        if (!window.confirm(warning)) return;
        setStatusUpdating(true);
        try {
            const { data, error: authError } = await supabase.auth.getSession();
            if (authError) throw authError;
            const token = data.session?.access_token;
            if (!token) throw new Error("Your session has expired. Sign in again.");
            const response = await fetch(`${API_URL}/products/${product.id}/status`, {
                method: "PATCH",
                headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                body: JSON.stringify({ is_active: nextStatus }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.detail || "Unable to change product status.");
            setSelectedProduct((current) => current ? { ...current, is_active: nextStatus } : current);
            await loadProducts(search);
        } catch (err) {
            setDetailError(err instanceof Error ? err.message : "Unable to change product status.");
        } finally {
            setStatusUpdating(false);
        }
    }

    const displayedProducts = canUpdate
        ? products.filter(product => statusFilter === "all" || product.is_active === (statusFilter === "active"))
        : products;

    function openCreateForm() {
        setFormProductId(null);
        setDraft(emptyDraft());
        setFormError("");
        setPendingImage(null);
        setPendingImagePreview("");
        setImageError("");
        setImageRemoving(false);
        setFormMode("create");
    }

    function openEditForm(product: ProductDetails) {
        setSelectedProduct(null);
        setFormProductId(product.id);
        setDraft({
            name: product.name,
            slug: product.slug,
            description: product.description || "",
            image_url: product.image_url || "",
            department_id: String(product.department_id),
            brand_id: product.brand_id ? String(product.brand_id) : "",
            audiences: product.product_audiences?.map(item => item.audience) || [],
            activity_ids: product.product_activities?.map(item => item.activity_id) || [],
            variants: product.product_variants.map(variant => ({
                id: variant.id,
                sku: variant.sku,
                size: variant.size || "",
                color: variant.color || "",
                material: variant.material || "",
                price: String(variant.price),
                is_active: variant.is_active,
            })),
        });
        setFormError("");
        setPendingImage(null);
        setPendingImagePreview("");
        setImageError("");
        setImageRemoving(false);
        setFormMode("edit");
    }

    async function saveProduct(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!formMode) return;
        setSaving(true);
        setFormError("");
        try {
            const { data, error: authError } = await supabase.auth.getSession();
            if (authError) throw authError;
            const token = data.session?.access_token;
            if (!token) throw new Error("Your session has expired. Sign in again.");
            const optimizedPendingImage = pendingImage ? await optimizeProductImage(pendingImage) : null;

            const variants = draft.variants.map(variant => ({
                ...(variant.id ? { id: variant.id } : {}),
                sku: variant.sku.trim(),
                size: variant.size.trim() || null,
                color: variant.color.trim() || null,
                material: variant.material.trim() || null,
                price: Number(variant.price),
                ...(formMode === "create" ? { stock_quantity: 0 } : { is_active: variant.is_active }),
            }));
            const body = {
                department_id: Number(draft.department_id),
                brand_id: draft.brand_id ? Number(draft.brand_id) : null,
                name: draft.name.trim(),
                slug: draft.slug.trim() || draft.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
                description: draft.description.trim() || null,
                image_url: draft.image_url.trim() || null,
                audiences: draft.audiences,
                activity_ids: draft.activity_ids,
                variants,
            };
            const response = await fetch(`${API_URL}/products/${formMode === "edit" ? `${formProductId}` : ""}`, {
                method: formMode === "create" ? "POST" : "PUT",
                headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.detail || "Unable to save product.");

            const savedProductId = formMode === "edit" ? formProductId : Number(result.product_id);
            const previousImagePath = productImageObjectPath(draft.image_url);
            if (optimizedPendingImage) {
                if (!savedProductId) throw new Error("The product saved, but its image could not be attached. Reopen the product and try again.");
                const objectPath = `${savedProductId}/${crypto.randomUUID()}.webp`;
                const { error: uploadError } = await supabase.storage
                    .from(PRODUCT_IMAGE_BUCKET)
                    .upload(objectPath, optimizedPendingImage, { contentType: "image/webp", cacheControl: "31536000", upsert: false });
                if (uploadError) {
                    if (formMode === "create") {
                        setFormMode(null);
                        await loadProducts(search);
                        await openProductDetails(savedProductId);
                    }
                    throw new Error(`Product saved, but image upload failed: ${uploadError.message}`);
                }
                const publicUrl = supabase.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(objectPath).data.publicUrl;
                const attachResponse = await fetch(`${API_URL}/products/${savedProductId}`, {
                    method: "PUT",
                    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                    body: JSON.stringify({ image_url: publicUrl }),
                });
                if (!attachResponse.ok) {
                    await supabase.storage.from(PRODUCT_IMAGE_BUCKET).remove([objectPath]);
                    if (formMode === "create") {
                        setFormMode(null);
                        await loadProducts(search);
                        await openProductDetails(savedProductId);
                    }
                    throw new Error("Product saved, but its image could not be attached. Reopen the product and try again.");
                }
                if (previousImagePath && previousImagePath !== objectPath) {
                    await supabase.storage.from(PRODUCT_IMAGE_BUCKET).remove([previousImagePath]);
                }
            } else if (imageRemoving && previousImagePath) {
                await supabase.storage.from(PRODUCT_IMAGE_BUCKET).remove([previousImagePath]);
            }
            setFormMode(null);
            await loadProducts(search);
            if (savedProductId) await openProductDetails(savedProductId);
        } catch (err) {
            setFormError(err instanceof Error ? err.message : "Unable to save product.");
        } finally {
            setSaving(false);
        }
    }

    function formatPrice(variants: Variant[] = []) {
        if (!variants.length) return "—";

        const prices = variants.map((variant) => Number(variant.price));
        const min = Math.min(...prices);
        const max = Math.max(...prices);

        const format = (value: number) =>
            `₱${value.toLocaleString("en-PH", {
                minimumFractionDigits: 2,
            })}`;

        return min === max ? format(min) : `${format(min)} – ${format(max)}`;
    }

    const missingStock = (variants: Variant[] = []) => variants.some(v => v.is_active && typeof v.available !== "boolean");

    function availableVariants(variants: Variant[] = []) {
        return variants.filter((variant) => variant.is_active && variant.available).length;
    }

    const productPage=Math.min(listPage,Math.max(0,Math.ceil(displayedProducts.length/25)-1));
    return (
        <div className="products-page">
            <div className="products-heading">
                <div>
                    <div className="eyebrow">CATALOG MANAGEMENT</div>
                    <h2>Products</h2>
                    <p className="page-subtitle">
                        Manage your ProGear product catalog and variants.
                    </p>
                </div>

                {canCreate && (
                    <button className="product-primary-button" onClick={openCreateForm}>
                        + Add product
                    </button>
                )}
            </div>

            <div className="product-summary">
                <div>
                    <span>Total active products</span>
                    <strong>{loading ? "—" : products.length}</strong>
                </div>
                <div>
                    <span>Total active variants</span>
                    <strong>
                        {loading
                            ? "—"
                            : products.reduce(
                                (sum, product) =>
                                    sum +
                                    (product.product_variants || []).filter(
                                        (variant) => variant.is_active
                                    ).length,
                                0
                            )}
                    </strong>
                </div>
                <div>
                    <span>In stock variants</span>
                    <strong>
                        {loading || error || products.some(p => missingStock(p.product_variants))
                            ? "—"
                            : products.reduce(
                                (sum, product) =>
                                sum + availableVariants(product.product_variants),
                                0
                            ).toLocaleString("en-PH")}
                    </strong>
                </div>
            </div>

            <section className="panel product-list-panel">
                <div className="product-toolbar">
                    <div>
                        <h3>Product catalog</h3>
                        <p>Products retrieved from the ProGear database.</p>
                    </div>

                    <form onSubmit={handleSearch} className="product-search">
                        <input
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder="Search product, brand, or SKU..."
                            aria-label="Search products"
                        />
                        <button type="submit">Search</button>
                    </form>
                </div>

                <div className="product-filters">
                    <div className="filter-field">
                        <label htmlFor="department-filter">Department</label>
                        <select
                            id="department-filter"
                            value={departmentId}
                            onChange={(event) => setDepartmentId(event.target.value)}
                            disabled={filtersLoading}
                        >
                            <option value="">All departments</option>
                            {departments.map((item) => (
                                <option key={item.id} value={item.id}>
                                    {item.name}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="filter-field">
                        <label htmlFor="brand-filter">Brand</label>
                        <select
                            id="brand-filter"
                            value={brandId}
                            onChange={(event) => setBrandId(event.target.value)}
                            disabled={filtersLoading}
                        >
                            <option value="">All brands</option>
                            {brands.map((item) => (
                                <option key={item.id} value={item.id}>
                                    {item.name}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="filter-field">
                        <label htmlFor="classification-filter">
                            Sport classification
                        </label>
                        <select
                            id="classification-filter"
                            value={classificationId}
                            onChange={(event) =>
                                setClassificationId(event.target.value)
                            }
                            disabled={filtersLoading}
                        >
                            <option value="">All classifications</option>
                            {classifications.map((item) => (
                                <option key={item.id} value={item.id}>
                                    {item.name}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="filter-field">
                        <label htmlFor="audience-filter">Target audience</label>
                        <select
                            id="audience-filter"
                            value={audience}
                            onChange={(event) => setAudience(event.target.value)}
                        >
                            <option value="">All audiences</option>
                            {AUDIENCES.map((item) => (
                                <option key={item} value={item}>
                                    {item}
                                </option>
                            ))}
                        </select>
                    </div>

                    {canManageLifecycle && <div className="filter-field">
                        <label htmlFor="product-status-filter">Product status</label>
                        <select id="product-status-filter" value={statusFilter} onChange={event => setStatusFilter(event.target.value as "all" | "active" | "inactive")}>
                            <option value="active">Active</option>
                            <option value="inactive">Inactive</option>
                            <option value="all">All products</option>
                        </select>
                    </div>}

                    <div className="filter-actions">
                        <button
                            className="apply-filters-button"
                            onClick={() => loadProducts(search)}
                            disabled={loading}
                        >
                            Apply filters
                        </button>
                        <button
                            className="reset-filters-button"
                            onClick={resetFilters}
                            disabled={
                                !search &&
                                !departmentId &&
                                !brandId &&
                                !classificationId &&
                                !audience
                            }
                        >
                            Reset
                        </button>
                    </div>
                </div>

                {filterError && (
                    <div className="product-error">
                        <strong>Filter options unavailable</strong>
                        <p>{filterError}</p>
                        <button onClick={loadFilterOptions}>Retry</button>
                    </div>
                )}

                {error && (
                    <div className="product-error">
                        <strong>Unable to retrieve products</strong>
                        <p>{error}</p>
                        <button onClick={() => loadProducts(search)}>Try again</button>
                    </div>
                )}

                <div className="product-table-wrapper">
                    <table className="product-table">
                        <thead>
                            <tr>
                                <th>PRODUCT</th>
                                <th>DEPARTMENT</th>
                                <th>BRAND</th>
                                <th>VARIANTS</th>
                                <th>PRICE</th>
                                <th>IN STOCK VARIANTS</th>
                                <th>STATUS</th>
                            </tr>
                        </thead>

                        <tbody>
                            {loading ? (
                                <tr>
                                    <td colSpan={7} className="product-empty">
                                        Loading products from FastAPI...
                                    </td>
                                </tr>
                            ) : error ? null : displayedProducts.length === 0 ? (
                                <tr>
                                    <td colSpan={7} className="product-empty">
                                        No matching products found.
                                    </td>
                                </tr>
                            ) : (
                                displayedProducts.slice(productPage*25,productPage*25+25).map((product) => {
                                    const variants = product.product_variants || [];

                                    return (
                                        <tr key={product.id}>
                                            <td>
                                                <div className="product-name-cell">
                                                    <ProductArtwork product={product} className="product-thumbnail" />
                                                    <div>
                                                        <strong>{product.name}</strong>
                                                        <span>ID: {product.id}</span>
                                                        <button
                                                            type="button"
                                                            className="product-view-button"
                                                            onClick={() => {
                                                                console.log("View Details clicked:", product.id);
                                                                openProductDetails(product.id);
                                                            }}
                                                        >
                                                            View details
                                                        </button>
                                                    </div>
                                                </div>
                                            </td>
                                            <td>{product.departments?.name || "—"}</td>
                                            <td>{product.brands?.name || "—"}</td>
                                            <td>{variants.length}</td>
                                            <td>{formatPrice(variants)}</td>
                                            <td>{missingStock(variants) ? "—" : availableVariants(variants)} / {variants.filter(variant => variant.is_active).length} variants</td>
                                            <td>
                                                <span className="product-status">
                                                    {product.is_active ? "Active" : "Inactive"}
                                                </span>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>

                {!loading && !error && (
                    <div className="product-table-footer">
                        <div className="ops-strip"><button disabled={!productPage} onClick={()=>setListPage(productPage-1)}>Previous</button> Page {productPage+1} of {Math.max(1,Math.ceil(displayedProducts.length/25))}<button disabled={(productPage+1)*25>=displayedProducts.length} onClick={()=>setListPage(productPage+1)}>Next</button></div>
                        {displayedProducts.length} {statusFilter === "all" ? "products" : `${statusFilter} products`}
                    </div>
                )}

            </section>

            {formMode && (
                <div className="product-modal-backdrop">
                    <section className="product-details-modal" role="dialog" aria-modal="true" aria-labelledby="product-form-title">
                        <div className="product-details-header">
                            <div><div className="eyebrow">CATALOG MANAGEMENT</div><h2 id="product-form-title">{formMode === "create" ? "Add product" : "Edit product"}</h2><p className="page-subtitle">New variants start with zero stock. Create a purchase order and receive units into a location to establish their inventory records.</p></div>
                            <button type="button" className="product-modal-close" aria-label="Close product form" onClick={() => setFormMode(null)}>×</button>
                        </div>
                        <form onSubmit={saveProduct} className="space-y-5">
                            {formError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{formError}</div>}
                            {(!departments.length || !activities.length) && <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900"><strong>Catalog setup is incomplete.</strong> Product creation requires at least one active department and sport activity. Add the approved catalog classifications before saving a product.</div>}
                            <div className="grid gap-4 sm:grid-cols-2">
                                <label className="space-y-1 text-sm font-medium">Product name<input required maxLength={255} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} className="w-full rounded-lg border px-3 py-2"/></label>
                                <label className="space-y-1 text-sm font-medium">Slug <span className="font-normal text-slate-500">(generated if left blank)</span><input maxLength={255} value={draft.slug} onChange={e => setDraft({ ...draft, slug: e.target.value })} className="w-full rounded-lg border px-3 py-2"/></label>
                                <label className="space-y-1 text-sm font-medium">Department<select required value={draft.department_id} onChange={e => setDraft({ ...draft, department_id: e.target.value })} className="w-full rounded-lg border px-3 py-2"><option value="">Select department</option>{departments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                                <label className="space-y-1 text-sm font-medium">Brand<select value={draft.brand_id} onChange={e => setDraft({ ...draft, brand_id: e.target.value })} className="w-full rounded-lg border px-3 py-2"><option value="">No brand</option>{brands.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                                <label className="space-y-1 text-sm font-medium sm:col-span-2">Image URL <span className="font-normal text-slate-500">(optional)</span><input type="url" value={draft.image_url} onChange={e => setDraft({ ...draft, image_url: e.target.value })} className="w-full rounded-lg border px-3 py-2"/></label>
                                {canManageLifecycle && <div className="space-y-2 sm:col-span-2">
                                    <label className="block space-y-1 text-sm font-medium">Upload product image <span className="font-normal text-slate-500">(optional; JPEG, PNG, or WebP, optimized to WebP up to 1600 px and 2 MB)</span>
                                        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { const file = event.target.files?.[0] || null; const issue = file && !["image/jpeg", "image/png", "image/webp"].includes(file.type) ? "Choose a JPEG, PNG, or WebP image." : file && file.size > MAX_SOURCE_BYTES ? "The selected image must be 10 MB or smaller before optimization." : ""; setImageError(issue); setImageRemoving(false); setPendingImage(issue ? null : file); setPendingImagePreview(issue || !file ? "" : URL.createObjectURL(file)); }} className="block w-full rounded-lg border px-3 py-2 text-sm"/>
                                    </label>
                                    {(pendingImagePreview || draft.image_url) && <div className="flex items-center gap-3 rounded-lg border p-3">
                                        <Image src={pendingImagePreview || draft.image_url} alt="Product image preview" width={80} height={80} unoptimized className="h-20 w-20 rounded-md bg-slate-100 object-contain" />
                                        <div className="min-w-0 flex-1 text-xs text-slate-600">{pendingImage ? `${pendingImage.name} · optimized during upload` : "Current product image"}</div>
                                        <button type="button" className="rounded-md border border-red-200 px-3 py-2 text-xs font-semibold text-red-700" onClick={() => { setPendingImage(null); setPendingImagePreview(""); setImageRemoving(true); setDraft({ ...draft, image_url: "" }); }}>Remove image</button>
                                    </div>}
                                    {imageError && <p role="alert" className="text-xs text-red-700">{imageError}</p>}
                                    <p className="text-xs text-slate-500">Uploads require an active Admin or Manager session with verified authenticator MFA. Public visitors can view product images but cannot upload, replace, or delete them.</p>
                                </div>}
                                <label className="space-y-1 text-sm font-medium sm:col-span-2">Product description<textarea value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} rows={4} placeholder="Describe what this product is for, confirmed materials or construction, fit, and useful care or usage details." className="w-full rounded-lg border px-3 py-2"/><span className="block text-xs font-normal leading-5 text-slate-500">Use facts confirmed by the supplier or product packaging. Mention intended activity, fit, materials, and what is included; avoid unsupported performance or safety claims.</span></label>
                            </div>
                            <fieldset className="space-y-2"><legend className="text-sm font-semibold">Target audiences <span className="font-normal text-slate-500">(select at least one)</span></legend><div className="flex flex-wrap gap-3">{AUDIENCES.map(value => <label key={value} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.audiences.includes(value)} onChange={e => setDraft({ ...draft, audiences: e.target.checked ? [...draft.audiences, value] : draft.audiences.filter(item => item !== value) })}/>{value}</label>)}</div></fieldset>
                            <fieldset className="space-y-2"><legend className="text-sm font-semibold">Sport activities <span className="font-normal text-slate-500">(select at least one)</span></legend><div className="grid gap-2 sm:grid-cols-2">{activities.map(item => <label key={item.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.activity_ids.includes(item.id)} onChange={e => setDraft({ ...draft, activity_ids: e.target.checked ? [...draft.activity_ids, item.id] : draft.activity_ids.filter(id => id !== item.id) })}/>{item.name}</label>)}</div></fieldset>
                            <div className="space-y-3"><div className="flex items-center justify-between"><div><h3 className="font-semibold">Variants</h3><p className="text-xs text-slate-500">Each SKU represents a sellable size/color variant.</p></div><button type="button" onClick={() => setDraft({ ...draft, variants: [...draft.variants, { sku: "", size: "", color: "", material: "", price: "", is_active: true }] })} className="rounded-lg border px-3 py-2 text-sm font-semibold">Add variant</button></div>
                                {draft.variants.map((variant, index) => <div key={variant.id ?? `new-${index}`} className="grid gap-3 rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-3"><label className="space-y-1 text-xs font-semibold">SKU<input required maxLength={100} value={variant.sku} onChange={e => setDraft({ ...draft, variants: draft.variants.map((row, i) => i === index ? { ...row, sku: e.target.value } : row) })} className="w-full rounded-lg border px-3 py-2 text-sm"/></label><label className="space-y-1 text-xs font-semibold">Price<input required type="number" min="0" max="9999999999.99" step="0.01" value={variant.price} onChange={e => setDraft({ ...draft, variants: draft.variants.map((row, i) => i === index ? { ...row, price: e.target.value } : row) })} className="w-full rounded-lg border px-3 py-2 text-sm"/></label><label className="space-y-1 text-xs font-semibold">Size<input value={variant.size} onChange={e => setDraft({ ...draft, variants: draft.variants.map((row, i) => i === index ? { ...row, size: e.target.value } : row) })} className="w-full rounded-lg border px-3 py-2 text-sm"/></label><label className="space-y-1 text-xs font-semibold">Color<input value={variant.color} onChange={e => setDraft({ ...draft, variants: draft.variants.map((row, i) => i === index ? { ...row, color: e.target.value } : row) })} className="w-full rounded-lg border px-3 py-2 text-sm"/></label><label className="space-y-1 text-xs font-semibold">Material<input value={variant.material} onChange={e => setDraft({ ...draft, variants: draft.variants.map((row, i) => i === index ? { ...row, material: e.target.value } : row) })} className="w-full rounded-lg border px-3 py-2 text-sm"/></label>{formMode === "edit" && variant.id && <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={variant.is_active} onChange={e => setDraft({ ...draft, variants: draft.variants.map((row, i) => i === index ? { ...row, is_active: e.target.checked } : row) })}/>Variant active</label>}{draft.variants.length > 1 && !variant.id && <button type="button" onClick={() => setDraft({ ...draft, variants: draft.variants.filter((_, i) => i !== index) })} className="justify-self-start text-xs font-semibold text-red-700">Remove new variant</button>}</div>)}
                            </div>
                            <div className="flex justify-end gap-2 border-t pt-4"><button type="button" onClick={() => setFormMode(null)} className="rounded-lg border px-4 py-2 text-sm font-semibold">Cancel</button><button type="submit" disabled={saving || !draft.department_id || draft.audiences.length === 0 || draft.activity_ids.length === 0 || draft.variants.some(variant => !variant.sku.trim() || !variant.price || Number(variant.price) < 0)} className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b] disabled:opacity-50">{saving ? "Saving…" : formMode === "create" ? "Create product" : "Save changes"}</button></div>
                        </form>
                    </section>
                </div>
            )}

            {(detailLoading || detailError || selectedProduct) && (
                <div className="product-modal-backdrop">
                    <section
                        className="product-details-modal"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="product-details-title"
                    >
                        <div className="product-details-header">
                            <div>
                                <div className="eyebrow">PRODUCT INFORMATION</div>
                                <h2 id="product-details-title">
                                    {selectedProduct?.name || "Product Details"}
                                </h2>
                            </div>

                            <button
                                type="button"
                                className="product-modal-close"
                                onClick={() => {
                                    setSelectedProduct(null);
                                    setDetailError("");
                                }}
                                aria-label="Close product details"
                            >
                                ×
                            </button>
                        </div>

                        {detailLoading ? (
                            <p className="product-empty">Loading product details...</p>
                        ) : detailError ? (
                            <div className="product-error">
                                <p>{detailError}</p>
                            </div>
                        ) : selectedProduct ? (
                            <>
                                {canUpdate && <div className="mb-4 flex flex-wrap justify-end gap-2">{canManageLifecycle && <button type="button" onClick={() => void changeProductStatus(selectedProduct)} disabled={statusUpdating} className="rounded-lg border px-4 py-2 text-sm font-semibold disabled:opacity-60">{statusUpdating ? "Updating…" : selectedProduct.is_active ? "Deactivate product" : "Reactivate product"}</button>}<button type="button" onClick={() => openEditForm(selectedProduct)} className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b]">Edit product</button></div>}
                                <div className="mb-3 h-24 w-24"><ProductArtwork product={selectedProduct} className="h-full w-full" /></div>
                                <div className="product-details-info">
                                    <p><strong>Product ID:</strong> {selectedProduct.id}</p>
                                    <p><strong>Slug:</strong> {selectedProduct.slug}</p>
                                    <p>
                                        <strong>Department:</strong>{" "}
                                        {selectedProduct.departments?.name || "—"}
                                    </p>
                                    <p>
                                        <strong>Brand:</strong>{" "}
                                        {selectedProduct.brands?.name || "—"}
                                    </p>
                                    <p>
                                        <strong>Audience:</strong>{" "}
                                        {selectedProduct.product_audiences
                                            ?.map((item) => item.audience)
                                            .join(", ") || "—"}
                                    </p>
                                    <p>
                                        <strong>Status:</strong>{" "}
                                        {selectedProduct.is_active ? "Active" : "Inactive"}
                                    </p>
                                </div>

                                <div className="product-details-description">
                                    <h3>Description</h3>
                                    <p>{selectedProduct.description || "No description available."}</p>
                                </div>

                                <div className="product-details-activities">
                                    <h3>Sport Activities</h3>
                                    <p>
                                        {selectedProduct.product_activities
                                            ?.map((item) =>
                                                activities.find(
                                                    (activity) => activity.id === item.activity_id
                                                )?.name
                                            )
                                            .filter(Boolean)
                                            .join(", ") || "No activities assigned."}
                                    </p>
                                </div>

                                <div className="product-details-variants">
                                    <h3>Product Variants</h3>

                                    <div className="product-table-wrapper">
                                        <table className="product-table">
                                            <thead>
                                                <tr>
                                                    <th>SKU</th>
                                                    <th>SIZE</th>
                                                    <th>COLOR</th>
                                                    <th>MATERIAL</th>
                                                    <th>ATTRIBUTES</th>
                                                    <th>PRICE</th>
                                                    <th>AVAILABILITY</th>
                                                    <th>STATUS</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {selectedProduct.product_variants?.length ? (
                                                    selectedProduct.product_variants.map((variant) => (
                                                        <tr key={variant.id}>
                                                            <td>{variant.sku}</td>
                                                            <td>{variant.size || "—"}</td>
                                                            <td>{variant.color || "—"}</td>
                                                            <td>{variant.material || "—"}</td>
                                                            <td>
                                                                {Object.entries(variant.attributes || {})
                                                                    .map(([key, value]) => {
                                                                        const label = key
                                                                            .replace(/_/g, " ")
                                                                            .replace(/\b\w/g, (char) => char.toUpperCase());

                                                                        const displayValue =
                                                                            typeof value === "object" && value !== null
                                                                                ? JSON.stringify(value)
                                                                                : String(value);

                                                                        return `${label}: ${displayValue}`;
                                                                    })
                                                                    .join(", ") || "—"}
                                                            </td>
                                                            <td>
                                                                ₱{Number(variant.price).toLocaleString("en-PH", {
                                                                    minimumFractionDigits: 2,
                                                                })}
                                                            </td>
                                                            <td>{typeof variant.available !== "boolean" ? "Unavailable" : variant.available ? "In stock" : "Out of stock"}</td>
                                                            <td>{variant.is_active ? "Active" : "Inactive"}</td>
                                                        </tr>
                                                    ))
                                                ) : (
                                                    <tr>
                                                        <td colSpan={8} className="product-empty">
                                                            No variants available.
                                                        </td>
                                                    </tr>
                                                )}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            </>
                        ) : null}
                    </section>
                </div>
            )}

        </div>
    );
}
