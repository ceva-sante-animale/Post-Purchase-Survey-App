import {QUESTIONS} from './survey.js';

export const MAX_BODY_BYTES = 2048;

export class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

// The thank you page gives gid://shopify/OrderIdentity/<n>; the Admin API wants gid://shopify/Order/<n>.
export function toOrderGid(value) {
  const match = /^gid:\/\/shopify\/(?:Order|OrderIdentity)\/(\d{1,20})$/.exec(String(value ?? ''));
  return match ? `gid://shopify/Order/${match[1]}` : null;
}

// Full checkout locale as Shopify gives it (en, en-FR, fr-CA...): needed per market in Bloomreach.
export function normalizeLanguage(value) {
  const match = /^([a-z]{2,3})(?:-([a-z]{2}|\d{3}))?$/i.exec(String(value ?? ''));
  if (!match) return null;
  return match[2] ? `${match[1].toLowerCase()}-${match[2].toUpperCase()}` : match[1].toLowerCase();
}

// Only the order ID, the answers and the language come from the browser.
// Everything else (email, products, first order) is read from Shopify by the survey API.
export function parseSurvey(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_BODY_BYTES) throw new HttpError(413, 'body_size');
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'body_json');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'body');

  const orderGid = toOrderGid(body.order_id);
  if (!orderGid) throw new HttpError(400, 'order_id');

  const input = body.answers;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'answers');
  if (Object.keys(input).some((key) => !(key in QUESTIONS))) throw new HttpError(400, 'answers');
  const answers = {};
  for (const [question, codes] of Object.entries(QUESTIONS)) {
    if (!codes.includes(input[question])) throw new HttpError(400, `answer_${question}`);
    answers[question] = input[question];
  }

  return {orderGid, answers, language: normalizeLanguage(body.language)};
}
