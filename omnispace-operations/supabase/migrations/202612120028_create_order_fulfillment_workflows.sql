
CREATE OR REPLACE FUNCTION public.update_order_fulfillment(
    p_fulfillment_id bigint,
    p_action text,
    p_performed_by bigint,
    p_tracking_number text DEFAULT NULL,
    p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_fulfillment public.order_fulfillments%ROWTYPE;
    v_method text;
    v_previous_status text;
    v_new_status text;
    v_event_type text;
BEGIN
    -- Lock the fulfillment record to prevent simultaneous updates.
    SELECT *
    INTO v_fulfillment
    FROM public.order_fulfillments
    WHERE id = p_fulfillment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Fulfillment record not found.';
    END IF;

    SELECT fulfillment_method
    INTO v_method
    FROM public.sales
    WHERE id = v_fulfillment.sale_id;

    v_previous_status := v_fulfillment.status;

    -- Determine the next status based on the requested action.
    IF p_action = 'accept' THEN

        IF v_previous_status <> 'Pending Store Acceptance' THEN
            RAISE EXCEPTION 'Only pending store orders can be accepted.';
        END IF;

        v_new_status := 'Ready to Pick & Pack';
        v_event_type := 'Store Accepted';

        UPDATE public.order_fulfillments
        SET
            status = v_new_status,
            accepted_at = now(),
            accepted_by = p_performed_by
        WHERE id = p_fulfillment_id;

    ELSIF p_action = 'prepare' THEN

        IF v_previous_status <> 'Ready to Pick & Pack' THEN
            RAISE EXCEPTION 'Order is not ready for preparation.';
        END IF;

        IF v_method = 'Click & Collect' THEN
            v_new_status := 'Ready for Pickup';
            v_event_type := 'Ready for Pickup';
        ELSIF v_method = 'Delivery' THEN
            v_new_status := 'Shipped';
            v_event_type := 'Shipped';
        ELSE
            RAISE EXCEPTION 'Unsupported fulfillment method.';
        END IF;

        UPDATE public.order_fulfillments
        SET
            status = v_new_status,
            ready_at = now(),
            prepared_by = p_performed_by,
            shipped_at = CASE
                WHEN v_method = 'Delivery' THEN now()
                ELSE shipped_at
            END,
            tracking_number = CASE
                WHEN v_method = 'Delivery'
                    THEN COALESCE(p_tracking_number, tracking_number)
                ELSE tracking_number
            END
        WHERE id = p_fulfillment_id;

    ELSIF p_action = 'complete' THEN

        IF v_previous_status NOT IN (
            'Ready for Pickup',
            'Shipped'
        ) THEN
            RAISE EXCEPTION 'Order is not ready to be completed.';
        END IF;

        v_new_status := 'Completed';
        v_event_type := 'Completed';

        UPDATE public.order_fulfillments
        SET
            status = v_new_status,
            completed_at = now(),
            completed_by = p_performed_by
        WHERE id = p_fulfillment_id;

    ELSE
        RAISE EXCEPTION 'Invalid fulfillment action.';
    END IF;

    -- Save the optional notes.
    IF p_notes IS NOT NULL THEN
        UPDATE public.order_fulfillments
        SET notes = p_notes
        WHERE id = p_fulfillment_id;
    END IF;

    -- Retrieve the updated record.
    SELECT *
    INTO v_fulfillment
    FROM public.order_fulfillments
    WHERE id = p_fulfillment_id;

    -- Append an immutable fulfillment history entry.
    INSERT INTO public.order_fulfillment_history (
        fulfillment_id,
        previous_location_id,
        new_location_id,
        previous_status,
        new_status,
        event_type,
        performed_by,
        notes
    )
    VALUES (
        p_fulfillment_id,
        v_fulfillment.location_id,
        v_fulfillment.location_id,
        v_previous_status,
        v_new_status,
        v_event_type,
        p_performed_by,
        p_notes
    );

    RETURN to_jsonb(v_fulfillment);
END;
$$;

REVOKE ALL ON FUNCTION public.update_order_fulfillment(
    bigint, text, bigint, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.update_order_fulfillment(
    bigint, text, bigint, text, text
) TO service_role;
