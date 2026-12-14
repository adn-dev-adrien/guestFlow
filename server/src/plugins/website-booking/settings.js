/**
 * The two settings of the website booking, in plugin_settings (specs/plugins/plugins-phase-2-hosts.md rules
 * 25, 27-28): the CGV enforcement switch and the WordPress plugin version last seen on a booking
 * request. `bindStore(ctx.settings)` runs at register; the controllers read through this module.
 */

const DECLARED = [
  { key: 'requireTermsAcceptance', default: '1' },
  { key: 'lastSeenPluginVersion', internal: true },
  // specs/site/public-request-abuse-and-grouping.md rule 24 — when the site first reported a plugin that
  // solves the proof of work. Once set, the proof stays required; nothing resets it.
  { key: 'proofEnforcedSince', internal: true },
];

const PLUGIN_ID = 'website-booking';

let store = null;

function bindStore(settingsStore) {
  store = settingsStore;
}

// Only an explicit '0' lifts the enforcement (specs/reservations/terms-acceptance-record.md rule 17): a missing
// value keeps the safe default, on — and so does a store not bound yet (a suite without the loader).
function termsSettings() {
  if (!store) return { requireTermsAcceptance: true, lastSeenPluginVersion: '' };
  return {
    requireTermsAcceptance: String(store.get('requireTermsAcceptance')) !== '0',
    lastSeenPluginVersion: String(store.get('lastSeenPluginVersion') || ''),
  };
}

function setRequireTermsAcceptance(on) {
  store.set('requireTermsAcceptance', on ? '1' : '0');
}

function recordPluginVersion(version) {
  store.set('lastSeenPluginVersion', String(version || ''));
}

function proofEnforcedSince() {
  if (!store) return '';
  return String(store.get('proofEnforcedSince') || '');
}

function markProofEnforced() {
  if (store) store.set('proofEnforcedSince', new Date().toISOString());
}

module.exports = {
  DECLARED,
  PLUGIN_ID,
  bindStore,
  termsSettings,
  setRequireTermsAcceptance,
  recordPluginVersion,
  proofEnforcedSince,
  markProofEnforced,
};
