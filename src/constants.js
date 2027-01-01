// -----------------------------------------------------------------------------
// Endpoints, pacing, bounds and the keys users store (manifest keys, device
// types, feature keys): the keys are forever, never rename them.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';

// The package name is the repository name; the version follows the Release
// workflow (package.json): never written by hand in the code.
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/** An open-data operator looks for this in its logs before blocking a client. */
export const USER_AGENT = `${pkg.name}/${pkg.version} (+https://github.com/LM1LC3N7/${pkg.name})`;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** The two feeds of UK-AIR: two separate lists of places. */
export const LEVELS = 'levels';
export const FORECAST = 'forecast';

/**
 * Per feed:
 *   url          the RSS file (one file for every place of the feed)
 *   maxBody      the most it may weigh once unpacked (88 KB and 1.7 MB seen)
 *   minWait      never two good reads closer than this, nor a read after a restart
 *   maxWait      the longest wait after a good read
 *   outageAfter  a failing feed is shown as down after 3 failures in a row AND
 *                this long without a good read
 */
export const FEEDS = {
  [LEVELS]: {
    url: 'https://uk-air.defra.gov.uk/assets/rss/current_site_levels.xml',
    maxBody: 2 * 1024 * 1024,
    minWait: HOUR, // the source publishes once an hour
    maxWait: 70 * MINUTE,
    outageAfter: 3 * HOUR,
  },
  [FORECAST]: {
    url: 'https://uk-air.defra.gov.uk/assets/rss/forecast.xml',
    maxBody: 8 * 1024 * 1024,
    minWait: 3 * HOUR, // one issue a day; only asked again when the new one is late
    maxWait: 27 * HOUR,
    outageAfter: 30 * HOUR,
  },
};

/** After a good read of the measurements: up to this much more, at random (homes spread out). */
export const LEVELS_SPREAD = 10 * MINUTE;
/**
 * An issue of the forecast is dated 06:00 UTC and was online at 04:16 UTC on
 * 2027-01-01. The next one is asked from 05:00 UTC the next day, plus up to 3
 * hours at random (homes spread out).
 */
export const FORECAST_NEXT = 23 * HOUR;
export const FORECAST_SPREAD = 3 * HOUR;

/** One download, body included. */
export const HTTP_TIMEOUT = 30_000;
/** The most of an error answer that is read (then dropped). */
export const MAX_ERROR_BODY = 64 * 1024;
/** The most items of a file that are looked at (218 and 5 886 on 2027-01-01). */
export const MAX_ITEMS = 20_000;
/** An item longer than this is not one of theirs (about 400 characters seen). */
export const MAX_ITEM_LENGTH = 4_000;

/** At most this many chosen places, per feed. */
export const MAX_STATIONS = 20;
export const MAX_PLACES = 10;

/** How often the integration checks what is due. */
export const TICK = MINUTE;

/**
 * A failed read: the next one waits 15 minutes, doubling at each failure in a
 * row up to 3 hours; never shorter than a Retry-After (capped to 6 hours).
 */
export const PAUSE_BASE = 15 * MINUTE;
export const PAUSE_GROWTH_MAX = 3 * HOUR;
export const PAUSE_MAX = 6 * HOUR;
/** Failures in a row before a feed may be shown as down. */
export const OUTAGE_FAILURES = 3;

/**
 * A measurement older than this is not current. The source dates it on the
 * hour and puts it online about 40 minutes later; the next one is read up to
 * 70 minutes after: a healthy station stays under 3 hours.
 */
export const LEVEL_STALE_AFTER = 3 * HOUR;
/** An issue of the forecast older than this is not used (one issue a day). */
export const FORECAST_STALE_AFTER = 48 * HOUR;
/**
 * How far ahead of the clock a date of the source may be. 90 minutes for a
 * measurement (were the feed to write UK summer time as "+0000"); 6 hours for
 * a forecast (dated 06:00, online before).
 */
export const LEVEL_FUTURE = 90 * MINUTE;
export const FORECAST_FUTURE = 6 * HOUR;
/** No date before this is believed (a zero epoch, a year 1900...). */
export const OLDEST_BELIEVED = Date.parse('2020-01-01T00:00:00Z');

/** The test and search buttons answer within this. */
export const ACTION_DEADLINE = 50_000;

/** The configuration could not be read from Gladys: tried again after 1 minute, doubling up to 30. */
export const CONFIG_RETRY_MIN = MINUTE;
export const CONFIG_RETRY_MAX = 30 * MINUTE;

/** /data: an unreadable file is read again after this, one read at a time. */
export const STORE_RETRY = 10_000;
/** /data: a state file larger than this is not read. */
export const MAX_STORE_BYTES = 1024 * 1024;
/** /data: the same for the copy of a feed (about 450 KB for the forecast). */
export const MAX_CACHE_BYTES = 4 * 1024 * 1024;
/** /data: a write is never awaited longer than this. */
export const STORE_WRITE_WAIT = 2_000;

/** The time zone of the days of the forecast and of the dates shown. */
export const TIME_ZONE = 'Europe/London';

/** The device types of the external ids (`ext:<selector>:<type>:<key>`). */
export const STATION = 'station';
export const PLACE = 'forecast';

/** Feature keys (part of the external ids: forever). */
export const FEATURES = {
  INDEX: 'index',
  BAND: 'band',
  MEASURED_AT: 'measured-at',
  DAYS: ['day-0', 'day-1', 'day-2', 'day-3', 'day-4'],
  SUMMARY: 'summary',
};

/** Manifest `actions` keys. */
export const ACTIONS = {
  TEST: 'test_connection',
  SEARCH_STATIONS: 'search_stations',
  SEARCH_PLACES: 'search_forecast_places',
};

/** Manifest `scene_triggers` keys. */
export const TRIGGERS = {
  POLLUTED: 'polluted_air',
  POLLUTED_FORECAST: 'polluted_air_forecast',
};
