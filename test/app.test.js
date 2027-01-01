// The integration against the SDK's fake Gladys, a fake UK-AIR and a virtual
// clock: pacing, failures, restarts, /data, publication rules, scenes, status.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_DEADLINE, FORECAST, LEVELS, TRIGGERS } from '../src/constants.js';
import { memoryStore } from '../src/store.js';
import { testClock } from './kit/index.mjs';
import {
  AAA,
  BBB,
  DAY,
  HOUR,
  MIN,
  T0,
  TESTFORD,
  createAll,
  forecastFile,
  lastHour,
  lastIssue,
  levelsFile,
  memoryDisk,
  placeItem,
  ready,
  rss,
  setup,
  stationItem,
  stationsFile,
  statesOf,
} from './helpers/fixtures.js';

const status = (gladys) => gladys.fake.connectionStatus;
const events = (gladys, key = TRIGGERS.POLLUTED) =>
  gladys.fake.sceneEvents.filter((e) => e.key === key).map((e) => e.data);
const STATIONS = { stations: 'AAA1' };
const PLACES = { forecast_places: 'Testford' };
const down = () => new Response('<html>down</html>', { status: 503 });

/** Makes a method of the fake Gladys fail while `box.on`. */
function failing(gladys, method) {
  const box = { on: true, tries: 0 };
  const original = gladys[method].bind(gladys);
  gladys[method] = async (...args) => {
    if (box.on) {
      box.tries += 1;
      throw new Error('refused by Gladys');
    }
    return original(...args);
  };
  return box;
}

// --- First start --------------------------------------------------------------------

test('first start: both files once, the devices, then their values, dated', async (t) => {
  const { gladys, calls } = await ready(t);
  assert.deepEqual([calls[LEVELS].length, calls[FORECAST].length], [1, 1]);
  assert.match(calls[LEVELS][0].headers['User-Agent'], /^gladys-uk-air\/\d+\.\d+\.\d+ \(\+https/);
  const devices = gladys.fake.discoveredDevices;
  assert.deepEqual(
    devices.map((d) => [d.external_id, d.name]),
    [
      [AAA, 'Air pollution Testford Centre'],
      [TESTFORD, 'Air pollution forecast Testford'],
    ],
  );
  assert.ok(devices.every((d) => d.should_poll === false));
  const [index] = statesOf(gladys, `${AAA}:index`);
  assert.deepEqual([index.state, index.created_at], [2, '2027-01-06T15:00:00.000Z']);
  assert.equal(statesOf(gladys, `${AAA}:band`)[0].text, 'Low');
  assert.equal(statesOf(gladys, `${AAA}:measured-at`)[0].text, '2027-01-06 15:00 GMT');
  const days = [0, 1, 2, 3, 4].map((n) => statesOf(gladys, `${TESTFORD}:day-${n}`)[0].state);
  assert.deepEqual(days, [2, 2, 3, 3, 2]);
  assert.equal(
    statesOf(gladys, `${TESTFORD}:summary`)[0].text,
    'Wed 6 Jan: 2, Thu 7 Jan: 2, Fri 8 Jan: 3, Sat 9 Jan: 3, Sun 10 Jan: 2',
  );
  assert.equal(gladys.fake.states.length, 9, 'each value once');
  assert.equal(events(gladys).length, 0);
  const { connected, message } = status(gladys);
  assert.equal(connected, true);
  assert.match(message.en, /stations: 1, with a current index: 1\. Forecast places: 1/);
  assert.match(message.fr, /© Crown 2027 copyright Defra/);
});

test('a feed without a chosen place is never read; nothing chosen, nothing read', async (t) => {
  const a = await ready(t, { config: STATIONS });
  await a.clock.advance(5 * HOUR);
  assert.equal(a.calls[FORECAST].length, 0);
  const b = await ready(t, { config: {} });
  await b.clock.advance(5 * HOUR);
  assert.equal(b.calls[LEVELS].length + b.calls[FORECAST].length, 0);
  assert.equal(status(b.gladys).connected, false);
  assert.match(status(b.gladys).message.en, /No place chosen/);
});

// --- Pacing --------------------------------------------------------------------------

test('the measurements every 60 to 70 minutes, never sooner whatever happens', async (t) => {
  const { app, clock, calls, config, gladys } = await ready(t, { random: () => 0.5 });
  await clock.advance(64 * MIN);
  await app.testConnection();
  await app.search(LEVELS, { query: 'mill' });
  await app.start({ ...config, stations: 'AAA1, BBB' });
  await app.connect(async () => config);
  await gladys.fake.scanRequest();
  assert.equal(calls[LEVELS].length, 1);
  await clock.advance(2 * MIN);
  assert.equal(calls[LEVELS].length, 2);
});

test('the forecast once a day, from 05:00 UTC; every 3 hours while the new issue is late', async (t) => {
  let late = false;
  const { clock, calls } = await ready(t, {
    config: PLACES,
    forecast: (now) => forecastFile(late ? now - DAY : now),
  });
  await clock.advance(Date.parse('2027-01-07T04:59:00Z') - clock.now());
  assert.equal(calls[FORECAST].length, 1);
  await clock.advance(2 * MIN);
  assert.equal(calls[FORECAST].length, 2);
  late = true;
  await clock.advance(DAY + HOUR);
  assert.equal(calls[FORECAST].length, 3);
  await clock.advance(HOUR);
  assert.equal(calls[FORECAST].length, 3);
  await clock.advance(HOUR + MIN);
  assert.equal(calls[FORECAST].length, 4);
});

test('the homes are spread: up to 10 minutes, up to 3 hours', async (t) => {
  const { app } = await ready(t, { random: () => 0.999 });
  assert.ok(app.nextRead(app.feeds.get(LEVELS)) - T0 > 69 * MIN);
  const next = app.nextRead(app.feeds.get(FORECAST));
  assert.ok(next > Date.parse('2027-01-07T07:59:00Z') && next < Date.parse('2027-01-07T08:01:00Z'));
});

test('a file not modified: no body, no new value, the normal pace', async (t) => {
  const stamp = new Date(T0).toUTCString();
  const { gladys, clock, calls } = await ready(t, {
    config: STATIONS,
    levels: (now, n) =>
      n === 1
        ? new Response(levelsFile(now), { headers: { 'last-modified': stamp } })
        : new Response(null, { status: 304 }),
  });
  const count = gladys.fake.states.length;
  await clock.advance(HOUR + MIN);
  assert.equal(calls[LEVELS][1].headers['If-Modified-Since'], stamp);
  assert.equal(gladys.fake.states.length, count);
  assert.equal(status(gladys).connected, true);
  await clock.advance(HOUR + MIN);
  assert.equal(calls[LEVELS].length, 3);
});

test('a restart never reads sooner, and publishes what /data holds, dated', async (t) => {
  const disk = memoryDisk();
  const first = await ready(t, { disk });
  await first.app.shutdown();
  const clock = testClock({ start: T0 + 20 * MIN });
  const second = await setup({ disk, clock, devices: first.gladys.devices });
  t.after(() => second.app.stop());
  await second.app.start(second.config);
  assert.equal(second.calls[LEVELS].length + second.calls[FORECAST].length, 0);
  assert.equal(second.gladys.fake.discoveredDevices.length, 2);
  assert.ok(second.gladys.fake.states.length === 9);
  assert.ok(second.gladys.fake.states.every((s) => s.created_at));
  assert.equal(status(second.gladys).connected, true);
  await clock.advance(39 * MIN);
  assert.equal(second.calls[LEVELS].length, 0);
  await clock.advance(2 * MIN);
  assert.equal(second.calls[LEVELS].length, 1);
  assert.equal(second.calls[FORECAST].length, 0);
});

test('the time of the read is in /data before the download; not written, no read for an hour', async (t) => {
  const disk = memoryDisk();
  let seen;
  await ready(t, {
    disk,
    config: STATIONS,
    levels: (now) => {
      seen ??= disk.store.value;
      return levelsFile(now);
    },
  });
  const [, pace] = seen.feeds.find(([kind]) => kind === LEVELS);
  assert.ok(pace.askedAt >= T0 && pace.dueAt >= T0 + HOUR);

  const broken = memoryDisk();
  broken.store.save = async () => false;
  const b = await ready(t, { disk: broken, config: STATIONS });
  await b.clock.advance(59 * MIN);
  assert.equal(b.calls[LEVELS].length, 0);
  await b.clock.advance(3 * MIN);
  assert.equal(b.calls[LEVELS].length, 1, 'an older process goes on');
});

test('a wall clock set back or forward neither stops nor hurries the reads', async (t) => {
  const { app, clock, calls } = await ready(t, { config: STATIONS });
  const real = app.now;
  app.now = () => real() - 30 * DAY;
  await clock.advance(50 * MIN);
  app.now = () => real() + 30 * DAY;
  await clock.advance(9 * MIN);
  assert.equal(calls[LEVELS].length, 1);
  await clock.advance(2 * MIN);
  assert.equal(calls[LEVELS].length, 2);
});

test('the copy of the forecast lost: read again after 3 hours, not the next day', async (t) => {
  const disk = memoryDisk();
  const first = await ready(t, { disk });
  await first.app.shutdown();
  disk.copies[FORECAST] = memoryStore();
  const clock = testClock({ start: T0 + 10 * MIN });
  const second = await setup({ disk, clock });
  t.after(() => second.app.stop());
  await second.app.start(second.config);
  await clock.advance(2 * HOUR + 45 * MIN);
  assert.equal(second.calls[FORECAST].length, 0);
  await clock.advance(10 * MIN);
  assert.equal(second.calls[FORECAST].length, 1);
});

test('the copy not written: /data lets a restart read after 3 hours', async (t) => {
  const disk = memoryDisk();
  disk.copies[FORECAST].save = async () => false;
  await ready(t, { disk, config: PLACES });
  const [, pace] = disk.store.value.feeds.find(([kind]) => kind === FORECAST);
  assert.ok(pace.dueAt < T0 + 3 * HOUR + MIN);
});

// --- Failures ------------------------------------------------------------------------

test('a failing source: 15 minutes, then 30, 60... up to 3 hours, and Retry-After', async (t) => {
  let answer = down;
  const { clock, calls } = await ready(t, { config: STATIONS, levels: () => answer() });
  const gaps = async (ms) => {
    const n = calls[LEVELS].length;
    await clock.advance(ms);
    return calls[LEVELS].length - n;
  };
  for (const minutes of [15, 30, 60, 120, 180, 180]) {
    assert.equal(await gaps((minutes - 1) * MIN), 0, `${minutes}`);
    assert.equal(await gaps(2 * MIN), 1, `${minutes}`);
  }
  answer = () => new Response('', { status: 429, headers: { 'retry-after': '18000' } });
  assert.equal(await gaps(181 * MIN), 1);
  assert.equal(await gaps(299 * MIN), 0);
  assert.equal(await gaps(2 * MIN), 1);
});

test('a good read resets the wait after a failure; a wait has a limit at each use', async (t) => {
  const { app, clock, calls } = await ready(t, {
    config: STATIONS,
    levels: (now, n) => ([1, 2, 4].includes(n) ? down() : levelsFile(now)),
  });
  await clock.advance(16 * MIN + 31 * MIN);
  assert.equal(calls[LEVELS].length, 3);
  await clock.advance(HOUR + 2 * MIN);
  assert.equal(calls[LEVELS].length, 4);
  await clock.advance(16 * MIN);
  assert.equal(calls[LEVELS].length, 5, '15 minutes again, not 60');
  const feed = app.feeds.get(LEVELS);
  feed.due = Infinity;
  assert.ok(app.nextRead(feed) <= clock.now() + 6 * HOUR);
});

test('a bad answer (HTML, cut, empty, error) keeps the devices, the values and the scenes quiet', async (t) => {
  for (const bad of [
    () => '<html>maintenance</html>',
    (now) => levelsFile(now, 9).slice(0, -30),
    () => rss([]),
    () => '',
    down,
    () => {
      throw new Error('ECONNRESET');
    },
  ]) {
    const { gladys, clock, calls } = await ready(t, {
      config: STATIONS,
      levels: (now, n) => (n === 1 ? levelsFile(now) : bad(now)),
    });
    const count = gladys.fake.states.length;
    await clock.advance(HOUR + 20 * MIN);
    assert.ok(calls[LEVELS].length >= 2);
    assert.equal(gladys.fake.states.length, count);
    assert.equal(gladys.fake.discoveredDevices.length, 1);
    assert.equal(gladys.fake.sceneEvents.length, 0);
    assert.equal(status(gladys).connected, true, 'the last index is still current');
  }
});

test('an outage shows after 3 failures and 3 hours, with a text that does not change', async (t) => {
  let ok = true;
  const { gladys, clock } = await ready(t, {
    config: STATIONS,
    levels: (now) => (ok ? levelsFile(now) : down()),
  });
  ok = false;
  await clock.advance(2 * HOUR + 50 * MIN); // 3 failures: 1 h, 1 h 15, 1 h 45
  assert.doesNotMatch(status(gladys).message.en, /cannot be read/);
  await clock.advance(20 * MIN);
  assert.match(status(gladys).message.en, /cannot be read/);
  await clock.advance(10 * MIN);
  assert.equal(status(gladys).connected, false, 'the last index is 4 hours old');
  assert.match(
    status(gladys).message.en,
    /Measurements: UK-AIR cannot be read since 2027-01-06 15:45 GMT \(service unavailable\)/,
  );
  const shown = gladys.fake.connectionStatuses.length;
  await clock.advance(6 * HOUR);
  assert.equal(gladys.fake.connectionStatuses.length, shown);
  ok = true;
  await clock.advance(3 * HOUR + MIN);
  assert.equal(status(gladys).connected, true);
  assert.doesNotMatch(status(gladys).message.en, /cannot be read/);
});

test('never read at all: not connected from the first failure, an outage from the third', async (t) => {
  const { gladys, clock } = await ready(t, { config: STATIONS, levels: down });
  assert.equal(status(gladys).connected, false);
  assert.match(status(gladys).message.en, /First read of UK-AIR to come/);
  await clock.advance(50 * MIN);
  assert.match(status(gladys).message.en, /cannot be read since/);
  assert.doesNotMatch(status(gladys).message.en, /First read/);
});

test('one feed down: the other goes on', async (t) => {
  const { gladys, clock } = await ready(t, { forecast: down });
  await clock.advance(3 * HOUR);
  assert.equal(status(gladys).connected, true);
  assert.match(status(gladys).message.en, /Forecast: UK-AIR cannot be read/);
  assert.ok(statesOf(gladys, `${AAA}:index`).length >= 3);
});

// --- Values ---------------------------------------------------------------------------

test('a new measurement is a live state, once; an unchanged one is not sent again', async (t) => {
  let now = T0;
  const { gladys, clock } = await ready(t, {
    config: STATIONS,
    levels: () => levelsFile(now, 3),
  });
  now = T0 + HOUR;
  await clock.advance(HOUR + MIN);
  const states = statesOf(gladys, `${AAA}:index`);
  assert.equal(states.length, 2);
  assert.equal(states[1].created_at, undefined);
  await clock.advance(HOUR + MIN);
  assert.equal(statesOf(gladys, `${AAA}:index`).length, 2);
});

test('an unknown index stays unknown: nothing published, said in the status, the device kept', async (t) => {
  const { gladys, clock } = await ready(t, {
    config: STATIONS,
    levels: (now, n) =>
      n === 1
        ? levelsFile(now)
        : stationsFile(now, [
            stationItem('AAA1', 'Testford Centre', 2, lastHour(now), { text: 'No data' }),
          ]),
  });
  await clock.advance(HOUR + MIN);
  assert.equal(statesOf(gladys, `${AAA}:index`).length, 1);
  assert.equal(gladys.fake.discoveredDevices.length, 1);
  const { connected, message } = status(gladys);
  assert.equal(connected, false);
  assert.match(message.en, /Without a current value \(nothing published\): Testford Centre\./);
});

test('a measurement older than 4 hours is not current: not published, not connected', async (t) => {
  const old = (age) => (now) =>
    stationsFile(now, [stationItem('AAA1', 'Testford Centre', 8, T0 - age)]);
  const a = await ready(t, { config: STATIONS, levels: old(4 * HOUR + MIN) });
  assert.equal(a.gladys.fake.states.length, 0);
  assert.equal(status(a.gladys).connected, false);
  const b = await ready(t, { config: STATIONS, levels: old(4 * HOUR - MIN) });
  assert.equal(b.gladys.fake.states.length, 3);
  assert.equal(status(b.gladys).connected, true);
  await b.clock.advance(3 * MIN);
  assert.equal(status(b.gladys).connected, false, 'it ages between two reads');
});

test('a station one hour late stays current, even read every 70 minutes', async (t) => {
  const { gladys, clock } = await ready(t, {
    config: STATIONS,
    levels: (now) => levelsFile(now - HOUR),
    random: () => 1,
  });
  for (let n = 0; n < 2 * 24 * 12; n += 1) {
    await clock.advance(5 * MIN);
    assert.equal(status(gladys).connected, true, new Date(clock.now()).toISOString());
  }
});

test('a station that never had an index has no device', async (t) => {
  const { gladys } = await ready(t, {
    config: { stations: 'AAA1, CCC' },
    levels: (now) =>
      stationsFile(now, [
        stationItem('AAA1', 'Testford Centre', 2, lastHour(now), { text: 'n/a' }),
        stationItem('CCC', 'Testford Roadside', 2, lastHour(now)),
      ]),
  });
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((d) => d.name),
    ['Air pollution Testford Roadside'],
  );
});

test('the days move on at midnight in the UK, before the new issue; too old, nothing', async (t) => {
  const issue = lastIssue(T0);
  const { gladys, clock } = await ready(t, {
    config: PLACES,
    forecast: (now, n) => (n === 1 ? rss([placeItem('TESTFORD', [1, 2, 3, 4, 5], issue)]) : down()),
  });
  const last = (n) => statesOf(gladys, `${TESTFORD}:day-${n}`).at(-1).state;
  const count = gladys.fake.states.length;
  await clock.advance(Date.parse('2027-01-06T23:58:00Z') - clock.now());
  assert.equal(gladys.fake.states.length, count);
  await clock.advance(4 * MIN);
  assert.deepEqual([0, 1, 2, 3].map(last), [2, 3, 4, 5]);
  assert.equal(statesOf(gladys, `${TESTFORD}:day-4`).length, 1, 'the fifth day is not known');
  assert.match(statesOf(gladys, `${TESTFORD}:summary`).at(-1).text, /^Thu 7 Jan: 2, /);
  assert.equal(statesOf(gladys, `${TESTFORD}:day-0`).at(-1).created_at, undefined);
  await clock.advance(issue + 48 * HOUR - MIN - clock.now());
  assert.equal(last(0), 3);
  assert.equal(status(gladys).connected, true);
  await clock.advance(3 * MIN);
  assert.equal(status(gladys).connected, false);
  const old = gladys.fake.states.length;
  await clock.advance(2 * DAY);
  assert.equal(gladys.fake.states.length, old);
});

test('an issue read before its date (05:00 for 06:00) is published, not dated in the future', async (t) => {
  const start = Date.parse('2027-01-07T04:30:00Z');
  const { gladys } = await ready(t, { config: PLACES, start });
  const [state] = statesOf(gladys, `${TESTFORD}:day-0`);
  assert.ok(Date.parse(state.created_at) <= start + MIN);
});

test('a device created later gets its values, dated, and only its own', async (t) => {
  const { app, gladys } = await setup();
  t.after(() => app.stop());
  await app.start({ stations: 'AAA1, BBB' });
  const [a, b] = gladys.fake.discoveredDevices;
  await gladys.fake.deviceCreated({ ...a, id: '1' });
  assert.equal(gladys.fake.states.length, 3);
  await gladys.fake.deviceCreated({ ...b, id: '2' });
  assert.equal(gladys.fake.states.length, 6);
  assert.ok(gladys.fake.states.every((s) => s.created_at));
});

test('states refused by Gladys are sent again, still as new values', async (t) => {
  const { gladys, clock } = await ready(t, { config: STATIONS });
  const box = failing(gladys, 'publishStates');
  await clock.advance(HOUR + 5 * MIN);
  assert.ok(box.tries >= 3);
  box.on = false;
  await clock.advance(MIN);
  const states = statesOf(gladys, `${AAA}:index`);
  assert.equal(states.length, 2);
  assert.equal(states[1].created_at, undefined);
});

test('a reconnection repeats the values with their date, the devices and the status', async (t) => {
  const { app, gladys, config } = await ready(t, { config: STATIONS });
  const shown = gladys.fake.connectionStatuses.length;
  await app.connect(async () => config);
  const states = statesOf(gladys, `${AAA}:index`);
  assert.equal(states.length, 2);
  assert.ok(states[1].created_at);
  assert.equal(gladys.fake.connectionStatuses.length, shown + 1);
});

test('a value read while Gladys was away is new for it: live, not dated', async (t) => {
  const { app, gladys, clock, config } = await ready(t, { config: STATIONS });
  const box = failing(gladys, 'publishStates');
  await clock.advance(HOUR + MIN);
  app.stop();
  box.on = false;
  await app.connect(async () => config);
  assert.equal(statesOf(gladys, `${AAA}:index`).at(-1).created_at, undefined);
});

// --- Scenes ----------------------------------------------------------------------------

/** A source whose index follows `box.index`. */
async function polluted(t, options = {}) {
  const box = { index: 2, fail: false };
  const ctx = await ready(t, {
    config: STATIONS,
    levels: (now) => (box.fail ? down() : levelsFile(now, box.index)),
    ...options,
  });
  const hour = async (index) => {
    box.index = index;
    await ctx.clock.advance(HOUR + MIN);
  };
  return { ...ctx, box, hour };
}

test('a scene event at each rise to a higher band, none while it stays or falls', async (t) => {
  const { gladys, hour } = await polluted(t);
  await hour(3);
  assert.equal(events(gladys).length, 0);
  await hour(4);
  assert.deepEqual(events(gladys), [
    { station: AAA, level: 'moderate', name: 'Testford Centre', index: 4, previous_level: 'low' },
  ]);
  await hour(6);
  assert.equal(events(gladys).length, 1);
  await hour(10);
  assert.equal(events(gladys)[1].level, 'very_high');
  await hour(5);
  await hour(1);
  assert.equal(events(gladys).length, 2);
  await hour(7);
  assert.deepEqual([events(gladys)[2].level, events(gladys)[2].previous_level], ['high', 'low']);
});

test('the first level seen starts nothing', async (t) => {
  const { gladys, hour } = await polluted(t, { levels: (now) => levelsFile(now, 8) });
  await hour(8);
  assert.equal(events(gladys).length, 0);
});

test('an outage starts nothing and loses nothing: the rise is told at the return, once', async (t) => {
  const { gladys, box, hour, clock } = await polluted(t);
  box.fail = true;
  await hour(8);
  await clock.advance(10 * HOUR);
  assert.equal(events(gladys).length, 0);
  box.fail = false;
  await clock.advance(3 * HOUR + MIN);
  assert.equal(events(gladys).length, 1);
  await clock.advance(5 * HOUR);
  assert.equal(events(gladys).length, 1);
});

test('an index too old when it is read starts nothing', async (t) => {
  let index = 2;
  let late = 0;
  const { gladys, clock } = await ready(t, {
    config: STATIONS,
    levels: (now) => levelsFile(now - late, index),
  });
  late = 4 * HOUR;
  await clock.advance(10 * HOUR);
  index = 8;
  await clock.advance(2 * HOUR);
  assert.equal(events(gladys).length, 0);
  late = 0;
  await clock.advance(HOUR + MIN);
  assert.equal(events(gladys).length, 1);
});

test('an event refused by Gladys is sent again until accepted; not if the air got better', async (t) => {
  const { gladys, hour, clock } = await polluted(t);
  const box = failing(gladys, 'publishSceneEvent');
  await hour(5);
  await clock.advance(3 * MIN);
  assert.ok(box.tries >= 3);
  box.on = false;
  await clock.advance(MIN);
  assert.equal(events(gladys).length, 1);
  await hour(2);
  box.on = true;
  await hour(5);
  await hour(2);
  box.on = false;
  await clock.advance(5 * MIN);
  assert.equal(events(gladys).length, 1);
});

test('a restart repeats no event and loses none', async (t) => {
  const disk = memoryDisk();
  const first = await polluted(t, { disk });
  await first.hour(5);
  assert.equal(events(first.gladys).length, 1);
  await first.app.shutdown();
  const clock = testClock({ start: first.clock.now() + 10 * MIN });
  const second = await setup({
    disk,
    clock,
    config: STATIONS,
    levels: (now) => levelsFile(now, 8),
  });
  t.after(() => second.app.stop());
  await second.app.start(STATIONS);
  await clock.advance(5 * MIN);
  assert.equal(events(second.gladys).length, 0);
  await clock.advance(HOUR);
  assert.deepEqual(
    events(second.gladys).map((e) => [e.level, e.previous_level]),
    [['high', 'moderate']],
  );
});

test('a polluted forecast: one event per day announced, at the new issue only', async (t) => {
  const box = { days: [2, 2, 4, 2, 2] };
  const { gladys, clock } = await ready(t, {
    config: PLACES,
    forecast: (now) => forecastFile(now, box.days),
  });
  const told = () =>
    events(gladys, TRIGGERS.POLLUTED_FORECAST).map((e) => [e.day, e.level, e.index]);
  assert.deepEqual(told(), []);
  box.days = [2, 5, 2, 2, 2];
  await clock.advance(Date.parse('2027-01-07T04:58:00Z') - clock.now());
  assert.deepEqual(told(), [], 'nothing at midnight');
  await clock.advance(10 * MIN);
  assert.deepEqual(told(), [['tomorrow', 'moderate', 5]]);
  const [event] = events(gladys, TRIGGERS.POLLUTED_FORECAST);
  assert.deepEqual([event.place, event.name], [TESTFORD, 'Testford']);
  box.days = [7, 4, 2, 2, 2];
  await clock.advance(DAY);
  assert.deepEqual(told().slice(1), [
    ['today', 'high', 7],
    ['tomorrow', 'moderate', 4],
  ]);
  assert.equal(events(gladys).length, 0);
});

test('a forecast event refused by Gladys: only that one is sent again', async (t) => {
  const box = { days: [2, 2, 2, 2, 2] };
  const { gladys, clock } = await ready(t, {
    config: PLACES,
    forecast: (now) => forecastFile(now, box.days),
  });
  box.days = [4, 4, 2, 2, 2];
  const original = gladys.publishSceneEvent.bind(gladys);
  let refuse = true;
  gladys.publishSceneEvent = async (key, data) => {
    if (refuse && data.day === 'today') throw new Error('refused');
    return original(key, data);
  };
  await clock.advance(DAY);
  const told = () => events(gladys, TRIGGERS.POLLUTED_FORECAST).map((e) => e.day);
  assert.deepEqual(told(), ['tomorrow']);
  refuse = false;
  await clock.advance(2 * MIN);
  assert.deepEqual(told(), ['tomorrow', 'today']);
});

// --- /data -----------------------------------------------------------------------------

test('/data unreadable: tried every 10 s, not written over, values dated, no scene', async (t) => {
  const disk = memoryDisk();
  const first = await polluted(t, { disk });
  await first.app.shutdown();
  const kept = disk.store.value;
  const real = disk.store.load;
  let loads = 0;
  disk.store.load = async () => {
    loads += 1;
    return { status: 'unreadable', code: 'EIO' };
  };
  const clock = testClock({ start: T0 + 10 * MIN });
  const second = await setup({
    disk,
    clock,
    config: STATIONS,
    levels: (now, n) => levelsFile(now, n === 1 ? 5 : 8),
  });
  t.after(() => second.app.shutdown());
  await second.app.start(STATIONS);
  await clock.advance(59 * MIN);
  assert.equal(second.calls[LEVELS].length, 0, 'it may be a restart loop');
  await clock.advance(2 * MIN);
  assert.equal(second.calls[LEVELS].length, 1);
  await createAll(second.gladys);
  await clock.advance(HOUR + 2 * MIN);
  assert.ok(loads > 100);
  assert.equal(disk.store.value, kept);
  assert.ok(second.gladys.fake.states.length >= 6);
  assert.ok(second.gladys.fake.states.every((s) => s.created_at));
  assert.equal(events(second.gladys).length, 0);
  assert.match(status(second.gladys).message.en, /\/data folder cannot be read/);
  disk.store.load = real;
  await clock.advance(11_000);
  assert.equal(events(second.gladys).length, 1, 'the rise since the level kept in /data');
  assert.doesNotMatch(status(second.gladys).message.en, /\/data/);
  assert.notEqual(disk.store.value, kept);
});

test('/data read late: the time of the next read it holds is kept', async (t) => {
  const disk = memoryDisk();
  const first = await ready(t, { disk, config: STATIONS });
  await first.app.shutdown();
  const real = disk.store.load;
  disk.store.load = async () => ({ status: 'unreadable' });
  const clock = testClock({ start: T0 + 40 * MIN });
  const second = await setup({ disk, clock, config: STATIONS });
  t.after(() => second.app.stop());
  await second.app.start(STATIONS);
  disk.store.load = real;
  await clock.advance(19 * MIN);
  assert.equal(second.calls[LEVELS].length, 0);
  await clock.advance(3 * MIN);
  assert.equal(second.calls[LEVELS].length, 1);
});

test('a /data that never answers: one read at a time, the integration works, stop() returns', async (t) => {
  const disk = memoryDisk();
  let loads = 0;
  disk.store.load = () => {
    loads += 1;
    return new Promise(() => {});
  };
  const { app, gladys, clock, calls } = await setup({ disk, config: STATIONS, init: false });
  t.after(() => app.stop());
  void app.init();
  await app.start(STATIONS);
  await clock.advance(HOUR + 2 * MIN);
  assert.equal(loads, 1);
  assert.equal(calls[LEVELS].length, 1);
  assert.equal(gladys.fake.discoveredDevices.length, 1);
  await app.shutdown();
});

test('a corrupt state: written over, but no read for an hour', async (t) => {
  const disk = memoryDisk();
  disk.store = memoryStore(undefined, { status: 'corrupt' });
  const { clock, calls } = await ready(t, { disk, config: STATIONS });
  await clock.advance(58 * MIN);
  assert.equal(calls[LEVELS].length, 0);
  await clock.advance(3 * MIN);
  assert.equal(calls[LEVELS].length, 1);
  assert.ok(disk.store.value);
});

test('/data forgets the places no longer chosen, only once the configuration is known', async (t) => {
  const disk = memoryDisk();
  const first = await ready(t, { disk, config: { stations: 'AAA1, BBB' } });
  await first.app.shutdown();
  const known = () => disk.store.value.known.map(([id]) => id);
  assert.deepEqual(known(), ['station:aaa1', 'station:bbb']);
  const second = await setup({ disk, start: T0 + MIN });
  await second.app.shutdown();
  assert.equal(known().length, 2, 'stopped before Gladys gave the configuration');
  const third = await setup({ disk, start: T0 + 2 * MIN });
  await third.app.start({ stations: 'AAA1, Testfrod' });
  await third.app.shutdown();
  assert.equal(known().length, 2, 'a name not found may be one of them');
  const fourth = await setup({ disk, start: T0 + 3 * MIN });
  await fourth.app.start({ stations: 'AAA1' });
  await fourth.app.shutdown();
  assert.deepEqual(known(), ['station:aaa1']);
  assert.ok(disk.store.value.published.every(([fid]) => fid.startsWith(AAA)));
});

// --- The file of the night -------------------------------------------------------------

/** What UK-AIR publishes for an hour each night: the few stations that are late. */
const nightFile = (now, items = []) =>
  rss([
    ...items,
    ...[1, 2, 3].map((n) => stationItem(`Z${n}`, `Other ${n}`, 1, lastHour(now) - HOUR)),
  ]);

test('60 nights with a file of a few stations: never removed, always connected, no scene', async (t) => {
  const { app, gladys, clock } = await ready(t, {
    config: { stations: 'AAA1, BBB' },
    random: () => 0.37,
    levels: (now) => {
      const [h, m] = [new Date(now).getUTCHours(), new Date(now).getUTCMinutes()];
      const night = (h === 0 && m >= 40) || (h === 1 && m < 40);
      return night ? nightFile(now) : levelsFile(now);
    },
  });
  for (let n = 0; n < 60 * 24 * 4; n += 1) {
    await clock.advance(15 * MIN);
    const { connected, message } = status(gladys);
    assert.equal(connected, true, new Date(clock.now()).toISOString());
    assert.match(message.en, /stations: 2, with a current index: 2\. ©/);
  }
  assert.equal(events(gladys).length, 0);
  assert.ok(app.feeds.get(LEVELS).data.sizes.includes(3), 'the nights were read');
});

test('a station absent from the files keeps its value and its date; removed after 24 hours only', async (t) => {
  let out = false;
  const { app, gladys, clock, calls } = await ready(t, {
    config: { stations: 'AAA1, BBB' },
    levels: (now) => {
      const file = levelsFile(now);
      return out ? file.replace(/ {4}<item>(?:(?!<\/item>)[^])*=BBB&[^]*?<\/item>\n/, '') : file;
    },
  });
  out = true;
  await clock.advance(2 * HOUR + 2 * MIN);
  assert.equal(app.feeds.get(LEVELS).data.entries.get('bbb').missed, 2);
  assert.match(status(gladys).message.en, /with a current index: 2\./, 'its value of 15:00');
  assert.match((await app.testConnection()).en, /Newmill St Paul's: 3 \(Low\), 2027-01-06 15:00/);
  await clock.advance(2 * HOUR);
  const first = calls[LEVELS][1].at;
  let removedAt;
  for (let n = 0; n < 200 && !removedAt; n += 1) {
    const text = status(gladys).message.en;
    if (/No longer in the files of UK-AIR \(device kept\): Newmill St Paul's\./.test(text)) {
      removedAt = clock.now();
    } else {
      assert.match(text, /Without a current value \(nothing published\): Newmill St Paul's\./);
      await clock.advance(10 * MIN);
    }
  }
  assert.ok(removedAt - first >= DAY && removedAt - first < DAY + 2 * HOUR);
  assert.doesNotMatch((await app.search(LEVELS, { query: 'newmill' })).en, /BBB/);
  await clock.advance(DAY);
  assert.match(status(gladys).message.en, /No longer in the files/, 'it does not come and go');
  assert.equal(gladys.fake.discoveredDevices.length, 2);
  assert.equal(statesOf(gladys, `${BBB}:index`).length, 1);
  out = false;
  await clock.advance(HOUR + 2 * MIN);
  assert.doesNotMatch(status(gladys).message.en, /No longer/);
  assert.equal(statesOf(gladys, `${BBB}:index`).length, 2);
});

test('an outage is not an absence, nor a file that did not change', async (t) => {
  let answer = (now) =>
    new Response(levelsFile(now), { headers: { 'last-modified': 'x'.repeat(25) } });
  const { app, gladys, clock } = await ready(t, {
    config: { stations: 'AAA1' },
    levels: (now) => answer(now),
  });
  const entry = () => app.feeds.get(LEVELS).data.entries.get('aaa1');
  answer = (now) =>
    new Response(stationsFile(now, []), { headers: { 'last-modified': 'y'.repeat(25) } });
  await clock.advance(HOUR + MIN);
  answer = down;
  await clock.advance(40 * HOUR);
  answer = () => new Response(null, { status: 304 });
  await clock.advance(40 * HOUR);
  assert.equal(entry().missed, 1);
  assert.doesNotMatch(status(gladys).message.en, /No longer/);
});

test('words that two stations hold stay ambiguous during the night', async (t) => {
  let night = false;
  const { app, gladys, clock } = await ready(t, {
    config: { stations: 'Testford' },
    levels: (now) =>
      night
        ? nightFile(now, [stationItem('CCC', 'Testford Roadside', 1, lastHour(now) - HOUR)])
        : levelsFile(now),
  });
  night = true;
  await clock.advance(HOUR + MIN);
  assert.equal(app.feeds.get(LEVELS).data.sizes.at(-1), 4);
  assert.equal(app.targets.length, 0);
  assert.equal(gladys.fake.discoveredDevices.length, 0);
  assert.match(status(gladys).message.en, /several places match .*: Testford\./);
});

test('a first start during the night: the list is said incomplete, nothing is decided on it', async (t) => {
  let night = true;
  const houses = [{ id: '1', name: 'Home', selector: 'h', latitude: 53, longitude: -1 }];
  const { app, gladys, clock, calls } = await ready(t, {
    config: { stations: 'AAA1, Z1, Other 2, roadside' },
    houses,
    start: Date.parse('2027-01-07T00:45:00Z'),
    levels: (now) => (night ? nightFile(now) : levelsFile(now)),
  });
  const { connected, message } = status(gladys);
  assert.equal(connected, true);
  assert.match(message.en, /list of stations is incomplete .* next read from 2027-01-07 01:45 GMT/);
  assert.match(message.fr, /liste des stations est incomplète/);
  assert.doesNotMatch(message.en, /Not found|No longer|First read/);
  assert.equal(app.targets.length, 0, 'not even a code that is in the file');
  for (const query of ['AAA1', 'other', '']) {
    const answer = (await app.search(LEVELS, { query })).en;
    assert.match(answer, /^The list of stations is incomplete/, query);
  }
  night = false;
  await clock.advance(HOUR + MIN);
  assert.equal(calls[LEVELS].length, 2, 'at the usual pace');
  assert.equal(app.targets.length, 4);
  assert.doesNotMatch(status(gladys).message.en, /incomplete/);
  assert.match((await app.search(LEVELS, { query: 'AAA1' })).en, /- AAA1: Testford Centre/);
});

test('"Search" with nothing chosen, at night: the list is read until it is whole', async (t) => {
  const { app, clock, calls } = await ready(t, {
    config: {},
    levels: (now, n) => (n === 1 ? nightFile(now) : levelsFile(now)),
  });
  assert.match((await app.search(LEVELS, { query: 'road' })).en, /incomplete/);
  await clock.advance(HOUR + MIN);
  assert.match((await app.search(LEVELS, { query: 'road' })).en, /- CCC: Testford Roadside/);
  await clock.advance(DAY);
  assert.equal(calls[LEVELS].length, 2);
});

test('a restart during the night keeps the whole list', async (t) => {
  const disk = memoryDisk();
  let night = false;
  const levels = (now) => (night ? nightFile(now) : levelsFile(now));
  const first = await ready(t, { disk, config: STATIONS, levels });
  night = true;
  await first.clock.advance(HOUR + MIN);
  await first.app.shutdown();
  const clock = testClock({ start: first.clock.now() + MIN });
  const second = await setup({ disk, clock, levels, devices: first.gladys.devices });
  t.after(() => second.app.stop());
  await second.app.start({ stations: 'AAA1, newmill, Nowhere' });
  assert.equal(second.app.targets.length, 2);
  assert.match(status(second.gladys).message.en, /several places match .*: Nowhere\./);
  assert.match((await second.app.search(LEVELS, { query: 'road' })).en, /- CCC/);
  await clock.advance(HOUR + MIN);
  assert.equal(second.calls[LEVELS].length, 1);
  assert.equal(second.app.targets.length, 2);
  assert.equal(status(second.gladys).connected, true);
});

test('a restart after 10 days, at night: the chosen stations are kept, a word waits', async (t) => {
  const disk = memoryDisk();
  const first = await ready(t, { disk, config: STATIONS });
  await first.app.shutdown();
  const second = await setup({
    disk,
    start: T0 + 10 * DAY,
    levels: (now) =>
      nightFile(now, [stationItem('AAA1', 'Testford Centre', 2, lastHour(now) - HOUR)]),
    devices: first.gladys.devices,
  });
  t.after(() => second.app.stop());
  await second.app.start({ stations: 'AAA1, roadside' });
  assert.deepEqual(
    second.app.targets.map((x) => x.key),
    ['aaa1'],
  );
  assert.equal(statesOf(second.gladys, `${AAA}:index`).length, 1, 'its value is used');
  assert.match(status(second.gladys).message.en, /incomplete/);
  assert.doesNotMatch(status(second.gladys).message.en, /Not found/);
  await second.clock.advance(MIN);
  assert.ok(disk.store.value.known.length === 1);
});

test('/data read after a first partial file: its whole list is used', async (t) => {
  const disk = memoryDisk();
  const first = await ready(t, { disk, config: { stations: 'AAA1, BBB' } });
  await first.app.shutdown();
  const real = disk.store.load;
  disk.store.load = async () => ({ status: 'unreadable' });
  const clock = testClock({ start: T0 + 5 * MIN });
  const second = await setup({ disk, clock, levels: (now) => nightFile(now) });
  t.after(() => second.app.stop());
  await second.app.start({ stations: 'AAA1, road' });
  await clock.advance(HOUR + MIN);
  assert.equal(second.calls[LEVELS].length, 1);
  assert.equal(second.app.targets.length, 0);
  disk.store.load = real;
  await clock.advance(11_000);
  assert.deepEqual(
    second.app.targets.map((x) => x.key),
    ['aaa1', 'ccc'],
  );
});

test('words are not looked up among the remembered places while the list is not read', async (t) => {
  const disk = memoryDisk();
  const first = await ready(t, { disk, config: STATIONS });
  await first.app.shutdown();
  disk.copies[LEVELS] = memoryStore();
  const second = await setup({ disk, start: T0 + MIN });
  t.after(() => second.app.stop());
  await second.app.start({ stations: 'Testford' });
  assert.equal(second.app.targets.length, 0, 'another station may hold the word');
  await second.app.start({ stations: 'Testford Centre' });
  assert.equal(second.app.targets.length, 1);
});

// --- A station renamed -----------------------------------------------------------------

/** AAA1 under another name, and other stations. */
const renamed = (now, name, more = []) =>
  stationsFile(now, [stationItem('AAA1', name, 2, lastHour(now)), ...more]);

test('a station renamed by UK-AIR is followed by its code, under each name it had', async (t) => {
  const disk = memoryDisk();
  const names = ['Ashworth Grove', 'Ashworth Grange', 'Ashworth Park'];
  const { app, gladys, clock } = await ready(t, {
    disk,
    config: { stations: 'Ashworth Grove' },
    levels: (now, n) => renamed(now, names[Math.min(n, 3) - 1]),
  });
  await clock.advance(2 * HOUR + 3 * MIN);
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((d) => [d.external_id, d.name]),
    [[AAA, 'Air pollution Ashworth Park']],
  );
  assert.ok(statesOf(gladys, `${AAA}:index`).length >= 3);
  assert.doesNotMatch(status(gladys).message.en, /Not found/);
  await app.start({ stations: 'grange' });
  assert.equal(app.targets.length, 1, 'a word of a former name');
  await app.shutdown();
  const second = await setup({
    disk,
    start: clock.now() + MIN,
    levels: (now) => renamed(now, names[2]),
  });
  t.after(() => second.app.stop());
  await second.app.start({ stations: 'ashworth grove' });
  assert.equal(second.app.targets[0]?.key, 'aaa1', 'after a restart too');
});

test('a former name kept in a /data that is read late is not lost', async (t) => {
  const disk = memoryDisk();
  const first = await ready(t, {
    disk,
    config: STATIONS,
    levels: (now) => renamed(now, 'Ashworth Grove'),
  });
  await first.app.shutdown();
  const real = disk.store.load;
  disk.store.load = async () => ({ status: 'unreadable' });
  const second = await setup({
    disk,
    start: T0 + MIN,
    levels: (now) => renamed(now, 'Ashworth Grange'),
  });
  t.after(() => second.app.stop());
  await second.app.start(STATIONS);
  await second.clock.advance(HOUR + MIN);
  assert.equal(second.app.targets[0].name, 'Ashworth Grange');
  disk.store.load = real;
  await second.clock.advance(11_000);
  await second.app.start({ stations: 'Ashworth Grove' });
  assert.equal(second.app.targets[0]?.key, 'aaa1');
});

test('a former name that another station has now: said, never one of the two at random', async (t) => {
  const { app, gladys, clock } = await ready(t, {
    config: { stations: 'Ashworth Grove' },
    levels: (now, n) =>
      n === 1
        ? renamed(now, 'Ashworth Grove')
        : renamed(now, 'Ashworth Grange', [stationItem('NEW', 'Ashworth Grove', 2, lastHour(now))]),
  });
  await clock.advance(HOUR + MIN);
  assert.equal(app.targets.length, 0);
  assert.match(status(gladys).message.en, /several places match .*code.*: Ashworth Grove\./);
  await app.start({ stations: 'AAA1' });
  assert.equal(app.targets[0].key, 'aaa1');
});

// --- A corrected value, an older one, new words ------------------------------------------

test('an index corrected for the same hour: the device follows, the scene starts once', async (t) => {
  let index = 2;
  let hour = lastHour(T0);
  const { gladys, clock } = await ready(t, {
    config: STATIONS,
    levels: (now) => stationsFile(now, [stationItem('AAA1', 'Testford Centre', index, hour)]),
  });
  const values = () => statesOf(gladys, `${AAA}:index`).map((s) => s.state);
  const next = async (value) => {
    index = value;
    await clock.advance(HOUR + MIN);
  };
  // The next reads all find the same date, current for 4 hours.
  hour = T0 + HOUR;
  await next(2);
  await next(8);
  assert.deepEqual(values(), [2, 2, 8]);
  assert.equal(statesOf(gladys, `${AAA}:index`).at(-1).created_at, undefined);
  assert.equal(statesOf(gladys, `${AAA}:band`).at(-1).text, 'High');
  assert.equal(statesOf(gladys, `${AAA}:measured-at`).length, 2, 'the time did not change');
  assert.equal(events(gladys).length, 1);
  await next(2);
  await next(8);
  assert.deepEqual(values(), [2, 2, 8, 2, 8]);
  assert.equal(events(gladys).length, 1, 'the same measurement: told once');
});

test('an index corrected down, then high again an hour later: a new rise', async (t) => {
  let index = 2;
  let hour = T0 - 45 * MIN;
  const { gladys, clock } = await ready(t, {
    config: STATIONS,
    levels: (now) => stationsFile(now, [stationItem('AAA1', 'Testford Centre', index, hour)]),
  });
  const next = async (value, at) => {
    [index, hour] = [value, at];
    await clock.advance(HOUR + MIN);
  };
  await next(8, T0);
  await next(2, T0);
  await next(8, T0 + HOUR);
  assert.deepEqual(
    events(gladys).map((e) => [e.level, e.previous_level]),
    [
      ['high', 'low'],
      ['high', 'low'],
    ],
  );
});

test('low for an hour, then corrected up: a rise, whatever was told for the hour before', async (t) => {
  let index = 2;
  let hour = T0 - 45 * MIN;
  const { gladys, clock } = await ready(t, {
    config: STATIONS,
    levels: (now) => stationsFile(now, [stationItem('AAA1', 'Testford Centre', index, hour)]),
  });
  for (const [value, at, count] of [
    [8, T0, 1],
    [2, T0 + HOUR, 1],
    [8, T0 + HOUR, 2],
  ]) {
    [index, hour] = [value, at];
    await clock.advance(HOUR + MIN);
    assert.equal(events(gladys).length, count);
  }
});

test('a measurement older than the last one: neither published nor told', async (t) => {
  let file = (now) => levelsFile(now, 2);
  const { gladys, clock } = await ready(t, { config: STATIONS, levels: (now) => file(now) });
  file = (now) => levelsFile(now - 2 * HOUR, 9);
  await clock.advance(HOUR + 3 * MIN);
  assert.equal(statesOf(gladys, `${AAA}:index`).length, 1);
  assert.equal(events(gladys).length, 0);
});

test('a level with new words: its index is used, the scene starts, the log tells it once', async (t) => {
  const { app, gladys, clock } = await ready(t, {
    config: STATIONS,
    levels: (now, n) =>
      n === 1
        ? levelsFile(now)
        : stationsFile(now, [
            stationItem('AAA1', 'Testford Centre', 8, lastHour(now), {
              text: 'Current Pollution level is Elevated at index 8',
            }),
          ]),
  });
  const logs = [];
  app.logger = { ...app.logger, warn: (text) => logs.push(text) };
  await clock.advance(3 * HOUR + 5 * MIN);
  assert.equal(statesOf(gladys, `${AAA}:band`).at(-1).text, 'High');
  assert.equal(events(gladys).length, 1);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /"Elevated"/);
  for (let n = 0; n < 50; n += 1) app.unknownWording(`w${n}`);
  assert.equal(logs.length, 20, 'bounded');
});

// --- Guards ------------------------------------------------------------------------------

test('stopped between two files: the second one is not read', async (t) => {
  const { app, calls } = await setup();
  t.after(() => app.stop());
  const real = app.fetchImpl;
  app.fetchImpl = async (...args) => {
    const answer = await real(...args);
    app.stop();
    return answer;
  };
  await app.start({ stations: 'AAA1', forecast_places: 'Testford' });
  assert.deepEqual([calls[LEVELS].length, calls[FORECAST].length], [1, 0]);
});

test('closed while a step waits: nothing is read', async () => {
  const { app, calls } = await setup({ config: STATIONS });
  app.config = { stations: ['AAA1'], places: [] };
  app.closed = true;
  await app.tick();
  assert.equal(calls[LEVELS].length, 0);
});

test('ticks do not queue up behind a slow read', async (t) => {
  const { app, clock } = await setup({ config: STATIONS });
  t.after(() => app.stop());
  const real = app.fetchImpl;
  let release;
  app.fetchImpl = async (...args) => {
    await new Promise((resolve) => (release = resolve));
    return real(...args);
  };
  const started = app.start(STATIONS);
  await clock.advance(MIN + 1);
  let steps = 0;
  const step = app.step.bind(app);
  app.step = (generation) => {
    steps += 1;
    return step(generation);
  };
  await clock.advance(10 * MIN);
  release();
  await started;
  await app.chain;
  assert.equal(steps, 1);
});

test('"Scan" publishes the devices again even when nothing changed', async (t) => {
  const { app, gladys, clock, calls } = await ready(t, { config: STATIONS });
  let published = 0;
  const real = gladys.publishDiscoveredDevices.bind(gladys);
  gladys.publishDiscoveredDevices = (devices) => {
    published += 1;
    return real(devices);
  };
  await clock.advance(HOUR + MIN);
  assert.equal(calls[LEVELS].length, 2);
  assert.equal(published, 0, 'nothing changed');
  await app.scan();
  assert.equal(published, 1);
});

test('shut down while /data is being read: nothing starts afterwards', async () => {
  const disk = memoryDisk();
  let answer;
  disk.store.load = () => new Promise((resolve) => (answer = resolve));
  const { app, clock } = await setup({ disk, config: STATIONS, init: false });
  const loading = app.init();
  await app.shutdown();
  answer({ status: 'unreadable' });
  await loading;
  assert.equal(clock.pending, 0, 'no new try');
  assert.equal(app.storeReady, false);
});

// --- Configuration -----------------------------------------------------------------------

test('places by code, name or words; commas inside a name; unknown and ambiguous ones said', async (t) => {
  const { app, gladys } = await ready(t, {
    config: {
      stations: "aaa1, newmill st paul's, Testford",
      forecast_places: 'Sea Bay, Mill Island (Beach); great mill, Nowhere; testford cas',
    },
  });
  assert.deepEqual(
    app.targets.map((x) => x.name),
    [
      'Testford Centre',
      "Newmill St Paul's",
      'Sea Bay, Mill Island (Beach)',
      'GREAT MILL',
      'Testford Castle',
    ],
  );
  assert.match(status(gladys).message.en, /several places match .*: Testford; Nowhere\./);
});

test('20 stations and 10 places at most', async (t) => {
  const many = (n) => Array.from({ length: n }, (_, i) => `P${i}`);
  const { app, gladys } = await ready(t, {
    config: { stations: many(25).join(','), forecast_places: many(12).join(';') },
    levels: (now) =>
      stationsFile(
        now,
        many(25).map((p) => stationItem(p, `Name ${p}`, 2, lastHour(now))),
      ),
    forecast: (now) => rss(many(12).map((p) => placeItem(p, [2], lastIssue(now)))),
  });
  assert.equal(app.targets.length, 30);
  assert.match(status(gladys).message.en, /Only the first 20 stations and 10 forecast places/);
});

test('a station added to the configuration appears at once, without a download', async (t) => {
  const { app, gladys, calls } = await ready(t, { config: STATIONS });
  await app.start({ stations: 'AAA1, BBB' });
  assert.equal(gladys.fake.discoveredDevices.length, 2);
  assert.equal(calls[LEVELS].length, 1);
});

test('the configuration not given by Gladys: asked again after 1 minute, 2, 4... then it starts', async (t) => {
  const { app, gladys, clock, calls } = await setup({ config: STATIONS });
  t.after(() => app.stop());
  let tries = 0;
  await app.connect(async () => {
    tries += 1;
    if (tries < 4) throw new Error('500');
    return STATIONS;
  });
  assert.equal(status(gladys).connected, false);
  assert.match(status(gladys).message.en, /configuration could not be read/);
  await clock.advance(MIN + 1);
  assert.equal(tries, 2);
  await clock.advance(MIN);
  assert.equal(tries, 2);
  await clock.advance(5 * MIN + 2);
  assert.equal(tries, 4);
  assert.equal(calls[LEVELS].length, 1);
  assert.equal(status(gladys).connected, true);
});

test('a configuration saved while Gladys is asked for it wins', async (t) => {
  const { app } = await setup();
  t.after(() => app.stop());
  let give;
  const connecting = app.connect(() => new Promise((resolve) => (give = resolve)));
  await app.start({ stations: 'BBB' });
  give({ stations: 'AAA1' });
  await connecting;
  assert.deepEqual(
    app.targets.map((x) => x.key),
    ['bbb'],
  );
});

test('a status refused by Gladys is sent again', async (t) => {
  const { app, gladys, clock } = await setup();
  t.after(() => app.stop());
  const box = failing(gladys, 'setConnectionStatus');
  await app.start(STATIONS);
  assert.equal(status(gladys), null);
  box.on = false;
  await clock.advance(MIN + 1);
  assert.equal(status(gladys).connected, true);
});

test('stopped: no timer, no read, no publication', async () => {
  const { app, clock, calls, gladys, config } = await setup();
  await app.start(config);
  await app.shutdown();
  assert.equal(clock.pending, 0);
  const requests = gladys.fake.requests.length;
  await clock.advance(5 * HOUR);
  assert.equal(calls[LEVELS].length, 1);
  assert.equal(gladys.fake.requests.length, requests);
});

// --- Buttons ------------------------------------------------------------------------------

test('"Test": the values, the last and next reads, the last failure', async (t) => {
  let ok = true;
  const { app, clock } = await ready(t, { levels: (now) => (ok ? levelsFile(now, 4) : down()) });
  let answer = await app.testConnection();
  assert.match(answer.en, /- Testford Centre: 4 \(Moderate\), 2027-01-06 15:00 GMT/);
  assert.match(answer.en, /- Testford: Wed 6 Jan: 2/);
  assert.match(answer.en, /last read 2027-01-06 15:45 GMT, next read from 2027-01-06 16:45 GMT/);
  assert.match(answer.fr, /- Testford Centre : 4/);
  ok = false;
  await clock.advance(HOUR + MIN);
  answer = await app.testConnection();
  assert.match(answer.en, /last try failed \(service unavailable\)/);
});

test('"Test" answers even when the source does not', async (t) => {
  const { app, clock } = await setup({ config: STATIONS });
  t.after(() => app.stop());
  app.fetchImpl = () => new Promise(() => {});
  void app.start(STATIONS);
  const answer = app.testConnection();
  await clock.advance(ACTION_DEADLINE + 1);
  assert.match((await answer).en, /last read never/);
});

test('"Search" by words, in the list of its own feed', async (t) => {
  const { app } = await ready(t);
  const stations = await app.search(LEVELS, { query: 'testford' });
  assert.match(stations.en, /- AAA1: Testford Centre\n- CCC: Testford Roadside/);
  const places = await app.search(FORECAST, { query: 'testford' });
  assert.match(places.en, /- Testford\n- Testford Castle$/);
  assert.match((await app.search(FORECAST, { query: 'xyz' })).fr, /Aucun lieu/);
});

test('"Search" without a word: the nearest to the house, whose position stays here', async (t) => {
  const houses = [
    { id: '1', name: 'Nowhere', selector: 'n', latitude: null, longitude: null },
    { id: '2', name: 'Home', selector: 'h', latitude: 55.2, longitude: -4.4 },
  ];
  const { app, calls } = await ready(t, { houses });
  const answer = await app.search(LEVELS, {});
  assert.match(answer.en, /^Nearest to Home.*\n- BBB: Newmill St Paul's \(8\.4 km\)\n- AAA1/);
  assert.doesNotMatch(JSON.stringify(answer), /55\.2|-4\.4/);
  assert.equal(calls[LEVELS].length, 1);
  app.gladys.getHouses = async () => [houses[0]];
  assert.match((await app.search(LEVELS, {})).en, /No house with a position/);
  app.gladys.getHouses = async () => {
    throw new Error('403');
  };
  assert.match((await app.search(LEVELS, {})).en, /could not be read from Gladys/);
});

test('"Search" with nothing chosen reads the list once, at the usual pace', async (t) => {
  let ok = false;
  const { app, clock, calls } = await ready(t, {
    config: {},
    forecast: (now) => (ok ? forecastFile(now) : down()),
  });
  assert.match((await app.search(FORECAST, { query: 'mill' })).en, /not read yet: next read from/);
  await app.search(FORECAST, { query: 'mill' });
  assert.equal(calls[FORECAST].length, 1);
  ok = true;
  await clock.advance(16 * MIN);
  assert.match((await app.search(FORECAST, { query: 'mill' })).en, /- GREAT_MILL\n- GREAT MILL\n/);
  await clock.advance(2 * DAY);
  assert.equal(calls[FORECAST].length, 2, 'the list is there: nothing more to read');
  assert.equal(calls[LEVELS].length, 0);
});
