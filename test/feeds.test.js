// The two files: strict reading, dates, positions, names, the copy of /data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORECAST, LEVELS } from '../src/constants.js';
import {
  distance,
  exactEntry,
  fromRows,
  isRemoved,
  mergeStations,
  nearest,
  parseFeed,
  placeKey,
  placeName,
  rankOf,
  readDays,
  readIndex,
  searchEntries,
  toRows,
} from '../src/feeds.js';
import { dayStart, parseDate, ukDay, ukTime } from '../src/time.js';
import {
  HOUR,
  MIN,
  T0,
  forecastFile,
  lastIssue,
  levelsFile,
  placeItem,
  rss,
  stationItem,
} from './helpers/fixtures.js';

test('a station: code, name, position, index, date', () => {
  const entries = parseFeed(LEVELS, levelsFile(T0), T0);
  assert.equal(entries.size, 63);
  assert.deepEqual(entries.get('aaa1'), {
    key: 'aaa1',
    code: 'AAA1',
    name: 'Testford Centre',
    lat: 53.5,
    lon: -1.5,
    index: 2,
    time: Date.parse('2027-01-06T15:00:00Z'),
  });
  assert.equal(entries.get('ccc').lon, 0.25, 'east of Greenwich');
});

test('the index gives the level: new words are told, a known band that contradicts it is unknown', () => {
  const told = [];
  const line = (text) => readIndex(`Current Pollution level is ${text}`, (w) => told.push(w));
  assert.equal(line('Low at index 3'), 3);
  assert.equal(line('Moderate at index 4'), 4);
  assert.equal(line('High at index 9'), 9);
  assert.equal(line('Very High at index 10'), 10);
  for (const wrong of [
    'Low at index 0',
    'Low at index 4',
    'High at index 10',
    'Very High at index 11',
    'Low at index',
    'Low at index 2.5',
    'Low at index -1',
    'Low at index 2 (provisional)',
    'very high at index 9',
    'Severe at index 0',
    'Severe at index 11',
    `${'x'.repeat(41)} at index 5`,
    'n/a',
    'not available',
    '',
  ]) {
    assert.equal(line(wrong), null, wrong);
  }
  assert.deepEqual(told, []);
  assert.equal(line('Severe at index 10'), 10);
  assert.equal(line('Moderate (new)\u0007 at index 5'), 5);
  assert.deepEqual(told, ['Severe', 'Moderate (new)']);
  assert.equal(readIndex('Current Pollution level is Severe at index 9'), 9);
  assert.equal(readIndex('2'), null);
  assert.equal(readIndex(undefined), null);
  assert.deepEqual([1, 3, 4, 6, 7, 9, 10, 0, 11].map(rankOf), [0, 0, 1, 1, 2, 2, 3, -1, -1]);
});

test('the days of a forecast: in order from the day of the issue, unknown values kept unknown', () => {
  const first = '2027-01-01'; // a Friday
  assert.deepEqual(readDays('Fri: 2 Sat: 2 Sun: 4 Mon: 10 Tue: 3', first), [2, 2, 4, 10, 3]);
  assert.deepEqual(readDays('Fri: 2 Sat: n/a Sun: 0 Mon: 11', first), [2, null, null, null]);
  assert.equal(readDays('Sat: 2 Sun: 2', first), null, 'another first day');
  assert.equal(readDays('Fri: 2 Sun: 2', first), null, 'a day missing');
  assert.equal(readDays('Fri: Sat: 2', first), null, 'a value missing');
  assert.equal(readDays('2 2 2', first), null);
  assert.equal(readDays('', first), null);
  assert.equal(readDays('Fri: 1 Sat: 1 Sun: 1 Mon: 1 Tue: 1 Wed: 1 Thu: 1 Fri: 1', first), null);
});

test('an unknown wording or date is an unknown value, the other places stay', () => {
  const hour = T0 - 45 * MIN;
  const entries = parseFeed(
    LEVELS,
    rss([
      stationItem('OK', 'Good', 2, hour),
      stationItem('W1', 'Words', 2, hour, { text: 'Site closed' }),
      stationItem('W2', 'Extra', 2, hour, {
        text: 'Current Pollution level is Low at index 2<br />Under review',
      }),
      stationItem('D1', 'No offset', 2, 'Wed, 06 Jan 2027 15:00:00'),
      stationItem('D2', 'Far ahead', 2, T0 + 2 * HOUR),
      stationItem('D3', 'Old epoch', 2, 0),
      stationItem('', 'No code', 2, hour),
      '<item><title>Nothing else</title></item>',
      `<item><title>${'x'.repeat(5000)}</title></item>`,
    ]),
    T0,
  );
  assert.deepEqual(
    [...entries.values()].map((e) => [e.code, e.index]),
    [
      ['OK', 2],
      ['W1', null],
      ['W2', null],
      ['D1', null],
      ['D2', null],
      ['D3', null],
    ],
  );
});

test('a date up to 90 minutes ahead is believed (UK summer time written as +0000)', () => {
  const entries = parseFeed(LEVELS, rss([stationItem('S', 'Summer', 2, T0 + 22 * MIN)]), T0);
  assert.equal(entries.get('s').index, 2);
  const late = parseFeed(
    LEVELS,
    rss([
      stationItem('OK', 'Ok', 2, T0),
      stationItem('S', 'S', 2, T0 + 91 * MIN),
      stationItem('B', 'B', 2, T0 + 89 * MIN),
    ]),
    T0,
  );
  assert.deepEqual([late.get('s').index, late.get('b').index], [null, 2]);
});

test('a station twice in the file: the first one that has a value; an item too long is skipped', () => {
  const hour = T0 - 45 * MIN;
  const long = stationItem('L', 'Long', 2, hour).replace(
    '<title>',
    `<x>${'x'.repeat(4000)}</x><title>`,
  );
  const entries = parseFeed(
    LEVELS,
    rss([
      stationItem('A', 'A', 2, hour, { text: 'n/a' }),
      stationItem('A', 'A', 5, hour),
      stationItem('A', 'A', 8, hour),
      long,
    ]),
    T0,
  );
  assert.deepEqual([...entries.keys()], ['a']);
  assert.equal(entries.get('a').index, 5);
});

test('a forecast with another sentence, or too far ahead, is unknown', () => {
  const issue = lastIssue(T0);
  const other = placeItem('OTHER', [2], issue).replace('index levels are forecast', 'levels were');
  const entries = parseFeed(
    FORECAST,
    rss([
      placeItem('YORK', [2], issue),
      other,
      placeItem('NEXT', [2], issue + 24 * HOUR),
      placeItem('SOON', [2], T0 + 5 * HOUR),
    ]),
    T0,
  );
  const days = (raw) => entries.get(placeKey(raw)).days;
  assert.deepEqual(['YORK', 'OTHER', 'NEXT', 'SOON'].map(days), [[2], [], [], [2]]);
});

/** `n` stations S0, S1... -> entries. */
const some = (n, from = 0) =>
  parseFeed(
    LEVELS,
    rss(Array.from({ length: n }, (_, i) => stationItem(`S${from + i}`, `S ${from + i}`, 2, T0))),
    T0,
  );
const NOBODY = new Map();

test('a file under half of the largest of the last 24 is partial: nothing is missed from it', () => {
  let list = mergeStations(undefined, some(200), NOBODY, T0);
  assert.equal(list.complete, true);
  list = mergeStations(list, some(99), NOBODY, T0 + HOUR);
  assert.deepEqual([list.entries.size, list.complete], [200, true]);
  assert.equal(list.entries.get('s150').missed, 0);
  assert.equal(list.entries.get('s150').index, 2, 'its last value');
  list = mergeStations(list, some(100), NOBODY, T0 + 2 * HOUR);
  assert.equal(list.entries.get('s150').missed, 1, 'half is a whole file');
  list = mergeStations(list, some(200), NOBODY, T0 + 3 * HOUR);
  assert.equal(list.entries.get('s150').missed, undefined, 'back: counted from zero');
});

test('a first file under 50 stations is partial; a small network is a whole list after 24 files', () => {
  assert.equal(mergeStations(undefined, some(50), NOBODY, T0).complete, true);
  let list;
  for (let n = 1; n <= 24; n += 1) {
    assert.ok(!list?.complete, `${n}`);
    list = mergeStations(list, some(40), NOBODY, T0 + n * HOUR);
  }
  assert.equal(list.complete, true);
});

test('a network that grows or shrinks sets its new normal within a day', () => {
  let list = mergeStations(undefined, some(200), NOBODY, T0);
  let n = 1;
  const read = (count, times) => {
    for (let i = 0; i < times; i += 1, n += 1) {
      list = mergeStations(list, some(count), NOBODY, T0 + n * HOUR);
    }
  };
  read(600, 1);
  read(250, 1);
  assert.equal(list.entries.get('s500').missed, 0, '250 is partial once 600 was seen');
  read(60, 22);
  assert.equal(list.entries.get('s100').missed, 0);
  read(60, 1);
  assert.equal(list.entries.get('s100').missed, 0, '250 is still one of the last 24');
  read(60, 1);
  assert.equal(list.entries.get('s100').missed, 1);
  read(60, 23);
  assert.equal(list.entries.size, 600);
  read(60, 1);
  assert.equal(list.entries.size, 60, 'forgotten at the 25th whole file without it');
});

test('a list older than 7 days is not used; 2,000 stations at most, the chosen ones first', () => {
  const list = mergeStations(undefined, some(200), NOBODY, T0);
  const days = 7 * 24 * HOUR;
  assert.equal(mergeStations(list, some(5), NOBODY, T0 + days).complete, true);
  const fresh = mergeStations(list, some(5), NOBODY, T0 + days + 1);
  assert.deepEqual([fresh.complete, fresh.entries.size, fresh.sizes], [false, 5, [5]]);
  const known = new Map([['gone', 'Gone']]);
  let before = list;
  for (let n = 1; n <= 3; n += 1) before = mergeStations(before, some(200), known, T0 + n * HOUR);
  const many = mergeStations(before, some(1_950, 1_000), known, T0 + 4 * HOUR);
  assert.equal(many.entries.size, 2_000);
  assert.ok(many.entries.has('gone') && many.entries.has('s2949'));
});

test('a chosen station is followed: removed at the 25th whole file without it, not before', () => {
  const known = new Map([['gone', 'Gone']]);
  let list;
  for (let n = 1; n <= 30; n += 1) {
    list = mergeStations(list, some(60), known, T0 + n * HOUR);
    const entry = list.entries.get('gone');
    assert.deepEqual([entry.code, entry.name, entry.index], ['GONE', 'Gone', null]);
    assert.equal(isRemoved(entry), n >= 25, `${n}`);
  }
});

test('an unreadable position is null, never 0', () => {
  const hour = T0 - 45 * MIN;
  const item = stationItem('P', 'Place', 2, hour).replace(/Location:[^<]*/, 'Location: unknown ');
  const far = stationItem('F', 'Far', 2, hour, { pos: [10, 10] });
  const odd = (code, from, to) => stationItem(code, code, 2, hour).replace(from, to);
  const seconds = odd('S', '0.00&quot;N', '61.00&quot;N');
  const minutes = odd('M', '00&acute;0.00&quot;N', '60&acute;0.00&quot;N');
  const entries = parseFeed(LEVELS, rss([item, far, seconds, minutes]), T0);
  for (const key of ['p', 'f', 's', 'm']) {
    assert.deepEqual([entries.get(key).lat, entries.get(key).lon], [null, null]);
  }
  assert.deepEqual(nearest([...entries.values()], { lat: 53, lon: -1 }, 5), []);
});

test('not the file: HTML, cut, empty, without a usable value', () => {
  const fails = (text, why) => assert.throws(() => parseFeed(LEVELS, text, T0), why);
  fails('<!DOCTYPE html><html><body>Maintenance</body></html>', /not an RSS/);
  fails('', /not an RSS/);
  fails(levelsFile(T0).slice(0, 900), /cut/);
  fails(rss([]), /no usable/);
  fails(rss([stationItem('A', 'A', 2, T0 - HOUR, { text: 'n/a' })]), /no usable/);
  assert.throws(() => parseFeed(FORECAST, levelsFile(T0), T0), /no usable/, 'the other file');
  assert.throws(() => parseFeed(LEVELS, forecastFile(T0), T0), /no usable/);
});

test('a forecast place: name, stable key, days', () => {
  const entries = parseFeed(FORECAST, forecastFile(T0), T0);
  const place = entries.get(placeKey('TESTFORD'));
  assert.equal(place.name, 'Testford');
  assert.deepEqual(place.days, [2, 2, 3, 3, 2]);
  assert.equal(place.issue, Date.parse('2027-01-06T06:00:00Z'));
  assert.equal(entries.size, 5, 'GREAT_MILL and GREAT MILL are two places');
  const names = ['GREAT_MILL', 'GREAT MILL', 'TESTFORD'].map((r) => entries.get(placeKey(r)).name);
  assert.deepEqual(names, ['GREAT_MILL', 'GREAT MILL', 'Testford'], 'two places, two names');
  assert.match(placeKey('GREAT_MILL'), /^great-mill-[0-9a-f]{6}$/);
  assert.notEqual(placeKey('GREAT_MILL'), placeKey('GREAT MILL'));
  // Forever: the key is part of the external ids.
  assert.equal(placeKey('YORK'), 'york-3b6660');
});

test('names: capitals, signs, accents, entities, control characters', () => {
  assert.equal(placeName('ST._ALBANS'), 'St. Albans');
  assert.equal(placeName("KING'S LYNN"), "King's Lynn");
  assert.equal(placeName('CARDIFF CITY F.C.'), 'Cardiff City F.C.');
  assert.equal(placeName('ELY (CAMBRIDGESHIRE)'), 'Ely (Cambridgeshire)');
  assert.equal(placeName('S\u00d3IL CHAORAINN'), 'S\u00f3il Chaorainn');
  assert.match(placeKey('S\u00d3IL'), /^soil-/);
  const entries = parseFeed(
    LEVELS,
    rss([stationItem('E', 'Tom &amp; Jerry&#39;s\tPark\u0007', 2, T0 - HOUR)]),
    T0,
  );
  assert.equal(entries.get('e').name, "Tom & Jerry's Park");
});

test('finding a place: code, exact name, words', () => {
  const stations = [...parseFeed(LEVELS, levelsFile(T0), T0).values()];
  assert.equal(exactEntry(stations, 'aaa1').code, 'AAA1');
  assert.equal(exactEntry(stations, 'newmill st pauls'), undefined);
  assert.equal(exactEntry(stations, "NEWMILL ST PAUL'S").code, 'BBB');
  assert.equal(exactEntry(stations, 'Testford'), undefined);
  assert.equal(searchEntries(stations, 'testford').length, 2);
  assert.equal(searchEntries(stations, 'road test').length, 1);
  assert.equal(searchEntries(stations, 'ford').length, 0, 'a word starts with the query');
  assert.deepEqual(searchEntries(stations, '  '), []);
  const places = [...parseFeed(FORECAST, forecastFile(T0), T0).values()];
  assert.equal(exactEntry(places, 'Testford').raw, 'TESTFORD');
  assert.equal(exactEntry(places, 'great mill').raw, 'GREAT MILL');
  assert.equal(exactEntry(places, 'Great_Mill').raw, 'GREAT_MILL');
  assert.equal(exactEntry(places, 'great-mill'), undefined, 'two places: none at random');
  const twins = [
    { key: 'a', name: 'Same' },
    { key: 'b', name: 'Same' },
  ];
  assert.equal(exactEntry(twins, 'same'), undefined);
  assert.equal(exactEntry(twins, 'b').key, 'b');
});

test('distances', () => {
  const km = distance({ lat: 51.5074, lon: -0.1278 }, { lat: 53.4808, lon: -2.2426 });
  assert.ok(Math.abs(km - 262) < 2, String(km));
});

test('the copy of /data: the same entries back, every part checked', () => {
  for (const [kind, file] of [
    [LEVELS, levelsFile(T0)],
    [FORECAST, forecastFile(T0)],
  ]) {
    const entries = parseFeed(kind, file, T0);
    if (kind === LEVELS) entries.get('ccc').missed = 7;
    const rows = JSON.parse(JSON.stringify(toRows(kind, entries)));
    assert.deepEqual(fromRows(kind, rows, T0), entries);
    assert.equal(fromRows(kind, 'x', T0).size, 0);
  }
  const level = fromRows(LEVELS, [['X', 'X', 'a', 500, 42, T0], ['__proto__ ', 'x'], null], T0);
  assert.deepEqual(
    [...level.values()],
    [{ key: 'x', code: 'X', name: 'X', lat: null, lon: null, index: null, time: T0 }],
  );
  const [place] = fromRows(FORECAST, [['YORK', 1, 1, T0 + 9 * HOUR, [2, 99]]], T0).values();
  assert.deepEqual([place.issue, place.days], [0, []], 'an issue from the future');
});

test('dates: strict, with their offset', () => {
  assert.equal(parseDate('Fri, 01 Jan 2027 15:00:00 +0000'), Date.UTC(2027, 0, 1, 15));
  assert.equal(parseDate('01 Jul 2027 15:00:00 +0100'), Date.UTC(2027, 6, 1, 14));
  assert.equal(parseDate('01 Jul 2027 15:00:00 -0130'), Date.UTC(2027, 6, 1, 16, 30));
  assert.equal(parseDate('01 Jul 2027 15:00:00 GMT'), Date.UTC(2027, 6, 1, 15));
  for (const wrong of [
    '01 Jul 2027 15:00:00',
    '31 Feb 2027 15:00:00 +0000',
    '01 Jul 2027 25:00:00 +0000',
    '01 Jul 2027 15:61:00 +0000',
    '01 Foo 2027 15:00:00 +0000',
    '',
    undefined,
  ]) {
    assert.ok(Number.isNaN(parseDate(wrong)), String(wrong));
  }
});

test('UK days and times, in winter, in summer and on the night the clocks change', () => {
  assert.equal(ukTime(Date.UTC(2027, 0, 1, 15)), '2027-01-01 15:00 GMT');
  assert.equal(ukTime(Date.UTC(2027, 6, 1, 15)), '2027-07-01 16:00 BST');
  assert.equal(ukDay(Date.UTC(2027, 6, 1, 23, 30)), '2027-07-02');
  assert.equal(dayStart('2027-01-01'), Date.UTC(2027, 0, 1));
  assert.equal(dayStart('2027-07-02'), Date.UTC(2027, 6, 1, 23));
  // 2027-10-31, 01:30 twice.
  assert.equal(ukTime(Date.UTC(2027, 9, 31, 0, 30)), '2027-10-31 01:30 BST');
  assert.equal(ukTime(Date.UTC(2027, 9, 31, 1, 30)), '2027-10-31 01:30 GMT');
  assert.equal(dayStart('2027-10-31'), Date.UTC(2027, 9, 30, 23));
  assert.equal(dayStart('2027-11-01'), Date.UTC(2027, 10, 1));
});

test('the days of an issue dated in summer', () => {
  const issue = Date.UTC(2027, 6, 2, 6);
  const [place] = parseFeed(
    FORECAST,
    rss([placeItem('YORK', [1, 2, 3, 4, 5], issue)]),
    issue - HOUR,
  ).values();
  assert.deepEqual(place.days, [1, 2, 3, 4, 5]);
  assert.equal(lastIssue(issue), issue);
});
