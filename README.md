# StockLogger — production build

Vite + TypeScript + Three.js + Supabase. This release adds administrator-only product name and selling-price editing. Cashiers see read-only prices in both the POS catalog and current order. Admins can click a price in POS or use Inventory → Products → All Products → Edit product. SKU, quantity, rack and historical transactions are not edited by the form.

## Required one-time Supabase change

1. Back up the database, and preferably try this in a staging Supabase project first.
2. Open Supabase SQL Editor. Copy and run the entire `supabase/migrations/20261203000000_admin_product_details.sql` script. It creates a restricted RPC and a trigger preventing non-admin changes to name, SKU and selling price, including direct API updates. It does not seed or overwrite products. A cashier can still insert a new stock item at an unset/zero price and record quantity movements. A SQL Editor or trusted service-role job may maintain data.
3. Check the result with `select proname from pg_proc join pg_namespace on pg_namespace.oid=pg_proc.pronamespace where nspname='public' and proname in ('admin_update_product_details','guard_product_details_admin');`.
4. Verify normal stock-in/stock-out, both account roles, and POS checkout in staging. Existing RLS and stock/checkout RPCs are not replaced; verify that users cannot elevate their own profile role. The previous checkout RPC calculates prices from stored `products.selling_price`; verify the deployed version still does so. The frontend refreshes prices before checkout, but a concurrent admin price change between that refresh and checkout is still possible.

## Run locally or deploy

Create `.env.local` in the project root (not committed):

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLIC_PUBLISHABLE_KEY
```

Use your project's existing values; never put a service role or secret key here. Sign in with real existing accounts, not demo credentials.

```sh
npm install
npm run dev
```

Push the changed files to GitHub after testing, with Vercel using its existing Supabase environment variables. No additional Edge Function is required. Apply the SQL migration before deploying the frontend. Do not reset the database. If your team has newer changes, merge the relevant files rather than replacing them wholesale.

## Test checklist

- Admin edits POS selling price, adds item, confirms cart totals update, refreshes and confirms persistence.
- Admin corrects a product name in All Products; POS and inventory show the new name.
- Cashier sees both updated values after opening/refocusing/refreshing the page; no price edit controls or Edit product button. Direct RPC calls from cashiers are rejected.
- Stock in/out and normal checkout still work; old sales retain their original recorded unit prices and product names.
- Zero-price products cannot be checked out until an admin sets a positive price.
- No stock quantity, cost price, SKU, category, supplier or rack location editing is included.

Run existing and new automated tests: `node --test tests/*.test.cjs`.
