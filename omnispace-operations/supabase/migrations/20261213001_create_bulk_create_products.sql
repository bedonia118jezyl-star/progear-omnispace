
CREATE OR REPLACE FUNCTION public.bulk_create_products(
    p_products jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
    v_product jsonb;
    v_product_id bigint;
    v_created_ids jsonb := '[]'::jsonb;
BEGIN
    -- Validate batch.
    IF p_products IS NULL
       OR pg_catalog.jsonb_typeof(p_products) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Products must be a JSON array.';
    END IF;

    IF pg_catalog.jsonb_array_length(p_products) < 1
       OR pg_catalog.jsonb_array_length(p_products) > 100 THEN
        RAISE EXCEPTION 'Product batch must contain between 1 and 100 products.';
    END IF;

    -- Validate product-level structure before extracting typed values.
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(p_products) AS p(value)
        WHERE pg_catalog.jsonb_typeof(p.value) IS DISTINCT FROM 'object'
           OR pg_catalog.jsonb_typeof(p.value->'department_id') IS DISTINCT FROM 'number'
           OR (p.value->>'department_id') !~ '^[1-9][0-9]*$'
           OR (
                p.value ? 'brand_id'
                AND pg_catalog.jsonb_typeof(p.value->'brand_id') NOT IN ('number', 'null')
           )
           OR (
                pg_catalog.jsonb_typeof(p.value->'brand_id') = 'number'
                AND (p.value->>'brand_id') !~ '^[1-9][0-9]*$'
           )
           OR pg_catalog.jsonb_typeof(p.value->'name') IS DISTINCT FROM 'string'
           OR pg_catalog.jsonb_typeof(p.value->'slug') IS DISTINCT FROM 'string'
           OR (
                p.value ? 'description'
                AND pg_catalog.jsonb_typeof(p.value->'description') NOT IN ('string', 'null')
           )
           OR (
                p.value ? 'image_url'
                AND pg_catalog.jsonb_typeof(p.value->'image_url') NOT IN ('string', 'null')
           )
           OR pg_catalog.jsonb_typeof(p.value->'audiences') IS DISTINCT FROM 'array'
           OR pg_catalog.jsonb_typeof(p.value->'activity_ids') IS DISTINCT FROM 'array'
           OR pg_catalog.jsonb_typeof(p.value->'variants') IS DISTINCT FROM 'array'
           OR pg_catalog.jsonb_array_length(p.value->'audiences') = 0
           OR pg_catalog.jsonb_array_length(p.value->'activity_ids') = 0
           OR pg_catalog.jsonb_array_length(p.value->'variants') = 0
    ) THEN
        RAISE EXCEPTION 'One or more products have invalid or missing fields.';
    END IF;

    -- Validate audience and activity ID elements.
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(p_products) AS p(value)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(p.value->'audiences') AS a(value)
        WHERE pg_catalog.jsonb_typeof(a.value) IS DISTINCT FROM 'string'
           OR a.value #>> '{}' NOT IN ('Men', 'Women', 'Kids', 'Unisex')
    ) THEN
        RAISE EXCEPTION 'One or more products contain invalid audiences.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(p_products) AS p(value)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(p.value->'activity_ids') AS a(value)
        WHERE pg_catalog.jsonb_typeof(a.value) IS DISTINCT FROM 'number'
           OR (a.value #>> '{}') !~ '^[1-9][0-9]*$'
    ) THEN
        RAISE EXCEPTION 'Activity IDs must be positive integers.';
    END IF;

    -- Validate variant structures and values.
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(p_products) AS p(value)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(p.value->'variants') AS v(value)
        WHERE pg_catalog.jsonb_typeof(v.value) IS DISTINCT FROM 'object'
           OR pg_catalog.jsonb_typeof(v.value->'sku') IS DISTINCT FROM 'string'
           OR pg_catalog.btrim(v.value->>'sku') = ''
           OR pg_catalog.length(v.value->>'sku') > 100
           OR pg_catalog.jsonb_typeof(v.value->'price') IS DISTINCT FROM 'number'
           OR (v.value->>'price')::numeric < 0
           OR (v.value->>'price')::numeric > 9999999999.99
           OR pg_catalog.jsonb_typeof(v.value->'stock_quantity') IS DISTINCT FROM 'number'
           OR (v.value->>'stock_quantity') !~ '^(0|[1-9][0-9]*)$'
           OR (v.value->>'stock_quantity')::numeric > 2147483647
           OR (
                v.value ? 'size'
                AND pg_catalog.jsonb_typeof(v.value->'size') NOT IN ('string', 'null')
           )
           OR (
                v.value ? 'color'
                AND pg_catalog.jsonb_typeof(v.value->'color') NOT IN ('string', 'null')
           )
           OR (
                v.value ? 'material'
                AND pg_catalog.jsonb_typeof(v.value->'material') NOT IN ('string', 'null')
           )
           OR (
                v.value ? 'attributes'
                AND pg_catalog.jsonb_typeof(v.value->'attributes') NOT IN ('object', 'null')
           )
    ) THEN
        RAISE EXCEPTION 'One or more product variants contain invalid fields.';
    END IF;

    -- Reject duplicate SKUs anywhere in the submitted batch.
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(p_products) AS p(value)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(p.value->'variants') AS v(value)
        GROUP BY pg_catalog.lower(pg_catalog.btrim(v.value->>'sku'))
        HAVING pg_catalog.count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Duplicate SKU found across the product batch.';
    END IF;

    -- Reject SKUs already used by existing variants, ignoring case.
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(p_products) AS p(value)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(p.value->'variants') AS v(value)
        JOIN public.product_variants AS existing
          ON pg_catalog.lower(existing.sku) =
             pg_catalog.lower(pg_catalog.btrim(v.value->>'sku'))
    ) THEN
        RAISE EXCEPTION 'One or more SKUs already exist.';
    END IF;

    -- Create each product using the existing validated RPC.
    -- Any failure rolls back the entire batch.
    FOR v_product IN
        SELECT p.value
        FROM pg_catalog.jsonb_array_elements(p_products)
             WITH ORDINALITY AS p(value, position)
        ORDER BY p.position
    LOOP
        v_product_id := public.create_product(
            (v_product->>'department_id')::bigint,
            CASE
                WHEN pg_catalog.jsonb_typeof(v_product->'brand_id') = 'null'
                     OR NOT (v_product ? 'brand_id')
                THEN NULL
                ELSE (v_product->>'brand_id')::bigint
            END,
            v_product->>'name',
            v_product->>'slug',
            v_product->>'description',
            v_product->>'image_url',
            ARRAY(
                SELECT a.value
                FROM pg_catalog.jsonb_array_elements_text(v_product->'audiences') AS a(value)
            ),
            ARRAY(
                SELECT a.value::bigint
                FROM pg_catalog.jsonb_array_elements_text(v_product->'activity_ids') AS a(value)
            ),
            v_product->'variants'
        );

        v_created_ids := v_created_ids || pg_catalog.jsonb_build_array(v_product_id);
    END LOOP;

    RETURN v_created_ids;
END;
$function$;

-- Keep RPC execution restricted to the trusted backend role.
REVOKE ALL ON FUNCTION public.bulk_create_products(jsonb)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.bulk_create_products(jsonb)
TO service_role;
