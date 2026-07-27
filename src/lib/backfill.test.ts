import { describe, it, expect } from 'vitest';
import { dateRange, zonedTimeToUtc } from './dateRange';

// Round-trips the two halves of the add-entry flow that must agree on which day an entry
// belongs to:
//   1. POST /api/entries computes created_at from the selected date + current local time.
//   2. GET  /api/entries?date= filters rows to [local midnight, local midnight + 1 day).
// If these two ever disagree, a backfilled entry silently lands on the wrong day -- which
// is exactly the bug this covers. Both halves use the real dateRange.ts helpers.

/** Mirrors the POST handler's created_at computation for an explicitly-selected date. */
function computeCreatedAt(selectedDate: string, nowLocalTime: string, timezone: string): string {
  return zonedTimeToUtc(selectedDate, nowLocalTime, timezone).toISOString();
}

/** Mirrors the GET handler's day filter. */
function entryAppearsOnDay(createdAt: string, day: string, timezone: string): boolean {
  const { start, end } = dateRange(day, timezone);
  return createdAt >= start && createdAt < end;
}

function assertLandsOnlyOn(createdAt: string, expectedDay: string, timezone: string) {
  expect(entryAppearsOnDay(createdAt, expectedDay, timezone)).toBe(true);
  // Must not also appear on the neighbouring days.
  const [y, m, d] = expectedDay.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  expect(entryAppearsOnDay(createdAt, prev, timezone)).toBe(false);
  expect(entryAppearsOnDay(createdAt, next, timezone)).toBe(false);
}

describe('backfilling an entry into a past day', () => {
  it('lands on the selected day when added during the day (America/New_York)', () => {
    const createdAt = computeCreatedAt('2026-07-22', '14:30:00', 'America/New_York');
    assertLandsOnlyOn(createdAt, '2026-07-22', 'America/New_York');
  });

  it('lands on the selected day when added late at night, past UTC midnight', () => {
    // The regression case: adding at 10pm local means "now" in UTC is already the next
    // calendar day. The backfilled entry must still land on the day being viewed.
    const createdAt = computeCreatedAt('2026-07-22', '22:00:00', 'America/New_York');
    expect(createdAt).toBe('2026-07-23T02:00:00.000Z'); // next UTC day
    assertLandsOnlyOn(createdAt, '2026-07-22', 'America/New_York');
  });

  it('lands on the selected day across a month boundary', () => {
    const createdAt = computeCreatedAt('2026-06-30', '23:15:00', 'America/New_York');
    assertLandsOnlyOn(createdAt, '2026-06-30', 'America/New_York');
  });

  it('lands on the selected day for a UTC-positive timezone (Asia/Tokyo)', () => {
    // Tokyo is UTC+9, so early-morning local time is the *previous* UTC day.
    const createdAt = computeCreatedAt('2026-07-22', '01:00:00', 'Asia/Tokyo');
    expect(createdAt).toBe('2026-07-21T16:00:00.000Z'); // previous UTC day
    assertLandsOnlyOn(createdAt, '2026-07-22', 'Asia/Tokyo');
  });

  it('lands on the selected day when backfilling across a DST transition', () => {
    // Backfilled into a date in EST while "now" would be EDT -- the offset used must be
    // the one in effect on the selected date, not today's.
    const createdAt = computeCreatedAt('2026-01-15', '22:00:00', 'America/New_York');
    assertLandsOnlyOn(createdAt, '2026-01-15', 'America/New_York');
  });
});

describe('adding an entry into a future day', () => {
  it('lands on the selected future day, not today', () => {
    const createdAt = computeCreatedAt('2026-07-26', '09:00:00', 'America/New_York');
    assertLandsOnlyOn(createdAt, '2026-07-26', 'America/New_York');
  });

  it('lands on the selected day when added at a time that crosses UTC midnight', () => {
    const createdAt = computeCreatedAt('2026-07-26', '21:45:00', 'America/New_York');
    expect(createdAt).toBe('2026-07-27T01:45:00.000Z');
    assertLandsOnlyOn(createdAt, '2026-07-26', 'America/New_York');
  });
});

describe('every hour of a backfilled day lands on that day', () => {
  // Exhaustive sweep -- catches any offset handling that only works for part of the day.
  const timezones = ['America/New_York', 'America/Los_Angeles', 'Asia/Tokyo', 'UTC', 'Australia/Sydney'];
  for (const tz of timezones) {
    it(`holds for all 24 hours in ${tz}`, () => {
      for (let hour = 0; hour < 24; hour++) {
        const time = `${String(hour).padStart(2, '0')}:30:00`;
        const createdAt = computeCreatedAt('2026-07-22', time, tz);
        expect(entryAppearsOnDay(createdAt, '2026-07-22', tz), `${tz} @ ${time}`).toBe(true);
      }
    });
  }
});

describe('day notes carrier row', () => {
  // Saving day notes on a day with no food entries inserts a carrier row to hold them.
  // That row must not surface as a food card -- it previously stored the date string as
  // its text, so it rendered as an entry whose description was a date.
  const MEALS = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];

  function groupedEntries(entries: Array<{ meal: string; text: string }>) {
    const groups: Record<string, Array<{ meal: string; text: string }>> = {};
    for (const m of MEALS) groups[m] = [];
    for (const e of entries) {
      if (e.meal === 'Note') continue;
      const m = MEALS.includes(e.meal) ? e.meal : 'Snacks';
      groups[m].push(e);
    }
    return groups;
  }

  it('does not render a Note carrier row as a food card', () => {
    const groups = groupedEntries([
      { meal: 'Note', text: '' },
      { meal: 'Lunch', text: 'sandwich' },
    ]);
    expect(groups.Snacks).toHaveLength(0);
    expect(groups.Lunch.map(e => e.text)).toEqual(['sandwich']);
  });

  it('hides legacy Note rows that still have a date string as their text', () => {
    const groups = groupedEntries([{ meal: 'Note', text: '2026-07-22' }]);
    expect(Object.values(groups).flat()).toHaveLength(0);
  });

  it('still groups an unrecognized meal into Snacks', () => {
    const groups = groupedEntries([{ meal: 'Brunch', text: 'eggs' }]);
    expect(groups.Snacks.map(e => e.text)).toEqual(['eggs']);
  });
});
