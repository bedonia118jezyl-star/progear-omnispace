-- Corrective follow-up: keep the existing update_product signature and grants,
-- while allowing the same nullable JSON object field as create_product.
BEGIN;
CREATE OR REPLACE FUNCTION public.update_product(p_product_id bigint, p_product_fields jsonb DEFAULT '{}'::jsonb, p_audiences text[] DEFAULT NULL::text[], p_activity_ids bigint[] DEFAULT NULL::bigint[], p_variants jsonb DEFAULT NULL::jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
    v_product record;
    v_variant jsonb;
    v_variant_id bigint;
    v_sku text;
    v_price numeric;
    v_stock integer;
begin
    -- 1. Validate product ID and fields
    if p_product_id is null or p_product_id <= 0 then
        raise exception 'Invalid product ID.';
    end if;

    if p_product_fields is null
       or jsonb_typeof(p_product_fields) is distinct from 'object' then
        raise exception 'Product fields must be a JSON object.';
    end if;

    if p_variants is not null
       and jsonb_typeof(p_variants) is distinct from 'array' then
        raise exception 'Variants must be a JSON array.';
    end if;

    -- 2. Lock the active product
    select *
    into v_product
    from public.products
    where id = p_product_id
      and is_active = true
    for update;

    if not found then
        raise exception 'Product not found or inactive.';
    end if;

    -- 3. Validate allowed product fields
    if exists (
        select 1
        from jsonb_object_keys(p_product_fields) as field(key)
        where field.key not in (
            'department_id',
            'brand_id',
            'name',
            'slug',
            'description',
            'image_url'
        )
    ) then
        raise exception 'Unknown product field.';
    end if;

    -- Validate name
    if p_product_fields ? 'name' then
        if jsonb_typeof(p_product_fields -> 'name') is distinct from 'string'
            or nullif(trim(p_product_fields ->> 'name'), '') is null then
             raise exception 'Invalid product name.';
        end if;
    end if;

    -- Validate slug
    if p_product_fields ? 'slug' then
        if jsonb_typeof(p_product_fields -> 'slug') is distinct from 'string'
            or nullif(trim(p_product_fields ->> 'slug'), '') is null then
             raise exception 'Invalid product slug.';
        end if;
    end if;

    -- Validate description
    if p_product_fields ? 'description'
        and jsonb_typeof(p_product_fields -> 'description')
            not in ('string', 'null') then
        raise exception 'Invalid product description.';
    end if;

    -- Validate image URL
    if p_product_fields ? 'image_url'
        and jsonb_typeof(p_product_fields -> 'image_url')
            not in ('string', 'null') then
        raise exception 'Invalid product image URL.';
    end if;

    -- Validate department
    if p_product_fields ? 'department_id' then
        if jsonb_typeof(p_product_fields -> 'department_id')
                is distinct from 'number'
            or (p_product_fields ->> 'department_id') !~ '^[1-9][0-9]*$' then
             raise exception 'Invalid department ID.';
        end if;

        if not exists (
            select 1
            from public.departments
            where id = (p_product_fields ->> 'department_id')::bigint
        ) then
            raise exception 'Invalid department.';
        end if;
    end if;

    -- Validate brand
    if p_product_fields ? 'brand_id' then
        if p_product_fields -> 'brand_id' = 'null'::jsonb then
            null;
        elsif jsonb_typeof(p_product_fields -> 'brand_id')
                    is distinct from 'number'
            or (p_product_fields ->> 'brand_id') !~ '^[1-9][0-9]*$' then
             raise exception 'Invalid brand ID.';
        elsif not exists (
            select 1
            from public.brands
            where id = (p_product_fields ->> 'brand_id')::bigint
        ) then
            raise exception 'Invalid brand.';
        end if;
    end if;

    -- 4. Update product fields
    update public.products
    set
        department_id = coalesce(
            (p_product_fields ->> 'department_id')::bigint,
            department_id
        ),
        brand_id = case
            when p_product_fields ? 'brand_id'
                then (p_product_fields ->> 'brand_id')::bigint
            else brand_id
        end,
        name = coalesce(p_product_fields ->> 'name', name),
        slug = coalesce(p_product_fields ->> 'slug', slug),
        description = case
            when p_product_fields ? 'description'
                then p_product_fields ->> 'description'
            else description
        end,
        image_url = case
            when p_product_fields ? 'image_url'
                then p_product_fields ->> 'image_url'
            else image_url
        end,
        updated_at = now()
    where id = p_product_id;

    -- 5. Replace audiences only when supplied
    if p_audiences is not null then
        if cardinality(p_audiences) = 0
           or exists (
                select 1
                from unnest(p_audiences) as a(value)
                where value is null
                   or value not in ('Men', 'Women', 'Kids', 'Unisex')
           )
           or cardinality(p_audiences) <> (
                select count(distinct value)
                from unnest(p_audiences) as a(value)
           ) then
            raise exception 'Invalid or duplicate audiences.';
        end if;

        delete from public.product_audiences
        where product_id = p_product_id;

        insert into public.product_audiences (product_id, audience)
        select p_product_id, value
        from unnest(p_audiences) as a(value);
    end if;

    -- 6. Replace activity associations only when supplied
    if p_activity_ids is not null then
        if cardinality(p_activity_ids) = 0
           or exists (
                select 1
                from unnest(p_activity_ids) as a(value)
                where value is null
           )
           or cardinality(p_activity_ids) <> (
                select count(distinct value)
                from unnest(p_activity_ids) as a(value)
           ) then
            raise exception 'Invalid or duplicate activity IDs.';
        end if;

        if exists (
            select 1
            from unnest(p_activity_ids) as a(value)
            left join public.activities act on act.id = value
            where act.id is null
        ) then
            raise exception 'Invalid activity.';
        end if;

        delete from public.product_activities
        where product_id = p_product_id;

        insert into public.product_activities (product_id, activity_id)
        select p_product_id, value
        from unnest(p_activity_ids) as a(value);
    end if;

    -- 7. Validate and process variants
    if p_variants is not null then

        -- Reject duplicate existing variant IDs
        if exists (
            select 1
            from (
                select value ->> 'id' as variant_id
                from jsonb_array_elements(p_variants) as item(value)
                where jsonb_typeof(value) = 'object'
                  and value ? 'id'
            ) submitted_variants
            group by variant_id
            having count(*) > 1
    ) then
        raise exception 'Duplicate variant IDs.';
    end if;

        for v_variant in
            select value
            from jsonb_array_elements(p_variants)
        loop
            if jsonb_typeof(v_variant) is distinct from 'object' then
                raise exception 'Each variant must be an object.';
            end if;

            if exists (
                select 1
                from jsonb_object_keys(v_variant) as field(key)
                where field.key not in (
                    'id',
                    'sku',
                    'size',
                    'color',
                    'material',
                    'price',
                    'stock_quantity',
                    'is_active',
                    'attributes'
                )
            ) then
                raise exception 'Unknown variant field.';
            end if;

            v_variant_id := null;

            if v_variant ? 'id' then
                if jsonb_typeof(v_variant -> 'id') is distinct from 'number'
                   or (v_variant ->> 'id') !~ '^[1-9][0-9]*$' then
                    raise exception 'Invalid variant ID.';
                end if;

                v_variant_id := (v_variant ->> 'id')::bigint;

                if not exists (
                    select 1
                    from public.product_variants
                    where id = v_variant_id
                      and product_id = p_product_id
                ) then
                    raise exception 'Variant does not belong to this product.';
                end if;
            end if;


    -- Validate and resolve SKU
    if v_variant_id is not null then
        if v_variant ? 'sku' then
            if jsonb_typeof(v_variant -> 'sku') is distinct from 'string'
               or nullif(trim(v_variant ->> 'sku'), '') is null
               or length(v_variant ->> 'sku') > 100 then
               raise exception 'Invalid variant SKU.';
            end if;

             v_sku := trim(v_variant ->> 'sku');
        else
             select sku
            into v_sku
            from public.product_variants
            where id = v_variant_id
              and product_id = p_product_id;
        end if;
    else
        if jsonb_typeof(v_variant -> 'sku') is distinct from 'string'
           or nullif(trim(v_variant ->> 'sku'), '') is null
           or length(v_variant ->> 'sku') > 100 then
           raise exception 'New variants require a valid SKU.';
        end if;

         v_sku := trim(v_variant ->> 'sku');
    end if;

    -- Validate and resolve price
    if v_variant_id is not null then
        if v_variant ? 'price' then
            if jsonb_typeof(v_variant -> 'price') is distinct from 'number'
               or (v_variant ->> 'price') !~ '^[0-9]+(\.[0-9]{1,2})?$' then
               raise exception 'Invalid variant price.';
            end if;

            v_price := (v_variant ->> 'price')::numeric;
        else
            select price
            into v_price
            from public.product_variants
            where id = v_variant_id
              and product_id = p_product_id;
        end if;
    else
        if jsonb_typeof(v_variant -> 'price') is distinct from 'number'
           or (v_variant ->> 'price') !~ '^[0-9]+(\.[0-9]{1,2})?$' then
            raise exception 'New variants require a valid price.';
        end if;

        v_price := (v_variant ->> 'price')::numeric;
    end if;

    if v_price < 0 or v_price > 9999999999.99 then
        raise exception 'Invalid variant price.';
    end if;

    -- Resolve stock quantity
    if v_variant ? 'stock_quantity' then
        if jsonb_typeof(v_variant -> 'stock_quantity')
            is distinct from 'number'
           or (v_variant ->> 'stock_quantity') !~ '^[0-9]+$'
           or (v_variant ->> 'stock_quantity')::numeric > 2147483647 then
            raise exception 'Invalid stock quantity.';
        end if;

        v_stock := (v_variant ->> 'stock_quantity')::integer;
    elsif v_variant_id is not null then
        select stock_quantity
        into v_stock
        from public.product_variants
        where id = v_variant_id
          and product_id = p_product_id;
    else
        v_stock := 0;
    end if;

    -- Validate active status
    if v_variant ? 'is_active'
        and jsonb_typeof(v_variant -> 'is_active')
            is distinct from 'boolean' then
        raise exception 'Invalid variant status.';
    end if;

    -- Validate optional text fields
    if (v_variant ? 'size')
        and jsonb_typeof(v_variant -> 'size') not in ('string', 'null') then
         raise exception 'Invalid variant size.';
    end if;

    if (v_variant ? 'color')
        and jsonb_typeof(v_variant -> 'color') not in ('string', 'null') then
         raise exception 'Invalid variant color.';
    end if;

    if (v_variant ? 'material')
        and jsonb_typeof(v_variant -> 'material') not in ('string', 'null') then
         raise exception 'Invalid variant material.';
    end if;

    -- Validate optional descriptive attributes.
    if v_variant ? 'attributes'
       and v_variant -> 'attributes' <> 'null'::jsonb
       and pg_catalog.jsonb_typeof(v_variant -> 'attributes') is distinct from 'object' then
        raise exception 'Variant attributes must be a JSON object.';
    end if;

    -- Check SKU uniqueness
    if exists (
        select 1
        from public.product_variants pv
        where pv.sku = v_sku
          and pv.id is distinct from v_variant_id
    ) then
        raise exception 'SKU already exists.';
    end if;

    -- Update existing variant or insert new variant
    if v_variant_id is not null then
        update public.product_variants
        set
            sku = v_sku,
            size = case
                when v_variant ? 'size' then v_variant ->> 'size'
                else size
            end,
            color = case
                when v_variant ? 'color' then v_variant ->> 'color'
                else color
            end,
            material = case
                when v_variant ? 'material' then v_variant ->> 'material'
                else material
            end,
            attributes = case
                when v_variant ? 'attributes' then nullif(v_variant -> 'attributes', 'null'::jsonb)
                else attributes
            end,
            price = v_price,
            stock_quantity = v_stock,
            is_active = case
                when v_variant ? 'is_active'
                    then (v_variant ->> 'is_active')::boolean
                else is_active
            end
        where id = v_variant_id
          and product_id = p_product_id;
    else
        insert into public.product_variants (
            product_id,
            sku,
            size,
            color,
            material,
            price,
            stock_quantity,
            is_active,
            attributes
        )
        values (
            p_product_id,
            v_sku,
            v_variant ->> 'size',
            v_variant ->> 'color',
            v_variant ->> 'material',
            v_price,
            v_stock,
            coalesce((v_variant ->> 'is_active')::boolean, true),
            nullif(v_variant -> 'attributes', 'null'::jsonb)
        );
    end if;

        end loop;
    end if;

    return p_product_id;
end;
$function$;

COMMIT;


