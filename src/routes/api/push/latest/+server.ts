import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/** Called by the service worker when a push arrives. */
export const GET: RequestHandler = async ({ platform, locals }) => {
  const alert = await platform!.env.FTD1.prepare(
    'SELECT title, body, url, urgent FROM push_alerts WHERE user_id = ? ORDER BY id DESC LIMIT 1'
  ).bind(locals.userId).first();
  return json({ alert: alert ?? null }, { headers: { 'Cache-Control': 'no-store' } });
};
