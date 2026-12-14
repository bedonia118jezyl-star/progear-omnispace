-- Customer accounts: create the ProGear customer row for new Supabase Auth users
-- and keep its email aligned when the Auth email changes. This does not link
-- pre-existing customer records by email, so an account cannot inherit another
-- customer's order history based only on a matching email address.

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

REVOKE ALL ON FUNCTION public.sync_customer_auth_profile() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_customer_profile_sync ON auth.users;
CREATE TRIGGER on_auth_user_customer_profile_sync
AFTER INSERT OR UPDATE OF email ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.sync_customer_auth_profile();

COMMIT;
