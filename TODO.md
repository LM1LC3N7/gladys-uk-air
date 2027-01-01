# TODO

## Before announcing

- [ ] Run it in a real Gladys 5.3+: devices, values, status, buttons, both
      scene triggers (milestone 1 ran in the sandbox only).
- [ ] Turn on "Private vulnerability reporting" (SECURITY.md points there).
- [ ] Add the `gladys-assistant-integration` topic to publish in the store.

## To confirm

- [ ] The file of the night, live (see "Decisions"): known from public archives
      only, none later than 2026-05-01.

Confirmed on public archives of the files (2014 to 2026), by the review of
2027-01-01:

- The bands are written "Low", "Moderate", "High" and "Very High", and a station
  without data "n/a": the expected forms.
- In summer the measurements stay in UTC ("+0000") and the forecast is dated
  "06:00:00 +0100"; both are read right.
- The forecast is put online between 04:16 and 05:49 UTC; no second issue of a
  day seen.

## Decisions

- Version 0.1.0 set by hand (package.json, lock, manifest, `docker_image`); the
  User-Agent reads it from package.json.
- Licence checked on 2027-01-01 (about-these-pages): Open Government Licence,
  attribution text copied as written, its year following the current one; the
  line "(c) Ricardo-AEA" of the files kept.
- No logo (the OGL does not cover logos of public bodies): generic cover. No
  mark in the store name or description.
- Category `airquality-sensor` / `aqi`, without a unit: the core has only
  "AQI", read as the US index (0 to 500), while this one goes from 1 to 10.
- Measurements read every 60 to 70 minutes (random, so that homes spread out);
  forecast from 05:00, UK time, the day after its date, plus up to 3 hours. Both use
  `If-Modified-Since`: the source answers 304 to it (its ETag did not work with
  compression).
- Current: 4 hours for a measurement (dated on the hour, online 40 minutes
  later, read up to 70 minutes after, and many stations are one hour late: 3 h 48
  at most), 48 hours for an issue of the forecast.
- The file of the night: made between 00:37 and 00:57 UTC, it holds 2 to 16
  stations instead of about 200. A file is partial when it holds less than half
  the stations of the largest of the last 24 files, or under 50 until 24 files
  were read. Relative, so that it follows the network; over 24 files (a day), so
  that a whole file is always among them and a new normal is taken within a day.
  A partial file updates the stations it holds and nothing else.
- A station is removed at the 25th whole file in a row without it (24 hours at
  least, reads being 60 minutes apart). Files are counted, not hours: an outage
  or a clock set forward is no absence.
- The list of stations kept: 2,000 stations and 7 days at most.
- The level comes from the index, not from its words (the official bands follow
  from the index): a new wording must not lose an alert.
- A station renamed is recognized by its code (`f_site_id`), from the last 5 names
  kept in /data; a former name that another station has now is ambiguous.
- The days of a forecast move on at midnight UK time; the fifth day then has no
  new value until the morning issue (Gladys keeps the former one): the summary
  text carries the dates.
- Scene events: a rise to a higher band at a station; today or tomorrow polluted
  in a new issue, once per day announced and per issue. The first level seen
  starts nothing. An event refused by Gladys is sent again each minute while it
  is still true; if Gladys accepted it but its answer was lost, it may come
  twice.
- The key of a forecast place is its name plus 6 characters of a hash of its
  exact spelling: the file gives no code, and has pairs such as "GREAT
  YARMOUTH" and "GREAT_YARMOUTH".
- `location: true`: the house position is only used on the spot, by the search
  buttons, to sort places by distance; never stored nor logged.
- The last good file of each feed is copied to /data: a restart publishes and
  searches without a download.
- `keywords`: none. `countries`: `["GB"]` (Gladys >= 5.3.0).
- `npm audit`, dev dependencies included: 0 on 2027-01-01.
- Mutants of the review left out of scripts/mutants.json, as they change nothing
  that can be seen: the cap of a pause in app.js (`retryAfterMs` has the same
  one); the sign of a southern latitude (outside the UK box either way); "Very
  High" from 9 (9 is found in "High" first).

## Next patch

Next patch (uk-air-r2): "St. Albans" copied from the search is not found, group twin places by searchable(entry.name) (N1); tests for an unknown forecast day and for forecastAlert after a restart (N2)
