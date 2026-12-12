-- =====================================================
-- MIGRATION 017: BULK PRODUCT IMPORT
-- =====================================================

CREATE OR REPLACE FUNCTION public.bulk_create_products(
    p_products jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_product jsonb;
    v_product_id bigint;

    v_audiences text[];
    v_activity_ids bigint[];

    v_created_ids jsonb := '[]'::jsonb;
    v_count integer := 0;
BEGIN
    -- 1. Validate the input array.
    IF p_products IS NULL
       OR jsonb_typeof(p_products) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Products must be a JSON array.';
    END IF;

    IF jsonb_array_length(p_products) = 0 THEN
        RAISE EXCEPTION 'At least one product is required.';
    END IF;

    IF jsonb_array_length(p_products) > 100 THEN
        RAISE EXCEPTION 'A maximum of 100 products can be imported at once.';
    END IF;

    -- 2. Process each product.
    FOR v_product IN
        SELECT value
        FROM jsonb_array_elements(p_products)
    LOOP
        IF jsonb_typeof(v_product) IS DISTINCT FROM 'object' THEN
            RAISE EXCEPTION 'Each product must be a JSON object.';
        END IF;

        -- Validate audiences array.
        IF jsonb_typeof(v_product -> 'audiences')
           IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'Product audiences must be an array.';
        END IF;

        SELECT array_agg(value)
        INTO v_audiences
        FROM jsonb_array_elements_text(
            v_product -> 'audiences'
        ) AS item(value);

        -- Validate activity IDs array.
        IF jsonb_typeof(v_product -> 'activity_ids')
           IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'Product activity IDs must be an array.';
        END IF;

        SELECT array_agg(value::bigint)
        INTO v_activity_ids
        FROM jsonb_array_elements_text(
            v_product -> 'activity_ids'
        ) AS item(value);

        -- Reuse existing product creation and validation.
        v_product_id := public.create_product(
            (v_product ->> 'department_id')::bigint,
            (v_product ->> 'brand_id')::bigint,
            v_product ->> 'name',
            v_product ->> 'slug',
            v_product ->> 'description',
            v_product ->> 'image_url',
            v_audiences,
            v_activity_ids,
            v_product -> 'variants'
        );

        v_created_ids := v_created_ids || jsonb_build_array(
            v_product_id
        );

        v_count := v_count + 1;
    END LOOP;

    RETURN jsonb_build_object(
        'message', 'Products imported successfully.',
        'count', v_count,
        'product_ids', v_created_ids
    );
END;
$$;


-- Restrict bulk import execution.
REVOKE ALL ON FUNCTION public.bulk_create_products(jsonb)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.bulk_create_products(jsonb)
TO service_role;