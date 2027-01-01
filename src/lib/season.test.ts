import { describe, it, expect } from 'vitest';
import {
  SEASON, alertsForDay, checkpointProgress, daysLeft, hasGame, isComeback, isLaterTime, isMiles, isMinutes, isScore, isTrainingDay, isValidDate, isValidTime,
  latestGameDate, missStreak, planFor, seasonWeek, weekday, type Checkin, type CheckinStatus,
} from './season';

const log = (entries: Record<string, CheckinStatus>): Checkin[] =>
  Object.entries(entries).map(([date, status]) => ({ date, status }));

describe('season calendar', () => {
  it('starts on a Tuesday and ends on a Monday game', () => {
    expect(weekday(SEASON.start)).toBe(2);
    expect(weekday(SEASON.end)).toBe(1);
    expect(seasonWeek(SEASON.end)).toBe(6);
    expect(daysLeft(SEASON.end)).toBe(0);
  });

  it('never schedules training on Monday or Tuesday, or outside the season', () => {
    expect(isTrainingDay('2027-01-04')).toBe(false);
    expect(isTrainingDay('2027-01-05')).toBe(false);
    expect(isTrainingDay('2027-01-06')).toBe(true);
    expect(isTrainingDay('2026-12-27')).toBe(false);
    expect(isTrainingDay('2027-02-10')).toBe(false);
  });

  it('attributes scores to the most recent Monday', () => {
    expect(latestGameDate('2027-01-04')).toBe('2027-01-04');
    expect(latestGameDate('2027-01-05')).toBe('2027-01-04');
    expect(latestGameDate('2027-01-03')).toBe('2026-12-28');
  });
});

describe('plans', () => {
  it('keeps the day before soccer light and Monday for soccer only', () => {
    expect(planFor('2027-01-03').kind).toBe('mobility');
    expect(planFor('2027-01-04').kind).toBe('soccer');
  });

  it('has one interval day a week, building up and then backing off before the last game', () => {
    const fridays = ['2027-01-01', '2027-01-08', '2027-01-15', '2027-01-22', '2027-01-29', '2027-02-05'];
    const plans = fridays.map((d) => planFor(d));
    expect(plans.every((p) => p.kind === 'intervals')).toBe(true);
    expect(plans.map((p) => p.minutes)).toEqual([20, 24, 26, 28, 26, 20]);
  });

  it('makes the first session after time off an easy 5 minutes, once', () => {
    const sick = log({ '2027-01-06': 'sick', '2027-01-07': 'sick' });
    expect(planFor('2027-01-08', sick)).toMatchObject({ kind: 'comeback', minutes: 5 });
    expect(planFor('2027-01-09', [...sick, ...log({ '2027-01-08': 'mini' })]).kind).toBe('strength');
  });

  it('does not treat a busy day as time off, or as the end of it', () => {
    expect(isComeback('2027-01-08', log({ '2027-01-07': 'busy' }))).toBe(false);
    expect(isComeback('2027-01-08', log({ '2027-01-06': 'hurt', '2027-01-07': 'busy' }))).toBe(true);
  });

  it('gives a speed for every treadmill session, slower for longer efforts', () => {
    expect(planFor('2027-01-01').steps).toContain('1 minute at about 5.5 mph, then 1 minute at 3 mph. Repeat 6 times');
    expect(planFor('2027-01-15').steps.join(' ')).toContain('2 minutes at about 5 mph');
    expect(planFor('2027-01-29').steps.join(' ')).toContain('4 minutes at about 4.5 mph');
    const comeback = planFor('2027-01-08', log({ '2027-01-07': 'sick' }));
    for (const plan of [planFor('2027-01-01'), planFor('2027-01-07'), comeback]) {
      expect(plan.steps.join(' '), plan.title).toContain('mph');
    }
  });

  it('uses the strength exercises the user picked, on both strength days', () => {
    for (const date of ['2026-12-30', '2027-01-02', '2027-01-06']) {
      const steps = planFor(date).steps.join(' | ');
      for (const name of ['Split squats', 'Side lunges', 'Calf raises', 'Hamstring slides', 'Plank: 60 seconds']) {
        expect(steps, date).toContain(name);
      }
      expect(steps).not.toMatch(/deadlift|side plank|glute bridge/i);
    }
    expect(planFor('2026-12-30').steps[0]).toBe('1 round, body weight only');
    expect(planFor('2027-01-06').steps[0]).toMatch(/^2 rounds/);
  });

  it('has nothing after the season ends', () => {
    expect(planFor('2027-02-09').kind).toBe('over');
  });
});

describe('Mondays without a game', () => {
  const off = log({ '2027-01-18': 'nogame' });

  it('drops the soccer plan, the score prompt and the Tuesday reminder', () => {
    expect(hasGame('2027-01-18', [])).toBe(true);
    expect(hasGame('2027-01-18', off)).toBe(false);
    expect(planFor('2027-01-18', off).kind).toBe('recovery');
    expect(planFor('2027-01-19', off).steps).toHaveLength(1);
    expect(alertsForDay('2027-01-19', off, '18:00', false)).toEqual([]);
    expect(alertsForDay('2027-01-19', [], '18:00', false)).toHaveLength(1);
  });

  it('knows there was no game on December 28', () => {
    expect(hasGame('2026-12-28', [])).toBe(false);
    expect(alertsForDay('2026-12-29', [], '18:00', false)).toEqual([]);
  });

  it('does not hide that the last training day was a sick day', () => {
    expect(isComeback('2027-01-20', [...log({ '2027-01-17': 'sick' }), ...off])).toBe(true);
  });
});

describe('miss streak', () => {
  it('counts consecutive unexplained misses and skips Monday and Tuesday', () => {
    expect(missStreak('2026-12-30', [])).toBe(0);
    expect(missStreak('2027-01-06', log({ '2027-01-01': 'done' }))).toBe(2);
  });

  it('is reset by any reason, not only by exercise', () => {
    for (const status of ['done', 'mini', 'sick', 'hurt', 'busy', 'paused'] as const) {
      expect(missStreak('2027-01-08', log({ '2027-01-07': status })), status).toBe(0);
    }
  });
});

describe('two-week checkpoint', () => {
  it('asks for 8 of 10', () => {
    expect(checkpointProgress([])).toEqual({ done: 0, eligible: 10, target: 8 });
  });

  it('counts 5-minute days fully and removes sick, hurt and paused days', () => {
    const p = checkpointProgress(log({
      '2026-12-30': 'done', '2026-12-31': 'mini', '2027-01-01': 'sick', '2027-01-02': 'hurt',
      '2027-01-03': 'paused', '2027-01-06': 'busy',
    }));
    expect(p).toEqual({ done: 2, eligible: 7, target: 6 });
  });
});

describe('alerts', () => {
  const times = (date: string, c: Checkin[], time = '18:00') => alertsForDay(date, c, time, false).map((a) => a.time);

  it('reminds at the workout time, then checks in a few times', () => {
    const alerts = alertsForDay('2026-12-30', [], '08:00', false);
    expect(alerts.map((a) => a.time)).toEqual(['08:00', '12:00', '16:00', '19:30']);
    expect(alerts.some((a) => a.urgent)).toBe(false);
  });

  it('skips check-ins that would land within an hour of the start', () => {
    expect(times('2026-12-30', [], '11:30')).toEqual(['11:30', '16:00', '19:30']);
    expect(times('2026-12-30', [], '18:00')).toEqual(['18:00', '19:30']);
  });

  it('turns check-ins urgent only after two misses in a row', () => {
    expect(alertsForDay('2026-12-31', [], '08:00', false).some((a) => a.urgent)).toBe(false);
    expect(alertsForDay('2027-01-01', [], '08:00', false).map((a) => a.urgent)).toEqual([false, true, true, true]);
  });

  it('moves the reminder and drops everything before a later time', () => {
    const later = (t: string) => alertsForDay('2026-12-30', [], '08:00', false, t).map((a) => a.time);
    expect(later('10:00')).toEqual(['10:00', '12:00', '16:00', '19:30']);
    expect(later('18:00')).toEqual(['18:00', '19:30']);
    expect(later('20:00')).toEqual(['20:00']);
    expect(alertsForDay('2026-12-30', log({ '2026-12-30': 'done' }), '08:00', false, '18:00')).toEqual([]);
  });

  it('goes quiet as soon as anything is logged', () => {
    for (const status of ['done', 'busy', 'sick', 'paused'] as const) {
      expect(times('2027-01-01', log({ '2027-01-01': status })), status).toEqual([]);
    }
  });

  it('sends nothing after 9:30 pm, on game day, or out of season', () => {
    expect(times('2027-01-01', [], '21:00')).toEqual(['21:00']);
    expect(times('2027-01-04', [])).toEqual([]);
    expect(times('2027-02-10', [])).toEqual([]);
  });

  it('asks for scores on Tuesday morning until they are in', () => {
    expect(times('2027-01-05', [])).toEqual(['08:00']);
    expect(alertsForDay('2027-01-05', [], '18:00', true)).toEqual([]);
  });
});

describe('input validation', () => {
  it('accepts a later time only if it is ahead and before 9:30 pm', () => {
    expect(isLaterTime('10:00', '08:05')).toBe(true);
    expect(isLaterTime('21:30', '08:05')).toBe(true);
    for (const bad of ['08:05', '07:00', '21:31', '25:00', '', null]) expect(isLaterTime(bad, '08:05'), String(bad)).toBe(false);
  });

  it('accepts realistic extra activity only', () => {
    expect(isMinutes(85) && isMiles(5) && isMiles(3.1)).toBe(true);
    for (const bad of [0, -5, 601, 8.5, '85', null]) expect(isMinutes(bad), String(bad)).toBe(false);
    for (const bad of [0, -1, 101, NaN, '5', null]) expect(isMiles(bad), String(bad)).toBe(false);
  });

  it('rejects malformed and impossible dates', () => {
    expect(isValidDate('2027-01-06')).toBe(true);
    for (const bad of ['2027-02-30', '2027-1-6', '', null, 20270106]) expect(isValidDate(bad), String(bad)).toBe(false);
  });

  it('accepts only real 24-hour times and whole scores from 1 to 10', () => {
    expect(isValidTime('06:30')).toBe(true);
    for (const bad of ['24:00', '6:30', '18:60', null]) expect(isValidTime(bad), String(bad)).toBe(false);
    expect([1, 10].every(isScore)).toBe(true);
    for (const bad of [0, 11, 5.5, '5', null]) expect(isScore(bad), String(bad)).toBe(false);
  });
});
