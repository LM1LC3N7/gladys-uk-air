// -----------------------------------------------------------------------------
// The configuration the user fills (manifest `config_schema`), normalized so
// the rest of the code never deals with strings or `undefined`.
// -----------------------------------------------------------------------------

// Defaults: they MUST match the `default` values of the manifest
// (test/manifest.test.js checks it).
export const DEFAULT_CONFIG = {
  stations: '',
  forecast_places: '',
};

/** "King's Lynn" -> "king s lynn": lower case, no accents, words only. */
export function searchable(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * The entries of a list field, separated by `;` or a line break. A comma also
 * separates, but some places hold one ("Priory Bay, Caldy Island (Beach)"):
 * it is only split once the list of places is known (app.js).
 */
export function parseEntries(text) {
  const entries = [];
  for (const part of String(text ?? '')
    .slice(0, 5_000)
    .split(/[;\n]+/)) {
    const entry = part.trim().replace(/\s+/g, ' ').slice(0, 500);
    if (searchable(entry) && !entries.includes(entry)) {
      entries.push(entry);
    }
  }
  return entries;
}

export function normalizeConfig(raw) {
  return {
    stations: parseEntries(raw?.stations ?? DEFAULT_CONFIG.stations),
    places: parseEntries(raw?.forecast_places ?? DEFAULT_CONFIG.forecast_places),
  };
}
