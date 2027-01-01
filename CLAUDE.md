# CLAUDE.md

Project rules for coding assistants and human contributors.

## What this is

A Gladys Assistant **external integration** (Node 22+, ESM, no build step, own
sandboxed container) built on
[`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js),
its only runtime dependency. It reads the two RSS files of UK-AIR (Defra, Open
Government Licence) and publishes the Daily Air Quality Index of the chosen
stations and its 5-day forecast.

## Commands

```bash
npm install
npm test                       # node --test, the built-in runner
npm run lint && npm run format:check
node scripts/mutants.mjs       # mutation check of the guards (one at a time)
npm run cover                  # cover.png, generated, no logo
```

## Architecture

```
index.js            SDK wiring only
src/app.js          pacing, /data, publication, scene events, status, buttons (AirApp)
src/feeds.js        the two files -> entries (strict), search, distances, /data rows
src/devices.js      entries -> Gladys devices and current values
src/http.js         one bounded download, with its errors (SourceError)
src/store.js        /data: FileStore (async, never trusted), state and copies
src/time.js         UK days and times, strict RFC 822 dates
src/config.js       configuration normalization (mirrors the manifest defaults)
src/i18n.js         status and answers, English and French, attribution
src/constants.js    URLs, bounds, pacing, keys (forever)
test/kit/           copy of gladys-testkit pieces (fake HTTP server, clocks)
```

## Rules

- **Never read more often than the source publishes** (measurements 60 min,
  forecast 3 h and only while the new issue is late), whatever happens
  (restart, reconnection, configuration, buttons): monotonic clock, time of the
  next read written to /data before the download.
- **Strict reading**: any line that is not the expected one is an unknown value
  (only the word of the band may be new: the index gives the level); never a guess, never 0, never a value on the wrong day.
- **The file of the night is partial**: no name, code, "not found" nor "removed"
  is decided on it (`mergeStations`, `isComplete`).
- A failed read publishes nothing, starts no scene and empties nothing.
- A scene level only moves up once Gladys accepted the event.
- Stations and forecast places are two lists: never map one to the other.
- **Attribution** (exact text, current year, Ricardo-AEA line) wherever the
  data is shown; no logo.
- External ids and feature keys are forever (`station:<code>`,
  `forecast:<name>-<hash>`).
- Versions belong to the Release workflow; never write one in `src/` or a test.
- Every user-visible change adds a line under `## [Unreleased]` in CHANGELOG.md.
- Texts bilingual (en/fr), docs/en.md and docs/fr.md kept in sync with the code.
