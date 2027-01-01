/**
 * Rules for the soccer season: what today's session is, what counts as a miss,
 * and which alerts a day should produce. Pure functions over local YYYY-MM-DD
 * strings, so nothing here depends on the device or server timezone.
 */
import { shiftDateStr } from './dateRange';

export const SEASON = {
  start: '2026-12-29',
  end: '2027-02-08',
  checkpoint: '2027-01-11',
} as const;

/** Mondays known in advance to have no game. Others are marked in the app as they come up. */
const NO_GAME_DATES: readonly string[] = ['2026-12-28'];

export const DEFAULT_WORKOUT_TIME = '18:00';
export const MAX_MEMO_CHARS = 1_400_000; // base64; keeps the row under D1's 2 MB limit
export const MAX_MEMO_SECONDS = 30;

/** Statuses for a training day. `paused` comes from the pause action, `nogame` marks a Monday. */
export const CHECKIN_STATUSES = ['done', 'mini', 'sick', 'hurt', 'busy'] as const;
export type CheckinStatus = (typeof CHECKIN_STATUSES)[number] | 'paused' | 'nogame';

export interface Checkin { date: string; status: CheckinStatus }
export interface Score { date: string; effort: number; sharpness: number; soreness: number | null }
export interface Plan {
  kind: 'soccer' | 'recovery' | 'strength' | 'easy' | 'intervals' | 'mobility' | 'comeback' | 'over';
  title: string;
  minutes: number;
  steps: string[];
}
export interface SeasonAlert { time: string; urgent: boolean; title: string; body: string; url: string }

const MONDAY = 1;
const TUESDAY = 2;

export function weekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function isValidDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && shiftDateStr(value, 0) === value;
}

export function isValidTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function isScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10;
}

/** Wednesday to Sunday inside the season. Monday is soccer, Tuesday is recovery. */
export function isTrainingDay(date: string): boolean {
  const day = weekday(date);
  return date >= SEASON.start && date <= SEASON.end && day !== MONDAY && day !== TUESDAY;
}

export function isMonday(date: string): boolean {
  return weekday(date) === MONDAY;
}

export function hasGame(date: string, checkins: Checkin[]): boolean {
  return isMonday(date) && !NO_GAME_DATES.includes(date)
    && !checkins.some((c) => c.date === date && c.status === 'nogame');
}

export function isMinutes(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 600;
}

export function isMiles(value: unknown): value is number {
  return typeof value === 'number' && value > 0 && value <= 100;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** 1-based week; weeks run Tuesday to Monday so each one ends with a game. */
export function seasonWeek(date: string): number {
  return Math.floor(daysBetween(SEASON.start, date) / 7) + 1;
}

export function daysLeft(date: string): number {
  return Math.max(0, daysBetween(date, SEASON.end));
}

/** The Monday that scores and memos entered on `date` belong to. */
export function latestGameDate(date: string): string {
  return shiftDateStr(date, -((weekday(date) + 6) % 7));
}

// [repeats, brisk minutes, easy minutes]. The last week backs off before the final game.
const INTERVALS: Array<[number, number, number]> = [
  [6, 1, 1], [8, 1, 1], [5, 2, 1.5], [4, 3, 2], [3, 4, 2], [6, 1, 1],
];

function minutesText(n: number): string {
  return `${n} ${n === 1 ? 'minute' : 'minutes'}`;
}

/** Treadmill speed for the brisk part. Longer efforts are slower. */
function briskMph(minutes: number): number {
  if (minutes <= 1) return 5.5;
  return minutes <= 2 ? 5 : 4.5;
}

function intervalPlan(week: number): Plan {
  const [reps, brisk, easy] = INTERVALS[Math.min(Math.max(week, 1), INTERVALS.length) - 1];
  return {
    kind: 'intervals',
    title: 'Treadmill intervals',
    minutes: Math.round(5 + reps * (brisk + easy) + 3),
    steps: [
      'Warm up for 5 minutes at 3 to 3.5 mph',
      `${minutesText(brisk)} at about ${briskMph(brisk)} mph, then ${minutesText(easy)} at 3 mph. Repeat ${reps} times`,
      'You should manage short sentences. If not, drop 0.5 mph',
      'Cool down for 3 minutes at 3 mph',
    ],
  };
}

function strengthPlan(week: number): Plan {
  const sets = week <= 1 ? 1 : 2;
  const load = week <= 1 ? 'body weight only' : 'hold a dumbbell for split squats if last time felt easy';
  return {
    kind: 'strength',
    title: 'Strength',
    minutes: 15,
    steps: [
      `${sets} ${sets === 1 ? 'round' : 'rounds'}, ${load}`,
      'Split squats: 8 each leg',
      'Side lunges: 6 each side, only as deep as feels easy',
      'Calf raises: 12, slow on the way down',
      'Hamstring slides, heels on a towel: 6',
      'Plank: 60 seconds, or stop when your hips sag',
    ],
  };
}

/** True when the last thing logged before `date` was time off and nothing has been done since. */
export function isComeback(date: string, checkins: Checkin[]): boolean {
  const last = checkins
    .filter((c) => c.date < date && c.status !== 'busy' && c.status !== 'nogame')
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  return !!last && (last.status === 'sick' || last.status === 'hurt' || last.status === 'paused');
}

export function planFor(date: string, checkins: Checkin[] = []): Plan {
  if (date > SEASON.end) {
    return { kind: 'over', title: 'Block finished', minutes: 0, steps: ['Take a week off, then decide if you want another one'] };
  }
  const day = weekday(date);
  if (day === MONDAY && !hasGame(date, checkins)) {
    return { kind: 'recovery', title: 'No game today', minutes: 0, steps: ['Rest, or take an easy walk if you feel like it', 'Log anything you do under Extra activity'] };
  }
  if (day === MONDAY) {
    return {
      kind: 'soccer', title: 'Soccer, 7 to 8 pm', minutes: 60,
      steps: ['Eat a normal meal 2 to 3 hours before', 'Warm up for 5 to 10 minutes', 'Hold back slightly for the first 15 minutes'],
    };
  }
  if (day === TUESDAY) {
    const played = hasGame(latestGameDate(date), checkins);
    return {
      kind: 'recovery', title: 'Recovery', minutes: 0,
      steps: ['Nothing required. An easy walk helps sore legs', ...(played ? ['Score last night and record your memo'] : [])],
    };
  }
  if (isComeback(date, checkins)) {
    return { kind: 'comeback', title: 'First one back', minutes: 5, steps: ['5 easy minutes on the treadmill at about 3 mph', 'Stop there. If anything hurts, stop sooner'] };
  }
  const week = seasonWeek(date);
  if (day === 5) return intervalPlan(week);
  if (day === 3 || day === 6) return strengthPlan(week);
  if (day === 4) {
    return { kind: 'easy', title: 'Easy treadmill', minutes: 20, steps: ['Put on your treadmill-only show', 'Walk at 3 to 3.5 mph, or jog at about 4.5. You should be able to chat', 'Anything from 5 to 20 minutes counts'] };
  }
  return { kind: 'mobility', title: 'Light mobility', minutes: 5, steps: ['Hips, hamstrings and calves, 5 easy minutes', 'Nothing hard today. Soccer is tomorrow'] };
}

/** Training days in a row, ending yesterday, with nothing logged at all. */
export function missStreak(today: string, checkins: Checkin[]): number {
  const logged = new Set(checkins.map((c) => c.date));
  let misses = 0;
  for (let d = shiftDateStr(today, -1); d >= SEASON.start; d = shiftDateStr(d, -1)) {
    if (!isTrainingDay(d)) continue;
    if (logged.has(d)) break;
    misses++;
  }
  return misses;
}

/** Two-week trial: 80% of eligible days. Sick, hurt and paused days are not counted against it. */
export function checkpointProgress(checkins: Checkin[]): { done: number; target: number; eligible: number } {
  const byDate = new Map(checkins.map((c) => [c.date, c.status]));
  let done = 0;
  let eligible = 0;
  for (let d: string = SEASON.start; d < SEASON.checkpoint; d = shiftDateStr(d, 1)) {
    if (!isTrainingDay(d)) continue;
    const status = byDate.get(d);
    if (status === 'sick' || status === 'hurt' || status === 'paused') continue;
    eligible++;
    if (status === 'done' || status === 'mini') done++;
  }
  return { done, eligible, target: Math.ceil(eligible * 0.8) };
}

/** Follow-ups on a training day, until something is logged. */
const CHECK_TIMES = ['12:00', '16:00', '19:30'];
const LAST_ALERT = '21:30';

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** A "later today" choice has to be ahead of the clock and early enough to still get an alert. */
export function isLaterTime(value: unknown, now: string): value is string {
  return isValidTime(value) && value > now && value <= LAST_ALERT;
}

/**
 * Alerts for one day: one at the workout time, then a few check-ins until something is
 * logged, which silences the rest. `later` replaces the workout time for this day and
 * drops every check-in before it. Alerts turn urgent only after two unexplained misses
 * in a row. Text stays vague because it can show on a lock screen.
 */
export function alertsForDay(
  date: string, checkins: Checkin[], workoutTime: string, scored: boolean, later: string | null = null,
): SeasonAlert[] {
  if (date > SEASON.end || date < SEASON.start) return [];
  const url = '/season';
  if (weekday(date) === TUESDAY) {
    return scored || !hasGame(latestGameDate(date), checkins)
      ? [] : [{ time: '08:00', urgent: false, title: 'How was last night?', body: 'Two quick things to log.', url }];
  }
  if (!isTrainingDay(date) || checkins.some((c) => c.date === date)) return [];

  const plan = planFor(date, checkins);
  const misses = missStreak(date, checkins);
  const start = later ?? workoutTime;
  const alerts: SeasonAlert[] = [{
    time: start, urgent: false, url,
    title: later ? 'This is the time you picked' : 'Time to start',
    body: `${plan.minutes} minutes planned. 5 counts.`,
  }];
  for (const time of CHECK_TIMES) {
    // Leave room to finish before asking about it.
    if (toMinutes(time) - toMinutes(start) < 60) continue;
    alerts.push({
      time, urgent: misses >= 2, url,
      title: misses >= 2 ? '5 minutes. That is all.' : 'Did you get it in?',
      body: misses >= 1 ? 'You left yourself a message. Listen, then log it.' : 'Log it, or pick a later time.',
    });
  }
  return alerts.filter((a) => a.time <= LAST_ALERT);
}
