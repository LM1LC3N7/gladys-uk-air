// -----------------------------------------------------------------------------
// /data: the file store (missing, corrupt, too large, unreadable, a directory,
// a failed or slow write) and the checks of what it gives back.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FORECAST,
  LEVELS,
  LIST_MAX_AGE,
  LIST_MAX_STATIONS,
  MAX_STORE_BYTES,
  PAUSE_MAX,
} from '../src/constants.js';
import { mergeStations, parseFeed } from '../src/feeds.js';
import {
  FileStore,
  emptyState,
  loadCopy,
  loadState,
  saveCopy,
  saveState,
  withName,
} from '../src/store.js';
import { AAA, DAY, HOUR, T0, forecastFile, levelsFile, until } from './helpers/fixtures.js';
import { testClock } from './kit/index.mjs';

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'uk-air-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const failing = (code, method = 'readFile') => ({
  ...fs,
  [method]: async () => {
    throw Object.assign(new Error(code), { code });
  },
});

test('missing, written, read back', async (t) => {
  const dir = await tempDir(t);
  const store = new FileStore(join(dir, 'sub', 'state.json'));
  assert.deepEqual(await store.load(), { status: 'missing' });
  assert.equal(await store.save({ v: 1, a: 1 }), true);
  assert.deepEqual(await store.load(), { status: 'ok', value: { v: 1, a: 1 } });
});

test('a cut JSON, or a file over 1 MB: corrupt (an empty state may be written over it)', async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, 'state.json');
  await fs.writeFile(path, '{"v":1,"lastAt');
  assert.equal((await new FileStore(path).load()).status, 'corrupt');
  await fs.writeFile(path, `{"v":1,"x":"${'a'.repeat(1024 * 1024)}"}`);
  assert.equal((await new FileStore(path).load()).status, 'corrupt');
  let read = false;
  const readFile = async () => ((read = true), '{}');
  await new FileStore(path, { fs: { ...fs, readFile } }).load();
  assert.equal(read, false, 'too large: not even read');
  // The copy of the forecast has a larger bound.
  const larger = new FileStore(path, { maxBytes: 2 * 1024 * 1024 });
  assert.equal((await larger.load()).status, 'ok');
});

test('unreadable now (EACCES, EIO, a directory): never taken for an empty state', async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, 'state.json');
  await fs.writeFile(path, '{"v":1}');
  for (const code of ['EACCES', 'EIO']) {
    const result = await new FileStore(path, { fs: failing(code) }).load();
    assert.deepEqual(result, { status: 'unreadable', code });
  }
  assert.equal(
    (await new FileStore(path, { fs: failing('EIO', 'stat') }).load()).status,
    'unreadable',
  );
  await fs.mkdir(join(dir, 'adir'));
  assert.deepEqual(await new FileStore(join(dir, 'adir')).load(), {
    status: 'unreadable',
    code: 'EISDIR',
  });
  // An odd error code is never echoed as is.
  const odd = await new FileStore(path, { fs: failing('bad code\nwith a line') }).load();
  assert.equal(odd.code, 'error');
});

test('a failed write resolves false; a slow one false after 2 s, and goes on behind', async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, 'state.json');
  assert.equal(
    await new FileStore(path, { fs: failing('ENOSPC', 'writeFile') }).save({ v: 1 }),
    false,
  );
  const clock = testClock();
  let release;
  const slow = {
    ...fs,
    writeFile: (...args) =>
      new Promise((resolve) => {
        release = () => resolve(fs.writeFile(...args));
      }),
  };
  const store = new FileStore(path, { fs: slow, timers: clock.timers });
  const saved = store.save({ v: 1, n: 1 });
  store.save({ v: 1, n: 2 });
  await until(() => release !== undefined);
  await clock.advance(2_000);
  assert.equal(await saved, false);
  // Both values were queued before the write started: one write, the last value.
  release();
  await store.flush();
  assert.deepEqual(
    JSON.parse(await fs.readFile(path, 'utf8')),
    { v: 1, n: 2 },
    'the last value wins',
  );
});

test('the state read back is checked: dates, ids, levels', () => {
  const state = loadState(
    {
      v: 1,
      feeds: [
        [LEVELS, { askedAt: T0 + HOUR, dueAt: T0 + 90 * DAY, okAt: T0 + 1, streak: 99 }],
        [FORECAST, { askedAt: 'x', dueAt: -1, streak: null, failingSince: T0 - 1 }],
        ['constructor', { askedAt: 1 }],
      ],
      published: [
        [`${AAA}:index`, { at: T0, value: 2, more: 1 }],
        [`${AAA}:index\nx`, { at: T0, value: 2 }],
        [`${AAA}:band`, { at: 'x', value: 'Low' }],
        [`${AAA}:measured-at`, { at: T0, value: 'x'.repeat(301) }],
        [`${AAA}:old`, null],
        ['__proto__', { at: T0, value: 2 }],
      ],
      known: [
        ['station:aaa1', ['1', '2', '', 3, '4', '5', 'A']],
        ['station:', ['B']],
        ['forecast:x y', ['C']],
        ['station:bbb', ['']],
        ['station:ccc', 'C'],
        'x',
      ],
      alerts: [
        ['station:aaa1', { at: T0, rank: 1, more: 1 }],
        ['station:bbb', { at: T0, rank: 4 }],
        ['station:ccc', { at: T0, rank: 1, told: 3 }],
        ['forecast:york-1', { day: '2027-01-06', today: 0, tomorrow: 3 }],
        ['forecast:york-2', { day: 'x', today: 0, tomorrow: 3 }],
        ['forecast:york-3', null],
      ],
    },
    T0,
  );
  assert.deepEqual(state.feeds.get(LEVELS), {
    askedAt: T0,
    dueAt: T0 + PAUSE_MAX,
    okAt: T0,
    streak: 20,
    failingSince: 0,
  });
  assert.deepEqual(state.feeds.get(FORECAST), {
    askedAt: 0,
    dueAt: 0,
    okAt: 0,
    streak: 0,
    failingSince: T0 - 1,
  });
  assert.equal(state.feeds.size, 2);
  assert.deepEqual(
    [...state.published],
    [
      [`${AAA}:index`, { at: T0, value: 2 }],
      [`${AAA}:measured-at`, { at: T0, value: undefined }],
    ],
  );
  assert.deepEqual([...state.known], [['station:aaa1', ['4', '5', 'A']]], 'the last 5 at most');
  assert.deepEqual(
    [...state.alerts],
    [
      ['station:aaa1', { at: T0, rank: 1, told: 1 }],
      ['station:ccc', { at: T0, rank: 1, told: 3 }],
      ['forecast:york-1', { day: '2027-01-06', today: 0, tomorrow: 3 }],
    ],
  );
  for (const raw of [{ v: 2 }, null, [], 'x', { v: 1, feeds: {}, known: 3 }]) {
    assert.deepEqual(loadState(raw, T0), emptyState());
  }
  assert.deepEqual(loadState(JSON.parse(JSON.stringify(saveState(state))), T0), state);
});

test('the names of a place: the last one at the end, 5 at most', () => {
  assert.deepEqual(withName(undefined, 'A'), ['A']);
  assert.deepEqual(withName(['A', 'B'], 'A'), ['B', 'A']);
  assert.deepEqual(withName(['A', 'B', 'C', 'D', 'E'], 'F'), ['B', 'C', 'D', 'E', 'F']);
});

test('the list of stations read back: its parts checked, nothing once 7 days old', () => {
  const entries = parseFeed(LEVELS, levelsFile(T0), T0);
  const data = {
    ...mergeStations(undefined, entries, new Map([['gone', 'Gone']]), T0),
    lastModified: undefined,
  };
  assert.equal(data.entries.get('gone').missed, 1);
  const raw = JSON.parse(JSON.stringify(saveCopy(LEVELS, data)));
  const back = loadCopy(LEVELS, raw, T0 + HOUR);
  assert.deepEqual([back.complete, back.sizes, back.at], [true, [63], T0]);
  assert.equal(back.entries.get('gone').missed, 1);
  assert.equal(back.entries.size, 64);
  assert.ok(loadCopy(LEVELS, raw, T0 + LIST_MAX_AGE));
  assert.equal(loadCopy(LEVELS, raw, T0 + LIST_MAX_AGE + 1), null);
  assert.equal(loadCopy(LEVELS, { ...raw, at: undefined }, T0), null);
  assert.equal(loadCopy(LEVELS, { ...raw, at: T0 + DAY }, T0).at, T0, 'a clock set back');
  const odd = loadCopy(LEVELS, { ...raw, complete: 1, sizes: ['x', -1, 1e9, 5, 2.5] }, T0);
  assert.deepEqual([odd.complete, odd.sizes], [false, [5]]);
  assert.deepEqual(loadCopy(LEVELS, { ...raw, sizes: Array(99).fill(7) }, T0).sizes.length, 24);
});

test('the longest list of stations fits in its file', () => {
  const items = new Map();
  for (let i = 0; i < 2_500; i += 1) {
    const key = `s${i}`.padEnd(12, '0');
    const [code, name] = [key.toUpperCase(), '\u6f22'.repeat(80)];
    items.set(key, { key, code, name, lat: 50.1234, lon: -10.1234, index: 10, time: T0 });
  }
  const list = mergeStations(undefined, items, new Map(), T0);
  assert.equal(list.entries.size, LIST_MAX_STATIONS);
  assert.ok(Buffer.byteLength(JSON.stringify(saveCopy(LEVELS, list))) < MAX_STORE_BYTES);
});

test('the copy of a feed: read back, or null when it holds nothing usable', () => {
  const data = { entries: parseFeed(FORECAST, forecastFile(T0), T0), lastModified: undefined };
  const raw = JSON.parse(JSON.stringify(saveCopy(FORECAST, data)));
  assert.deepEqual(loadCopy(FORECAST, raw, T0), data);
  for (const wrong of [null, {}, { v: 1 }, { v: 1, rows: [['YORK', 1, 1, 0, []]] }]) {
    assert.equal(loadCopy(FORECAST, wrong, T0), null);
  }
});
