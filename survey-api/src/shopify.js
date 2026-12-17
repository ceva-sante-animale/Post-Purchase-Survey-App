import {jwtVerify} from 'jose';
import {HttpError} from './validate.js';

export const ADMIN_API_VERSION = '2026-10';
export const METAFIELD = {namespace: '$app', key: 'feliway_survey'};

// Verifies the checkout session token (HS256, signed with the app secret).
export async function verifySessionToken(header, env) {
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(header || '')?.[1];
  if (!token) throw new HttpError(401, 'token');
  try {
    const {payload} = await jwtVerify(token, new TextEncoder().encode(env.SHOPIFY_API_SECRET), {
      algorithms: ['HS256'],
      audience: env.SHOPIFY_API_KEY,
      clockTolerance: 5,
      requiredClaims: ['exp', 'dest'],
    });
    const shop = new URL(String(payload.dest).replace(/^(?!https?:\/\/)/, 'https://')).hostname;
    return {shop, customerGid: typeof payload.sub === 'string' ? payload.sub : null};
  } catch (error) {
    console.warn('session token', error?.code, error?.claim ?? '');
    throw new HttpError(401, 'token');
  }
}

// Admin API tokens: client credentials grant (app and stores in the same Shopify organization),
// cached until shortly before they expire (24 h).
const tokenCache = new Map();

export async function getAdminToken(shop, env) {
  const cached = tokenCache.get(shop);
  if (cached && cached.expiresAt > Date.now()) return cached.token;

  const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json'},
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: env.SHOPIFY_API_KEY,
      client_secret: env.SHOPIFY_API_SECRET,
    }),
    signal: AbortSignal.timeout(8000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.access_token) {
    console.error('admin token', shop, res.status, data?.error);
    throw new HttpError(502, 'shopify_auth');
  }
  tokenCache.set(shop, {
    token: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) - 300) * 1000,
  });
  return data.access_token;
}

export function clearTokenCache() {
  tokenCache.clear();
}

async function adminGraphql(shop, token, query, variables) {
  const res = await fetch(`https://${shop}/admin/api/${ADMIN_API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Shopify-Access-Token': token},
    body: JSON.stringify({query, variables}),
    signal: AbortSignal.timeout(8000),
  });
  const json = await res.json().catch(() => null);
  if (res.status === 401) tokenCache.delete(shop);
  if (!res.ok || !json || json.errors) {
    console.error('admin graphql', shop, res.status, JSON.stringify(json?.errors ?? null));
    throw new HttpError(502, 'shopify_api');
  }
  return json.data;
}

const ORDER_QUERY = `#graphql
query SurveyOrder($id: ID!) {
  order(id: $id) {
    id
    name
    email
    createdAt
    customer { id numberOfOrders }
    lineItems(first: 50) { nodes { title sku quantity product { id } } }
    survey: metafield(namespace: "$app", key: "feliway_survey") { id }
  }
}`;

export async function fetchOrder(shop, token, orderGid) {
  const data = await adminGraphql(shop, token, ORDER_QUERY, {id: orderGid});
  return data.order;
}

const CLAIM_MUTATION = `#graphql
mutation ClaimSurvey($metafields: [MetafieldsSetInput!]!) {
  metafieldsSet(metafields: $metafields) {
    metafields { id }
    userErrors { field message code }
  }
}`;

// Stores the answers on the order. compareDigest: null only writes when the metafield
// does not exist yet, so two parallel submissions for one order cannot both pass.
export async function claimSurvey(shop, token, orderGid, value) {
  const data = await adminGraphql(shop, token, CLAIM_MUTATION, {
    metafields: [{ownerId: orderGid, ...METAFIELD, type: 'json', value: JSON.stringify(value), compareDigest: null}],
  });
  const errors = data.metafieldsSet.userErrors;
  if (errors.length) {
    console.error('metafieldsSet', shop, JSON.stringify(errors));
    if (errors.some((e) => /STALE|DIGEST/i.test(e.code ?? ''))) throw new HttpError(409, 'already_submitted');
    throw new HttpError(502, 'shopify_api');
  }
}

const RELEASE_MUTATION = `#graphql
mutation ReleaseSurvey($metafields: [MetafieldIdentifierInput!]!) {
  metafieldsDelete(metafields: $metafields) { userErrors { field message } }
}`;

// Undoes claimSurvey so the buyer can retry when Bloomreach did not get the event.
export async function releaseSurvey(shop, token, orderGid) {
  try {
    await adminGraphql(shop, token, RELEASE_MUTATION, {metafields: [{ownerId: orderGid, ...METAFIELD}]});
  } catch (error) {
    console.error('release survey', shop, error.code);
  }
}
