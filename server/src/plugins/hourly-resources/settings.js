/**
 * The `hourly-resources` settings (specs/resources/resource-booking-pricing-and-invoicing.md rule 5, A1).
 *
 * The VAT rate of a resource sold to a guest with no lodging reservation is the « Taux client extérieur » of the `resources` class, typed on the
 * catalogue; there is no setting for it any more (specs/settings/settings-fewer-fields.md rule 18). 20 % stays the rate while none is typed.
 *
 * `ignitionReminderTime` — the evening time (`HH:MM`) the ignition push leaves when the resource must be lit before 08:00 the
 * next morning (specs/resources/resource-ignition-and-session-push.md rules 5, 15): 20:00 by default, between 08:00 and 23:59.
 */

const DEFAULT_STANDALONE_VAT_RATE = 20;

const DEFAULT_IGNITION_REMINDER_TIME = '20:00';

function validateReminderTime(value) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(value ?? '').trim());
  const minutes = m ? Number(m[1]) * 60 + Number(m[2]) : null;
  if (minutes == null || Number(m[2]) > 59 || minutes < 8 * 60 || minutes > 23 * 60 + 59) return 'Heure du rappel : entre 08:00 et 23:59.';
  return null;
}

const SETTINGS = [
  { key: 'ignitionReminderTime', default: DEFAULT_IGNITION_REMINDER_TIME, validate: validateReminderTime },
];

function ignitionReminderTimeOf(settings) {
  const raw = String(settings.get('ignitionReminderTime') ?? '').trim();
  return validateReminderTime(raw) ? DEFAULT_IGNITION_REMINDER_TIME : raw;
}

// Loop t1 B-3 — the rate typed on the catalogue for the `resources` class (`vat_external_rates`), as the core's settings provider reads it: one rate for a session
// paid in the booking dialog and one sold at the visit's mini SAS. Without one: the setting a database kept when its migration refused to drop it
// (`migrations/settingsFewerFieldsMigration.js`), else 20 %.
function outsideVatRateOf(db) {
  try {
    const row = db.prepare("SELECT rate FROM read_vat_external_rates WHERE vatClass = 'resources'").get();
    if (row && Number.isFinite(Number(row.rate))) return Number(row.rate);
  } catch { /* a schema without the table: no class rate */ }
  try {
    const kept = db.prepare("SELECT value FROM plugin_settings WHERE plugin_id = 'hourly-resources' AND key = 'standaloneVatRate'").get();
    const text = kept ? String(kept.value ?? '').trim().replace(',', '.') : '';
    if (/^\d{1,3}(\.\d{1,2})?$/.test(text) && Number(text) <= 100) return Number(text);
  } catch { /* a schema without plugin settings */ }
  return DEFAULT_STANDALONE_VAT_RATE;
}

module.exports = {
  outsideVatRateOf, SETTINGS, DEFAULT_STANDALONE_VAT_RATE,
  ignitionReminderTimeOf, validateReminderTime, DEFAULT_IGNITION_REMINDER_TIME,
};
