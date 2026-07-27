import { zonedTimeToUtc } from './dateRange';

/**
 * Convert a user's local date + edited time to a UTC ISO string.
 *
 * `editedTime` is wall-clock time in `timezone` (the user's *configured* timezone),
 * which is not necessarily the device's timezone -- someone travelling, or with a
 * device clock set elsewhere, must still get the time they typed. So the conversion
 * goes through zonedTimeToUtc rather than `new Date("YYYY-MM-DDThh:mm")`, which would
 * silently parse in the device's local timezone and ignore `timezone` entirely.
 */
export function localToUTCiso(
  originalCreatedAt: string,
  editedTime: string,       // "HH:MM"
  timezone: string
): string {
  const d = new Date(originalCreatedAt);
  const localDateStr = d.toLocaleDateString('en-CA', { timeZone: timezone });
  return zonedTimeToUtc(localDateStr, `${editedTime}:00`, timezone).toISOString();
}
