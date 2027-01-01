// -----------------------------------------------------------------------------
// What must survive a restart of the container, in JSON files under /data (the
// one writable volume):
//   uk-air-state.json     when each feed was last asked and may be asked again,
//                         every value already given to Gladys with its date,
//                         the places that had a value and their names, the last
//                         level told to the scenes
//   uk-air-levels.json    the list of stations (see mergeStations), compact
//   uk-air-forecast.json  a copy of the last good file of the forecast
//
// The files are data from a previous run, not trusted: everything is checked,
// every number bounded, and nothing of it is ever used as an object key
// (Maps only).
// -----------------------------------------------------------------------------

import * as fsPromises from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  FEEDS,
  FORECAST,
  LEVELS,
  LIST_MAX_AGE,
  MAX_ITEMS,
  MAX_STORE_BYTES,
  PAUSE_MAX,
  PLACE,
  SIZES_KEPT,
  STATION,
  STORE_WRITE_WAIT,
} from './constants.js';
import { BANDS, cleanText, fromRows, hasValue, toRows } from './feeds.js';
import { httpDate } from './http.js';

/**
 * The JSON file, read and written asynchronously.
 *
 * `load()` resolves `{ status, value?, code? }`, never throws:
 *   ok          the file was read: `value` is its JSON
 *   missing     no file (a first start)
 *   corrupt     a file that is not JSON (cut), or larger than `maxBytes`
 *   unreadable  the file is there but cannot be read now (EACCES, EIO, a
 *               directory...): never taken for an empty state
 *
 * `save(value)` writes atomically (a .tmp file, then a rename), one write at a
 * time, the last value wins; it resolves true once written, false on a failure
 * or when the write takes longer than STORE_WRITE_WAIT (it goes on behind).
 */
export class FileStore {
  constructor(
    path,
    { fs = fsPromises, logger, timers = globalThis, maxBytes = MAX_STORE_BYTES } = {},
  ) {
    this.path = path;
    this.fs = fs;
    this.logger = logger;
    this.timers = timers;
    this.maxBytes = maxBytes;
    this.queue = Promise.resolve();
    this.pending = undefined;
    this.warned = new Set();
  }

  warnOnce(kind, text) {
    if (!this.warned.has(kind)) {
      this.warned.add(kind);
      this.logger?.warn?.(text);
    }
  }

  async load() {
    try {
      const stat = await this.fs.stat(this.path);
      if (stat.isDirectory()) {
        return this.unreadable('EISDIR');
      }
      if (stat.size > this.maxBytes) {
        this.warnOnce('corrupt', 'State file too large: not read');
        return { status: 'corrupt' };
      }
      const text = await this.fs.readFile(this.path, 'utf8');
      if (Buffer.byteLength(text) > this.maxBytes) {
        this.warnOnce('corrupt', 'State file too large: not read');
        return { status: 'corrupt' };
      }
      try {
        return { status: 'ok', value: JSON.parse(text) };
      } catch {
        this.warnOnce('corrupt', 'State file corrupt (not JSON): starting from an empty state');
        return { status: 'corrupt' };
      }
    } catch (err) {
      if (err?.code === 'ENOENT') {
        return { status: 'missing' };
      }
      return this.unreadable(err?.code);
    }
  }

  unreadable(code) {
    const safe = /^[A-Z0-9_]{1,20}$/.test(String(code ?? '')) ? code : 'error';
    this.warnOnce(`read-${safe}`, `State file unreadable (${safe}): read again later`);
    return { status: 'unreadable', code: safe };
  }

  save(value) {
    this.pending = value;
    const write = this.queue.then(async () => {
      if (this.pending === undefined) {
        return true;
      }
      const next = this.pending;
      this.pending = undefined;
      try {
        await this.fs.mkdir(dirname(this.path), { recursive: true });
        const tmp = `${this.path}.tmp`;
        await this.fs.writeFile(tmp, JSON.stringify(next));
        await this.fs.rename(tmp, this.path);
        return true;
      } catch (err) {
        this.warnOnce('write', `State file not written (${err?.code ?? 'error'}): kept in memory`);
        return false;
      }
    });
    this.queue = write.catch(() => false);
    return bounded(write, STORE_WRITE_WAIT, this.timers);
  }

  /** Waits for the writes in progress, never longer than STORE_WRITE_WAIT. */
  flush() {
    return bounded(this.queue, STORE_WRITE_WAIT, this.timers);
  }
}

/** `promise`, or false once `ms` passed. */
function bounded(promise, ms, timers) {
  let timer;
  const late = new Promise((resolve) => {
    timer = timers.setTimeout(() => resolve(false), ms);
  });
  return Promise.race([promise, late]).finally(() => timers.clearTimeout(timer));
}

/** A storage in memory (tests): the same interface as FileStore. */
export function memoryStore(initial, { status } = {}) {
  let value = initial;
  return {
    writes: 0,
    get value() {
      return value;
    },
    async load() {
      if (status) {
        return { status };
      }
      return value === undefined ? { status: 'missing' } : { status: 'ok', value };
    },
    async save(next) {
      this.writes += 1;
      value = JSON.parse(JSON.stringify(next));
      return true;
    },
    async flush() {
      return true;
    },
  };
}

// --- The state, checked -------------------------------------------------------------

/** Places remembered, chosen now or before: more are dropped. */
const MAX_KNOWN = 200;
/** Names remembered for a place, the last ones. */
const MAX_NAMES = 5;
/** A text given to Gladys is not longer than this (70 characters for a summary). */
const MAX_VALUE = 300;

const time = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const pairs = (v, max) =>
  (Array.isArray(v) ? v.slice(0, max) : []).filter((e) => Array.isArray(e) && e.length === 2);
const TARGET_ID = new RegExp(`^(${STATION}|${PLACE}):[a-z0-9_-]{1,80}$`);
const isTargetId = (v) => typeof v === 'string' && TARGET_ID.test(v);
const isRank = (v) => Number.isInteger(v) && v >= 0 && v < BANDS.length;
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** The pacing of a feed (wall clock): `dueAt`, when it may be asked again. */
const emptyPace = () => ({ askedAt: 0, dueAt: 0, okAt: 0, streak: 0, failingSince: 0 });

export function emptyState() {
  return {
    feeds: new Map([
      [LEVELS, emptyPace()],
      [FORECAST, emptyPace()],
    ]),
    /** feature external id -> { at, value }, the last one given to Gladys */
    published: new Map(),
    /** target id -> names, the last one at the end, for every place that had a value once */
    known: new Map(),
    /** target id -> { at, rank, told } (station) or { day, today, tomorrow } (forecast) */
    alerts: new Map(),
  };
}

/** `name` is the name of the place now; the ones it had before are kept. */
export const withName = (names, name) =>
  [...(names ?? []).filter((n) => n !== name), name].slice(-MAX_NAMES);

/** An alert read back, or null. */
function alertOf(id, raw) {
  if (id.startsWith(`${STATION}:`)) {
    return time(raw?.at) && isRank(raw.rank)
      ? { at: raw.at, rank: raw.rank, told: isRank(raw.told) ? raw.told : raw.rank }
      : null;
  }
  return isDay(raw?.day) && isRank(raw.today) && isRank(raw.tomorrow)
    ? { day: raw.day, today: raw.today, tomorrow: raw.tomorrow }
    : null;
}

/**
 * A persisted state -> the state, every part checked. A date in the future (a
 * clock set back, an edited file) is brought back, so it never stops a feed.
 */
export function loadState(raw, now) {
  const state = emptyState();
  if (!raw || typeof raw !== 'object' || raw.v !== 1) {
    return state;
  }
  for (const [kind, pace] of pairs(raw.feeds, 2)) {
    if (state.feeds.has(kind) && pace && typeof pace === 'object') {
      const longest = Math.max(FEEDS[kind].maxWait, PAUSE_MAX);
      state.feeds.set(kind, {
        askedAt: Math.min(time(pace.askedAt), now),
        dueAt: Math.min(time(pace.dueAt), now + longest),
        okAt: Math.min(time(pace.okAt), now),
        streak: Math.min(20, Math.floor(time(pace.streak))),
        failingSince: Math.min(time(pace.failingSince), now),
      });
    }
  }
  for (const [fid, last] of pairs(raw.published, MAX_KNOWN * 6)) {
    if (
      typeof fid === 'string' &&
      /^ext:[a-z0-9-]{1,60}:[a-z]{1,10}:[a-z0-9_-]{1,80}:[a-z0-9-]{1,20}$/.test(fid) &&
      time(last?.at)
    ) {
      const { at, value } = last;
      const valid =
        Number.isFinite(value) || (typeof value === 'string' && value.length <= MAX_VALUE);
      state.published.set(fid, { at, value: valid ? value : undefined });
    }
  }
  for (const [id, raws] of pairs(raw.known, MAX_KNOWN)) {
    const names = (Array.isArray(raws) ? raws.slice(-MAX_NAMES) : [])
      .map((name) => cleanText(name))
      .filter(Boolean);
    if (isTargetId(id) && names.length > 0) {
      state.known.set(id, names);
    }
  }
  for (const [id, alert] of pairs(raw.alerts, MAX_KNOWN)) {
    const checked = isTargetId(id) ? alertOf(id, alert) : null;
    if (checked) {
      state.alerts.set(id, checked);
    }
  }
  return state;
}

/** The state -> plain JSON. */
export const saveState = (state) => ({
  v: 1,
  feeds: [...state.feeds],
  published: [...state.published],
  known: [...state.known],
  alerts: [...state.alerts],
});

// --- The copy of a feed --------------------------------------------------------------

/** `{ entries, lastModified }`, plus the rest of mergeStations for the stations -> plain JSON. */
export const saveCopy = (kind, data) => ({
  v: 1,
  lastModified: data.lastModified,
  ...(kind === LEVELS ? { at: data.at, complete: data.complete, sizes: data.sizes } : {}),
  rows: toRows(kind, data.entries),
});

/** The copy of a feed read back, or null when it holds nothing usable (or a list too old). */
export function loadCopy(kind, raw, now) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1) {
    return null;
  }
  if (kind === LEVELS && !(now - time(raw.at) <= LIST_MAX_AGE)) {
    return null;
  }
  const entries = fromRows(kind, raw.rows, now);
  if (![...entries.values()].some(hasValue)) {
    return null;
  }
  const copy = { entries, lastModified: httpDate(raw.lastModified) };
  return kind === LEVELS
    ? {
        ...copy,
        complete: raw.complete === true,
        sizes: (Array.isArray(raw.sizes) ? raw.sizes : [])
          .filter((n) => Number.isInteger(n) && n > 0 && n <= MAX_ITEMS)
          .slice(-SIZES_KEPT),
        at: Math.min(raw.at, now),
      }
    : copy;
}
