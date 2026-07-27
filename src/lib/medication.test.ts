import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mirrors the medication endpoint's storage: a per-user set of local date strings.
// Medication is a property of the day, not an instant, so there is deliberately no
// timestamp bucketing here -- the YYYY-MM-DD the user sees is the key.
function createStore() {
  const rows = new Set<string>();
  const key = (userId: number, date: string) => `${userId}|${date}`;
  return {
    rows,
    setTaken(userId: number, date: string, taken: boolean) {
      if (taken) rows.add(key(userId, date));
      else rows.delete(key(userId, date));
    },
    isTaken(userId: number, date: string) {
      return rows.has(key(userId, date));
    },
    datesInMonth(userId: number, month: string) {
      return [...rows]
        .filter(r => r.startsWith(`${userId}|${month}-`))
        .map(r => r.split('|')[1])
        .sort();
    },
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

describe('medication toggle', () => {
  let store: ReturnType<typeof createStore>;
  beforeEach(() => { store = createStore(); });

  it('defaults to not taken', () => {
    expect(store.isTaken(1, '2026-07-22')).toBe(false);
  });

  it('marks a day as taken', () => {
    store.setTaken(1, '2026-07-22', true);
    expect(store.isTaken(1, '2026-07-22')).toBe(true);
  });

  it('toggles back off', () => {
    store.setTaken(1, '2026-07-22', true);
    store.setTaken(1, '2026-07-22', false);
    expect(store.isTaken(1, '2026-07-22')).toBe(false);
  });

  it('is idempotent -- marking taken twice keeps a single day marked', () => {
    store.setTaken(1, '2026-07-22', true);
    store.setTaken(1, '2026-07-22', true);
    expect(store.datesInMonth(1, '2026-07')).toEqual(['2026-07-22']);
  });

  it('unmarking a day that was never marked is a no-op', () => {
    store.setTaken(1, '2026-07-22', false);
    expect(store.datesInMonth(1, '2026-07')).toEqual([]);
  });

  it('only affects the day it was set on', () => {
    store.setTaken(1, '2026-07-22', true);
    expect(store.isTaken(1, '2026-07-21')).toBe(false);
    expect(store.isTaken(1, '2026-07-23')).toBe(false);
  });

  it('scopes medication to the user who set it', () => {
    store.setTaken(1, '2026-07-22', true);
    expect(store.isTaken(2, '2026-07-22')).toBe(false);
  });

  it('persists independently for past, present and future days (backfill)', () => {
    store.setTaken(1, '2026-07-20', true); // backfilled past day
    store.setTaken(1, '2026-07-26', true); // future day
    expect(store.datesInMonth(1, '2026-07')).toEqual(['2026-07-20', '2026-07-26']);
  });
});

describe('medication month lookup (calendar dots)', () => {
  let store: ReturnType<typeof createStore>;
  beforeEach(() => { store = createStore(); });

  it('returns only the requested month', () => {
    store.setTaken(1, '2026-06-30', true);
    store.setTaken(1, '2026-07-01', true);
    store.setTaken(1, '2026-07-31', true);
    store.setTaken(1, '2026-08-01', true);
    expect(store.datesInMonth(1, '2026-07')).toEqual(['2026-07-01', '2026-07-31']);
  });

  it('includes the first and last day of the month', () => {
    store.setTaken(1, '2026-02-01', true);
    store.setTaken(1, '2026-02-28', true);
    expect(store.datesInMonth(1, '2026-02')).toEqual(['2026-02-01', '2026-02-28']);
  });

  it('returns an empty list for a month with nothing marked', () => {
    expect(store.datesInMonth(1, '2026-07')).toEqual([]);
  });

  it('does not leak other users days into the month view', () => {
    store.setTaken(1, '2026-07-10', true);
    store.setTaken(2, '2026-07-11', true);
    expect(store.datesInMonth(1, '2026-07')).toEqual(['2026-07-10']);
  });
});

describe('medication input validation', () => {
  it('accepts a well-formed date', () => {
    expect(DATE_RE.test('2026-07-22')).toBe(true);
  });

  it('rejects malformed dates', () => {
    for (const bad of ['2026-7-22', '07-22-2026', '2026-07-22T00:00:00Z', '', 'today']) {
      expect(DATE_RE.test(bad), bad).toBe(false);
    }
  });

  it('accepts a well-formed month and rejects malformed ones', () => {
    expect(MONTH_RE.test('2026-07')).toBe(true);
    for (const bad of ['2026-7', '2026', '2026-07-22', '']) {
      expect(MONTH_RE.test(bad), bad).toBe(false);
    }
  });
});
