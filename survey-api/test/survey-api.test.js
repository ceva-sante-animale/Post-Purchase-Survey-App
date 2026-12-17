import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {afterEach, beforeEach, describe, it} from 'node:test';
import {SignJWT} from 'jose';
import worker from '../src/index.js';
import {clearTokenCache} from '../src/shopify.js';
import {normalizeLanguage} from '../src/validate.js';
import {QUESTIONS} from '../src/survey.js';

const SHOP = 'dev02-eu-ceva.myshopify.com';
const ENV = {
  SHOPIFY_API_KEY: 'client-id',
  SHOPIFY_API_SECRET: 'client-secret',
  SHOP_MARKETS: JSON.stringify({[SHOP]: 'DEV'}),
  BR_BASE_URL: 'https://api.example.test',
  BR_PROJECT_TOKEN: 'project',
  BR_API_KEY_ID: 'key',
  BR_API_SECRET: 'secret',
  MAX_ORDER_AGE_DAYS: '7',
};
const ANSWERS = {motivation: 'travel', first_heard: 'vet', pets: 'one_cat'};
const ORDER_GID = 'gid://shopify/Order/123';

async function sessionToken({secret = ENV.SHOPIFY_API_SECRET, aud = ENV.SHOPIFY_API_KEY, dest = `https://${SHOP}`, sub, exp = '5m'} = {}) {
  const jwt = new SignJWT({dest, ...(sub ? {sub} : {})}).setProtectedHeader({alg: 'HS256'}).setAudience(aud).setIssuedAt().setExpirationTime(exp);
  return jwt.sign(new TextEncoder().encode(secret));
}

async function post(body, {token, method = 'POST', path = '/survey'} = {}) {
  const auth = token === undefined ? await sessionToken() : token;
  const request = new Request(`https://survey-api.test${path}`, {
    method,
    headers: {'Content-Type': 'application/json', ...(auth ? {Authorization: `Bearer ${auth}`} : {})},
    body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
  return worker.fetch(request, ENV);
}

const validBody = (extra = {}) => ({order_id: 'gid://shopify/OrderIdentity/123', language: 'en-GB', answers: ANSWERS, ...extra});

// Fake Shopify + Bloomreach. Records every call so tests can check what was sent.
let calls;
let order;
let metafieldExists;
let bloomreachStatus;

async function fakeFetch(url, init = {}) {
  const href = String(url);
  const body = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body ? JSON.parse(init.body) : null;
  calls.push({href, body, headers: init.headers});
  const json = (data, status = 200) => new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json'}});

  if (href.endsWith('/admin/oauth/access_token')) return json({access_token: 'admin-token', scope: 'read_customers,read_orders,read_products,write_orders', expires_in: 86399});
  if (href.includes('/admin/api/')) {
    if (body.query.includes('SurveyOrder')) return json({data: {order: order && {...order, survey: metafieldExists ? {id: 'gid://shopify/Metafield/1'} : null}}});
    if (body.query.includes('ClaimSurvey')) {
      if (metafieldExists) return json({data: {metafieldsSet: {metafields: [], userErrors: [{field: ['metafields', '0'], message: 'stale', code: 'STALE_OBJECT'}]}}});
      metafieldExists = true;
      return json({data: {metafieldsSet: {metafields: [{id: 'gid://shopify/Metafield/1'}], userErrors: []}}});
    }
    if (body.query.includes('ReleaseSurvey')) {
      metafieldExists = false;
      return json({data: {metafieldsDelete: {userErrors: []}}});
    }
  }
  if (href.startsWith(ENV.BR_BASE_URL)) return new Response(null, {status: bloomreachStatus});
  throw new Error(`unexpected fetch ${href}`);
}

const realFetch = globalThis.fetch;
const realConsoleError = console.error;

beforeEach(() => {
  calls = [];
  metafieldExists = false;
  bloomreachStatus = 200;
  order = {
    id: ORDER_GID,
    name: '#1001',
    email: 'Buyer@Example.com',
    createdAt: new Date().toISOString(),
    customer: {id: 'gid://shopify/Customer/9', numberOfOrders: '1'},
    lineItems: {nodes: [{title: 'FELIWAY Optimum', sku: 'FW-1', quantity: 2, product: {id: 'gid://shopify/Product/5'}}]},
  };
  clearTokenCache();
  globalThis.fetch = fakeFetch;
  if (!process.env.DEBUG) console.error = () => {};
});

afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realConsoleError;
});

const bloomreachCalls = () => calls.filter((c) => c.href.startsWith(ENV.BR_BASE_URL));

describe('survey API', () => {
  it('sends the event with order data read from Shopify', async () => {
    const res = await post(validBody());
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
    const [event] = bloomreachCalls().map((c) => c.body);
    assert.deepEqual(event.customer_ids, {email_id: 'buyer@example.com'});
    assert.equal(event.event_type, 'feliway_form');
    assert.equal(event.properties.market, 'DEV');
    assert.equal(event.properties.language, 'en-GB');
    assert.equal(event.properties.order_id, ORDER_GID);
    assert.equal(event.properties.order_number, '#1001');
    assert.equal(event.properties.is_first_order, true);
    assert.deepEqual(event.properties.products, [{title: 'FELIWAY Optimum', sku: 'FW-1', quantity: 2, product_id: 'gid://shopify/Product/5'}]);
    assert.equal(event.properties.motivation, 'travel');
    const lookup = calls.find((c) => c.body?.query?.includes('SurveyOrder'));
    assert.equal(lookup.body.variables.id, ORDER_GID);
    assert.equal(lookup.headers['X-Shopify-Access-Token'], 'admin-token');
  });

  it('ignores email, products and market sent by the browser', async () => {
    const res = await post(validBody({email: 'victim@example.com', products: [{sku: 'X'}], market: 'US', is_first_order: false}));
    assert.equal(res.status, 204);
    const {customer_ids, properties} = bloomreachCalls()[0].body;
    assert.equal(customer_ids.email_id, 'buyer@example.com');
    assert.equal(properties.market, 'DEV');
    assert.equal(properties.is_first_order, true);
    assert.equal(properties.products[0].sku, 'FW-1');
  });

  it('accepts only one survey per order', async () => {
    assert.equal((await post(validBody())).status, 204);
    const second = await post(validBody());
    assert.equal(second.status, 409);
    assert.equal(bloomreachCalls().length, 1);
  });

  it('refuses a parallel second answer through the metafield compare-and-set', async () => {
    const original = fakeFetch;
    globalThis.fetch = (url, init) => {
      // The order lookup says "no answer yet" but another request claimed it in the meantime.
      if (String(url).includes('/admin/api/') && JSON.parse(init.body).query.includes('ClaimSurvey')) metafieldExists = true;
      return original(url, init);
    };
    const res = await post(validBody());
    assert.equal(res.status, 409);
    assert.equal(bloomreachCalls().length, 0);
  });

  it('releases the order when Bloomreach fails so the buyer can retry', async () => {
    bloomreachStatus = 500;
    assert.equal((await post(validBody())).status, 502);
    assert.equal(metafieldExists, false);
    bloomreachStatus = 200;
    assert.equal((await post(validBody())).status, 204);
  });

  it('rejects bad, expired and foreign tokens', async () => {
    assert.equal((await post(validBody(), {token: null})).status, 401);
    assert.equal((await post(validBody(), {token: 'not-a-jwt'})).status, 401);
    assert.equal((await post(validBody(), {token: await sessionToken({secret: 'other'})})).status, 401);
    assert.equal((await post(validBody(), {token: await sessionToken({aud: 'other-app'})})).status, 401);
    assert.equal((await post(validBody(), {token: await sessionToken({exp: Math.floor(Date.now() / 1000) - 60})})).status, 401);
    assert.equal((await post(validBody(), {token: await sessionToken({dest: 'https://other.myshopify.com'})})).status, 403);
    assert.equal(calls.length, 0);
  });

  it('rejects invalid answers and order IDs before calling Shopify', async () => {
    assert.equal((await post(validBody({answers: {...ANSWERS, pets: 'horse'}}))).status, 400);
    assert.equal((await post(validBody({answers: {motivation: 'travel'}}))).status, 400);
    assert.equal((await post(validBody({answers: {...ANSWERS, free_text: 'hi'}}))).status, 400);
    assert.equal((await post(validBody({order_id: 'gid://shopify/Customer/1'}))).status, 400);
    assert.equal((await post('{not json')).status, 400);
    assert.equal((await post(validBody({pad: 'x'.repeat(3000)}))).status, 413);
    assert.equal(calls.length, 0);
  });

  it('refuses unknown, old and other customers\' orders', async () => {
    order = null;
    assert.equal((await post(validBody())).status, 404);
    order = {id: ORDER_GID, name: '#1', email: 'a@b.c', createdAt: new Date(Date.now() - 8 * 86400000).toISOString(), customer: null, lineItems: {nodes: []}};
    assert.equal((await post(validBody())).status, 410);
    order.createdAt = new Date().toISOString();
    order.customer = {id: 'gid://shopify/Customer/9', numberOfOrders: '3'};
    assert.equal((await post(validBody(), {token: await sessionToken({sub: 'gid://shopify/Customer/8'})})).status, 403);
    assert.equal(bloomreachCalls().length, 0);
  });

  it('keeps answers on the order only when it has no email', async () => {
    order.email = null;
    assert.equal((await post(validBody())).status, 204);
    assert.equal(metafieldExists, true);
    assert.equal(bloomreachCalls().length, 0);
  });

  it('answers preflight and refuses other methods and paths', async () => {
    assert.equal((await post(null, {method: 'OPTIONS'})).status, 204);
    assert.equal((await post(null, {method: 'GET'})).status, 405);
    assert.equal((await post(validBody(), {path: '/'})).status, 404);
  });

  it('caches the Admin API token per shop', async () => {
    await post(validBody());
    metafieldExists = false;
    await post(validBody());
    assert.equal(calls.filter((c) => c.href.endsWith('/admin/oauth/access_token')).length, 1);
  });
});

describe('language', () => {
  it('keeps the full checkout locale and drops anything else', () => {
    assert.equal(normalizeLanguage('en-FR'), 'en-FR');
    assert.equal(normalizeLanguage('fr-ca'), 'fr-CA');
    assert.equal(normalizeLanguage('de'), 'de');
    assert.equal(normalizeLanguage('es-419'), 'es-419');
    for (const bad of ['', null, 'english', 'en_FR', 'en-FR<script>', 'x']) assert.equal(normalizeLanguage(bad), null);
  });
});

describe('extension', () => {
  const dir = new URL('../../extensions/feliway-post-purchase-survey/', import.meta.url);

  it('uses the same answer codes as the survey API', () => {
    const source = readFileSync(new URL('src/Survey.jsx', dir), 'utf8');
    const block = /const QUESTIONS = (\{[\s\S]*?\n\});/.exec(source)[1];
    assert.deepEqual(Function(`return ${block}`)(), QUESTIONS);
  });

  it('has every label in every locale', () => {
    for (const locale of ['en.default', 'fr', 'de', 'es', 'it']) {
      const t = JSON.parse(readFileSync(new URL(`locales/${locale}.json`, dir), 'utf8'));
      for (const key of ['heading', 'intro', 'submit', 'error', 'thanks_heading', 'thanks_body']) assert.ok(t[key], `${locale} ${key}`);
      for (const [q, codes] of Object.entries(QUESTIONS)) {
        assert.ok(t[q]?.label, `${locale} ${q}.label`);
        for (const code of codes) assert.ok(t[q].options?.[code], `${locale} ${q}.${code}`);
      }
    }
  });
});
