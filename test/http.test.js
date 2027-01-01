// The download against a real local HTTP server (gladys-testkit): headers,
// statuses, Retry-After, bounded bodies, a server that never answers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SourceError, fetchFeed, httpDate, retryAfterMs } from '../src/http.js';
import { PAUSE_MAX, USER_AGENT } from '../src/constants.js';
import { blackhole, httpServer, reply } from './kit/index.mjs';
import { T0, levelsFile } from './helpers/fixtures.js';

const maxBody = 100_000;
async function server(t, routes) {
  const srv = await httpServer({ routes });
  t.after(() => srv.close());
  return srv;
}
const fails = (promise, kind, more = {}) =>
  assert.rejects(promise, (err) => {
    assert.ok(err instanceof SourceError);
    assert.equal(err.kind, kind);
    for (const [key, value] of Object.entries(more)) assert.equal(err[key], value);
    return true;
  });

test('the file, the User-Agent, then "not modified" with its Last-Modified', async (t) => {
  const stamp = new Date(T0).toUTCString();
  const srv = await server(t, {
    '/f': (r) =>
      r.headers['if-modified-since'] === stamp
        ? reply(304)
        : reply(200, levelsFile(T0), { 'last-modified': stamp }),
  });
  const first = await fetchFeed({ url: `${srv.url}/f`, maxBody });
  assert.deepEqual(first, { text: levelsFile(T0), lastModified: stamp });
  assert.equal(srv.requests[0].headers['user-agent'], USER_AGENT);
  assert.equal(srv.requests[0].headers['if-modified-since'], undefined);
  const again = await fetchFeed({ url: `${srv.url}/f`, maxBody, since: stamp });
  assert.deepEqual(again, { notModified: true });
});

test('statuses: 429 with Retry-After, 5xx, 403, 404, 204, a 304 not asked for, a redirect', async (t) => {
  const srv = await server(t, {
    '/limited': reply(429, 'slow down', { 'retry-after': '120' }),
    '/down': reply(503, '<html>down</html>'),
    '/blocked': reply(403, 'no'),
    '/gone': reply(404, 'not found'),
    '/empty': reply(204),
    '/same': reply(304),
    '/moved': reply(301, '', { location: '/gone' }),
  });
  const at = (path) => fetchFeed({ url: `${srv.url}${path}`, maxBody });
  await fails(at('/limited'), 'limited', { retryAfterMs: 120_000 });
  await fails(at('/down'), 'server');
  await fails(at('/blocked'), 'refused');
  await fails(at('/gone'), 'http');
  await fails(at('/empty'), 'http');
  await fails(at('/same'), 'http');
  await fails(at('/moved'), 'network');
  assert.equal(srv.count('/gone'), 1, 'a redirect is not followed');
});

test('a body over the bound is cut, announced or not, error bodies too', async (t) => {
  const big = 'x'.repeat(maxBody + 1);
  const srv = await server(t, {
    '/big': reply(200, big),
    '/stream': reply(200, big, { 'transfer-encoding': 'chunked' }),
    '/err': reply(500, 'e'.repeat(1_000_000)),
  });
  await assert.rejects(fetchFeed({ url: `${srv.url}/big`, maxBody }), /too large/);
  await assert.rejects(fetchFeed({ url: `${srv.url}/stream`, maxBody }), /too large/);
  await fails(fetchFeed({ url: `${srv.url}/err`, maxBody }), 'server');
});

test('a body announced over the bound is refused before it is read', async () => {
  let read = false;
  const fetchImpl = async () => ({
    status: 200,
    headers: new Headers({ 'content-length': String(maxBody + 1) }),
    body: {
      getReader: () => ({
        read: async () => {
          read = true;
          return { done: true };
        },
        cancel: async () => {},
      }),
      cancel: async () => {},
    },
  });
  await assert.rejects(fetchFeed({ url: 'http://x.test/', maxBody, fetchImpl }), /too large/);
  assert.equal(read, false);
});

test('a server that never answers: a network error at the timeout, never a hang', async (t) => {
  const hole = await blackhole();
  t.after(() => hole.close());
  let signal;
  const fetchImpl = (url, init) => {
    signal = init.signal;
    return globalThis.fetch(url, {
      ...init,
      signal: AbortSignal.any([init.signal, AbortSignal.timeout(300)]),
    });
  };
  await fails(fetchFeed({ url: `http://127.0.0.1:${hole.port}/`, maxBody, fetchImpl }), 'network');
  assert.ok(signal instanceof AbortSignal);
});

test('Retry-After: seconds, an HTTP date against the Date header, capped to 6 hours', () => {
  assert.equal(retryAfterMs('60', undefined, T0), 60_000);
  assert.equal(retryAfterMs('', undefined, T0), undefined);
  assert.equal(retryAfterMs('soon', undefined, T0), undefined);
  assert.equal(retryAfterMs('999999', undefined, T0), PAUSE_MAX);
  const date = new Date(T0).toUTCString();
  const later = new Date(T0 + 600_000).toUTCString();
  assert.equal(retryAfterMs(later, date, T0 + 3_600_000), 600_000);
  assert.equal(retryAfterMs(later, undefined, T0), 600_000);
});

test('only a plausible Last-Modified is sent back', () => {
  assert.equal(httpDate('Fri, 01 Jan 2027 04:16:42 GMT'), 'Fri, 01 Jan 2027 04:16:42 GMT');
  for (const wrong of ['x', 'a\r\nX-Injected: 1 2 3 4 5 6', null, 42, 'y'.repeat(60)]) {
    assert.equal(httpDate(wrong), undefined);
  }
});
