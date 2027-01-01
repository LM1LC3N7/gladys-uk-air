// The real clock, sped up: the measurements are read one interval apart (60
// minutes), never sooner.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { AirApp } from '../src/app.js';
import { measurePeriod, realClock, spyOn } from './kit/index.mjs';
import { HOUR, levelsFile, memoryDisk, quiet } from './helpers/fixtures.js';

test('real clock: one read per interval', async (t) => {
  const clock = realClock({ speed: 20_000 });
  const gladys = createFakeGladys({ selector: 'uk-air' });
  await gladys.connect();
  let calls = 0;
  const app = new AirApp({
    gladys,
    logger: quiet,
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    random: () => 0,
    ...memoryDisk(),
    fetchImpl: async () => {
      calls += 1;
      return new Response(levelsFile(clock.now()));
    },
  });
  t.after(async () => {
    await app.shutdown();
    clock.close();
  });
  const spy = spyOn(app, 'read', clock);
  await app.init();
  await app.start({ stations: 'AAA1' });
  // The checks run every minute (3 ms here): late on a loaded machine, never early.
  const gaps = await measurePeriod(spy, { count: 4, period: HOUR, min: HOUR, max: 3 * HOUR });
  assert.equal(gaps.length, 3);
  assert.equal(calls, spy.calls.length);
});
