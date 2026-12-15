// FELIWAY survey relay (Cloudflare Worker). Keeps Bloomreach secrets server-side.
// Verifies the Shopify checkout session token, validates answers, sends a
// `feliway_form` event to Bloomreach Engagement.
//
// Secrets / vars (wrangler secret put ...):
//   SHOPIFY_API_KEY      – app client ID (token audience)
//   SHOPIFY_API_SECRET   – app client secret (token signature)
//   ALLOWED_SHOPS        – comma list, e.g. "feliway-uk.myshopify.com,feliway-fr.myshopify.com"
//   BR_BASE_URL          – e.g. https://api.exponea.com (or your region's API URL)
//   BR_PROJECT_TOKEN     – Bloomreach project token
//   BR_API_KEY_ID / BR_API_SECRET – private API key with "track events" permission
import {jwtVerify} from 'jose';

const CODES = {
  motivation: ['spraying_marking','aggression_between_pets','multicat_tension','hiding_anxious','fireworks_noise','moving_home','travel','vet_visit','new_pet','scratching','other'],
  first_heard: ['vet','vet_staff','shelter','family_friend','pet_shop_staff','internet_search','amazon','ai_assistant','facebook_instagram','tiktok','youtube','tv','other'],
  pets: ['one_cat','one_cat_dog','multi_cat','multi_cat_dog'],
};
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
};
const reply = (status, data) => new Response(data ? JSON.stringify(data) : null, {status, headers: {...CORS, 'Content-Type': 'application/json'}});

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: CORS});
    if (request.method !== 'POST') return reply(405, {error: 'method'});

    // 1. Verify the checkout session token issued by Shopify to this app
    const token = (request.headers.get('Authorization') || '').replace('Bearer ', '');
    let shop;
    try {
      const {payload} = await jwtVerify(token, new TextEncoder().encode(env.SHOPIFY_API_SECRET), {
        algorithms: ['HS256'], audience: env.SHOPIFY_API_KEY,
      });
      shop = String(payload.dest || '').replace(/^https?:\/\//, '');
      const allowed = env.ALLOWED_SHOPS.split(',').map((s) => s.trim());
      if (!allowed.includes(shop)) return reply(403, {error: 'shop'});
    } catch (e) {
      return reply(401, {error: 'token'});
    }

    // 2. Validate the payload
    const b = await request.json().catch(() => null);
    if (!b || !b.answers) return reply(400, {error: 'body'});
    for (const [q, codes] of Object.entries(CODES)) {
      if (!codes.includes(b.answers[q])) return reply(400, {error: `answer ${q}`});
    }

    // 3. Send the event to Bloomreach Engagement (Tracking API)
    // Match the customer ID your Shopify–Bloomreach integration already uses
    // (in the Ceva projects the email ID is "email_id"). Check before go-live.
    const customerIds = b.email ? {email_id: b.email.toLowerCase()} : {order_id: String(b.order_id)};
    const event = {
      customer_ids: customerIds,
      event_type: 'feliway_form',
      timestamp: Date.now() / 1000,
      properties: {
        form_name: 'What motivated you to buy FELIWAY',
        survey_version: b.survey_version,
        market: b.market,
        language: b.language,
        shop,
        order_id: b.order_id,
        order_number: b.order_number,
        is_first_order: b.is_first_order,
        products: b.products,
        motivation: b.answers.motivation,
        first_heard: b.answers.first_heard,
        pets: b.answers.pets,
      },
    };
    const url = `${env.BR_BASE_URL}/track/v2/projects/${env.BR_PROJECT_TOKEN}/customers/events`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Basic ' + btoa(`${env.BR_API_KEY_ID}:${env.BR_API_SECRET}`),
      },
      body: JSON.stringify(event),
    });
    if (!res.ok) return reply(502, {error: 'bloomreach', status: res.status});
    return reply(204);
  },
};
