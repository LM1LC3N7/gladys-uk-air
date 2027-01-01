// -----------------------------------------------------------------------------
// Synthetic UK-AIR files (no real answer is redistributed), a fake fetch that
// records every call and fails loudly on an unexpected one, and the app on a
// virtual clock and the SDK's fake Gladys. No test touches the network nor /data.
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { AirApp } from '../../src/app.js';
import { FEEDS, FORECAST, LEVELS } from '../../src/constants.js';
import { placeKey } from '../../src/feeds.js';
import { memoryStore } from '../../src/store.js';
import { weekday } from '../../src/time.js';
import { testClock } from '../kit/index.mjs';

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
/** Wednesday 2027-01-06 15:45 UTC: the file of 15:00 is online. */
export const T0 = Date.parse('2027-01-06T15:45:00Z');

const rfc = (ms) => new Date(ms).toUTCString().replace('GMT', '+0000');
const dms = (value) => {
  const v = Math.abs(value);
  const m = Math.floor((v % 1) * 60);
  return `${Math.floor(v)}&deg;${String(m).padStart(2, '0')}&acute;0.00&quot;`;
};
const where = ([lat, lon]) =>
  `Location: ${dms(lat)}${lat < 0 ? 'S' : 'N'}    ${dms(lon)}${lon < 0 ? 'W' : 'E'} `;

export const bandOf = (n) => (n <= 3 ? 'Low' : n <= 6 ? 'Moderate' : n <= 9 ? 'High' : 'Very High');

/** One station; `text` replaces the line of the index. */
export const stationItem = (
  code,
  name,
  index,
  at,
  { text = `Current Pollution level is ${bandOf(index)} at index ${index}`, pos = [53, -1] } = {},
) => `    <item>
         <title>${name}</title>
         <link>http://example.test/data/site-data?f_site_id=${code}&amp;view=last_hour</link>
         <description><![CDATA[${where(pos)}<br />${text}]]> </description>
         <pubDate>${typeof at === 'number' ? rfc(at) : at}</pubDate>
    </item>
`;

/** One forecast place: `days` from the day of `issue`; `text` replaces the line of the days. */
export const placeItem = (name, days, issue, { text, pos = [53, -1] } = {}) => {
  const line =
    text ??
    days
      .map((v, i) => `${weekday(new Date(issue + i * DAY).toISOString().slice(0, 10))}: ${v} `)
      .join('');
  return `	<item>
		<title>${name}</title>
		<description><![CDATA[${where(pos)}<br />index levels are forecast to be  <br />${line}]]></description>
		<pubDate>${rfc(issue)}</pubDate>
	</item>
`;
};

export const rss = (items) =>
  `<?xml version="1.0"?>\n<rss version="2.0">\n  <channel>\n    <title>Test</title>\n${items.join('')}  </channel>\n</rss>\n`;

/** The last full hour published at `now` (online 38 minutes past). */
export const lastHour = (now) => Math.floor((now - 38 * MIN) / HOUR) * HOUR;
/** The issue of the forecast online at `now` (dated 06:00, online at 04:16). */
export const lastIssue = (now) => Math.floor((now - 4 * HOUR - 16 * MIN) / DAY) * DAY + 6 * HOUR;

/** A whole file: these stations, plus 60 others (a file of a few stations is a partial one). */
export const stationsFile = (now, items, others = 60) =>
  rss([
    ...items,
    ...Array.from({ length: others }, (_, i) =>
      stationItem(`Z${i}`, `Other ${i}`, 1, lastHour(now)),
    ),
  ]);

/** The stations of a healthy source, `index` for the first one. */
export const levelsFile = (now, index = 2) =>
  stationsFile(now, [
    stationItem('AAA1', 'Testford Centre', index, lastHour(now), { pos: [53.5, -1.5] }),
    stationItem('BBB', "Newmill St Paul's", 3, lastHour(now), { pos: [55.25, -4.5] }),
    stationItem('CCC', 'Testford Roadside', 1, lastHour(now), { pos: [51.5, 0.25] }),
  ]);

export const forecastFile = (now, days = [2, 2, 3, 3, 2]) =>
  rss([
    placeItem('TESTFORD', days, lastIssue(now), { pos: [53.5, -1.5] }),
    placeItem('TESTFORD CASTLE', [1, 1, 1, 1, 1], lastIssue(now), { pos: [53.75, -1.5] }),
    placeItem('GREAT_MILL', [2, 2, 2, 2, 2], lastIssue(now), { pos: [55, -3] }),
    placeItem('GREAT MILL', [3, 3, 3, 3, 3], lastIssue(now), { pos: [55, -3] }),
    placeItem('SEA BAY, MILL ISLAND (BEACH)', [2, 2, 2, 2, 2], lastIssue(now), { pos: [50, -5] }),
  ]);

const SELECTOR = 'uk-air';
export const AAA = `ext:${SELECTOR}:station:aaa1`;
export const BBB = `ext:${SELECTOR}:station:bbb`;
export const TESTFORD = `ext:${SELECTOR}:forecast:${placeKey('TESTFORD')}`;

export const quiet = {
  info() {},
  warn: (...a) => process.env.DEBUG_TEST && console.error(...a),
  error() {},
  debug() {},
};

/** The three files of /data, in memory. */
export const memoryDisk = () => ({
  store: memoryStore(),
  copies: { [LEVELS]: memoryStore(), [FORECAST]: memoryStore() },
});

/**
 * The app on a virtual clock. `levels(now, n)` and `forecast(now, n)` give a
 * file (text), a Response, or throw (network failure); n counts the calls.
 */
export async function setup({
  config = { stations: 'AAA1', forecast_places: 'Testford' },
  disk = memoryDisk(),
  start = T0,
  levels = (now) => levelsFile(now),
  forecast = (now) => forecastFile(now),
  devices = [],
  houses = [],
  random = () => 0,
  init = true,
  clock = testClock({ start }),
} = {}) {
  const calls = { [LEVELS]: [], [FORECAST]: [] };
  const fetchImpl = async (url, options) => {
    const kind = Object.keys(FEEDS).find((k) => FEEDS[k].url === url);
    if (!kind) {
      throw new Error(`Unexpected network call in a test: ${url}`);
    }
    calls[kind].push({ at: clock.now(), headers: options.headers });
    const body = (kind === LEVELS ? levels : forecast)(clock.now(), calls[kind].length);
    return body instanceof Response ? body : new Response(body);
  };
  const gladys = createFakeGladys({ selector: SELECTOR, config, devices, houses });
  const app = new AirApp({
    gladys,
    logger: quiet,
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    random,
    ...disk,
    fetchImpl,
  });
  gladys.onDeviceCreated((device) => app.deviceCreated(device));
  gladys.onScanRequest(() => app.scan());
  await gladys.connect();
  if (init) {
    await app.init();
  }
  return { app, gladys, clock, calls, disk, config };
}

/** Every device of the Discovery tab, created by the user. */
export async function createAll(gladys) {
  for (const device of gladys.fake.discoveredDevices) {
    await gladys.fake.deviceCreated({ ...device, id: `id-${device.external_id}` });
  }
}

/** Started, with its devices created; stopped at the end of the test. */
export async function ready(t, options = {}) {
  const ctx = await setup(options);
  t.after(() => ctx.app.stop());
  await ctx.app.start(ctx.config);
  await createAll(ctx.gladys);
  return ctx;
}

export const statesOf = (gladys, fid) =>
  gladys.fake.states.filter((s) => s.device_feature_external_id === fid);

/** Waits until `check()` is true, for 5 s of real time at most. */
export async function until(check, ms = 5_000) {
  const deadline = performance.now() + ms;
  while (!check()) {
    if (performance.now() > deadline) {
      throw new Error('condition never met');
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}
