import {HttpError} from './validate.js';

// Bloomreach Engagement Tracking API: POST /track/v2/projects/{token}/customers/events
export async function trackEvent(env, event) {
  const url = `${env.BR_BASE_URL}/track/v2/projects/${env.BR_PROJECT_TOKEN}/customers/events`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Basic ${btoa(`${env.BR_API_KEY_ID}:${env.BR_API_SECRET}`)}`,
    },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!res?.ok) {
    console.error('bloomreach', res?.status ?? 'network');
    throw new HttpError(502, 'bloomreach');
  }
}
