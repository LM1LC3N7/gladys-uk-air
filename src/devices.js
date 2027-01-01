// -----------------------------------------------------------------------------
// The Gladys devices of the chosen places and their current values. Pure.
//
// A target is a chosen place: { type: 'station' | 'forecast', key, name }.
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES as CAT,
  DEVICE_FEATURE_TYPES as TYPES,
} from '@gladysassistant/integration-sdk';
import {
  FEATURES,
  FORECAST_FUTURE,
  FORECAST_STALE_AFTER,
  LEVEL_FUTURE,
  LEVEL_STALE_AFTER,
  STATION,
} from './constants.js';
import { BANDS, isIndex, rankOf } from './feeds.js';
import { addDays, dayLabel, dayStart, daysBetween, ukDay, ukTime } from './time.js';

// No unit: the only one of the category is "AQI", and this index (1 to 10) is
// not the US AQI (0 to 500).
const index = (key, name) => ({
  key,
  name,
  category: CAT.AIRQUALITY_SENSOR,
  type: TYPES.AIRQUALITY_SENSOR.AQI,
  min: 1,
  max: 10,
  keep_history: true,
});
const text = (key, name) => ({
  key,
  name,
  category: CAT.TEXT,
  type: TYPES.TEXT.TEXT,
  min: 0,
  max: 0,
  keep_history: false,
});

const STATION_FEATURES = [
  index(FEATURES.INDEX, 'Air pollution index (1-10)'),
  text(FEATURES.BAND, 'Air pollution band'),
  text(FEATURES.MEASURED_AT, 'Measured at (UK time)'),
];
const DAY_NAMES = ['today', 'tomorrow', 'in 2 days', 'in 3 days', 'in 4 days'];
const PLACE_FEATURES = [
  ...FEATURES.DAYS.map((key, n) => index(key, `Pollution forecast ${DAY_NAMES[n]} (1-10)`)),
  text(FEATURES.SUMMARY, 'Pollution forecast, day by day'),
];

export const idsOf = (gladys, target) => gladys.externalIds(target.type, target.key);

export function deviceOf(gladys, target) {
  const ids = idsOf(gladys, target);
  const station = target.type === STATION;
  return {
    name: station ? `Air pollution ${target.name}` : `Air pollution forecast ${target.name}`,
    external_id: ids.device,
    // The integration reads UK-AIR at its own pace: Gladys has nothing to poll.
    should_poll: false,
    features: (station ? STATION_FEATURES : PLACE_FEATURES).map(({ key, ...feature }) => ({
      ...feature,
      external_id: ids.feature(key),
      read_only: true,
      has_feedback: false,
    })),
  };
}

/** The index of a station is known and recent enough to be current. */
export const currentLevel = (entry, now) =>
  Boolean(entry) &&
  isIndex(entry.index) &&
  entry.time <= now + LEVEL_FUTURE &&
  now - entry.time <= LEVEL_STALE_AFTER;

/**
 * The days of a forecast from today (UK) on, when the issue is recent enough:
 * `{ today, issueDay, days: [today, tomorrow, ...] }`, else null. After
 * midnight the days move on by one, without waiting for the new issue.
 */
export function currentForecast(entry, now) {
  if (
    !entry?.issue ||
    entry.issue > now + FORECAST_FUTURE ||
    now - entry.issue > FORECAST_STALE_AFTER
  ) {
    return null;
  }
  const today = ukDay(now);
  const issueDay = ukDay(entry.issue);
  const passed = daysBetween(issueDay, today);
  const days = passed < 0 ? [] : entry.days.slice(passed, passed + FEATURES.DAYS.length);
  return days.some(isIndex) ? { today, issueDay, days } : null;
}

/**
 * The current values of a target: `[feature key, { state } | { text }, time]`.
 * `time` only grows: the measurement; for a forecast its issue, or the start
 * of the UK day once the days moved on. Nothing for an unknown value.
 */
export function valuesOf(target, entry, now) {
  if (target.type === STATION) {
    return currentLevel(entry, now)
      ? [
          [FEATURES.INDEX, { state: entry.index }, entry.time],
          [FEATURES.BAND, { text: BANDS[rankOf(entry.index)].label }, entry.time],
          [FEATURES.MEASURED_AT, { text: ukTime(entry.time) }, entry.time],
        ]
      : [];
  }
  const forecast = currentForecast(entry, now);
  if (!forecast) {
    return [];
  }
  const time = Math.max(entry.issue, dayStart(forecast.today));
  const values = [];
  const summary = [];
  for (const [n, value] of forecast.days.entries()) {
    if (isIndex(value)) {
      values.push([FEATURES.DAYS[n], { state: value }, time]);
      summary.push(`${dayLabel(addDays(forecast.today, n))}: ${value}`);
    }
  }
  values.push([FEATURES.SUMMARY, { text: summary.join(', ') }, time]);
  return values;
}
