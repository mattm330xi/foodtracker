/**
 * Web Push without a payload: the push only wakes the service worker, which then
 * fetches the text from /api/push/latest over the user's own session. The push
 * service (Google, for Chrome on Android) therefore never sees reminder text.
 */
import type { D1Database } from '@cloudflare/workers-types';

export interface PushEnv { VAPID_PRIVATE_JWK?: string; VAPID_SUBJECT?: string }

const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /\.push\.services\.mozilla\.com$/,
  /\.push\.apple\.com$/,
  /\.notify\.windows\.com$/,
];

/** Only real push services, so a subscription can't make the Worker call arbitrary URLs. */
export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && PUSH_HOSTS.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array {
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

/** Uncompressed P-256 point, the form `applicationServerKey` expects. Null when unconfigured. */
export function publicKey(env: PushEnv): string | null {
  if (!env.VAPID_PRIVATE_JWK) return null;
  const { x, y } = JSON.parse(env.VAPID_PRIVATE_JWK) as JsonWebKey;
  if (!x || !y) return null;
  return toBase64Url(new Uint8Array([4, ...fromBase64Url(x), ...fromBase64Url(y)]));
}

export async function vapidHeader(endpoint: string, env: PushEnv, nowMs: number): Promise<string> {
  const { kty, crv, x, y, d } = JSON.parse(env.VAPID_PRIVATE_JWK!) as JsonWebKey;
  const key = await crypto.subtle.importKey('jwk', { kty, crv, x, y, d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const encode = (o: object) => toBase64Url(new TextEncoder().encode(JSON.stringify(o)));
  const claims = {
    aud: new URL(endpoint).origin,
    exp: Math.floor(nowMs / 1000) + 12 * 60 * 60,
    ...(env.VAPID_SUBJECT ? { sub: env.VAPID_SUBJECT } : {}),
  };
  const unsigned = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode(claims)}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned));
  return `vapid t=${unsigned}.${toBase64Url(new Uint8Array(signature))}, k=${publicKey(env)}`;
}

export type PushResult = 'sent' | 'gone' | 'failed';

export async function sendPush(endpoint: string, env: PushEnv, urgent: boolean, fetcher: typeof fetch = fetch): Promise<PushResult> {
  try {
    const res = await fetcher(endpoint, {
      method: 'POST',
      headers: {
        Authorization: await vapidHeader(endpoint, env, Date.now()),
        TTL: '1800',
        Urgency: urgent ? 'high' : 'normal',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) return 'sent';
    return res.status === 404 || res.status === 410 ? 'gone' : 'failed';
  } catch {
    return 'failed';
  }
}

/** Pushes to every device a user registered and forgets the ones that no longer exist. */
export async function pushToUser(db: D1Database, userId: number, env: PushEnv, urgent: boolean, fetcher: typeof fetch = fetch): Promise<number> {
  const { results } = await db.prepare('SELECT endpoint FROM push_subscriptions WHERE user_id = ?')
    .bind(userId).all<{ endpoint: string }>();
  let sent = 0;
  for (const { endpoint } of results) {
    const result = await sendPush(endpoint, env, urgent, fetcher);
    if (result === 'sent') sent++;
    if (result === 'gone') await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(endpoint).run();
  }
  return sent;
}
