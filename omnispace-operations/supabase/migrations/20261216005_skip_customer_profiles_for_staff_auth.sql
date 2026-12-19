-- Keep the customer Auth trigger for customer registrations, but do not create
-- a customer record for staff invitations. Existing linked customer profiles
-- are retained and continue to receive Auth email updates.
BEGIN;

CREATE OR REPLACE FUNCTION public.sync_customer_auth_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_full_name text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF COALESCE(NEW.raw_user_meta_data ->> 'account_type', '') = 'staff' THEN
            RETURN NEW;
        END IF;

        v_full_name := NULLIF(
            BTRIM(COALESCE(
                NEW.raw_user_meta_data ->> 'full_name',
                NEW.raw_user_meta_data ->> 'name',
                ''
            )),
            ''
        );

        IF v_full_name IS NULL THEN
            v_full_name := COALESCE(NULLIF(SPLIT_PART(NEW.email, '@', 1), ''), 'Customer');
        END IF;

        INSERT INTO public.customers (auth_user_id, full_name, email)
        VALUES (NEW.id, v_full_name, NEW.email)
        ON CONFLICT (auth_user_id) DO UPDATE
        SET email = EXCLUDED.email;
    ELSIF TG_OP = 'UPDATE'
       AND NEW.email IS DISTINCT FROM OLD.email THEN
        UPDATE public.customers
        SET email = NEW.email
        WHERE auth_user_id = NEW.id;
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_customer_auth_profile()
FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
