// The two files: strict reading, dates, positions, names, the copy of /data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORECAST, LEVELS } from '../src/constants.js';
import {
  distance,
  exactEntry,
  fromRows,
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
  assert.equal(entries.size, 3);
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

test('the index: the exact wording only, band and number agreeing', () => {
  const line = (text) => readIndex(`Current Pollution level is ${text}`);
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
    'not available',
    '',
  ]) {
    assert.equal(line(wrong), null, wrong);
  }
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
});

test('an unreadable position is null, never 0', () => {
  const hour = T0 - 45 * MIN;
  const item = stationItem('P', 'Place', 2, hour).replace(/Location:[^<]*/, 'Location: unknown ');
  const far = stationItem('F', 'Far', 2, hour, { pos: [10, 10] });
  const entries = parseFeed(LEVELS, rss([item, far]), T0);
  for (const key of ['p', 'f']) {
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
