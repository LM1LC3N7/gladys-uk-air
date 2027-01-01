# TODO

## Before announcing

- [ ] Run it in a real Gladys 5.3+: devices, values, status, buttons, both
      scene triggers (milestone 1 ran in the sandbox only).
- [ ] Turn on "Private vulnerability reporting" (SECURITY.md points there).
- [ ] Add the `gladys-assistant-integration` topic to publish in the store.

## To confirm

- [ ] The wording of the Moderate, High and Very High bands: on 2027-01-01 all
      218 stations were "Low"; the others follow the official band names. A
      different wording would show as an unknown value, never a wrong one.
- [ ] The dates in summer: both files write "+0000" in January. A measurement
      dated up to 90 minutes ahead is accepted in case they write UK summer
      time that way.
- [ ] When the forecast is put online (04:16 UTC on 2027-01-01, one day seen)
      and whether it is ever issued twice a day.
- [ ] The wording for a station without data (none seen).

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
  forecast from 05:00 UTC the day after its date, plus up to 3 hours. Both use
  `If-Modified-Since`: the source answers 304 to it (its ETag did not work with
  compression).
- Current: 3 hours for a measurement (dated on the hour, online 40 minutes
  later, read up to 70 minutes after), 48 hours for an issue of the forecast.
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
- The dev dependencies of the template (eslint and its minimatch) have open
  advisories: left to Dependabot; the production tree has none (`ws` 8.23.4).
