// FELIWAY survey relay (Cloudflare Worker). Keeps the Bloomreach secrets server-side.
// 1. Verifies the Shopify checkout session token and the shop.
// 2. Validates the answers (fixed codes only).
// 3. Reads the order from the Admin API: email, products and first order come from Shopify,
//    never from the browser. Old orders and orders of another logged-in customer are refused.
// 4. Stores the answers on the order (one survey per order), then sends the `feliway_form`
//    event to Bloomreach Engagement.
//
// Vars (wrangler.toml): SHOP_MARKETS, BR_BASE_URL, MAX_ORDER_AGE_DAYS
// Secrets (wrangler secret put): SHOPIFY_API_KEY, SHOPIFY_API_SECRET, BR_PROJECT_TOKEN, BR_API_KEY_ID, BR_API_SECRET
import {trackEvent} from './bloomreach.js';
import {claimSurvey, fetchOrder, getAdminToken, releaseSurvey, verifySessionToken} from './shopify.js';
import {FORM_NAME, SURVEY_VERSION} from './survey.js';
import {HttpError, MAX_BODY_BYTES, parseSurvey} from './validate.js';

// Checkout UI extensions run in a sandboxed worker with no fixed origin, so CORS has to allow any
// origin. The session token is what authenticates the request.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};

const reply = (status, data) =>
  new Response(data ? JSON.stringify(data) : null, {
    status,
    headers: {...CORS, ...(data ? {'Content-Type': 'application/json'} : {}), 'Cache-Control': 'no-store'},
  });

function shopMarkets(env) {
  try {
    return JSON.parse(env.SHOP_MARKETS || '{}');
  } catch {
    return {};
  }
}

export async function handleSurvey(request, env) {
  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > MAX_BODY_BYTES) throw new HttpError(413, 'body_size');

  const {shop, customerGid} = await verifySessionToken(request.headers.get('Authorization'), env);
  const market = shopMarkets(env)[shop];
  if (!market) throw new HttpError(403, 'shop');

  const {orderGid, answers, language} = parseSurvey(await request.text());

  const token = await getAdminToken(shop, env);
  const order = await fetchOrder(shop, token, orderGid);
  if (!order) throw new HttpError(404, 'order');
  if (order.survey) throw new HttpError(409, 'already_submitted');

  const maxAgeMs = Number(env.MAX_ORDER_AGE_DAYS || 7) * 86400000;
  if (Date.now() - Date.parse(order.createdAt) > maxAgeMs) throw new HttpError(410, 'order_too_old');
  if (customerGid && order.customer?.id && customerGid !== order.customer.id) throw new HttpError(403, 'customer');

  const submittedAt = new Date();
  await claimSurvey(shop, token, orderGid, {survey_version: SURVEY_VERSION, market, language, answers, submitted_at: submittedAt.toISOString()});

  // Bloomreach customer ID used by the Ceva Shopify integration: email_id.
  // Orders without an email (phone-only checkout) keep the answers on the Shopify order only.
  if (!order.email) return;

  try {
    await trackEvent(env, {
      customer_ids: {email_id: order.email.trim().toLowerCase()},
      event_type: 'feliway_form',
      timestamp: submittedAt.getTime() / 1000,
      properties: {
        form_name: FORM_NAME,
        survey_version: SURVEY_VERSION,
        market,
        language,
        shop,
        order_id: order.id,
        order_number: order.name,
        is_first_order: order.customer ? Number(order.customer.numberOfOrders) <= 1 : null,
        products: order.lineItems.nodes.map((line) => ({
          title: line.title,
          sku: line.sku,
          product_id: line.product?.id ?? null,
          quantity: line.quantity,
        })),
        ...answers,
      },
    });
  } catch (error) {
    await releaseSurvey(shop, token, orderGid);
    throw error;
  }
}

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    if (pathname !== '/survey') return reply(404, {error: 'not_found'});
    if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: CORS});
    if (request.method !== 'POST') return reply(405, {error: 'method'});

    try {
      await handleSurvey(request, env);
      return reply(204);
    } catch (error) {
      if (error instanceof HttpError) return reply(error.status, {error: error.code});
      console.error('unexpected', error?.message);
      return reply(500, {error: 'internal'});
    }
  },
};
