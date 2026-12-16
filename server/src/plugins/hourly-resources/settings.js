/**
 * The `hourly-resources` settings (specs/resources/resource-booking-pricing-and-invoicing.md rule 5, A1).
 *
 * `standaloneVatRate` — the VAT rate of a resource sold to a guest with no lodging reservation, in percent: 20 by
 * default, and a setting because the rate may change. An issued invoice keeps the rate it was issued with.
 *
 * `ignitionReminderTime` — the evening time (`HH:MM`) the ignition push leaves when the resource must be lit before 08:00 the
 * next morning (specs/resources/resource-ignition-and-session-push.md rules 5, 15): 20:00 by default, between 08:00 and 23:59.
 */

const DEFAULT_STANDALONE_VAT_RATE = 20;

function validateRate(value) {
  const text = String(value ?? '').trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text) || Number(text) > 100) return 'Taux de TVA : un nombre entre 0 et 100.';
  return null;
}

const DEFAULT_IGNITION_REMINDER_TIME = '20:00';

function validateReminderTime(value) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(value ?? '').trim());
  const minutes = m ? Number(m[1]) * 60 + Number(m[2]) : null;
  if (minutes == null || Number(m[2]) > 59 || minutes < 8 * 60 || minutes > 23 * 60 + 59) return 'Heure du rappel : entre 08:00 et 23:59.';
  return null;
}

const SETTINGS = [
  { key: 'standaloneVatRate', default: String(DEFAULT_STANDALONE_VAT_RATE), validate: validateRate },
  { key: 'ignitionReminderTime', default: DEFAULT_IGNITION_REMINDER_TIME, validate: validateReminderTime },
];

function standaloneVatRateOf(settings) {
  const raw = String(settings.get('standaloneVatRate') ?? '').trim().replace(',', '.');
  return validateRate(raw) ? DEFAULT_STANDALONE_VAT_RATE : Number(raw);
}

function ignitionReminderTimeOf(settings) {
  const raw = String(settings.get('ignitionReminderTime') ?? '').trim();
  return validateReminderTime(raw) ? DEFAULT_IGNITION_REMINDER_TIME : raw;
}

// Loop t1 B-3 — the rate typed on the catalogue for the `resources` class (`vat_external_rates`) wins over the plugin's setting, as the core's settings
// provider reads it: one rate for a session paid in the booking dialog and one sold at the visit's mini SAS.
function outsideVatRateOf(db, fallback) {
  try {
    const row = db.prepare("SELECT rate FROM read_vat_external_rates WHERE vatClass = 'resources'").get();
    if (row && Number.isFinite(Number(row.rate))) return Number(row.rate);
  } catch { /* a schema without the table: the plugin's setting */ }
  return fallback();
}

module.exports = {
  outsideVatRateOf, SETTINGS, standaloneVatRateOf, validateRate, DEFAULT_STANDALONE_VAT_RATE,
  ignitionReminderTimeOf, validateReminderTime, DEFAULT_IGNITION_REMINDER_TIME,
};
