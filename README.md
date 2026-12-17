# FELIWAY post-purchase survey (Shopify Thank you page → Bloomreach)

Three-question survey on the Thank you page ("What motivated you to buy FELIWAY"). Answers use
stable codes in every market so Bloomreach reports compare across US, UK, FR, DE, ES and IT.

## Parts

| Path | What |
| --- | --- |
| `shopify.app.toml` | Extension-only Shopify app: scopes `read_customers,read_orders,read_products,write_orders`, app-owned order metafield `$app.feliway_survey` |
| `extensions/feliway-post-purchase-survey/` | Checkout UI extension, target `purchase.thank-you.block.render`, API 2026-10 (Preact + Polaris web components), labels in `locales/` |
| `survey-api/` | Cloudflare Worker: checks the request, reads the order from Shopify, stores the answers on the order, sends the `feliway_form` event to Bloomreach |

## How a submission works

1. The block sends `{order_id, language, answers}` with a Shopify session token to `POST <survey API>/survey`.
2. The survey API verifies the token (HS256, app secret, audience = client ID, expiry) and that the shop is in `SHOP_MARKETS`.
3. It validates the answers against the fixed codes. No free text is accepted.
4. It reads the order with the Admin API (token from the client credentials grant, cached 24 h):
   email, order name, products, first order. **None of these come from the browser.**
   It refuses orders older than `MAX_ORDER_AGE_DAYS` (7) and, when the buyer is logged in, orders of another customer.
5. It stores the answers in the order metafield with `compareDigest: null`: a second answer for the same order is refused (409), even in parallel.
6. It sends `feliway_form` to Bloomreach (`customer_ids.email_id` = order email). If Bloomreach fails, the metafield is removed so the buyer can retry.
   Orders without an email keep the answers on the Shopify order only.

Secrets (Shopify client secret, Bloomreach keys) only live in the Worker. The answers are also visible in Shopify admin on each order.

## Setup

### 1. Shopify app (once)
1. The app "FELIWAY post-purchase survey" lives in the **Ceva Santé Animale SA** Dev Dashboard organization (`client_id` in `shopify.app.toml`). The stores must be in the same organization, or the client credentials grant fails with `shop_not_permitted`.
2. `npm install`.
3. Dev Dashboard → the app → API access: approve **network access** for the extension, and **protected customer data** (Level 2: email), needed to read the order email.
4. `npx shopify app deploy` (releases the extension, scopes and the metafield definition).
5. Install the app on the store (custom distribution / install link from the Dev Dashboard).

### 2. Survey API (per environment)
```sh
cd survey-api
npx wrangler login                       # Ceva Cloudflare account
npx wrangler secret put SHOPIFY_API_KEY --env staging
npx wrangler secret put SHOPIFY_API_SECRET --env staging
npx wrangler secret put BR_PROJECT_TOKEN --env staging     # ceva-test project for dev02
npx wrangler secret put BR_API_KEY_ID --env staging        # private key with "track events" only
npx wrangler secret put BR_API_SECRET --env staging
npm run deploy:staging
```
Production: same commands without `--env staging`, then `npm run deploy:production`.
`staging` only allows dev02 (`market: DEV`); production only allows the six Feliway stores.

### 3. Each store
Settings → Checkout → Customize → Thank you page → Add app block "FELIWAY post-purchase survey" →
**Survey API URL** = `https://<survey API host>/survey` → Save. The block renders nothing while the URL is empty or invalid.

## Test (dev02 first)
- [ ] Place a test order; the survey shows on the Thank you page in the store language.
- [ ] Submit: thank you banner; order in Shopify admin has the "FELIWAY survey answers" metafield.
- [ ] Bloomreach `ceva-test`: event `feliway_form` on the buyer's profile with market, products, answers.
- [ ] Reload the Thank you page: the survey no longer shows. A second submit from another browser gets 409 and shows the thank you banner.
- [ ] Worker logs (Cloudflare → Workers → Observability) show no errors.

## Before go-live
- **Bloomreach customer ID**: confirm `email_id` is the ID the Shopify–Bloomreach integration uses on each project.
- **US**: compare property names with the existing US `feliway_form` events and align, or map in reporting.
- **Privacy**: survey is optional; add a line to the privacy notice; confirm the legal basis with the DPO (EU/UK GDPR, US state laws).
- **Ownership**: the app in the Ceva Dev Dashboard org, the Worker in the Ceva Cloudflare account, this repo as the source.

## Development
```sh
npm install
npm test                  # survey API tests (token, validation, order checks, one answer per order, Bloomreach failure)
npx shopify app dev       # preview the block; add ?placement-reference=ORDER_STATUS3 to the Thank you page URL
npm run dev -w survey-api # local Worker, secrets from survey-api/.dev.vars
npm run check-store -w survey-api -- dev02-eu-ceva.myshopify.com   # Admin API token + order read for one store
```
