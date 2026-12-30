// @ts-check
// The Studio's addresses, in ONE place (specs/guest-app/guest-app-studio-subject-interface.md §7 « Regression guard »): the
// characterization specs under e2e/specs/studio/ never write a Studio path themselves. The refactor changes the
// addresses (`/:propertyId/…` → `/logement/:propertyId/…`, `/reglages/x` → `/etablissement/x`) here and nowhere else.
//
// The Studio is its own app, served by the backend at `/studio` for an admin session — not by the client dev server —
// so these are absolute URLs on the backend's origin. The session cookie is host-scoped (ports are ignored), hence the
// `localhost:3000` login of globalSetup is sent to `localhost:<server port>` as well.

const { SERVER_PORT } = require('../clientUrl');

const STUDIO = `http://localhost:${SERVER_PORT}/studio`;

const studioUrl = (path = '') => `${STUDIO}${path}`;

const lodging = (propertyId, screen) => studioUrl(`/logement/${propertyId}/${screen}`);
const bath = (resourceId, screen) => studioUrl(`/bain/${resourceId}/${screen}`);

module.exports = {
  studioUrl,
  STUDIO_ROOT: studioUrl('/'),
  lodgingModules: (propertyId) => lodging(propertyId, 'modules'),
  lodgingInfos: (propertyId) => lodging(propertyId, 'infos'),
  lodgingBooklet: (propertyId) => lodging(propertyId, 'livret'),
  lodgingShop: (propertyId) => lodging(propertyId, 'boutique'),
  lodgingHome: (propertyId) => lodging(propertyId, 'domotique'),
  bathModules: (resourceId) => bath(resourceId, 'modules'),
  bathInfos: (resourceId) => bath(resourceId, 'infos'),
  bathBooklet: (resourceId) => bath(resourceId, 'livret'),
  settingsService: () => studioUrl('/etablissement/service'),
  settingsPlaces: () => studioUrl('/etablissement/pratique'),
  settingsApplication: () => studioUrl('/etablissement/application'),
  settingsEstate: () => studioUrl('/etablissement/domaine'),
  settingsPhotos: () => studioUrl('/etablissement/photos'),
  // The former address of the bath's screens (« Réglages › Mon bain »): it redirects to the first bath's Modules.
  legacyBathSettings: () => studioUrl('/reglages/mon-bain'),
  // A page of the Studio's own origin, to run API reads from the Studio's session (the cookie is the same).
  apiUrl: (path) => `http://localhost:${SERVER_PORT}${path}`,
};
