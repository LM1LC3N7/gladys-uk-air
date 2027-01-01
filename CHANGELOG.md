# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.1] - 2027-01-01

### Added

- First version: the air pollution index (1 to 10) of the chosen UK-AIR
  measurement stations, its forecast over 5 days for the chosen places, two
  scene triggers ("Polluted air at a station", "Polluted air forecast"), and
  buttons to test, and to find stations and forecast places by name or near
  the house.
- The file of a few stations that UK-AIR publishes for about an hour each night
  does not make the other stations look removed: that is only said after 24 hours
  at least.
- A station renamed by UK-AIR is recognized by its code.

[Unreleased]: https://github.com/LM1LC3N7/gladys-uk-air/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/LM1LC3N7/gladys-uk-air/releases/tag/v0.1.1
