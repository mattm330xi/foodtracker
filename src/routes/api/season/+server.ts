import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { isoToLocalDateStr, shiftDateStr } from '$lib/dateRange';
import {
  CHECKIN_STATUSES, DEFAULT_WORKOUT_TIME, SEASON, isLaterTime, isMiles, isMinutes, isMonday, isScore, isTrainingDay, isValidDate, isValidTime, latestGameDate,
} from '$lib/season';
import { laterFor, localTime, setLater } from '$lib/server/reminders';

const localToday = (timezone: string) =>
  isoToLocalDateStr(new Date().toISOString(), timezone || 'America/New_York');

const bad = (error: string) => json({ error }, { status: 400 });

export const GET: RequestHandler = async ({ platform, locals }) => {
  const db = platform!.env.FTD1;
  const userId = locals.userId;
  const [checkins, scores, memos, settings, extras] = await db.batch<Record<string, unknown>>([
    db.prepare('SELECT date, status FROM season_checkins WHERE user_id = ? ORDER BY date').bind(userId),
    db.prepare('SELECT date, effort, sharpness, soreness FROM season_scores WHERE user_id = ? ORDER BY date').bind(userId),
    // Audio is fetched separately; this list must stay small.
    db.prepare('SELECT date, created_at FROM season_memos WHERE user_id = ? ORDER BY date DESC').bind(userId),
    db.prepare('SELECT workout_time, later_date, later_time FROM season_settings WHERE user_id = ?').bind(userId),
    db.prepare('SELECT id, date, minutes, miles FROM season_extras WHERE user_id = ? ORDER BY date DESC, id DESC LIMIT 50').bind(userId),
  ]);
  const today = localToday(locals.timezone);
  return json({
    today,
    now: localTime(new Date(), locals.timezone || 'America/New_York'),
    laterTime: laterFor(today, settings.results[0]),
    checkins: checkins.results,
    scores: scores.results,
    memos: memos.results,
    extras: extras.results,
    workoutTime: settings.results[0]?.workout_time ?? DEFAULT_WORKOUT_TIME,
  });
};

export const POST: RequestHandler = async ({ request, platform, locals }) => {
  const db = platform!.env.FTD1;
  const userId = locals.userId;
  const today = localToday(locals.timezone);
  const now = new Date().toISOString();
  const body = await request.json().catch(() => null);
  if (!body) return bad('invalid JSON');

  switch (body.action) {
    case 'checkin': {
      const { date, status } = body;
      if (!isValidDate(date) || date > today || !(isTrainingDay(date) || isMonday(date))) return bad('date must be a past or current training day or Monday');
      if (status === null) {
        await db.prepare('DELETE FROM season_checkins WHERE user_id = ? AND date = ?').bind(userId, date).run();
        return json({ success: true });
      }
      if (isMonday(date) ? status !== 'nogame' : !CHECKIN_STATUSES.includes(status)) return bad('unknown status for that day');
      await db.prepare(
        'INSERT INTO season_checkins (user_id, date, status, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, date) DO UPDATE SET status = excluded.status'
      ).bind(userId, date, status, now).run();
      return json({ success: true });
    }

    case 'score': {
      const { date, effort, sharpness, soreness } = body;
      if (!isValidDate(date) || latestGameDate(date) !== date || date > today) return bad('date must be a past or current Monday');
      if (!isScore(effort) || !isScore(sharpness)) return bad('scores must be whole numbers from 1 to 10');
      if (soreness != null && !isScore(soreness)) return bad('soreness must be a whole number from 1 to 10');
      await db.prepare(
        'INSERT INTO season_scores (user_id, date, effort, sharpness, soreness, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, date) DO UPDATE SET effort = excluded.effort, sharpness = excluded.sharpness, soreness = excluded.soreness'
      ).bind(userId, date, effort, sharpness, soreness ?? null, now).run();
      return json({ success: true });
    }

    case 'extra': {
      const { minutes, miles } = body;
      if (!isMinutes(minutes)) return bad('minutes must be a whole number from 1 to 600');
      if (miles != null && !isMiles(miles)) return bad('miles must be more than 0 and at most 100');
      await db.prepare('INSERT INTO season_extras (user_id, date, minutes, miles, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(userId, today, minutes, miles ?? null, now).run();
      return json({ success: true });
    }

    case 'removeExtra':
      if (!Number.isInteger(body.id)) return bad('id required');
      await db.prepare('DELETE FROM season_extras WHERE user_id = ? AND id = ?').bind(userId, body.id).run();
      return json({ success: true });

    case 'pause': {
      const days = body.days;
      if (!Number.isInteger(days) || days < 1 || days > 14) return bad('days must be from 1 to 14');
      const inserts = [];
      for (let i = 0; i < days; i++) {
        const date = shiftDateStr(today, i);
        if (!isTrainingDay(date)) continue;
        // Never overwrite a day that already has something logged.
        inserts.push(db.prepare(
          "INSERT OR IGNORE INTO season_checkins (user_id, date, status, created_at) VALUES (?, ?, 'paused', ?)"
        ).bind(userId, date, now));
      }
      if (inserts.length) await db.batch(inserts);
      return json({ success: true });
    }

    case 'resume':
      await db.prepare("DELETE FROM season_checkins WHERE user_id = ? AND date >= ? AND date <= ? AND status = 'paused'")
        .bind(userId, today, SEASON.end).run();
      return json({ success: true });

    case 'later': {
      const { time } = body;
      if (!isTrainingDay(today)) return bad('There is no session to move today');
      if (time !== null && !isLaterTime(time, localTime(new Date(), locals.timezone || 'America/New_York'))) {
        return bad('Pick a time later today, up to 9:30 pm');
      }
      await setLater(db, userId, today, time);
      return json({ success: true });
    }

    case 'settings':
      if (!isValidTime(body.workoutTime)) return bad('workoutTime must be HH:MM');
      await db.prepare(
        'INSERT INTO season_settings (user_id, workout_time) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET workout_time = excluded.workout_time'
      ).bind(userId, body.workoutTime).run();
      return json({ success: true });

    default:
      return bad('unknown action');
  }
};
