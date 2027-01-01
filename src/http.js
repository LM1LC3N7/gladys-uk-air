// -----------------------------------------------------------------------------
// The download of an RSS file of UK-AIR. Node 22+ ships `fetch`: no
// dependency.
//
// Every download carries a timeout (body included), the User-Agent of the
// integration, and a bound on the body: a server sending something huge is
// cut before it fills the container. An error answer is read (bounded) and
// dropped, whatever its Content-Type.
// -----------------------------------------------------------------------------

import { HTTP_TIMEOUT, MAX_ERROR_BODY, PAUSE_MAX, USER_AGENT } from './constants.js';

/**
 * A failed download. `kind`:
 *   limited   429
 *   server    5xx
 *   refused   401 / 403
 *   http      another status
 *   answer    a 2xx that is not the expected file (HTML, cut, empty...), thrown by app.js
 *   network   DNS, refused, timeout, a body too large...
 * `retryAfterMs`: the Retry-After of the answer, if any.
 */
export class SourceError extends Error {
  constructor(kind, detail = kind, retryAfterMs = undefined) {
    super(`UK-AIR: ${detail}`);
    this.name = 'SourceError';
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * Retry-After: seconds, or an HTTP date (compared with the Date header of the
 * same answer when it has one, so a server clock ahead is no longer pause).
 * Capped to PAUSE_MAX; undefined when absent or unreadable.
 */
export function retryAfterMs(value, dateHeader, wallNow) {
  if (value === null || value === undefined || String(value).trim() === '') {
    return undefined;
  }
  const text = String(value).trim();
  if (/^[0-9]{1,9}$/.test(text)) {
    return Math.min(PAUSE_MAX, Number(text) * 1000);
  }
  const at = Date.parse(text);
  if (!Number.isFinite(at)) {
    return undefined;
  }
  const served = Date.parse(dateHeader ?? '');
  const reference = Number.isFinite(served) ? served : wallNow;
  return Math.min(PAUSE_MAX, Math.max(0, at - reference));
}

const reasonOf = (err) =>
  err?.name === 'TimeoutError' || err?.name === 'AbortError'
    ? 'timeout'
    : String(err?.cause?.code ?? err?.code ?? 'failed').slice(0, 40);

/** Read at most `maxBytes` of the body; past it, the read stops and fails. */
export async function readBounded(response, maxBytes) {
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel?.().catch(() => {});
    throw new SourceError('network', 'answer too large');
  }
  if (!response.body?.getReader) {
    const text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) {
      throw new SourceError('network', 'answer too large');
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new SourceError('network', 'answer too large');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

const kindOf = (status) => {
  if (status === 429) {
    return 'limited';
  }
  if (status >= 500) {
    return 'server';
  }
  if (status === 401 || status === 403) {
    return 'refused';
  }
  return 'http';
};

/** A Last-Modified worth sending back: an HTTP date, else undefined. */
export const httpDate = (value) =>
  typeof value === 'string' && /^[A-Za-z0-9 ,:]{20,40}$/.test(value) ? value : undefined;

/**
 * Download a file: `{ text, lastModified }`, or `{ notModified: true }` when it
 * did not change since `since` (the Last-Modified of the copy already held).
 * Throws a SourceError otherwise. `fetchImpl` is injected (tests).
 */
export async function fetchFeed({
  url,
  maxBody,
  since,
  fetchImpl = globalThis.fetch,
  wallNow = Date.now,
}) {
  try {
    const response = await fetchImpl(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/rss+xml, application/xml, text/xml',
        ...(since ? { 'If-Modified-Since': since } : {}),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(HTTP_TIMEOUT),
    });
    if (response.status === 304 && since) {
      await response.body?.cancel?.().catch(() => {});
      return { notModified: true };
    }
    if (response.status !== 200) {
      // Read (bounded) and dropped, so the connection is freed.
      await readBounded(response, MAX_ERROR_BODY).catch(() => {});
      const retry = retryAfterMs(
        response.headers?.get?.('retry-after'),
        response.headers?.get?.('date'),
        wallNow(),
      );
      throw new SourceError(kindOf(response.status), `http ${response.status}`, retry);
    }
    const text = await readBounded(response, maxBody);
    return { text, lastModified: httpDate(response.headers?.get?.('last-modified')) };
  } catch (err) {
    throw err instanceof SourceError ? err : new SourceError('network', reasonOf(err));
  }
}
