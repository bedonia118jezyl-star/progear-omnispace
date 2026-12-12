
create or replace function public.create_product(
    p_department_id bigint,
    p_brand_id bigint,
    p_name text,
    p_slug text,
    p_description text,
    p_image_url text,
    p_audiences text[],
    p_activity_ids bigint[],
    p_variants jsonb
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_product_id bigint;
begin

    -- 1. Validate required product information.
    if p_name is null or trim(p_name) = '' then
        raise exception 'Product name is required.';
    end if;

    if p_slug is null or trim(p_slug) = '' then
        raise exception 'Product slug is required.';
    end if;

    -- 2. Validate department.
    if not exists (
        select 1
        from public.departments
        where id = p_department_id
    ) then
        raise exception 'Invalid department.';
    end if;

    -- 3. Validate optional brand.
    if p_brand_id is not null and not exists (
        select 1
        from public.brands
        where id = p_brand_id
    ) then
        raise exception 'Invalid brand.';
    end if;

    -- 4. Validate audiences.
    if p_audiences is null or cardinality(p_audiences) = 0 then
        raise exception 'At least one audience is required.';
    end if;

    if exists (
        select 1
        from unnest(p_audiences) as item(value)
        where value is null
           or value not in ('Men', 'Women', 'Kids', 'Unisex')
    ) then
        raise exception 'Invalid product audience.';
    end if;

    if cardinality(p_audiences) <> (
        select count(distinct value)
        from unnest(p_audiences) as item(value)
    ) then
        raise exception 'Duplicate audiences are not allowed.';
    end if;

    -- 5. Validate activity IDs.
    if p_activity_ids is null or cardinality(p_activity_ids) = 0 then
        raise exception 'At least one activity is required.';
    end if;

    if cardinality(p_activity_ids) <> (
        select count(distinct activity_id)
        from unnest(p_activity_ids) as item(activity_id)
    ) then
        raise exception 'Duplicate activity IDs are not allowed.';
    end if;

    if (
        select count(*)
        from public.activities
        where id = any(p_activity_ids)
    ) <> cardinality(p_activity_ids) then
        raise exception 'One or more activity IDs are invalid.';
    end if;

    -- 6. Validate variants.
    if p_variants is null
       or jsonb_typeof(p_variants) is distinct from 'array' then
        raise exception 'Variants must be provided as a JSON array.';
    end if;

    if jsonb_array_length(p_variants) = 0 then
        raise exception 'At least one product variant is required.';
    end if;

    -- 7. Every variant must be a JSON object.
    if exists (
        select 1
        from jsonb_array_elements(p_variants) as item(value)
        where jsonb_typeof(value) is distinct from 'object'
    ) then
        raise exception 'Each variant must be an object.';
    end if;

    -- 8. Validate variant SKUs.
    if exists (
        select 1
        from jsonb_array_elements(p_variants) as item(value)
        where jsonb_typeof(value -> 'sku') is distinct from 'string'
           or nullif(trim(value ->> 'sku'), '') is null
           or length(value ->> 'sku') > 100
    ) then
        raise exception 'Every variant must have a valid SKU (maximum 100 characters).';
    end if;

    -- 9. Validate variant prices.
    if exists (
        select 1
        from jsonb_array_elements(p_variants) as item(value)
        where case
            when jsonb_typeof(value -> 'price') = 'number'
            then (value ->> 'price')::numeric < 0
            else true
        end
    ) then
        raise exception 'Every variant must have a non-negative numeric price.';
    end if;

    -- 10. Validate stock quantities.
    if exists (
        select 1
        from jsonb_array_elements(p_variants) as item(value)
        where case
            when value ? 'stock_quantity' then
                case
                    when jsonb_typeof(value -> 'stock_quantity') = 'number'
                    then
                        (value ->> 'stock_quantity')::numeric < 0
                        or (value ->> 'stock_quantity')::numeric
                           <> trunc((value ->> 'stock_quantity')::numeric)
                        or (value ->> 'stock_quantity')::numeric > 2147483647
                    else true
                end
            else false
        end
    ) then
        raise exception 'Stock quantity must be a non-negative integer.';
    end if;

    -- 11. Validate optional variant attributes.
    if exists (
        select 1
        from jsonb_array_elements(p_variants) as item(value)
        where value ? 'attributes'
          and value -> 'attributes' <> 'null'::jsonb
          and jsonb_typeof(value -> 'attributes') is distinct from 'object'
    ) then
        raise exception 'Variant attributes must be a JSON object.';
    end if;

    -- 12. Reject duplicate SKUs within submitted variants.
    if (
        select count(*)
        from jsonb_array_elements(p_variants)
    ) <> (
        select count(distinct value ->> 'sku')
        from jsonb_array_elements(p_variants) as item(value)
    ) then
        raise exception 'Duplicate SKUs are not allowed.';
    end if;

    -- 13. Reject SKUs already used by another variant.
    if exists (
        select 1
        from public.product_variants pv
        join jsonb_array_elements(p_variants) as item(value)
            on pv.sku = item.value ->> 'sku'
    ) then
        raise exception 'One or more SKUs already exist.';
    end if;

    -- 14. Create the main product record.
    insert into public.products (
        department_id,
        brand_id,
        name,
        slug,
        description,
        image_url
    )
    values (
        p_department_id,
        p_brand_id,
        trim(p_name),
        trim(p_slug),
        p_description,
        p_image_url
    )
    returning id into v_product_id;

    -- 15. Save product audiences.
    insert into public.product_audiences (
        product_id,
        audience
    )
    select
        v_product_id,
        audience
    from unnest(p_audiences) as item(audience);

    -- 16. Save product activities.
    insert into public.product_activities (
        product_id,
        activity_id
    )
    select
        v_product_id,
        activity_id
    from unnest(p_activity_ids) as item(activity_id);

    -- 17. Save product variants, including attributes.
    insert into public.product_variants (
        product_id,
        sku,
        size,
        color,
        material,
        price,
        stock_quantity,
        attributes
    )
    select
        v_product_id,
        trim(item.value ->> 'sku'),
        nullif(trim(item.value ->> 'size'), ''),
        nullif(trim(item.value ->> 'color'), ''),
        nullif(trim(item.value ->> 'material'), ''),
        (item.value ->> 'price')::numeric,
        coalesce((item.value ->> 'stock_quantity')::integer, 0),
        coalesce(
            nullif(item.value -> 'attributes', 'null'::jsonb),
            '{}'::jsonb
        )
    from jsonb_array_elements(p_variants) as item(value);

    -- 18. Return the newly created product ID.
    return v_product_id;

end;
$$;

-- Restrict product creation RPC access.
revoke all on function public.create_product(
    bigint,
    bigint,
    text,
    text,
    text,
    text,
    text[],
    bigint[],
    jsonb
) from public;

revoke all on function public.create_product(
    bigint, bigint, text, text, text, text, text[], bigint[], jsonb
) from public, anon, authenticated;

grant execute on function public.create_product(
    bigint, bigint, text, text, text, text, text[], bigint[], jsonb
) to service_role;
