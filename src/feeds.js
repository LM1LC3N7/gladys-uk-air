// -----------------------------------------------------------------------------
// The two RSS files of UK-AIR -> plain entries. Pure: `now` is a parameter.
//
// The values are in the HTML of each description. The reading is strict: a
// line that is not exactly the expected one is an unknown value, never a
// guess, never 0. Everything read is data, never an object key (Maps only).
//
// A station:  { key: 'acth', code: 'ACTH', name, lat, lon, index, time }
//             index 1 to 10, or null (unknown); time in ms
//             missed: whole files in a row without it (absent: 0)
// A place:    { key: 'york-1a2b3c', raw: 'YORK', name: 'York', lat, lon,
//               issue, days: [2, 2, null, 3, 3] }
//             days[0] is the UK day of `issue` (ms)
// lat and lon are null when the position cannot be read.
// -----------------------------------------------------------------------------

import { createHash } from 'node:crypto';
import { searchable } from './config.js';
import {
  ABSENT_READS,
  FORECAST,
  FORECAST_FUTURE,
  LEVELS,
  LEVEL_FUTURE,
  LIST_MAX_AGE,
  LIST_MAX_STATIONS,
  MAX_ITEMS,
  MAX_ITEM_LENGTH,
  OLDEST_BELIEVED,
  SIZES_KEPT,
  SMALL_FILE,
} from './constants.js';
import { addDays, parseDate, ukDay, weekday } from './time.js';

// --- The Daily Air Quality Index ------------------------------------------------------

/** The bands of the index, by rank: 1-3, 4-6, 7-9, 10. */
export const BANDS = [
  { key: 'low', label: 'Low', min: 1, max: 3 },
  { key: 'moderate', label: 'Moderate', min: 4, max: 6 },
  { key: 'high', label: 'High', min: 7, max: 9 },
  { key: 'very_high', label: 'Very High', min: 10, max: 10 },
];

/** The rank of an index in BANDS (0 to 3); -1 when it is not an index. */
export const rankOf = (index) => BANDS.findIndex((b) => index >= b.min && index <= b.max);

export const isIndex = (v) => Number.isInteger(v) && v >= 1 && v <= 10;

// --- Text ------------------------------------------------------------------------------

const ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['deg', '\u00b0'],
  ['acute', '\u00b4'],
  ['nbsp', ' '],
]);

/** The entities of the two files (an unknown one stays as written). */
export function decode(text) {
  return text.replace(/&(#\d{1,7}|#x[0-9a-fA-F]{1,6}|[a-z]{2,8});/g, (all, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return ENTITIES.get(name) ?? all;
  });
}

/** A printable string: control characters removed, trimmed, bounded. */
export function cleanText(value, max = 80) {
  if (typeof value !== 'string') {
    return '';
  }
  return value
    .slice(0, max * 4)
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\s]+/gu, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/** The names of the forecast are in capitals: "ST._ALBANS" -> "St. Albans". */
export function placeName(raw) {
  return cleanText(raw.replace(/_/g, ' '))
    .toLowerCase()
    .replace(/(^|[\s\-(/.])(\p{L})/gu, (_, before, letter) => before + letter.toUpperCase());
}

/**
 * The forecast gives no code: the key comes from the name, with a short hash
 * of its exact spelling ("GREAT YARMOUTH" and "GREAT_YARMOUTH" are two places).
 */
export function placeKey(raw) {
  const slug = searchable(raw).replace(/ /g, '-').slice(0, 50);
  return `${slug}-${createHash('sha256').update(raw).digest('hex').slice(0, 6)}`;
}

// --- One item --------------------------------------------------------------------------

/** What is between <tag> and </tag>, CDATA opened; undefined when absent. */
function tag(item, name) {
  const open = `<${name}>`;
  const start = item.indexOf(open);
  const end = item.indexOf(`</${name}>`, start);
  if (start < 0 || end < 0) {
    return undefined;
  }
  const text = item.slice(start + open.length, end).trim();
  return text.startsWith('<![CDATA[') && text.endsWith(']]>') ? text.slice(9, -3) : decode(text);
}

const DMS = String.raw`(\d{1,3})\u00b0 ?(\d{1,2})\u00b4 ?(\d{1,2}(?:\.\d{1,4})?)"`;
const POSITION = new RegExp(`^Location: ${DMS}([NS]) {1,10}${DMS}([EW])$`);

/** "Location: 55°47´31.78"N    3°14´34.44"W" -> decimal degrees in the UK, else nulls. */
function position(text) {
  const m = POSITION.exec(text);
  if (m) {
    const degrees = (d, min, s) =>
      Number(min) < 60 && Number(s) <= 60 ? Number(d) + Number(min) / 60 + Number(s) / 3600 : NaN;
    const lat = degrees(m[1], m[2], m[3]) * (m[4] === 'N' ? 1 : -1);
    const lon = degrees(m[5], m[6], m[7]) * (m[8] === 'E' ? 1 : -1);
    if (lat > 48 && lat < 62 && lon > -12 && lon < 4) {
      return { lat: Number(lat.toFixed(4)), lon: Number(lon.toFixed(4)) };
    }
  }
  return { lat: null, lon: null };
}

/** The lines of a description: <br /> are line breaks, entities decoded. */
const linesOf = (description) =>
  (description ?? '').split(/<br ?\/?>/).map((line) => decode(line).trim());

/**
 * "Current Pollution level is Low at index 2" -> 2. The level comes from the
 * number: the official bands follow from it, so a new wording must not lose an
 * alert; it is given to `onWording`. A known band that contradicts the number,
 * or any other line, is unknown (null).
 */
export function readIndex(line, onWording = () => {}) {
  const m = /^Current Pollution level is (\S.{0,39}) at index (\d{1,2})$/i.exec(line ?? '');
  const index = m ? Number(m[2]) : NaN;
  if (!isIndex(index)) {
    return null;
  }
  const wording = cleanText(m[1]);
  const known = BANDS.findIndex((b) => b.label.toLowerCase() === wording.toLowerCase());
  if (known < 0) {
    onWording(wording);
    return index;
  }
  return known === rankOf(index) ? index : null;
}

/**
 * "Fri: 2 Sat: 2 Sun: 2 Mon: 2 Tue: 3" -> [2, 2, 2, 2, 3]. The days must
 * follow each other from `first` (the day of the issue), 7 at most; else the
 * whole line is unknown (null): a value is never put on the wrong day. A value
 * that is not an index (1 to 10) is null.
 */
export function readDays(line, first) {
  const words = (line ?? '').split(/\s+/).filter(Boolean);
  const days = [];
  for (let i = 0; i < words.length; i += 2) {
    if (i >= 14 || words[i] !== `${weekday(addDays(first, i / 2))}:`) {
      return null;
    }
    const value = /^\d{1,2}$/.test(words[i + 1] ?? '') ? Number(words[i + 1]) : NaN;
    days.push(isIndex(value) ? value : null);
  }
  return days.length > 0 ? days : null;
}

const believable = (time, now, ahead) =>
  Number.isFinite(time) && time >= OLDEST_BELIEVED && time <= now + ahead;

function readStation(item, now, onWording) {
  const code = /[?&]f_site_id=([A-Za-z0-9_-]{1,12})(?:&|$)/.exec(tag(item, 'link') ?? '')?.[1];
  const name = cleanText(tag(item, 'title'));
  if (!code || !name) {
    return null;
  }
  const lines = linesOf(tag(item, 'description'));
  const time = parseDate(tag(item, 'pubDate'));
  const dated = believable(time, now, LEVEL_FUTURE);
  return {
    key: code.toLowerCase(),
    code: code.toUpperCase(),
    name,
    ...position(lines[0]),
    index: dated && lines.length === 2 ? readIndex(lines[1], onWording) : null,
    time: dated ? time : 0,
  };
}

function readPlace(item, now) {
  const raw = cleanText(tag(item, 'title'));
  if (!searchable(raw)) {
    return null;
  }
  const lines = linesOf(tag(item, 'description'));
  const issue = parseDate(tag(item, 'pubDate'));
  const dated = believable(issue, now, FORECAST_FUTURE);
  const expected = lines.length === 3 && /^index levels are forecast to be$/i.test(lines[1]);
  return {
    key: placeKey(raw),
    raw,
    name: placeName(raw),
    ...position(lines[0]),
    issue: dated ? issue : 0,
    days: (dated && expected && readDays(lines[2], ukDay(issue))) || [],
  };
}

/**
 * Places shown under the same name ("GREAT YARMOUTH" and "GREAT_YARMOUTH") take
 * their exact spelling as their name, so that each can be told and chosen.
 */
function tellApart(entries) {
  const byName = new Map();
  for (const entry of entries.values()) {
    byName.set(entry.name, [...(byName.get(entry.name) ?? []), entry]);
  }
  for (const twins of byName.values()) {
    if (twins.length > 1) {
      for (const entry of twins) {
        entry.name = entry.raw;
      }
    }
  }
  return entries;
}

// --- The files -------------------------------------------------------------------------

/** An entry with at least one value that can be used. */
export const hasValue = (entry) =>
  Boolean(entry) && (entry.days ? entry.days.some(isIndex) : isIndex(entry.index));

/**
 * A file -> Map(key -> entry). Throws when it is not the whole RSS file, or
 * holds no usable value at all (a fault of the source, never "no pollution").
 * `onWording` gets each level written with unknown words.
 */
export function parseFeed(kind, text, now, onWording) {
  const body = text.trim();
  if (!/^(?:\ufeff)?(?:<\?xml[^>]{0,200}\?>\s{0,100})?<rss[\s>]/.test(body)) {
    throw new Error('not an RSS file');
  }
  if (!body.endsWith('</rss>')) {
    throw new Error('cut file');
  }
  const read = { [LEVELS]: readStation, [FORECAST]: readPlace }[kind];
  const entries = new Map();
  let usable = false;
  let at = 0;
  for (let n = 0; n < MAX_ITEMS; n += 1) {
    const start = body.indexOf('<item>', at);
    const end = start < 0 ? -1 : body.indexOf('</item>', start);
    if (end < 0) {
      break;
    }
    at = end + 7;
    const entry =
      end - start <= MAX_ITEM_LENGTH ? read(body.slice(start + 6, end), now, onWording) : null;
    // Twice the same place: the first one that says something.
    if (entry && !hasValue(entries.get(entry.key))) {
      entries.set(entry.key, entry);
      usable ||= hasValue(entry);
    }
  }
  if (!usable) {
    throw new Error('no usable value in the file');
  }
  return kind === FORECAST ? tellApart(entries) : entries;
}

/** The station is no longer published: absent for 24 hours at least (see ABSENT_READS). */
export const isRemoved = (entry) => (entry?.missed ?? 0) >= ABSENT_READS;

/**
 * A new file of the stations put into the list kept so far, as a partial file
 * (see SIZES_KEPT) must not empty it. A station that is not in the file stays,
 * with its last value and its date, until it is removed. `known` (key -> name):
 * the chosen stations, followed even when the list never held them.
 *
 * `previous` and the result: { entries, complete, sizes, at }
 *   complete  a whole file is in it: names may be looked up in it
 *   sizes     the number of stations of the last files
 *   at        when the last file was read (wall clock)
 */
export function mergeStations(previous, file, known, now) {
  const before = previous && now - previous.at <= LIST_MAX_AGE ? previous : undefined;
  const sizes = [...(before?.sizes ?? []), file.size].slice(-SIZES_KEPT);
  const partial =
    file.size < Math.max(...sizes) / 2 || (sizes.length < SIZES_KEPT && file.size < SMALL_FILE);
  const absent = new Map(
    [...known].map(([key, name]) => [
      key,
      { key, code: key.toUpperCase(), name, lat: null, lon: null, index: null, time: 0 },
    ]),
  );
  for (const [key, entry] of before?.entries ?? []) {
    absent.set(key, entry);
  }
  const all = [...file.values()];
  for (const [key, entry] of absent) {
    const missed = Math.min(ABSENT_READS, (entry.missed ?? 0) + (partial ? 0 : 1));
    if (!file.has(key) && (missed < ABSENT_READS || known.has(key))) {
      all.push({ ...entry, missed });
    }
  }
  if (all.length > LIST_MAX_STATIONS) {
    // The chosen stations first, then those of the file, then the last seen.
    const order = (e) => (known.has(e.key) ? -1 : (e.missed ?? 0));
    all.sort((a, b) => order(a) - order(b));
  }
  return {
    entries: new Map(all.slice(0, LIST_MAX_STATIONS).map((e) => [e.key, e])),
    complete: !partial || before?.complete === true,
    sizes,
    at: now,
  };
}

// --- The copy kept in /data ------------------------------------------------------------

/** The entries -> compact rows. */
export const toRows = (kind, entries) =>
  [...entries.values()].map((e) =>
    kind === LEVELS
      ? [e.code, e.name, e.lat, e.lon, e.index, e.time, e.missed ?? 0]
      : [e.raw, e.lat, e.lon, e.issue, e.days],
  );

const coordinate = (v) => (typeof v === 'number' && Math.abs(v) <= 90 ? v : null);

/** Rows read back from /data, every part checked -> Map(key -> entry). */
export function fromRows(kind, rows, now) {
  const entries = new Map();
  const max = kind === LEVELS ? LIST_MAX_STATIONS : MAX_ITEMS;
  for (const row of Array.isArray(rows) ? rows.slice(0, max) : []) {
    if (!Array.isArray(row)) {
      continue;
    }
    if (kind === LEVELS) {
      const [code, rawName, lat, lon, index, time, missed] = row;
      const name = cleanText(rawName);
      if (typeof code === 'string' && /^[A-Z0-9_-]{1,12}$/.test(code) && name) {
        const dated = believable(time, now, LEVEL_FUTURE);
        entries.set(code.toLowerCase(), {
          key: code.toLowerCase(),
          code,
          name,
          lat: coordinate(lat),
          lon: coordinate(lon),
          index: dated && isIndex(index) ? index : null,
          time: dated ? time : 0,
          ...(Number.isInteger(missed) && missed > 0
            ? { missed: Math.min(ABSENT_READS, missed) }
            : {}),
        });
      }
    } else {
      const [rawName, lat, lon, issue, days] = row;
      const raw = cleanText(rawName);
      if (searchable(raw)) {
        const dated = believable(issue, now, FORECAST_FUTURE);
        entries.set(placeKey(raw), {
          key: placeKey(raw),
          raw,
          name: placeName(raw),
          lat: coordinate(lat),
          lon: coordinate(lon),
          issue: dated ? issue : 0,
          days:
            dated && Array.isArray(days)
              ? days.slice(0, 7).map((v) => (isIndex(v) ? v : null))
              : [],
        });
      }
    }
  }
  return kind === FORECAST ? tellApart(entries) : entries;
}

// --- Finding a place ---------------------------------------------------------------------

/** The names of an entry: the one of the file, then those it had before (`former`). */
const namesOf = (e) => [e.name, ...(e.former ?? [])];

/** The entries whose name (or code) holds every word of the query. */
export function searchEntries(entries, query) {
  const words = searchable(query).split(' ').filter(Boolean);
  return words.length === 0
    ? []
    : entries.filter((e) => {
        return namesOf(e).some((name) => {
          const haystack = ` ${searchable(`${e.code ?? ''} ${name}`)}`;
          return words.every((w) => haystack.includes(` ${w}`));
        });
      });
}

/**
 * The one entry a text names exactly: its code, its exact name, its name less
 * the signs. Two entries for the same text: none, never one at random.
 */
export function exactEntry(entries, text) {
  const lower = text.toLowerCase();
  const plain = searchable(text);
  for (const same of [
    (e) => e.key === lower,
    (e) => [e.raw ?? e.name, ...(e.former ?? [])].some((n) => n.toLowerCase() === lower),
    (e) => namesOf(e).some((n) => searchable(n) === plain),
  ]) {
    const found = entries.filter(same);
    if (found.length === 1) {
      return found[0];
    }
  }
  return undefined;
}

/** Kilometres between two positions (haversine). */
export function distance(a, b) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The `count` entries nearest to a position: [{ entry, km }]. */
export const nearest = (entries, from, count) =>
  entries
    .filter((e) => e.lat !== null && e.lon !== null)
    .map((entry) => ({ entry, km: distance(from, entry) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, count);
