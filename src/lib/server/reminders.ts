import type { D1Database } from '@cloudflare/workers-types';
import { isoToLocalDateStr } from '../dateRange';
import { DEFAULT_WORKOUT_TIME, SEASON, alertsForDay, latestGameDate, type Checkin, type SeasonAlert } from '../season';
import { pushToUser, type PushEnv } from './push';

const WINDOW_MINUTES = 30;

export function localTime(now: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
}

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Alerts that came due recently. The window covers a late or skipped run without sending stale ones. */
export function dueAlerts(alerts: SeasonAlert[], time: string): SeasonAlert[] {
  return alerts.filter((a) => {
    const late = toMinutes(time) - toMinutes(a.time);
    return late >= 0 && late < WINDOW_MINUTES;
  });
}

/** The "later today" time, if one was picked for this date. */
export function laterFor(date: string, settings: Record<string, unknown> | undefined): string | null {
  return settings?.later_date === date ? (settings.later_time as string | null) : null;
}

export async function setLater(db: D1Database, userId: number, date: string, time: string | null): Promise<void> {
  await db.prepare(
    'INSERT INTO season_settings (user_id, workout_time, later_date, later_time) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET later_date = excluded.later_date, later_time = excluded.later_time'
  ).bind(userId, DEFAULT_WORKOUT_TIME, date, time).run();
}

/** One scheduled run. Safe to repeat: each alert is claimed in push_alerts before it is sent. */
export async function runReminders(db: D1Database, env: PushEnv, now: Date, fetcher: typeof fetch = fetch): Promise<number> {
  if (!env.VAPID_PRIVATE_JWK) return 0;
  const { results: users } = await db.prepare(
    'SELECT id, timezone FROM users WHERE id IN (SELECT user_id FROM push_subscriptions)'
  ).all<{ id: number; timezone: string | null }>();

  let sent = 0;
  for (const user of users) {
    const timezone = user.timezone || 'America/New_York';
    const date = isoToLocalDateStr(now.toISOString(), timezone);
    if (date < SEASON.start || date > SEASON.end) continue;

    const [checkins, score, settings] = await db.batch<Record<string, unknown>>([
      db.prepare('SELECT date, status FROM season_checkins WHERE user_id = ?').bind(user.id),
      db.prepare('SELECT soreness FROM season_scores WHERE user_id = ? AND date = ?').bind(user.id, latestGameDate(date)),
      db.prepare('SELECT workout_time, later_date, later_time FROM season_settings WHERE user_id = ?').bind(user.id),
    ]);
    const workoutTime = (settings.results[0]?.workout_time as string) ?? DEFAULT_WORKOUT_TIME;
    const scored = score.results[0]?.soreness != null;
    const alerts = alertsForDay(date, checkins.results as unknown as Checkin[], workoutTime, scored, laterFor(date, settings.results[0]));

    for (const alert of dueAlerts(alerts, localTime(now, timezone))) {
      const claim = await db.prepare(
        'INSERT OR IGNORE INTO push_alerts (user_id, date, slot, title, body, url, urgent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(user.id, date, alert.time, alert.title, alert.body, alert.url, alert.urgent ? 1 : 0, now.toISOString()).run();
      if (!claim.meta.changes) continue;
      const delivered = await pushToUser(db, user.id, env, alert.urgent, fetcher);
      // Release the claim if nothing got through, so the next run can retry.
      if (!delivered) {
        await db.prepare('DELETE FROM push_alerts WHERE user_id = ? AND date = ? AND slot = ?').bind(user.id, date, alert.time).run();
      }
      sent += delivered;
    }
  }
  return sent;
}
