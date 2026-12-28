import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { isPushEndpoint, publicKey, pushToUser } from '$lib/server/push';

export const GET: RequestHandler = async ({ platform }) =>
  json({ publicKey: publicKey(platform!.env) });

export const POST: RequestHandler = async ({ request, platform, locals }) => {
  const env = platform!.env;
  const db = env.FTD1;
  const userId = locals.userId;
  const body = await request.json().catch(() => null);
  const now = new Date().toISOString();

  switch (body?.action) {
    case 'subscribe':
      if (!isPushEndpoint(body.endpoint)) return json({ error: 'unsupported push service' }, { status: 400 });
      await db.prepare(
        'INSERT INTO push_subscriptions (user_id, endpoint, created_at) VALUES (?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id'
      ).bind(userId, body.endpoint, now).run();
      return json({ success: true });

    case 'unsubscribe':
      await db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?')
        .bind(userId, String(body.endpoint ?? '')).run();
      return json({ success: true });

    case 'test': {
      if (!publicKey(env)) return json({ error: 'Reminders are not set up on the server yet' }, { status: 503 });
      await db.prepare(
        "INSERT INTO push_alerts (user_id, date, slot, title, body, url, urgent, created_at) VALUES (?, ?, ?, 'Reminders work', 'This is what one looks like.', '/season', 0, ?)"
      ).bind(userId, now.slice(0, 10), `test-${now}`, now).run();
      const sent = await pushToUser(db, userId, env, true);
      return sent ? json({ success: true, sent }) : json({ error: 'No device accepted the test' }, { status: 502 });
    }

    default:
      return json({ error: 'unknown action' }, { status: 400 });
  }
};
