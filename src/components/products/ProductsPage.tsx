
"use client";

import { useCallback, useEffect, useState } from "react";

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

const AUDIENCES = ["Men", "Women", "Kids", "Unisex"];

export default function ProductsPage({
    canCreate,
}: {
    canCreate: boolean;
}) {
    const [products, setProducts] = useState<Product[]>([]);

    const [departments, setDepartments] = useState<FilterOption[]>([]);
    const [brands, setBrands] = useState<FilterOption[]>([]);
    const [classifications, setClassifications] =
        useState<FilterOption[]>([]);

    const [search, setSearch] = useState("");
    const [departmentId, setDepartmentId] = useState("");
    const [brandId, setBrandId] = useState("");
    const [classificationId, setClassificationId] = useState("");
    const [audience, setAudience] = useState("");

    const [loading, setLoading] = useState(true);
    const [filtersLoading, setFiltersLoading] = useState(true);
    const [error, setError] = useState("");
    const [filterError, setFilterError] = useState("");
    const [selectedProduct, setSelectedProduct] =
        useState<ProductDetails | null>(null);

    const [detailLoading, setDetailLoading] = useState(false);
    const [detailError, setDetailError] = useState("");
    const [activities, setActivities] = useState<Activity[]>([]);

    async function openProductDetails(productId: number) {
        setSelectedProduct(null);
        setDetailLoading(true);
        setDetailError("");

        try {
            const [productResponse, activitiesResponse] = await Promise.all([
                fetch(`${API_URL}/products/${productId}`, {
                    cache: "no-store",
                }),
                fetch(`${API_URL}/activities/`, {
                    cache: "no-store",
                }),
            ]);

            if (!productResponse.ok) {
                throw new Error("Unable to retrieve product details.");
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

            if (term.trim()) params.set("search", term.trim());
            if (departmentId) params.set("department_id", departmentId);
            if (brandId) params.set("brand_id", brandId);
            if (classificationId)
                params.set("classification_id", classificationId);
            if (audience) params.set("audience", audience);

            const response = await fetch(
                `${API_URL}/products/?${params.toString()}`,
                { cache: "no-store" }
            );

            if (!response.ok) {
                throw new Error(`Unable to load products (${response.status}).`);
            }

            const data: Product[] = await response.json();
            setProducts(data);
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Something went wrong."
            );
        } finally {
            setLoading(false);
        }
    }, [departmentId, brandId, classificationId, audience]);

    const loadFilterOptions = useCallback(async () => {
        setFiltersLoading(true);
        setFilterError("");

        try {
            const [departmentResponse, brandResponse, classificationResponse] =
                await Promise.all([
                    fetch(`${API_URL}/departments/`),
                    fetch(`${API_URL}/brands/`),
                    fetch(`${API_URL}/activities/classifications`),
                ]);

            if (
                !departmentResponse.ok ||
                !brandResponse.ok ||
                !classificationResponse.ok
            ) {
                throw new Error("Unable to retrieve filter options.");
            }

            const [departmentData, brandData, classificationData] =
                await Promise.all([
                    departmentResponse.json(),
                    brandResponse.json(),
                    classificationResponse.json(),
                ]);

            setDepartments(departmentData);
            setBrands(brandData);
            setClassifications(classificationData);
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
        loadFilterOptions();
    }, [loadFilterOptions]);

    useEffect(() => {
        loadProducts();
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

    function totalStock(variants: Variant[] = []) {
        return variants.reduce(
            (total, variant) =>
                total + (variant.is_active ? variant.stock_quantity : 0),
            0
        );
    }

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
                    <button className="product-primary-button" disabled>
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
                    <span>Total stock quantity</span>
                    <strong>
                        {loading
                            ? "—"
                            : products.reduce(
                                (sum, product) =>
                                    sum + totalStock(product.product_variants),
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
                                <th>STOCK</th>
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
                            ) : error ? null : products.length === 0 ? (
                                <tr>
                                    <td colSpan={7} className="product-empty">
                                        No matching products found.
                                    </td>
                                </tr>
                            ) : (
                                products.map((product) => {
                                    const variants = product.product_variants || [];

                                    return (
                                        <tr key={product.id}>
                                            <td>
                                                <div className="product-name-cell">
                                                    {product.image_url ? (
                                                        <img
                                                            src={product.image_url}
                                                            alt=""
                                                            className="product-thumbnail"
                                                        />
                                                    ) : (
                                                        <div className="product-thumbnail-placeholder">
                                                            PG
                                                        </div>
                                                    )}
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
                                            <td>{totalStock(variants).toLocaleString("en-PH")}</td>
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
                        Showing {products.length} active products
                    </div>
                )}

            </section>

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
                                                    <th>STOCK</th>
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
                                                            <td>{variant.stock_quantity}</td>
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
