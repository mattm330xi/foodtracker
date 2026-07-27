import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

// Medication is tracked per local calendar day, keyed by the YYYY-MM-DD string the client
// is already displaying -- no timestamp bucketing, so no timezone day-boundary hazard.

export const GET: RequestHandler = async ({ url, platform, locals }) => {
  const db = platform!.env.FTD1;
  const userId = locals.userId;
  const date = url.searchParams.get('date');
  const month = url.searchParams.get('month');

  // Whole-month lookup for the calendar, so painting the grid costs one query, not one per day.
  if (month) {
    if (!/^\d{4}-\d{2}$/.test(month)) return json({ error: 'month must be YYYY-MM' }, { status: 400 });
    const { results } = await db.prepare(
      'SELECT date FROM medication_days WHERE user_id = ? AND date LIKE ?'
    ).bind(userId, `${month}-%`).all();
    return json({ dates: (results as Array<{ date: string }>).map((r) => r.date) });
  }

  if (!date) return json({ error: 'date or month required' }, { status: 400 });
  const row = await db.prepare(
    'SELECT id FROM medication_days WHERE user_id = ? AND date = ?'
  ).bind(userId, date).first();
  return json({ taken: !!row });
};

export const POST: RequestHandler = async ({ request, platform, locals }) => {
  const { date, taken } = await request.json();
  const db = platform!.env.FTD1;
  const userId = locals.userId;

  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return json({ error: 'date must be YYYY-MM-DD' }, { status: 400 });
  }

  if (taken) {
    // Idempotent: the unique (user_id, date) index makes a double-tap a no-op.
    await db.prepare(
      'INSERT OR IGNORE INTO medication_days (user_id, date, created_at) VALUES (?, ?, ?)'
    ).bind(userId, date, new Date().toISOString()).run();
  } else {
    await db.prepare('DELETE FROM medication_days WHERE user_id = ? AND date = ?')
      .bind(userId, date).run();
  }

  return json({ success: true, taken: !!taken });
};
