-- StockLogger: restrict product detail/price editing to active administrators.
-- Run once in the target Supabase SQL Editor (or apply as a tracked migration).
-- No existing product rows are changed by installing this migration.
BEGIN;

-- The database guard also protects against direct REST/API calls, not just the UI.
-- A cashier may still record stock movements: stock_quantity and updated_at are
-- not protected by this trigger. New products may start with an unset/zero price.
CREATE OR REPLACE FUNCTION public.guard_product_details_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_protected boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_protected := coalesce(NEW.selling_price, 0) <> 0;
  ELSE
    v_protected := NEW.name IS DISTINCT FROM OLD.name
      OR NEW.selling_price IS DISTINCT FROM OLD.selling_price
      OR NEW.sku IS DISTINCT FROM OLD.sku;
  END IF;
  IF NOT v_protected THEN RETURN NEW; END IF;

  -- Trusted maintenance sessions (SQL Editor/server service role) may seed or
  -- repair data. Anonymous requests and authenticated users without a UID may not.
  IF v_uid IS NULL AND (auth.role() IS NULL OR auth.role() = 'service_role') THEN
    RETURN NEW;
  END IF;
  IF v_uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_uid AND p.role = 'admin' AND p.active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Only active administrators can change product details or selling prices.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_product_details_admin() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS stocklogger_guard_product_details_admin ON public.products;
CREATE TRIGGER stocklogger_guard_product_details_admin
BEFORE INSERT OR UPDATE ON public.products
FOR EACH ROW EXECUTE FUNCTION public.guard_product_details_admin();

-- Dedicated, narrow RPC. It deliberately does not accept stock quantities, SKU
-- changes, cost price or supplier/category changes. NULL name = price-only edit.
CREATE OR REPLACE FUNCTION public.admin_update_product_details(
  p_sku text, p_name text, p_price numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_product public.products%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_uid AND p.role = 'admin' AND p.active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Only active administrators can edit products.' USING ERRCODE = '42501';
  END IF;
  IF p_sku IS NULL OR btrim(p_sku) = ''
     OR (p_name IS NOT NULL AND (btrim(p_name) = '' OR char_length(btrim(p_name)) > 160))
     OR p_price IS NULL OR p_price::text IN ('NaN', 'Infinity', '-Infinity')
     OR p_price < 0 OR p_price > 99999999.99 OR p_price <> round(p_price, 2) THEN
    RAISE EXCEPTION 'Invalid product name or unit price.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.products
  SET name = coalesce(btrim(p_name), name), selling_price = p_price, updated_at = now()
  WHERE sku = p_sku
  RETURNING * INTO v_product;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found. Refresh your catalog.' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('sku', v_product.sku, 'name', v_product.name,
    'selling_price', v_product.selling_price, 'stock_quantity', v_product.stock_quantity);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_update_product_details(text, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_product_details(text, text, numeric) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
