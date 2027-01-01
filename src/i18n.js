// -----------------------------------------------------------------------------
// The user-facing texts: the connection status and the action answers, in
// English and French.
// -----------------------------------------------------------------------------

import { FORECAST, LEVELS } from './constants.js';
import { ukDay, ukTime } from './time.js';

/**
 * The attribution UK-AIR asks for (with its year), the copyright line of the
 * two RSS files, and the licence: shown wherever the data is shown.
 */
export const attribution = (now) => {
  const source = `© Crown ${ukDay(now).slice(0, 4)} copyright Defra via uk-air.defra.gov.uk, licenced under the Open Government Licence (OGL). RSS: (c) Ricardo-AEA.`;
  return { en: source, fr: source };
};

/** Why a download failed, by SourceError kind. */
export function reason(kind) {
  switch (kind) {
    case 'limited':
      return { en: 'too many requests', fr: 'trop de requêtes' };
    case 'server':
      return { en: 'service unavailable', fr: 'service indisponible' };
    case 'refused':
      return { en: 'access refused', fr: 'accès refusé' };
    case 'answer':
      return { en: 'unreadable file', fr: 'fichier illisible' };
    case 'http':
      return { en: 'unexpected answer', fr: 'réponse inattendue' };
    default:
      return { en: 'network error', fr: 'erreur réseau' };
  }
}

const FEED = {
  [LEVELS]: { en: 'Measurements', fr: 'Mesures' },
  [FORECAST]: { en: 'Forecast', fr: 'Prévisions' },
};

export const T = {
  nothingChosen: {
    en: 'No place chosen: enter measurement stations or forecast places in the configuration. The two search buttons find them.',
    fr: 'Aucun lieu choisi : saisissez des stations de mesure ou des lieux de prévision dans la configuration. Les deux boutons de recherche les trouvent.',
  },
  waiting: {
    en: 'First read of UK-AIR to come.',
    fr: 'Première lecture de UK-AIR à venir.',
  },
  // The status and the search button.
  incomplete: (next) => ({
    en: `The list of stations is incomplete (every night, UK-AIR publishes only a few of them for about an hour): next read from ${ukTime(next)}.`,
    fr: `La liste des stations est incomplète (chaque nuit, UK-AIR n'en publie que quelques-unes pendant une heure environ) : prochaine lecture à partir du ${ukTime(next)}.`,
  }),
  stations: (count, current) => ({
    en: `Measurement stations: ${count}, with a current index: ${current}.`,
    fr: `Stations de mesure : ${count}, avec un indice actuel : ${current}.`,
  }),
  places: (count, current) => ({
    en: `Forecast places: ${count}, with a current forecast: ${current}.`,
    fr: `Lieux de prévision : ${count}, avec une prévision actuelle : ${current}.`,
  }),
  // No time of the next try: the status would change at every failure.
  outage: (feed, since, r) => ({
    en: `${FEED[feed].en}: UK-AIR cannot be read${since ? ` since ${ukTime(since)}` : ''} (${r.en}).`,
    fr: `${FEED[feed].fr} : UK-AIR est illisible${since ? ` depuis le ${ukTime(since)}` : ''} (${r.fr}).`,
  }),
  missing: (names) => ({
    en: `No longer in the files of UK-AIR (device kept): ${names.join(', ')}.`,
    fr: `Plus dans les fichiers de UK-AIR (appareil gardé) : ${names.join(', ')}.`,
  }),
  silent: (names) => ({
    en: `Without a current value (nothing published): ${names.join(', ')}.`,
    fr: `Sans valeur actuelle (rien n'est publié) : ${names.join(', ')}.`,
  }),
  unresolved: (entries) => ({
    en: `Not found, or several places match (use the search button, and the code of a station): ${entries.join('; ')}.`,
    fr: `Introuvable, ou plusieurs lieux correspondent (utilisez le bouton de recherche, et le code d'une station) : ${entries.join(' ; ')}.`,
  }),
  tooMany: (stations, places) => ({
    en: `Only the first ${stations} stations and ${places} forecast places are used.`,
    fr: `Seuls les ${stations} premières stations et les ${places} premiers lieux de prévision sont utilisés.`,
  }),
  storeUnreadable: {
    en: 'The /data folder cannot be read: no scene is started until it can.',
    fr: 'Le dossier /data est illisible : aucune scène n’est lancée en attendant.',
  },
  configFailed: {
    en: 'The configuration could not be read from Gladys: trying again.',
    fr: "La configuration n'a pas pu être lue depuis Gladys : nouvel essai en cours.",
  },
  // --- Test button ---
  feedLine: (feed, { okAt, failure, next }) => ({
    en: `${FEED[feed].en}: last read ${okAt ? ukTime(okAt) : 'never'}${failure ? `, last try failed (${failure.en})` : ''}, next read from ${ukTime(next)}.`,
    fr: `${FEED[feed].fr} : dernière lecture ${okAt ? `le ${ukTime(okAt)}` : 'jamais'}${failure ? `, dernier essai en échec (${failure.fr})` : ''}, prochaine lecture à partir du ${ukTime(next)}.`,
  }),
  noValue: { en: 'no current value', fr: 'pas de valeur actuelle' },
  // --- Search buttons ---
  noList: (next) => ({
    en: `The list of places is not read yet: next read from ${ukTime(next)}. Try again then.`,
    fr: `La liste des lieux n'est pas encore lue : prochaine lecture à partir du ${ukTime(next)}. Réessayez ensuite.`,
  }),
  noHouse: {
    en: 'No house with a position in Gladys: type a name, or set the position of your house.',
    fr: 'Aucune maison avec une position dans Gladys : tapez un nom, ou indiquez la position de votre maison.',
  },
  housesFailed: {
    en: 'The position of the house could not be read from Gladys: type a name instead.',
    fr: "La position de la maison n'a pas pu être lue dans Gladys : tapez plutôt un nom.",
  },
  noMatch: (query) => ({
    en: `No place matches "${query}".`,
    fr: `Aucun lieu ne correspond à « ${query} ».`,
  }),
  nearest: (house) => ({
    en: `Nearest to ${house}, copy a name into the configuration:`,
    fr: `Au plus près de ${house}, copiez un nom dans la configuration :`,
  }),
  matches: {
    en: 'Copy a name into the configuration:',
    fr: 'Copiez un nom dans la configuration :',
  },
  more: (n) => ({ en: `… and ${n} more.`, fr: `… et ${n} de plus.` }),
};
