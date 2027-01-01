# UK Air Pollution

Unofficial integration, not affiliated with nor endorsed by Defra or Ricardo. It
has **never been tested** in a real home yet.

It brings into Gladys the **Daily Air Quality Index** of the United Kingdom, from
1 (low pollution) to 10 (very high), as published on
[UK-AIR](https://uk-air.defra.gov.uk/):

- the index **measured** at the stations you choose, every hour;
- the index **forecast** over 5 days at the places you choose.

No account, no key. Gladys 5.3 or later.

## Attribution

© Crown 2027 copyright Defra via uk-air.defra.gov.uk, licenced under the Open Government Licence (OGL).

The files carry "(c) Ricardo-AEA". Licence:
[Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
The names Defra, UK-AIR and Ricardo belong to their holders; no logo of theirs
is used.

## Configuration

The stations and the forecast places are **two different lists**: a forecast
place (a town, an airport, a beach...) is not a measurement station.

1. Press **Search stations** or **Search forecast places**. Without a word, they
   list the places nearest to your house (its position must be set in Gladys;
   it is used on the spot and never sent). With a word, they list the places
   whose name holds it.
2. Copy the names into **Measurement stations** (20 at most, a code such as
   `MY1` works too) and **Forecast places** (10 at most), separated by commas or
   semicolons.
3. Save, then add the devices from the **Discovery** tab.

A word that only one place holds is enough. When several match, the status says
so and the place is not used.

## The devices

A **station** has three features:

| Feature                    | Value                                     |
| -------------------------- | ----------------------------------------- |
| Air pollution index (1-10) | the last index measured                   |
| Air pollution band         | Low, Moderate, High or Very High          |
| Measured at (UK time)      | the time of that measurement (GMT or BST) |

A **forecast place** has six: the index forecast today, tomorrow, and in 2, 3
and 4 days, and a text with the dates ("Fri 1 Jan: 2, Sat 2 Jan: 2...").

The days move on by one at midnight, UK time. Until the new forecast of the
morning, "in 4 days" has no new value and Gladys keeps showing the former one:
the text with the dates never mixes them up.

The bands are 1 to 3 Low, 4 to 6 Moderate, 7 to 9 High, 10 Very High. UK-AIR
gives the meaning of each and the health advice:
[about the index](https://uk-air.defra.gov.uk/air-pollution/daqi).

## Scenes

- **Polluted air at a station**: the measured index rose to a higher band
  (moderate, high or very high). It starts at each rise: an index going back and
  forth between 3 and 4 starts it again each time. Choose "High" and "Very high"
  only to be told less often.
- **Polluted air forecast**: the new forecast of the day gives at least
  "Moderate" for today or tomorrow. Once per day announced, when the new
  forecast is read (between 05:00 and 08:00 UTC as a rule).

The first level seen of a place starts nothing. A failed read starts nothing
either; if the air got worse meanwhile, the scene starts at the first good read.
If Gladys refuses an event, it is sent again every minute while the air is still
polluted.

You can also use the index itself as a trigger, like any sensor value.

## What is current

- A measurement older than **3 hours** is no longer current, a forecast issued
  more than **48 hours** ago neither: nothing is published, and the status says
  which place has no current value. Gladys keeps showing the last one it got.
- A silent station or a text the integration does not know is an unknown value:
  never 0.
- A station that UK-AIR removes is named in the status, and its device kept.

## When UK-AIR is read

One file holds every station, another every forecast place: one read each,
whatever the number of places. A file without a chosen place is not read.

- Measurements: every 60 to 70 minutes. UK-AIR publishes them every hour, about
  40 minutes late.
- Forecast: once a day, from 05:00 UTC plus up to 3 hours at random; then every 3
  hours only if the new one is late.

Nothing reads sooner: neither a restart, a new configuration nor a button.

After a failure, the next try comes 15 minutes later, then 30, 60... up to 3
hours (6 if the server asks for it). The status shows an outage after 3 failures
in a row and 3 hours without the measurements, or 30 hours without the forecast.
