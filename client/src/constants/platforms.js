// Canonical platform names. After specs/platforms/normalize-platform-names.md
// (PR #118), the server stores `reservations.platform` as
// UpperCamelCase ('Airbnb', 'Gitedefrance', etc.) with 'direct' kept
// lowercase as the canonical enum value. The dropdown values below must
// match the stored form so a saved-then-reloaded form repopulates the
// `<Select>` correctly.
export const PLATFORMS = [
  'direct', 'Airbnb', 'Greengo', 'Abritel', 'Abracadaroom', 'Booking', 'GitesDeFrance', 'Pitchup',
];

// Color map keyed by the slug form (lowercase, alphanumeric only). The lookup
// helper `getPlatformColor` normalizes any input shape to the slug before
// matching, so a UpperCamelCase platform name from the DB ('Airbnb',
// 'Gitedefrance'), a free-form label ('Gîtes de France'), or an iCal key all
// resolve to the same colour.
//
// Mirrors the server's `KNOWN_PLATFORM_COLORS` map (server/src/shared/platformColors.js).
// Custom colours pushed from the platforms-colors API are normalized at merge
// time in App.js.
export const PLATFORM_COLORS = {
  direct: '#2F5D46',
  airbnb: '#C93848',
  greengo: '#8BC34A',
  abritel: '#4FA3E0',
  abracadaroom: '#8A55B2',
  booking: '#1B3F8B',
  gitedefrance: '#F2CC3D',
  // The accent-stripped slug of the French plural "Gîtes de France" — same colour
  // so accidental data drift between Gite/Gites doesn't leave the calendar grey.
  gitesdefrance: '#F2CC3D',
  pitchup: '#EF7D22',
};

export const DEFAULT_PLATFORM_COLOR = '#6E6A5E';

// The text colour each platform's bar and badge carry (white or ink), decided by the server from the colour
// (specs/planning/calendar-property-parity.md rule 5) and pushed here with the colour listing by App. The client
// does no contrast math: a platform not in the map reads as white, the colour of the default grey.
export const PLATFORM_TEXT_COLORS = {
  direct: '#FFFFFF',
  airbnb: '#FFFFFF',
  greengo: '#27251F',
  abritel: '#27251F',
  abracadaroom: '#FFFFFF',
  booking: '#FFFFFF',
  gitedefrance: '#27251F',
  gitesdefrance: '#27251F',
  pitchup: '#27251F',
};

/**
 * Reduce any platform-name shape to its slug form: lowercase, alphanumeric only.
 * Examples:
 *   normalizePlatformKey('Airbnb')         → 'airbnb'
 *   normalizePlatformKey('GitesDeFrance')  → 'gitesdefrance'
 *   normalizePlatformKey('Gîtes de France')→ 'gtesdefrance' (NFD strip → 'Gtes de France' → slug)
 *   normalizePlatformKey('direct')         → 'direct'
 *   normalizePlatformKey('')               → ''
 *   normalizePlatformKey(null)             → ''
 *
 * NFD normalization strips combining marks (so 'î' → 'i') before slugging,
 * matching the canonical form spec `normalize-platform-names.md §3.1`.
 */
export function normalizePlatformKey(platform) {
  return String(platform || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function getPlatformColor(platform) {
  const key = normalizePlatformKey(platform);
  if (!key) return DEFAULT_PLATFORM_COLOR;
  return PLATFORM_COLORS[key] || DEFAULT_PLATFORM_COLOR;
}

export const getPlatformTextColor = (platform) => PLATFORM_TEXT_COLORS[normalizePlatformKey(platform)] || '#FFFFFF';

// specs/platforms/platform-settings-relay-and-review.md rule 12 — the display names the server serves with the
// platform colours (`displayNames`, keyed by slug here), loaded once by App. A component that must
// re-render when they arrive subscribes with `subscribePlatformDisplayNames` (PlatformChip does).
const PLATFORM_DISPLAY_NAMES = new Map();
const displayListeners = new Set();
let displayVersion = 0;

export function setPlatformDisplayNames(map = {}) {
  Object.entries(map || {}).forEach(([name, label]) => {
    const key = normalizePlatformKey(name);
    if (key && label) PLATFORM_DISPLAY_NAMES.set(key, String(label));
  });
  displayVersion += 1;
  displayListeners.forEach((listener) => listener());
}

export function subscribePlatformDisplayNames(listener) {
  displayListeners.add(listener);
  return () => displayListeners.delete(listener);
}

export const platformDisplayNamesVersion = () => displayVersion;

/**
 * Display label for a stored platform value: the server's display name (« Gîtes de France ») once
 * loaded, else the stored value read as below. The DB stores canonical UpperCamelCase
 * ('Airbnb', 'GitesDeFrance') which already reads fine; the lowercase 'direct' enum value is
 * capitalised here for display, and so is any value whose stored spelling drifted to lowercase
 * ('abracadaroom' → 'Abracadaroom'). Only the FIRST character is touched: the inner capitals of
 * 'GitesDeFrance' carry its word boundaries and must survive. Empty/unset → ''.
 */
export function formatPlatformLabel(platform) {
  const raw = String(platform || '').trim();
  if (!raw) return '';
  const served = PLATFORM_DISPLAY_NAMES.get(normalizePlatformKey(raw));
  if (served) return served;
  if (normalizePlatformKey(raw) === 'direct') return 'Direct';
  // A mixed-case spelling carries word boundaries in its inner capitals ('GitesDeFrance'), so only
  // the first character is touched. An all-caps one ('BOOKING') carries none, so its tail is
  // lowercased rather than shouted.
  const tail = /[a-z]/.test(raw) ? raw.slice(1) : raw.slice(1).toLowerCase();
  return raw.charAt(0).toUpperCase() + tail;
}
