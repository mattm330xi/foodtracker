// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
// @ts-ignore -- the project doesn't install Node's types
import { DatabaseSync } from 'node:sqlite';
// @ts-ignore
import { readFileSync, readdirSync } from 'node:fs';
import { isPushEndpoint, publicKey, vapidHeader } from './server/push';
import { dueAlerts, runReminders, setLater } from './server/reminders';

/** The small part of D1 these modules use, over a real SQLite built from the real migrations. */
function createDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync('migrations').sort()) sqlite.exec(readFileSync(`migrations/${file}`, 'utf8'));
  const prepare = (sql: string, args: unknown[] = []): any => ({
    bind: (...next: unknown[]) => prepare(sql, next),
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
  });
  return { sqlite, d1: { prepare, batch: (s: any[]) => Promise.all(s.map((x) => x.all())) } as any };
}

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc';
let env: { VAPID_PRIVATE_JWK: string; VAPID_SUBJECT: string };
let db: ReturnType<typeof createDb>;
let calls: Array<{ url: string; init: any }>;
let status: number;
const fetcher = (async (url: string, init: any) => {
  calls.push({ url, init });
  return new Response(null, { status });
}) as unknown as typeof fetch;
const run = (iso: string) => runReminders(db.d1, env, new Date(iso), fetcher);

beforeEach(async () => {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  env = { VAPID_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)), VAPID_SUBJECT: 'https://example.com' };
  db = createDb();
  calls = [];
  status = 201;
  db.sqlite.exec("INSERT INTO users (id, username, timezone) VALUES (50, 'player', 'America/New_York')");
  db.sqlite.prepare("INSERT INTO push_subscriptions (user_id, endpoint, created_at) VALUES (50, ?, '')").run(ENDPOINT);
});

describe('scheduled reminders', () => {
  // 6 pm in New York is 23:00 UTC in winter.
  it('sends at the workout time in the user timezone, and only once', async () => {
    expect(await run('2026-12-30T22:55:00Z')).toBe(0);
    expect(await run('2026-12-30T23:00:00Z')).toBe(1);
    expect(await run('2026-12-30T23:05:00Z')).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('sends no reminder text to the push service', async () => {
    await run('2026-12-30T23:00:00Z');
    expect(calls[0].url).toBe(ENDPOINT);
    expect(calls[0].init.body).toBeUndefined();
  });

  it('stays quiet once the day is logged', async () => {
    db.sqlite.exec("INSERT INTO season_checkins (user_id, date, status, created_at) VALUES (50, '2026-12-30', 'busy', '')");
    expect(await run('2026-12-30T23:00:00Z')).toBe(0);
  });

  it('follows a changed workout time', async () => {
    db.sqlite.exec("INSERT INTO season_settings (user_id, workout_time) VALUES (50, '07:00')");
    expect(await run('2026-12-30T12:00:00Z')).toBe(1);
  });

  it('checks in until the day is logged', async () => {
    db.sqlite.exec("INSERT INTO season_settings (user_id, workout_time) VALUES (50, '08:00')");
    expect(await run('2026-12-30T13:00:00Z')).toBe(1); // 8 am
    expect(await run('2026-12-30T17:00:00Z')).toBe(1); // noon
    db.sqlite.exec("INSERT INTO season_checkins (user_id, date, status, created_at) VALUES (50, '2026-12-30', 'mini', '')");
    expect(await run('2026-12-30T21:00:00Z')).toBe(0); // 4 pm
  });

  it('moves today only, keeps the usual time, and can be changed or cleared', async () => {
    db.sqlite.exec("INSERT INTO season_settings (user_id, workout_time) VALUES (50, '08:00')");
    await setLater(db.d1, 50, '2026-12-30', '15:00');
    await setLater(db.d1, 50, '2026-12-30', '18:00');
    expect(await run('2026-12-30T17:00:00Z')).toBe(0); // noon check dropped
    expect(await run('2026-12-30T20:00:00Z')).toBe(0); // 3 pm was replaced
    expect(await run('2026-12-30T23:00:00Z')).toBe(1); // 6 pm
    expect(await run('2026-12-31T13:00:00Z')).toBe(1); // back to 8 am the next day
    await setLater(db.d1, 50, '2026-12-31', '18:00');
    await setLater(db.d1, 50, '2026-12-31', null);
    expect(await run('2026-12-31T17:00:00Z')).toBe(1); // noon check is back
  });

  it('can move a day before any settings were saved', async () => {
    await setLater(db.d1, 50, '2026-12-30', '20:00');
    expect(await run('2026-12-30T23:00:00Z')).toBe(0);
    expect(await run('2026-12-31T01:00:00Z')).toBe(1);
  });

  it('asks for scores on Tuesday unless soreness is already in', async () => {
    db.sqlite.exec("INSERT INTO season_scores (user_id, date, effort, sharpness, soreness, created_at) VALUES (50, '2027-01-04', 5, 5, NULL, '')");
    expect(await run('2027-01-05T13:00:00Z')).toBe(1);
    db.sqlite.exec("UPDATE season_scores SET soreness = 4; DELETE FROM push_alerts");
    expect(await run('2027-01-05T13:05:00Z')).toBe(0);
  });

  it('retries after a failed delivery and forgets devices that are gone', async () => {
    status = 500;
    expect(await run('2026-12-30T23:00:00Z')).toBe(0);
    status = 201;
    expect(await run('2026-12-30T23:05:00Z')).toBe(1);
    status = 410;
    await run('2026-12-31T23:00:00Z');
    expect(db.sqlite.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n).toBe(0);
  });

  it('does nothing without a signing key or after the season', async () => {
    expect(await runReminders(db.d1, {}, new Date('2026-12-30T23:00:00Z'), fetcher)).toBe(0);
    expect(await run('2027-02-10T23:00:00Z')).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('drops alerts that are too old to be useful', () => {
    const alert = { time: '18:00', urgent: false, title: '', body: '', url: '' };
    expect(dueAlerts([alert], '18:29')).toHaveLength(1);
    expect(dueAlerts([alert], '18:30')).toHaveLength(0);
    expect(dueAlerts([alert], '17:59')).toHaveLength(0);
  });
});

describe('push signing', () => {
  it('produces a token the advertised public key verifies', async () => {
    const header = await vapidHeader(ENDPOINT, env, Date.UTC(2026, 11, 30));
    const [, token, key] = header.match(/^vapid t=(.+), k=(.+)$/)!;
    expect(key).toBe(publicKey(env));
    const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const [head, claims, signature] = token.split('.');
    const verifier = await crypto.subtle.importKey('raw', bytes(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifier, bytes(signature), new TextEncoder().encode(`${head}.${claims}`))).toBe(true);
    expect(JSON.parse(atob(claims)).aud).toBe('https://fcm.googleapis.com');
  });

  it('only accepts real push services', () => {
    expect(isPushEndpoint(ENDPOINT)).toBe(true);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/x', 'https://localhost/x', 'nope', null]) {
      expect(isPushEndpoint(bad), String(bad)).toBe(false);
    }
  });
});
