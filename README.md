# gladys-uk-air

Unofficial [Gladys Assistant](https://gladysassistant.com) external integration:
the air pollution index (Daily Air Quality Index, 1 to 10) of the measurement
stations of the United Kingdom you choose, its forecast over 5 days, and two
scene triggers ("polluted air"), from the two open RSS files of
[UK-AIR](https://uk-air.defra.gov.uk/).

Not affiliated with nor endorsed by Defra or Ricardo. Never tested in a real
home yet.

- User guide: [English](docs/en.md), [français](docs/fr.md).
- No account, no key. One file per feed, whatever the number of places: the
  measurements about once an hour, the forecast once a day.

## Attribution

© Crown 2027 copyright Defra via uk-air.defra.gov.uk, licenced under the Open Government Licence (OGL).

The RSS files carry "(c) Ricardo-AEA". Licence:
[Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
The names Defra, UK-AIR and Ricardo belong to their holders; this unofficial
integration uses none of their logos and is not endorsed by them.

## Development

```bash
npm install
npm test                    # node --test, against the SDK's fake Gladys
npm run lint && npm run format:check
npm run cover               # regenerates cover.png (no logo)
node scripts/mutants.mjs    # mutation check of the guards (not in the CI)
```

Architecture, rules and decisions: [CLAUDE.md](CLAUDE.md), [TODO.md](TODO.md).
Licence: Apache-2.0 ([LICENSE](LICENSE), [notices](THIRD_PARTY_NOTICES.md)).
