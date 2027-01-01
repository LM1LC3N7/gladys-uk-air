// -----------------------------------------------------------------------------
// Dates in UK time, whatever the time zone of the container. Pure.
// A "day" is a string, "2027-01-01".
// -----------------------------------------------------------------------------

import { TIME_ZONE } from './constants.js';

const HOUR = 3_600_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const partsOf = (ms) =>
  Object.fromEntries(clock.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));

/** An instant -> the day in the UK. */
export function ukDay(ms) {
  const p = partsOf(ms);
  return `${p.year}-${p.month}-${p.day}`;
}

/** The instant a UK day starts: 00:00 UTC, or 23:00 UTC the day before in summer. */
export function dayStart(day) {
  const utc = Date.parse(`${day}T00:00:00Z`);
  return ukDay(utc - HOUR) === day ? utc - HOUR : utc;
}

/** Days from `from` to `to` (negative when `to` is before). */
export const daysBetween = (from, to) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / (24 * HOUR));

export const addDays = (day, n) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 24 * HOUR).toISOString().slice(0, 10);

/** "Fri". */
export const weekday = (day) => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];

/** "Fri 1 Jan". */
export const dayLabel = (day) =>
  `${weekday(day)} ${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

/** "2027-01-01 15:00 GMT" ("BST" in summer: never ambiguous). */
export function ukTime(ms) {
  const p = partsOf(ms);
  const wall = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  const summer = wall - ms > HOUR / 2;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} ${summer ? 'BST' : 'GMT'}`;
}

/**
 * The date of an item, "Fri, 01 Jan 2027 15:00:00 +0000" -> ms, else NaN. The
 * offset is required: without it the date would be read in the time zone of
 * the container.
 */
export function parseDate(text) {
  const match =
    typeof text === 'string'
      ? /^(?:[A-Z][a-z]{2}, )?(\d{1,2}) ([A-Z][a-z]{2}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(
          text.trim().replace(/ (GMT|UTC)$/, ' +0000'),
        )
      : null;
  const month = match ? MONTHS.indexOf(match[2]) : -1;
  if (month < 0) {
    return NaN;
  }
  const [d, y, h, m, s] = [1, 3, 4, 5, 6].map((i) => Number(match[i]));
  const ms = Date.UTC(y, month, d, h, m, s);
  // "31 Feb" or "25:00" would roll over to another date.
  const back = new Date(ms);
  if (back.getUTCDate() !== d || back.getUTCHours() !== h || m > 59 || s > 59) {
    return NaN;
  }
  const offset = (Number(match[8]) * 60 + Number(match[9])) * 60_000;
  return match[7] === '+' ? ms - offset : ms + offset;
}
