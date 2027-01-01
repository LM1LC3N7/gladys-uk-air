# Third-party notices

This integration is licensed under the Apache License 2.0 (see `LICENSE`). It
ports no third-party code: it reads public open data, credited below.

## UK-AIR (Defra, United Kingdom)

The index of the stations and its forecast come from the two RSS files of
[UK-AIR](https://uk-air.defra.gov.uk/) (`current_site_levels.xml` and
`forecast.xml`), under the
[Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/),
with the statement asked for by its
[licence page](https://uk-air.defra.gov.uk/about-these-pages) (read on
2027-01-01):

© Crown 2027 copyright Defra via uk-air.defra.gov.uk, licenced under the Open Government Licence (OGL).

The two files carry the line "(c) Ricardo-AEA", kept here.

Changes made: only the chosen places are shown; the names of the forecast
places are rewritten from capitals; the days of a forecast are counted from
today; an unreadable or old value is left out.

The names Defra, UK-AIR and Ricardo belong to their holders. This unofficial
integration is neither affiliated with them nor endorsed by them, and uses none
of their logos (the licence does not cover logos).

## gladys-testkit (tests only, not in the image)

`test/kit/` holds files copied from gladys-testkit (fake HTTP server, clocks),
Apache License 2.0.
