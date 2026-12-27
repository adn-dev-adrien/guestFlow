/**
 * Platforms controller — exposes the canonical platform-name list consumed by the UI dropdowns
 * (reservation form platform <Select> + property iCal-source form). Thin: delegates the union /
 * dedup / sort to platformsModel.listNames(). See specs/platforms/ical-platforms-in-dropdowns.md.
 */

const platformsModel = require('../models/platformsModel');
const database = require('../../../database');
const { isGeneralDepositOff } = require('../../settings/utils/directPaymentPolicy');
const depositRule = require('../../settings/utils/depositRule');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { isOptionalText } = require('../../../shared/bodyText');
const { parsePayoutDueDaysInput } = require('../../../shared/platformPayout');
const { PLATFORM_LIMITS, parseBoundedNumber } = require('../../settings/utils/inputLimits');
const { textColorFor, validateCalendarColor } = require('../../../shared/colorContrast');

function listNames(req, res) {
  res.json({ platforms: platformsModel.listNames() });
}

// Non-direct platforms + their commission % (specs/platforms/platform-price-from-commission.md).
function listWithCommission(req, res) {
  res.json({ platforms: platformsModel.listWithCommission() });
}

// Set a platform's global commission % (refused outside [0, 99.99], never clamped —
// specs/settings/settings-input-guards.md rule 30).
function setCommission(req, res) {
  const parsed = parseBoundedNumber(req.body && req.body.commissionPercent, PLATFORM_LIMITS.commissionPercent);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const updated = platformsModel.setCommissionPercent(req.params.id, parsed.value);
  if (!updated) return res.status(404).json({ error: 'PLATFORM_NOT_FOUND_OR_DIRECT' });
  return res.json({ id: updated.id, name: updated.name, commissionPercent: Number(updated.commissionPercent) || 0 });
}

// Set a platform's GLOBAL calendar colour (specs/platforms/platforms-and-ical-rework.md §3 rules 5-6). The
// `:key` is the platform label/name; an empty colour or the built-in brand colour clears the
// override. Upserts the platform so a never-used built-in can still be recoloured.
function setColor(req, res) {
  const key = decodeURIComponent(req.params.key || '');
  const color = String((req.body && req.body.color) || '').trim();
  const refusal = color ? validateCalendarColor(color) : null;
  if (refusal) return res.status(400).json({ error: refusal });
  const updated = platformsModel.setColor(key, color);
  if (!updated) return res.status(400).json({ error: 'PLATFORM_REQUIRED' });
  return res.json({ name: updated.name, color: updated.color, textColor: textColorFor(updated.color) });
}

// `:key` is the platform label/name. Sets the GLOBAL tourist-tax mode (applies to every property).
// Body `{ touristTaxCollection: 'platform' | 'platform_reversed' | 'owner' }`.
function setTouristTax(req, res) {
  const key = decodeURIComponent(req.params.key || '');
  const mode = req.body && req.body.touristTaxCollection;
  if (!['platform', 'platform_reversed', 'owner'].includes(mode)) {
    return res.status(400).json({ error: 'INVALID_TOURIST_TAX_MODE' });
  }
  const updated = platformsModel.setTouristTaxCollection(key, mode);
  if (!updated) return res.status(400).json({ error: 'PLATFORM_REQUIRED' });
  return res.json({ name: updated.name, touristTaxCollection: updated.touristTaxCollection });
}

// specs/platforms/platform-deposit-toggle.md — set a platform's GLOBAL acompte flag. `:key` is the platform
// label/name. Body `{ takesDeposit: boolean }`. Applies to every property.
function setDepositMode(req, res) {
  const key = decodeURIComponent(req.params.key || '');
  const takesDeposit = req.body && req.body.takesDeposit;
  const updated = platformsModel.setDepositMode(key, takesDeposit);
  if (!updated) return res.status(400).json({ error: 'PLATFORM_REQUIRED' });
  return res.json({ name: updated.name, platformTakesDeposit: updated.platformTakesDeposit });
}

// specs/platforms/platform-payout-due-date.md §4.3 — set a platform's GLOBAL payout delay (days after the
// guest leaves before the transfer is considered late). `:key` is the platform label/name.
// Body `{ days: 0..365 }`. Own channels (`direct`, `Lodgify`) have no payout to wait for.
function setPayoutDueDays(req, res) {
  const key = decodeURIComponent(req.params.key || '');
  if (!key.trim()) return res.status(400).json({ error: 'PLATFORM_REQUIRED' });
  if (isDirectChannel(key)) return res.status(400).json({ error: 'DIRECT_CHANNEL' });
  const days = parsePayoutDueDaysInput(req.body && req.body.days);
  if (days === null) return res.status(400).json({ error: 'INVALID_DAYS' });
  const updated = platformsModel.setPayoutDueDays(key, days);
  if (!updated) return res.status(400).json({ error: 'PLATFORM_REQUIRED' });
  return res.json({ name: updated.name, payoutDueDays: updated.payoutDueDays });
}

const TOURIST_TAX_MODES = ['platform', 'platform_reversed', 'owner'];
const MAX_REVIEW_WHERE = 80;

// GET /api/platforms/settings — the « Plateformes » settings page (specs/settings/settings-rationalization.md
// rule 17): every per-platform commercial setting, in one list.
// A platform that appeared since the boot (a reservation, an intake, an import) is registered first,
// so it is on the page the moment it exists — not after a restart (specs/platforms/platforms-and-ical-rework.md rule 16).
// specs/settings/settings-fewer-fields.md rule 9 — each row says whether its acompte applies.
function settingsRows() {
  const generalOff = isGeneralDepositOff(database);
  return platformsModel.listSettings().map((row) => ({ ...row, depositRule: depositRule.platform({ generalOff }) }));
}

const GENERAL_OFF_NOTE = 'Réglage général sur « Aucun acompte » : l’acompte par plateforme ne s’applique pas.';

// The general « Aucun acompte » switch outranks every platform's: said once (`depositGeneralOffNote`), the page
// shows no per-row line and disables the choice (specs/settings/settings-rationalization.md rule 44).
function listSettings(req, res) {
  platformsModel.rescan();
  const generalOff = isGeneralDepositOff(database);
  res.json({
    platforms: settingsRows(),
    limits: PLATFORM_LIMITS,
    depositGeneralOffNote: generalOff ? GENERAL_OFF_NOTE : null,
  });
}

/**
 * Validates one row of the bulk update. Returns `{ errors, apply }`: `apply` is the list of
 * setter calls to run once EVERY row is valid, so a refused save writes nothing.
 */
function planRow(row, current) {
  const errors = {};
  const apply = [];
  const has = (key) => Object.prototype.hasOwnProperty.call(row, key);
  if (has('color')) {
    const color = String(row.color || '').trim();
    const refusal = color ? validateCalendarColor(color) : null;
    if (refusal) errors.color = refusal;
    else apply.push(() => platformsModel.setColor(current.name, color));
  }
  if (has('commissionPercent')) {
    const parsed = parseBoundedNumber(row.commissionPercent, PLATFORM_LIMITS.commissionPercent);
    if (parsed.error) errors.commissionPercent = parsed.error;
    else apply.push(() => platformsModel.setCommissionPercent(current.id, parsed.value));
  }
  if (!current.isDirect && has('takesDeposit')) {
    apply.push(() => platformsModel.setDepositMode(current.name, row.takesDeposit === true));
  }
  if (!current.isDirect && has('touristTaxCollection')) {
    if (!TOURIST_TAX_MODES.includes(row.touristTaxCollection)) errors.touristTaxCollection = 'Mode inconnu.';
    else apply.push(() => platformsModel.setTouristTaxCollection(current.name, row.touristTaxCollection));
  }
  // specs/plugins/plugins-phase-p-productisation.md rule 19 — `direct` always counts; the others by choice.
  if (!current.isDirect && has('countsAsDirect')) {
    apply.push(() => platformsModel.setCountsAsDirect(current.id, row.countsAsDirect === true));
  }
  // The own-channel guards below read the state AFTER this save: a row ticked « Compté comme vente
  // directe » in the same batch takes no platform rule (specs/platforms/airbnb-no-checkout-chores.md rule 10).
  const ownChannel = current.isDirect
    || (has('countsAsDirect') ? row.countsAsDirect === true : isDirectChannel(current.name));
  // specs/platforms/airbnb-no-checkout-chores.md rule 8 — a platform rule, so never on an own channel.
  if (!ownChannel && has('forbidsGuestChores')) {
    apply.push(() => platformsModel.setForbidsGuestChores(current.id, row.forbidsGuestChores === true));
  }
  // specs/options/baby-bed-supplement.md rules 20-21 — « Lit bébé gratuit », a platform rule, never on an own channel.
  if (!ownChannel && has('babyBedFree')) {
    apply.push(() => platformsModel.setBabyBedFree(current.id, row.babyBedFree === true));
  }
  // specs/platforms/platform-settings-relay-and-review.md rules 1-4 — guest-contact settings, never on an own channel.
  if (!ownChannel && has('relaysGuestEmail')) {
    apply.push(() => platformsModel.setRelaysGuestEmail(current.id, row.relaysGuestEmail === true));
  }
  const reviewNotText = ['reviewWhereFr', 'reviewWhereEn'].filter((key) => !isOptionalText(row[key]));
  reviewNotText.forEach((key) => { errors[key] = 'Texte attendu.'; });
  if (!ownChannel && !reviewNotText.length && (has('reviewWhereFr') || has('reviewWhereEn'))) {
    const fr = has('reviewWhereFr') ? String(row.reviewWhereFr ?? '').trim() : current.reviewWhereFr;
    const en = has('reviewWhereEn') ? String(row.reviewWhereEn ?? '').trim() : current.reviewWhereEn;
    if (fr.length > MAX_REVIEW_WHERE) errors.reviewWhereFr = `${MAX_REVIEW_WHERE} caractères au plus.`;
    if (en.length > MAX_REVIEW_WHERE) errors.reviewWhereEn = `${MAX_REVIEW_WHERE} caractères au plus.`;
    if (fr.length <= MAX_REVIEW_WHERE && en.length <= MAX_REVIEW_WHERE) apply.push(() => platformsModel.setReviewWhere(current.id, { fr, en }));
  }
  if (!ownChannel && has('payoutDueDays')) {
    const parsed = parseBoundedNumber(row.payoutDueDays, PLATFORM_LIMITS.payoutDueDays);
    if (parsed.error) errors.payoutDueDays = parsed.error;
    else apply.push(() => platformsModel.setPayoutDueDays(current.name, parsed.value));
  }
  return { errors, apply };
}

// PUT /api/platforms/settings — body `{ platforms: [{ id, color?, commissionPercent?, takesDeposit?,
// touristTaxCollection?, payoutDueDays?, countsAsDirect?, forbidsGuestChores?, babyBedFree?, relaysGuestEmail?,
// reviewWhereFr?, reviewWhereEn? }] }`. All rows are validated first; one invalid field
// refuses the whole save with `{ code: 'PLATFORMS_INVALID', errors: { [id]: { field: message } } }`.
function saveSettings(req, res) {
  const rows = req.body && Array.isArray(req.body.platforms) ? req.body.platforms : null;
  if (!rows) return res.status(400).json({ code: 'PLATFORMS_INVALID', errors: {} });
  const byId = new Map(platformsModel.listSettings().map((p) => [Number(p.id), p]));
  const errors = {};
  const actions = [];
  for (const row of rows) {
    const current = byId.get(Number(row && row.id));
    if (!current) {
      errors[String(row && row.id)] = { id: 'Plateforme inconnue.' };
      continue;
    }
    const plan = planRow(row, current);
    if (Object.keys(plan.errors).length) errors[String(current.id)] = plan.errors;
    actions.push(...plan.apply);
  }
  if (Object.keys(errors).length) return res.status(400).json({ code: 'PLATFORMS_INVALID', errors });
  actions.forEach((run) => run());
  platformsModel.refreshDirectChannels();
  platformsModel.refreshChoreFreeChannels();
  platformsModel.refreshBabyBedFreeChannels();
  platformsModel.refreshGuestContactChannels();
  return res.json({ platforms: settingsRows() });
}

module.exports = {
  listNames, listWithCommission, setCommission, setColor, setTouristTax, setDepositMode,
  setPayoutDueDays, listSettings, saveSettings,
};
