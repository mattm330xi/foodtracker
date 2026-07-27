import { describe, it, expect } from 'vitest';
import { localToUTCiso } from './timezone';

// `localToUTCiso` resolves the edited time against the timezone it is PASSED, not the
// timezone of the machine running it, so these assertions hold on any runner (a UTC CI
// box included). Do not reintroduce system-timezone-dependent expectations here.

describe('localToUTCiso', () => {
  it('preserves original UTC time when editTime matches original local time', () => {
    // Entry created at 2026-07-20T18:00:00Z (2 PM EDT)
    const original = '2026-07-20T18:00:00.000Z';
    const result = localToUTCiso(original, '14:00', 'America/New_York');
    expect(result).toBe('2026-07-20T18:00:00.000Z');
  });

  it('correctly shifts time when user changes the time', () => {
    const original = '2026-07-20T18:00:00.000Z';
    // User changes to 16:00 local (EDT = UTC-4) = 20:00 UTC
    const result = localToUTCiso(original, '16:00', 'America/New_York');
    expect(result).toBe('2026-07-20T20:00:00.000Z');
  });

  it('does NOT double-apply timezone offset (the original bug)', () => {
    const original = '2026-07-20T18:00:00.000Z';
    const result = localToUTCiso(original, '14:00', 'America/New_York');
    // The BUG would produce 2026-07-20T22:00:00.000Z (double offset by 4 hours)
    expect(result).not.toBe('2026-07-20T22:00:00.000Z');
    expect(result).toBe('2026-07-20T18:00:00.000Z');
  });

  it('round-trips correctly for any timezone', () => {
    const now = new Date();
    const utcStr = now.toISOString();
    // Read the wall clock in the SAME timezone we pass below, so this asserts the
    // round-trip rather than whatever timezone the machine running the tests is set to.
    const tz = 'America/New_York';
    const localH = parseInt(now.toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: tz }));
    const localM = parseInt(now.toLocaleString('en-US', { minute: 'numeric', timeZone: tz }));
    const editTime = `${String(localH).padStart(2, '0')}:${String(localM).padStart(2, '0')}`;
    const result = localToUTCiso(utcStr, editTime, 'America/New_York');
    const resultDate = new Date(result);
    const origDate = new Date(utcStr);
    expect(Math.abs(resultDate.getTime() - origDate.getTime())).toBeLessThan(60_000);
  });

  it('shifts by exactly the requested amount of hours', () => {
    const original = '2026-07-20T18:00:00.000Z';
    // Change from 14:00 EDT to 18:00 EDT — UTC should shift +4h
    const result = localToUTCiso(original, '18:00', 'America/New_York');
    expect(result).toBe('2026-07-20T22:00:00.000Z');
  });

  it('handles date boundary crossing in system timezone', () => {
    // Entry at 2026-07-20T04:30:00Z → local date is July 20
    // User changes to 23:00 EDT on July 20 → July 21 03:00 UTC
    const result = localToUTCiso('2026-07-20T04:30:00.000Z', '23:00', 'America/New_York');
    expect(result).toBe('2026-07-21T03:00:00.000Z');
  });

  // Regression: localToUTCiso used to parse the edited time with
  // `new Date("YYYY-MM-DDThh:mm")`, which resolves in the DEVICE's timezone and ignored
  // the `timezone` argument entirely. It looked correct only when the device happened to
  // match the configured timezone -- so it broke for anyone travelling (or on a UTC CI box).
  it('honours the timezone argument rather than the device timezone', () => {
    const original = '2026-07-20T18:00:00.000Z';
    // Same entry, same edited wall-clock time, three configured timezones.
    // Each must resolve using its OWN offset, independent of where this test runs.
    expect(localToUTCiso(original, '12:00', 'America/New_York')).toBe('2026-07-20T16:00:00.000Z'); // UTC-4
    expect(localToUTCiso(original, '12:00', 'UTC')).toBe('2026-07-20T12:00:00.000Z');              // UTC+0
    expect(localToUTCiso(original, '12:00', 'Asia/Tokyo')).toBe('2026-07-21T03:00:00.000Z');       // UTC+9
  });

  it('applies the correct offset on both sides of a DST transition', () => {
    // America/New_York: EST (UTC-5) in January, EDT (UTC-4) in July.
    expect(localToUTCiso('2026-01-15T12:00:00.000Z', '09:00', 'America/New_York')).toBe('2026-01-15T14:00:00.000Z');
    expect(localToUTCiso('2026-07-15T12:00:00.000Z', '09:00', 'America/New_York')).toBe('2026-07-15T13:00:00.000Z');
  });
});
