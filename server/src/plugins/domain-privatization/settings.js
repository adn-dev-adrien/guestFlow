/**
 * The payment-schedule defaults of a privatization (specs/reservations/domain-privatization.md rule 20): one schedule for the fiche, never one
 * property's. Stored in plugin_settings, read and written through `GET/PUT /api/plugins/domain-privatization/settings`.
 */

const DEFAULTS = Object.freeze({ depositPercent: 30, depositDueDays: 7, balanceDaysBefore: 30 });

const whole = (min, max, message) => (value) => {
  if (value === '' || value == null) return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? null : message;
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

module.exports = { DEFAULTS, SETTING_KEYS, scheduleSettings };
