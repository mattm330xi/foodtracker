import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { MAX_MEMO_CHARS, isValidDate, latestGameDate } from '$lib/season';

const AUDIO_MIME = /^audio\/(webm|mp4|ogg)(;\s*codecs=[\w.,"-]+)?$/;

export const GET: RequestHandler = async ({ url, platform, locals }) => {
  const date = url.searchParams.get('date');
  if (!isValidDate(date)) return json({ error: 'date must be YYYY-MM-DD' }, { status: 400 });
  const row = await platform!.env.FTD1.prepare(
    'SELECT mime, data FROM season_memos WHERE user_id = ? AND date = ?'
  ).bind(locals.userId, date).first<{ mime: string; data: string }>();
  if (!row) return json({ error: 'not found' }, { status: 404 });
  const bytes = Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0));
  return new Response(bytes, {
    headers: {
      'Content-Type': row.mime,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
};

export const POST: RequestHandler = async ({ request, platform, locals }) => {
  const body = await request.json().catch(() => null);
  if (!body) return json({ error: 'invalid JSON' }, { status: 400 });
  const { date, mime, data } = body;
  if (!isValidDate(date) || latestGameDate(date) !== date) return json({ error: 'date must be a Monday' }, { status: 400 });
  if (typeof mime !== 'string' || !AUDIO_MIME.test(mime)) return json({ error: 'unsupported audio type' }, { status: 400 });
  if (typeof data !== 'string' || !data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return json({ error: 'audio must be base64' }, { status: 400 });
  if (data.length > MAX_MEMO_CHARS) return json({ error: 'recording is too long' }, { status: 413 });
  await platform!.env.FTD1.prepare(
    'INSERT INTO season_memos (user_id, date, mime, data, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, date) DO UPDATE SET mime = excluded.mime, data = excluded.data, created_at = excluded.created_at'
  ).bind(locals.userId, date, mime, data, new Date().toISOString()).run();
  return json({ success: true });
};

export const DELETE: RequestHandler = async ({ url, platform, locals }) => {
  const date = url.searchParams.get('date');
  if (!isValidDate(date)) return json({ error: 'date must be YYYY-MM-DD' }, { status: 400 });
  await platform!.env.FTD1.prepare('DELETE FROM season_memos WHERE user_id = ? AND date = ?').bind(locals.userId, date).run();
  return json({ success: true });
};
