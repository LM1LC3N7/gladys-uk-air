// -----------------------------------------------------------------------------
// The integration itself: the chosen places, when each of the two files of
// UK-AIR is read, the Gladys devices, states and scene events built from them,
// the connection status and the buttons. index.js only wires the SDK to it.
//
// Pacing: one file holds every place of a feed, so one read serves them all.
// The measurements are read every 60 to 70 minutes (published hourly), the
// forecast once a day, asked again every 3 hours only while the new issue is
// late. A failure waits 15 minutes, doubling up to 3 hours. The time of the
// next read is written to /data before each download: a restart, a
// reconnection, a new configuration or a button never reads sooner.
//
// Two clocks: `now` (wall clock) dates the values and what /data keeps;
// `monotonic` paces the reads, so that a wall clock set back or forward never
// stops nor hurries them.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './config.js';
import {
  ACTION_DEADLINE,
  CONFIG_RETRY_MAX,
  CONFIG_RETRY_MIN,
  FEEDS,
  FORECAST,
  FORECAST_NEXT,
  FORECAST_SPREAD,
  LEVELS,
  LEVELS_SPREAD,
  MAX_PLACES,
  MAX_STATIONS,
  MAX_WORDINGS,
  OUTAGE_FAILURES,
  PAUSE_BASE,
  PAUSE_GROWTH_MAX,
  PAUSE_MAX,
  PLACE,
  STATION,
  STORE_RETRY,
  TICK,
  TRIGGERS,
} from './constants.js';
import { currentForecast, currentLevel, deviceOf, idsOf, valuesOf } from './devices.js';
import {
  BANDS,
  exactEntry,
  hasValue,
  isRemoved,
  mergeStations,
  nearest,
  parseFeed,
  rankOf,
  searchEntries,
} from './feeds.js';
import { SourceError, fetchFeed } from './http.js';
import { T, attribution, reason } from './i18n.js';
import {
  emptyState,
  loadCopy,
  loadState,
  memoryStore,
  saveCopy,
  saveState,
  withName,
} from './store.js';

const defaultTimers = { setInterval, clearInterval, setTimeout, clearTimeout };

/** A status or an answer is never longer than this (per language). */
const MAX_TEXT = 3000;
/** Places listed by a search button. */
const MAX_LISTED = 15;

const KINDS = [LEVELS, FORECAST];
const TYPE_OF = { [LEVELS]: STATION, [FORECAST]: PLACE };
const KIND_OF = { [STATION]: LEVELS, [PLACE]: FORECAST };

const join = (texts) => ({
  en: texts.map((t) => t.en).join(' '),
  fr: texts.map((t) => t.fr).join(' '),
});
const lines = (texts) => ({
  en: texts
    .map((t) => t.en)
    .join('\n')
    .slice(0, MAX_TEXT),
  fr: texts
    .map((t) => t.fr)
    .join('\n')
    .slice(0, MAX_TEXT),
});
const same = (text) => ({ en: text, fr: text });

export class AirApp {
  constructor({
    gladys,
    logger = createLogger({ name: 'uk-air' }),
    now = Date.now,
    monotonic = () => performance.now(),
    timers = defaultTimers,
    random = Math.random,
    store = memoryStore(),
    copies = { [LEVELS]: memoryStore(), [FORECAST]: memoryStore() },
    fetchImpl = (...args) => globalThis.fetch(...args),
  }) {
    this.gladys = gladys;
    this.logger = logger;
    this.now = now;
    this.monotonic = monotonic;
    this.timers = timers;
    this.random = random;
    this.store = store;
    this.fetchImpl = fetchImpl;
    this.state = emptyState();
    /** False until /data was read (or is known to hold nothing). */
    this.storeReady = false;
    this.storeUnreadable = false;
    this.storeLoading = false;
    this.storeTimer = undefined;
    this.bornMono = monotonic();
    this.feeds = new Map(
      KINDS.map((kind) => [
        kind,
        {
          kind,
          ...FEEDS[kind],
          copy: copies[kind],
          /**
           * `{ entries: Map, lastModified }` of the last good file, or null. For
           * the stations, the list built from the files (see mergeStations).
           */
          data: null,
          /** Monotonic instant from which the next read may start. */
          due: -Infinity,
          lastError: undefined,
          /** A search button needs the list (no place chosen in this feed). */
          listWanted: false,
        },
      ]),
    );
    this.config = normalizeConfig();
    /** False until start() gave the configuration: /data keeps everything till then. */
    this.configured = false;
    /** The chosen places: [{ id, type, key, name }]. */
    this.targets = [];
    this.unresolved = [];
    this.tooMany = false;
    this.generation = 0;
    this.interval = undefined;
    this.retryTimer = undefined;
    this.retryDelay = 0;
    this.chain = Promise.resolve();
    this.queuedTick = undefined;
    this.lastStatus = undefined;
    this.lastDiscovered = undefined;
    this.warned = undefined;
    /** The unknown wordings already told in the log. */
    this.wordings = new Set();
    this.closed = false;
  }

  // --- /data ---------------------------------------------------------------------

  /**
   * Read the files of /data. A file that cannot be read now (not a missing
   * one) is read again 10 s later, one read at a time, and is never taken for
   * an empty one: nothing is written meanwhile.
   */
  async loadStore() {
    if (this.storeLoading || this.storeReady || this.closed) {
      return;
    }
    this.storeLoading = true;
    const results = [];
    for (const store of [this.store, ...KINDS.map((kind) => this.feeds.get(kind).copy)]) {
      results.push(await store.load().catch(() => ({ status: 'unreadable' })));
    }
    this.storeLoading = false;
    if (this.closed) {
      return;
    }
    if (results.some((r) => r.status === 'unreadable')) {
      this.storeUnreadable = true;
      this.storeTimer = this.timers.setTimeout(() => {
        this.storeTimer = undefined;
        void this.loadStore();
      }, STORE_RETRY);
      return;
    }
    const [state, ...copies] = results;
    this.merge(state, copies);
    this.storeReady = true;
    this.storeUnreadable = false;
    this.resolveTargets();
    await this.enqueue(async (generation) => {
      // Before start() (no configuration yet), it does the rest.
      if (this.configured) {
        await this.publishDiscovered(generation);
        await this.publishStates(generation, { live: false });
        await this.step(generation);
      }
    });
  }

  /** What /data kept, merged into what this run already did. */
  merge(result, copies) {
    const wall = this.now();
    const mono = this.monotonic();
    const kept = result.status === 'ok' ? loadState(result.value, wall) : emptyState();
    for (const [id, names] of this.state.known) {
      kept.known.set(id, names.reduce(withName, kept.known.get(id)));
    }
    this.state.known = kept.known;
    for (const [i, kind] of KINDS.entries()) {
      const feed = this.feeds.get(kind);
      const pace = kept.feeds.get(kind);
      const copy = copies[i].status === 'ok' ? loadCopy(kind, copies[i].value, wall) : null;
      if (!feed.data) {
        feed.data = copy;
      } else if (copy && !this.isComplete(feed)) {
        // Only the partial file of the night was read so far.
        const { entries, lastModified } = feed.data;
        feed.data = { ...mergeStations(copy, entries, this.lastNames(kind), wall), lastModified };
      }
      if (this.state.feeds.get(kind).askedAt === 0) {
        this.state.feeds.set(kind, pace);
        feed.due = pace.dueAt > 0 ? mono + (pace.dueAt - wall) : -Infinity;
        if (!feed.data && pace.streak === 0 && pace.askedAt > 0) {
          // The copy is lost: no need to wait for the next issue.
          feed.due = Math.min(feed.due, mono + (pace.askedAt - wall) + feed.minWait);
        }
        if (result.status === 'corrupt') {
          // The time of the last read is lost: it may have been just now.
          feed.due = this.bornMono + feed.minWait;
        }
      }
    }
    for (const [fid, last] of kept.published) {
      if (last.at > (this.state.published.get(fid)?.at ?? 0)) {
        this.state.published.set(fid, last);
      }
    }
    this.state.alerts = kept.alerts;
  }

  /** Write the state: resolves true once written. Never over a file not read yet. */
  async persist() {
    if (!this.storeReady) {
      return false;
    }
    if (this.configured && this.unresolved.length === 0) {
      // The places no longer chosen are forgotten, once the chosen ones are all known.
      const ids = new Set(this.targets.map((t) => t.id));
      const features = new Set(
        this.targets.flatMap((t) => deviceOf(this.gladys, t).features.map((f) => f.external_id)),
      );
      for (const [map, keep] of [
        [this.state.known, ids],
        [this.state.alerts, ids],
        [this.state.published, features],
      ]) {
        for (const key of map.keys()) {
          if (!keep.has(key)) {
            map.delete(key);
          }
        }
      }
    }
    return this.store.save(saveState(this.state)).catch(() => false);
  }

  // --- Lifecycle -------------------------------------------------------------

  /** Once per process, before the first connection. */
  init() {
    return this.loadStore();
  }

  /**
   * A (re)connection to Gladys: read the configuration, then start. When
   * Gladys does not give it, an error status, and a new try after 1 minute,
   * then 2, 4... up to 30 minutes (never a dead integration).
   */
  async connect(loadConfig) {
    this.stop();
    const generation = this.generation;
    let config;
    try {
      config = await loadConfig();
    } catch (err) {
      if (generation !== this.generation || this.closed) {
        return;
      }
      this.logger.warn(`Configuration not read: ${String(err?.message).slice(0, 200)}`);
      this.retryDelay = Math.min(this.retryDelay * 2 || CONFIG_RETRY_MIN, CONFIG_RETRY_MAX);
      this.retryTimer = this.timers.setTimeout(() => {
        this.retryTimer = undefined;
        void this.connect(loadConfig).catch((e) =>
          this.logger.warn(`Retry failed: ${String(e?.message).slice(0, 200)}`),
        );
      }, this.retryDelay);
      this.lastStatus = undefined;
      await this.setStatus(false, T.configFailed);
      return;
    }
    // A configuration saved meanwhile (start() was called) is newer.
    if (generation === this.generation && !this.closed) {
      await this.start(config);
    }
  }

  /**
   * Start with a configuration. Gladys keeps the status and the Discovery list
   * in memory only, and a reconnection may follow a restart of the core: both
   * are published again, and the current values too, dated (never as new).
   */
  async start(raw) {
    this.stop();
    this.retryDelay = 0;
    this.config = normalizeConfig(raw);
    this.configured = true;
    this.lastStatus = undefined;
    this.lastDiscovered = undefined;
    this.resolveTargets();
    this.interval = this.timers.setInterval(() => {
      void this.tick().catch((err) => this.logger.warn(`Refresh failed: ${err.message}`));
    }, TICK);
    await this.enqueue(async (generation) => {
      await this.publishDiscovered(generation);
      await this.publishStates(generation, { live: false });
      await this.step(generation);
    });
  }

  stop() {
    this.generation += 1;
    if (this.retryTimer !== undefined) {
      this.timers.clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
    if (this.interval !== undefined) {
      this.timers.clearInterval(this.interval);
      this.interval = undefined;
    }
  }

  /** The process ends: timers cleared, the last write awaited (bounded by the store). */
  async shutdown() {
    this.stop();
    this.closed = true;
    if (this.storeTimer !== undefined) {
      this.timers.clearTimeout(this.storeTimer);
      this.storeTimer = undefined;
    }
    await this.persist();
    await this.store.flush();
  }

  // --- The chosen places -------------------------------------------------------------

  /** The list of a feed can be searched: read, and not from the partial file of a night only. */
  isComplete(feed) {
    return Boolean(feed.data) && (feed.kind === FORECAST || feed.data.complete);
  }

  /** The places UK-AIR publishes; none while the list is incomplete: nothing is decided on it. */
  listed(feed) {
    return this.isComplete(feed)
      ? [...feed.data.entries.values()].filter((e) => !isRemoved(e))
      : [];
  }

  /** The places of a feed remembered in /data: [key, names]. */
  knownOf(kind) {
    const prefix = `${TYPE_OF[kind]}:`;
    return [...this.state.known]
      .filter(([id]) => id.startsWith(prefix))
      .map(([id, names]) => [id.slice(prefix.length), names]);
  }

  /** The same: key -> its last name. */
  lastNames(kind) {
    return new Map(this.knownOf(kind).map(([key, names]) => [key, names.at(-1)]));
  }

  /**
   * The places of a feed that can be chosen: its list, and the remembered ones,
   * still in the list or not. Those also answer to the names they had before: a
   * station keeps its code when UK-AIR renames it.
   */
  choices(kind) {
    const choices = new Map(this.listed(this.feeds.get(kind)).map((e) => [e.key, e]));
    for (const [key, names] of this.knownOf(kind)) {
      choices.set(key, { key, name: names.at(-1), ...choices.get(key), former: names });
    }
    return [...choices.values()];
  }

  /**
   * The places the configuration names: a station code, an exact name, or
   * words that only one place holds. An entry with commas is first taken as
   * one exact name ("Priory Bay, Caldy Island (Beach)"), then as a list.
   */
  resolveTargets() {
    this.targets = [];
    this.unresolved = [];
    this.tooMany = false;
    for (const [kind, wanted, max] of [
      [LEVELS, this.config.stations, MAX_STATIONS],
      [FORECAST, this.config.places, MAX_PLACES],
    ]) {
      const choices = this.choices(kind);
      const found = new Map();
      for (const entry of wanted) {
        const whole = exactEntry(choices, entry);
        const parts = whole
          ? [entry]
          : entry
              .split(',')
              .map((p) => p.trim())
              .filter(Boolean);
        for (const part of parts) {
          // Words are only looked up in the whole list, never among the few
          // places remembered while it is not read or incomplete.
          const matches = this.isComplete(this.feeds.get(kind)) ? searchEntries(choices, part) : [];
          const place =
            whole ?? exactEntry(choices, part) ?? (matches.length === 1 ? matches[0] : undefined);
          if (place) {
            found.set(place.key, place);
          } else {
            this.unresolved.push({ kind, text: part.slice(0, 80) });
          }
        }
      }
      this.tooMany ||= found.size > max;
      for (const { key, name } of [...found.values()].slice(0, max)) {
        this.targets.push({ id: `${TYPE_OF[kind]}:${key}`, type: TYPE_OF[kind], key, name });
      }
    }
    for (const target of this.targets) {
      if (hasValue(this.entryOf(target))) {
        this.state.known.set(target.id, withName(this.state.known.get(target.id), target.name));
      }
    }
  }

  entryOf(target) {
    return this.feeds.get(KIND_OF[target.type]).data?.entries.get(target.key);
  }

  /** The file of a feed is useful: a place is chosen in it, or a search needs its list. */
  wanted(feed) {
    const entries = feed.kind === LEVELS ? this.config.stations : this.config.places;
    return entries.length > 0 || (feed.listWanted && !this.isComplete(feed));
  }

  // --- Pacing ------------------------------------------------------------------------

  /**
   * The monotonic instant from which a feed may be read. Until /data has been
   * read, one interval after the start of the process: it may be a restart
   * loop, which must not read at every start.
   */
  dueAt(feed, mono) {
    const due = Math.min(feed.due, mono + Math.max(feed.maxWait, PAUSE_MAX));
    return this.storeReady ? due : Math.max(due, this.bornMono + feed.minWait);
  }

  /** The wall clock time of the next read, for the user. */
  nextRead(feed) {
    const mono = this.monotonic();
    return this.now() + Math.max(0, this.dueAt(feed, mono) - mono);
  }

  /** The next read of `feed` no sooner than `wait` from now. */
  postpone(feed, wait) {
    feed.due = this.monotonic() + wait;
    this.state.feeds.get(feed.kind).dueAt = this.now() + wait;
  }

  /** The wait after a good read. */
  waitAfter(feed) {
    if (feed.kind === LEVELS) {
      return feed.minWait + this.random() * LEVELS_SPREAD;
    }
    const issue = Math.max(...[...feed.data.entries.values()].map((e) => e.issue));
    const next = issue + FORECAST_NEXT + this.random() * FORECAST_SPREAD - this.now();
    return Math.min(feed.maxWait, Math.max(feed.minWait, next));
  }

  /** Run `work(generation)` after what is running, never alongside it. */
  enqueue(work) {
    const generation = this.generation;
    const run = this.chain.then(() => work(generation));
    this.chain = run.catch(() => {});
    return run;
  }

  /** Every minute. Two ticks never queue up. */
  tick() {
    if (!this.queuedTick) {
      this.queuedTick = this.enqueue((generation) => {
        this.queuedTick = undefined;
        return this.step(generation);
      });
    }
    return this.queuedTick;
  }

  /** Read what is due, then publish what is new: states, scene events, status. */
  async step(generation) {
    for (const feed of this.feeds.values()) {
      const mono = this.monotonic();
      if (
        generation === this.generation &&
        !this.closed &&
        this.wanted(feed) &&
        mono >= this.dueAt(feed, mono)
      ) {
        await this.read(feed);
        await this.publishDiscovered(generation);
      }
    }
    await this.publishStates(generation, { live: true });
    await this.publishAlerts(generation);
    await this.refreshStatus(generation);
  }

  // --- Reading -----------------------------------------------------------------------

  async read(feed) {
    const pace = this.state.feeds.get(feed.kind);
    pace.askedAt = this.now();
    this.postpone(feed, feed.minWait);
    // Written before the download. When it cannot be, a process younger than
    // an interval does not read (it may be a restart loop); an older one does.
    const saved = await this.persist();
    if (!saved && this.monotonic() < this.bornMono + feed.minWait) {
      this.warnOnce('The time of the read could not be written to /data: read postponed');
      return;
    }
    try {
      const answer = await fetchFeed({
        url: feed.url,
        maxBody: feed.maxBody,
        since: feed.data?.lastModified,
        fetchImpl: this.fetchImpl,
        wallNow: this.now,
      });
      if (answer.notModified) {
        feed.data.at = this.now();
      } else {
        let entries;
        try {
          entries = parseFeed(feed.kind, answer.text, this.now(), (w) => this.unknownWording(w));
        } catch (err) {
          throw new SourceError('answer', err.message);
        }
        feed.data = {
          ...(feed.kind === LEVELS
            ? mergeStations(feed.data, entries, this.lastNames(LEVELS), this.now())
            : { entries }),
          lastModified: answer.lastModified,
        };
      }
    } catch (err) {
      this.fail(feed, err instanceof SourceError ? err : new SourceError('answer', 'unexpected'));
      await this.persist();
      return;
    }
    feed.lastError = undefined;
    Object.assign(pace, { okAt: this.now(), streak: 0, failingSince: 0 });
    this.postpone(feed, this.waitAfter(feed));
    this.resolveTargets();
    if (this.storeReady) {
      const copied = await feed.copy.save(saveCopy(feed.kind, feed.data)).catch(() => false);
      if (!copied) {
        // A restart would find an older copy: it may read again after an interval.
        pace.dueAt = Math.min(pace.dueAt, this.now() + feed.minWait);
      }
    }
    await this.persist();
  }

  /** A failed read keeps the last file; the next try waits longer and longer. */
  fail(feed, error) {
    const pace = this.state.feeds.get(feed.kind);
    feed.lastError = error;
    pace.streak = Math.min(20, pace.streak + 1);
    pace.failingSince ||= this.now();
    const growing = Math.min(PAUSE_GROWTH_MAX, PAUSE_BASE * 2 ** (pace.streak - 1));
    const wait = Math.min(PAUSE_MAX, Math.max(growing, error.retryAfterMs ?? 0));
    this.postpone(feed, wait);
    this.logger.warn(
      `${feed.kind}: read failed (${error.message}), next try in ${Math.round(wait / 60_000)} min`,
    );
  }

  /** Failures in a row, and for long enough (at once when nothing was ever read). */
  isDown(feed) {
    const pace = this.state.feeds.get(feed.kind);
    return (
      pace.streak >= OUTAGE_FAILURES &&
      (!feed.data || pace.okAt === 0 || this.now() - pace.okAt >= feed.outageAfter)
    );
  }

  /** The same warning in a row is logged once (the ticks come every minute). */
  warnOnce(text) {
    if (this.warned !== text) {
      this.warned = text;
      this.logger.warn(text);
    }
  }

  /** UK-AIR writes a level with new words: its index is used, and it is told once. */
  unknownWording(wording) {
    if (!this.wordings.has(wording) && this.wordings.size < MAX_WORDINGS) {
      this.wordings.add(wording);
      this.logger.warn(`Unknown wording of a level, its index is used: "${wording}"`);
    }
  }

  // --- Gladys devices and states --------------------------------------------------

  /** The Discovery tab: the places that had a value once; published when it changed, or on demand. */
  async publishDiscovered(generation, { force = false } = {}) {
    if (generation !== this.generation) {
      return;
    }
    const devices = this.targets
      .filter((t) => this.state.known.has(t.id))
      .map((t) => deviceOf(this.gladys, t));
    const key = JSON.stringify(devices);
    if (!force && key === this.lastDiscovered) {
      return;
    }
    try {
      await this.gladys.publishDiscoveredDevices(devices);
      this.lastDiscovered = key;
    } catch (err) {
      this.warnOnce(`publishDiscoveredDevices failed: ${err.message}`);
    }
  }

  /**
   * The values of the devices the user created. `live`: only the values newer
   * than those Gladys has (or corrected by UK-AIR for the same date), as new
   * values (a scene may react). Otherwise (a
   * connection, a device just created) the values Gladys already had, and
   * those of a device it never had a value for, with their date: an old value
   * is never presented as new. Until /data was read, everything is dated.
   */
  async publishStates(generation, { live, device }) {
    if (generation !== this.generation) {
      return;
    }
    const created = new Set(
      (this.gladys.devices ?? [])
        .filter((d) => device === undefined || d.external_id === device)
        .flatMap((d) => (d.features ?? []).map((f) => f.external_id)),
    );
    const wall = this.now();
    const states = [];
    const marks = [];
    for (const target of this.targets) {
      const ids = idsOf(this.gladys, target);
      for (const [key, value, time] of valuesOf(target, this.entryOf(target), wall)) {
        const fid = ids.feature(key);
        const last = this.state.published.get(fid);
        const previous = last?.at ?? 0;
        const given = value.state ?? value.text;
        const isNew = time > previous || given !== last.value;
        if (!created.has(fid) || time < previous || (live ? !isNew : isNew && previous > 0)) {
          continue;
        }
        states.push({
          device_feature_external_id: fid,
          ...value,
          ...(live && this.storeReady
            ? {}
            : { created_at: new Date(Math.min(time, wall)).toISOString() }),
        });
        marks.push([fid, { at: time, value: given }]);
      }
    }
    if (states.length === 0) {
      return;
    }
    try {
      await this.gladys.publishStates(states);
    } catch (err) {
      this.warnOnce(`Publishing the states failed: ${err.message}`);
      return;
    }
    for (const [fid, last] of marks) {
      this.state.published.set(fid, last);
    }
    await this.persist();
  }

  /** A device was created: its values now, dated. */
  deviceCreated(device) {
    return this.enqueue((generation) =>
      this.publishStates(generation, { live: false, device: device?.external_id }),
    );
  }

  /** "Scan": the Discovery tab again, from what was read (no download). */
  scan() {
    return this.enqueue((generation) => this.publishDiscovered(generation, { force: true }));
  }

  // --- Scene events --------------------------------------------------------------------

  /**
   * The scene events. The level last told is kept in /data and only moves up
   * once Gladys accepted the event: refused, it is sent again at the next tick
   * as long as it is still true. The first level seen of a place starts
   * nothing (it is not a change). Only current values count, so a failed read
   * starts nothing and the first good read after it compares with the level
   * from before.
   */
  async publishAlerts(generation) {
    let changed = false;
    for (const target of this.targets) {
      if (generation !== this.generation || !this.storeReady) {
        break;
      }
      const before = this.state.alerts.get(target.id);
      const after =
        target.type === STATION
          ? await this.stationAlert(target, before)
          : await this.forecastAlert(target, before);
      if (after && JSON.stringify(after) !== JSON.stringify(before)) {
        this.state.alerts.set(target.id, after);
        changed = true;
      }
    }
    if (changed) {
      await this.persist();
    }
  }

  /**
   * The index of a station rose to a higher band. `told` is the highest band
   * seen for one measurement: UK-AIR correcting it down, then up again, does not
   * start the same scene twice.
   */
  async stationAlert(target, before) {
    const entry = this.entryOf(target);
    if (!currentLevel(entry, this.now()) || entry.time < before?.at) {
      return before;
    }
    const rank = rankOf(entry.index);
    const corrected = entry.time === before?.at;
    if (before && rank > (corrected ? before.told : before.rank)) {
      const sent = await this.sendEvent(TRIGGERS.POLLUTED, {
        station: idsOf(this.gladys, target).device,
        level: BANDS[rank].key,
        name: target.name,
        index: entry.index,
        previous_level: BANDS[before.rank].key,
      });
      if (!sent) {
        return before;
      }
    }
    return { at: entry.time, rank, told: corrected ? Math.max(before.told, rank) : rank };
  }

  /**
   * A new issue announces polluted air for its first day (today) or the next
   * one: one event per day announced and per issue, never at midnight when the
   * days of an old issue move on.
   */
  async forecastAlert(target, before) {
    const forecast = currentForecast(this.entryOf(target), this.now());
    if (!forecast || forecast.issueDay !== forecast.today) {
      return before;
    }
    const day = forecast.issueDay;
    const ranks = forecast.days.slice(0, 2).map((v) => Math.max(0, rankOf(v ?? 0)));
    const [today, tomorrow] = [ranks[0], ranks[1] ?? 0];
    if (!before || day < before.day) {
      return before ?? { day, today, tomorrow };
    }
    const after = day === before.day ? { ...before } : { day, today: 0, tomorrow: 0 };
    for (const [n, [slot, rank]] of Object.entries({ today, tomorrow }).entries()) {
      if (rank > after[slot]) {
        const sent = await this.sendEvent(TRIGGERS.POLLUTED_FORECAST, {
          place: idsOf(this.gladys, target).device,
          day: slot,
          level: BANDS[rank].key,
          name: target.name,
          index: forecast.days[n],
        });
        if (sent) {
          after[slot] = rank;
        }
      }
    }
    return after;
  }

  async sendEvent(key, data) {
    try {
      await this.gladys.publishSceneEvent(key, data);
      return true;
    } catch (err) {
      this.warnOnce(`Scene event ${key} not accepted: ${err.message}`);
      return false;
    }
  }

  // --- Status ------------------------------------------------------------------------

  async setStatus(connected, message) {
    const bounded = { en: message.en.slice(0, MAX_TEXT), fr: message.fr.slice(0, MAX_TEXT) };
    const key = JSON.stringify([connected, bounded]);
    if (key === this.lastStatus) {
      return;
    }
    try {
      await this.gladys.setConnectionStatus(connected, bounded);
      this.lastStatus = key;
    } catch (err) {
      this.warnOnce(`setConnectionStatus failed: ${err.message}`);
    }
  }

  /**
   * Connected: a chosen place has a current value, or nothing was read yet (or
   * only the partial file of the night) and nothing failed.
   */
  statusOf() {
    const wanted = [...this.feeds.values()].filter((feed) => this.wanted(feed));
    if (this.config.stations.length + this.config.places.length === 0) {
      return { connected: false, text: T.nothingChosen };
    }
    const wall = this.now();
    const current = this.targets.filter((t) => valuesOf(t, this.entryOf(t), wall).length > 0);
    const count = (list, type) => list.filter((t) => t.type === type).length;
    const notRead = wanted.filter((feed) => !this.isComplete(feed) && !this.isDown(feed));
    const texts = [];
    if (this.config.stations.length > 0) {
      texts.push(T.stations(count(this.targets, STATION), count(current, STATION)));
    }
    if (this.config.places.length > 0) {
      texts.push(T.places(count(this.targets, PLACE), count(current, PLACE)));
    }
    if (notRead.some((feed) => !feed.data)) {
      texts.push(T.waiting);
    }
    for (const feed of notRead.filter((f) => f.data)) {
      texts.push(T.incomplete(this.state.feeds.get(feed.kind).dueAt));
    }
    for (const feed of wanted.filter((f) => this.isDown(f))) {
      const pace = this.state.feeds.get(feed.kind);
      const kind = feed.lastError?.kind ?? 'network';
      texts.push(T.outage(feed.kind, pace.okAt || pace.failingSince, reason(kind)));
    }
    const names = (list) => list.map((t) => t.name);
    const read = this.targets.filter((t) => this.feeds.get(KIND_OF[t.type]).data);
    // A station only after a day without it; a forecast place has no partial file.
    const missing = read.filter((t) =>
      t.type === STATION ? isRemoved(this.entryOf(t)) : !this.entryOf(t),
    );
    const silent = read.filter((t) => !missing.includes(t) && !current.includes(t));
    // Before its whole list is read, a name cannot be found yet: not a mistake.
    const unknown = this.unresolved.filter((u) => this.isComplete(this.feeds.get(u.kind)));
    for (const [list, text] of [
      [names(missing), T.missing],
      [names(silent), T.silent],
      [unknown.map((u) => u.text), T.unresolved],
    ]) {
      if (list.length > 0) {
        texts.push(text(list));
      }
    }
    if (this.tooMany) {
      texts.push(T.tooMany(MAX_STATIONS, MAX_PLACES));
    }
    if (this.storeUnreadable) {
      texts.push(T.storeUnreadable);
    }
    texts.push(attribution(wall));
    const waiting =
      notRead.length > 0 && wanted.every((f) => this.state.feeds.get(f.kind).streak === 0);
    return { connected: current.length > 0 || waiting, text: join(texts) };
  }

  async refreshStatus(generation) {
    if (generation === this.generation) {
      const { connected, text } = this.statusOf();
      await this.setStatus(connected, text);
    }
  }

  // --- The buttons -----------------------------------------------------------------------

  /** A step now (a read only if one is due), waited for `ACTION_DEADLINE` at most. */
  async stepNow() {
    let timer;
    const late = new Promise((resolve) => {
      timer = this.timers.setTimeout(resolve, ACTION_DEADLINE);
    });
    try {
      await Promise.race([this.tick(), late]);
    } finally {
      this.timers.clearTimeout(timer);
    }
  }

  /** "Test": the status, when each file was and will be read, the values of each place. */
  async testConnection() {
    await this.stepNow();
    const answer = [this.statusOf().text];
    for (const feed of this.feeds.values()) {
      if (this.wanted(feed)) {
        answer.push(
          T.feedLine(feed.kind, {
            okAt: this.state.feeds.get(feed.kind).okAt,
            failure: feed.lastError && reason(feed.lastError.kind),
            next: this.nextRead(feed),
          }),
        );
      }
    }
    for (const target of this.targets) {
      const values = new Map(
        valuesOf(target, this.entryOf(target), this.now()).map(([key, value]) => [key, value]),
      );
      const text = values.has('index')
        ? same(
            `${values.get('index').state} (${values.get('band').text}), ${values.get('measured-at').text}`,
          )
        : same(values.get('summary')?.text);
      const shown = text.en ? text : T.noValue;
      answer.push({ en: `- ${target.name}: ${shown.en}`, fr: `- ${target.name} : ${shown.fr}` });
    }
    return lines(answer);
  }

  /**
   * "Search": the places whose name holds the words, or the nearest ones to
   * the house when nothing is typed. From the last file read; with none yet, a
   * read is asked for, at the usual pace.
   */
  async search(kind, fields) {
    const feed = this.feeds.get(kind);
    const query = String(fields?.query ?? '')
      .trim()
      .slice(0, 80);
    if (!this.isComplete(feed)) {
      feed.listWanted = true;
      await this.stepNow();
      if (!this.isComplete(feed)) {
        const next = this.nextRead(feed);
        return feed.data ? T.incomplete(next) : T.noList(next);
      }
    }
    const entries = this.listed(feed);
    const line = (e, more = '') => same(`- ${e.code ? `${e.code}: ` : ''}${e.name}${more}`);
    if (query) {
      const found = searchEntries(entries, query);
      const exact = exactEntry(entries, query);
      const shown = [...new Set([...(exact ? [exact] : []), ...found])];
      if (shown.length === 0) {
        return T.noMatch(query);
      }
      const rest = shown.length - MAX_LISTED;
      return lines([
        T.matches,
        ...shown.slice(0, MAX_LISTED).map((e) => line(e)),
        ...(rest > 0 ? [T.more(rest)] : []),
      ]);
    }
    let houses;
    try {
      houses = await this.gladys.getHouses();
    } catch (err) {
      this.logger.warn(`Houses not read: ${String(err?.message).slice(0, 200)}`);
      return T.housesFailed;
    }
    const located = (houses ?? []).filter(
      (h) => Number.isFinite(h.latitude) && Number.isFinite(h.longitude),
    );
    if (located.length === 0) {
      return T.noHouse;
    }
    return lines(
      located
        .slice(0, 3)
        .flatMap((house) => [
          T.nearest(String(house.name).slice(0, 60)),
          ...nearest(entries, { lat: house.latitude, lon: house.longitude }, 8).map(
            ({ entry, km }) => line(entry, ` (${km < 10 ? km.toFixed(1) : Math.round(km)} km)`),
          ),
        ]),
    );
  }
}
