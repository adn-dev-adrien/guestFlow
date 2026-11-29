/**
 * The payment-schedule defaults of a privatization (specs/reservations/domain-privatization.md rules 20, 26): one schedule for the fiche, never one
 * property's. Stored in plugin_settings, read and written through `GET/PUT /api/plugins/domain-privatization/settings`.
 */

const DEFAULTS = Object.freeze({ depositPercent: 30, depositDueDays: 7, balanceDaysBefore: 30, extraBedPricePerPersonNight: 35 });

const whole = (min, max, message) => (value) => {
  if (value === '' || value == null) return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? null : message;
};

// Rule 26 — a price, in euros: ≥ 0, a comma or a dot for the decimals.
const amount = (value) => {
  if (value === '' || value == null) return null;
  const n = Number(String(value).trim().replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? null : 'Le prix du couchage d’appoint est un montant supérieur ou égal à 0.';
};

const SETTING_KEYS = Object.freeze([
  {
    key: 'depositPercent', default: String(DEFAULTS.depositPercent), validate: whole(0, 100, 'L’acompte est un pourcentage entier entre 0 et 100.'),
  },
  {
    key: 'depositDueDays', default: String(DEFAULTS.depositDueDays), validate: whole(0, 365, 'Le délai de l’acompte est un nombre de jours entre 0 et 365.'),
  },
  {
    key: 'balanceDaysBefore', default: String(DEFAULTS.balanceDaysBefore), validate: whole(0, 365, 'Le solde est dû entre 0 et 365 jours avant l’arrivée.'),
  },
  {
    key: 'extraBedPricePerPersonNight', default: String(DEFAULTS.extraBedPricePerPersonNight), validate: amount,
  },
  // Multi-property-stays rule 13 — when the « Forfait privatisation » option was created or found: it is created ONCE, so an option the operator deleted
  // (or whose tag they removed) is never recreated. The plugin's own bookkeeping, never shown or written by the settings page.
  { key: 'feeOptionRecordedAt', internal: true, default: '' },
]);

// The schedule settings the engine reads (`settings.schedule`), from the plugin's stored values.
function scheduleSettings(get) {
  const read = (key) => {
    const raw = get(key);
    const value = raw === '' || raw == null ? NaN : Number(raw);
    return Number.isFinite(value) ? value : DEFAULTS[key];
  };
  const depositPercent = read('depositPercent');
  return {
    depositPercent,
    depositEnabled: depositPercent > 0 ? 1 : 0,
    depositDueDays: read('depositDueDays'),
    balanceDaysBefore: read('balanceDaysBefore'),
  };
}

// Rule 26 — the price per person and night the suggested extra bed is pre-filled with (arbitrage B4).
function extraBedPrice(get) {
  const raw = get('extraBedPricePerPersonNight');
  const value = raw === '' || raw == null ? NaN : Number(String(raw).replace(',', '.'));
  return Number.isFinite(value) && value >= 0 ? value : DEFAULTS.extraBedPricePerPersonNight;
}

module.exports = { DEFAULTS, SETTING_KEYS, scheduleSettings, extraBedPrice };
