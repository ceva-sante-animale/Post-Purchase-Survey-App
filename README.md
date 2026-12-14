# FELIWAY post-purchase survey (Shopify Thank you page → Bloomreach)

Repeats the US "What motivated you to buy FELIWAY" quiz in every market, with stable
answer codes so results compare across markets, plus EU additions (fireworks/noise,
travel, vet visits, moving home, multi-cat tension; vet staff, shelter, pet shop staff,
Amazon, AI assistant).

## Parts
- `extensions/feliway-survey/` – Checkout UI extension on the Thank you page
  (`purchase.thank-you.block.render`), Preact + Polaris web components, translations
  in `locales/` (en, fr, de, es, it).
- `relay/` – small Cloudflare Worker that verifies the Shopify session token and sends
  a `feliway_form` event to Bloomreach. Bloomreach secrets never reach the browser.

## Setup (per store / market)
1. In the Shopify app you already use (or a new custom app), add the extension:
   `shopify app generate extension` → replace files with these → `shopify app dev` to preview
   (append `?placement-reference=ORDER_STATUS3` to the Thank you page URL).
2. Request **network access** for the app (Partner/Dev Dashboard → API access) and, if you
   send email, **protected customer data** access (email field).
3. Deploy the relay: `cd relay && npm i && npx wrangler secret put ...` (see wrangler.toml)
   `npx wrangler deploy`. Any serverless host works (Azure Functions, AWS Lambda…).
4. `shopify app deploy`, then in each store: Settings → Checkout → Customize → Thank you page
   → add "FELIWAY post-purchase survey", set **Relay URL** and **Market** (UK, FR, DE, ES, IT).
5. Test an order in each store; check the event in Bloomreach (event `feliway_form`).

## Before go-live – check
- **Customer ID**: match the ID your Shopify–Bloomreach integration uses (email vs Shopify ID).
- **US compatibility**: compare property names with the existing US `feliway_form` events
  (Claude Code + Bloomreach MCP can list them) and align, or map in reporting.
- **Privacy**: survey is optional; add a line to the privacy notice; confirm the legal basis
  with your DPO (EU/UK GDPR). No free text is collected.
- **API versions**: written for checkout UI extensions API 2025-10 (Preact, `s-` components).
  If the CLI scaffolds a newer version, check component names/events against shopify.dev.

## Next
- Bloomreach scenario: follow-up email 4–6 weeks after first order (expectation vs experience).
- Reports per market: motivation, first source, pets; cross-tab by product and repeat purchase.
