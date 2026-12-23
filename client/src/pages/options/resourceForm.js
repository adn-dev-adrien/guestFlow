/**
 * The resource editor's form model: the stored resource ⇄ the form, the payload and the inline checks
 * that mirror the server's (specs/options/options-resources-ux.md rule 21). Amounts are the text typed
 * (« 12,5 »); a comma is accepted.
 */
import { FIELD } from '../../constants/optionsResourcesTexts';
import { amountProblem, isBlank, parseAmount } from './optionForm';
import { emptyExternalSale, externalSaleFromItem, externalSalePayload } from './externalSaleForm';

const toText = (value) => (value === null || value === undefined ? '' : String(value).replace('.', ','));
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

export const emptyResource = {
  name: '', quantity: '1', price: '0', priceType: 'per_stay', propertyIds: [], description: '',
  propertyPricing: {},
  isComplex: false, slotDuration: 60, minimumUsageMinutes: 60, openTime: '08:00', closeTime: '22:00', openDays: ALL_DAYS, turnoverMinutes: 0,
  showsPlanningCard: false, hourlyEveningStart: '',
  heatUpMinutes: 0, heatRetentionMinutes: 0, ignitionLeadMinutes: null, durationErrors: {}, bookingNoticeHours: 0, bookingHorizonMonths: 3, sessionMaxPeople: '',
  equipmentArticleRef: '', equipmentIncludedExternal: '0',
  emailBookedText: '', emailBookedTextEn: '',
  ...emptyExternalSale,
};

/** The blank form of a new resource, with the defaults of the contributed price forms. */
export const emptyResourceFor = (forms = []) => ({ ...emptyResource, ...Object.assign({}, ...forms.map((f) => f.defaults)) });

const DEFAULT_HOURLY_SETTINGS = {
  isComplex: 0, slotDuration: 5, minimumUsageMinutes: 0, openTime: '08:00', closeTime: '22:00',
  openDays: JSON.stringify(ALL_DAYS), turnoverMinutes: 0, showsPlanningCard: 0,
  hourlyEveningStart: null,
  heatUpMinutes: 0, heatRetentionMinutes: 0, ignitionLeadMinutes: null, bookingNoticeHours: 0, bookingHorizonMonths: 3, sessionMaxPeople: null,
  equipmentArticleRef: null, equipmentIncludedExternal: 0,
};

function hourlySettings(form) {
  if (form.priceType !== 'per_hour') return DEFAULT_HOURLY_SETTINGS;
  const slotted = Boolean(form.isComplex);
  const card = Boolean(form.showsPlanningCard);
  return {
    isComplex: slotted ? 1 : 0,
    slotDuration: slotted ? (Number(form.slotDuration) || 5) : 5,
    minimumUsageMinutes: Number(form.minimumUsageMinutes) || 60,
    openTime: slotted ? (form.openTime || '08:00') : '08:00',
    closeTime: slotted ? (form.closeTime || '22:00') : '22:00',
    openDays: JSON.stringify(slotted ? (form.openDays || ALL_DAYS) : ALL_DAYS),
    turnoverMinutes: slotted ? (Number(form.turnoverMinutes) || 0) : 0,
    showsPlanningCard: card ? 1 : 0,
    hourlyEveningStart: card && form.hourlyEveningStart ? form.hourlyEveningStart : null,
    heatUpMinutes: Math.max(0, Number(form.heatUpMinutes) || 0),
    heatRetentionMinutes: Math.max(0, Number(form.heatRetentionMinutes) || 0),
    // null = « same as the heat-up »; sent as typed, the server alone judges the bounds.
    ignitionLeadMinutes: form.ignitionLeadMinutes == null ? null : Number(form.ignitionLeadMinutes),
    // Sent as typed: the server alone judges the range (whole hours, 0 to 48).
    bookingNoticeHours: Number(form.bookingNoticeHours) || 0,
    bookingHorizonMonths: slotted ? (Number(form.bookingHorizonMonths) || 3) : 3,
    sessionMaxPeople: card && !isBlank(form.sessionMaxPeople) ? Number(form.sessionMaxPeople) : null,
    // specs/resources/per-person-equipment.md rule 1 — the equipment per person of a resource on the planning, and the units an outside price includes.
    equipmentArticleRef: card && form.equipmentArticleRef ? form.equipmentArticleRef : null,
    equipmentIncludedExternal: card && form.equipmentArticleRef ? (Number(form.equipmentIncludedExternal) || 0) : 0,
  };
}

const amountOf = (text) => (isBlank(text) ? 0 : parseAmount(text));

/** The form with a new scope: the price lines of properties that left it are dropped. */
export function withScope(form, ids) {
  const kept = ids.length > 0 ? new Set(ids.map(String)) : null;
  const propertyPricing = Object.fromEntries(
    Object.entries(form.propertyPricing || {}).filter(([pid]) => !kept || kept.has(pid)),
  );
  return { ...form, propertyIds: ids, propertyPricing };
}

const inScope = (form, pid) => form.propertyIds.length === 0 || form.propertyIds.map(String).includes(String(pid));

/**
 * `forms` are the price-form models the live plugins contribute (`resources.priceFields`: `defaults`, `fromItem`, `payload`, `validate` — the hourly price grids are the
 * hourly plugin's, specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 28); the core form knows none of their fields.
 *
 * The API payload. Hours, slots and the planning card are for a resource sold by the hour only
 * (specs/plugins/plugins-phase-3c-hourly-resources.md rule 4): cleared otherwise. A property line with no typed
 * price is sent with `price: null` — it inherits the base price on the server (rule 28); lines of
 * properties outside the scope are not sent.
 */
export function toResourcePayload(form, forms = []) {
  const base = form.priceType === 'free' ? 0 : amountOf(form.price);
  return {
    name: form.name,
    quantity: Number(form.quantity) || 0,
    price: base,
    priceType: form.priceType || 'per_stay',
    propertyIds: form.propertyIds && form.propertyIds.length > 0 ? form.propertyIds : [],
    propertyPricing: Object.entries(form.propertyPricing || {}).reduce((acc, [propertyId, line]) => {
      if (!inScope(form, propertyId)) return acc;
      // A resource sold by the hour on the planning has no price per lodging: only its offered hour (rule 3). One with no planning card keeps its prices (rule 4).
      const planned = form.priceType === 'per_hour' && Boolean(form.showsPlanningCard);
      const typed = !planned && line && !isBlank(line.price);
      const freeMinutes = form.priceType === 'per_hour' ? Math.max(0, Math.round(Number(line && line.freeMinutes) || 0)) : 0;
      if (typed || freeMinutes > 0) acc[String(propertyId)] = { price: typed ? parseAmount(line.price) : null, freeMinutes };
      return acc;
    }, {}),
    note: form.description || '',
    emailBookedText: form.emailBookedText || '',
    emailBookedTextEn: form.emailBookedTextEn || '',
    ...externalSalePayload(form),
    ...hourlySettings(form),
    ...Object.assign({}, ...forms.map((f) => f.payload(form))),
  };
}

function openDaysOf(item) {
  try {
    if (item.openDays) return typeof item.openDays === 'string' ? JSON.parse(item.openDays) : item.openDays;
    const closed = JSON.parse(item.closedDays || '[]');
    return ALL_DAYS.filter((d) => !closed.includes(d));
  } catch {
    return ALL_DAYS;
  }
}

export function formFromResource(item, forms = []) {
  const pricing = item.propertyPricing && typeof item.propertyPricing === 'object'
    ? item.propertyPricing
    : Object.entries(item.propertyPrices || {}).reduce((acc, [pid, price]) => {
      acc[String(pid)] = { price: Number(price || 0), freeMinutes: 0 };
      return acc;
    }, {});
  return {
    ...emptyResource,
    ...Object.assign({}, ...forms.map((f) => f.defaults)),
    ...item,
    quantity: String(item.quantity ?? 0),
    price: toText(item.basePrice ?? item.price ?? 0),
    propertyIds: Array.isArray(item.propertyIds) ? item.propertyIds.map(Number) : [],
    propertyPricing: Object.fromEntries(Object.entries(pricing).map(([pid, line]) => [
      pid, { price: toText(line.price), freeMinutes: Number(line.freeMinutes || 0) },
    ])),
    description: item.note || item.description || '',
    isComplex: Boolean(item.isComplex),
    showsPlanningCard: Boolean(item.showsPlanningCard),
    hourlyEveningStart: item.hourlyEveningStart || '',
    ...Object.assign({}, ...forms.map((f) => f.fromItem(item))),
    slotDuration: item.slotDuration || 5,
    minimumUsageMinutes: Number(item.minimumUsageMinutes || 0),
    openTime: item.openTime || '08:00',
    closeTime: item.closeTime || '22:00',
    openDays: openDaysOf(item),
    turnoverMinutes: Number(item.turnoverMinutes || 0),
    heatUpMinutes: Number(item.heatUpMinutes || 0),
    heatRetentionMinutes: Number(item.heatRetentionMinutes || 0),
    ignitionLeadMinutes: item.ignitionLeadMinutes == null ? null : Number(item.ignitionLeadMinutes),
    durationErrors: {},
    bookingNoticeHours: Number(item.bookingNoticeHours || 0),
    bookingHorizonMonths: Number(item.bookingHorizonMonths || 3),
    sessionMaxPeople: toText(item.sessionMaxPeople),
    equipmentArticleRef: item.equipmentArticleRef || '',
    equipmentIncludedExternal: toText(item.equipmentIncludedExternal ?? 0),
    emailBookedText: item.emailBookedText || '',
    emailBookedTextEn: item.emailBookedTextEn || '',
    ...externalSaleFromItem(item),
  };
}

/** Inline checks, keyed like the server's `details[].field`. */
export function validateResourceForm(form, forms = []) {
  const errors = {};
  if (!String(form.name || '').trim()) errors.name = FIELD.titleRequired;
  const quantity = String(form.quantity ?? '').trim();
  if (!/^\d+$/.test(quantity)) errors.quantity = FIELD.wholeNumber;
  if (form.priceType !== 'free' && !isBlank(form.price)) {
    const message = amountProblem(form.price);
    if (message) errors.price = message;
  }
  Object.entries(form.propertyPricing || {}).forEach(([pid, line]) => {
    if (!line || isBlank(line.price) || !inScope(form, pid)) return;
    const message = amountProblem(line.price);
    if (message) errors[`propertyPricing.${pid}`] = message;
  });
  if (form.priceType === 'per_hour' && form.isComplex && form.openTime && form.closeTime && form.closeTime <= form.openTime) {
    errors.closeTime = FIELD.afterOpening;
  }
  if (form.priceType === 'per_hour' && form.isComplex && form.bookingHorizonMonths !== undefined) {
    const months = Number(form.bookingHorizonMonths);
    if (!Number.isInteger(months) || months < 1 || months > 24) errors.bookingHorizonMonths = FIELD.horizonMonths;
  }
  if (form.priceType === 'per_hour') {
    // resource-advised-ignition rules 7-8: the reasons of the duration fields, typed out of bounds or under the heat-up.
    Object.assign(errors, form.durationErrors);
    if (!errors.ignitionLeadMinutes && form.ignitionLeadMinutes != null && Number(form.ignitionLeadMinutes) < Number(form.heatUpMinutes || 0)) {
      errors.ignitionLeadMinutes = FIELD.leadUnderHeatUp;
    }
  }
  if (form.priceType === 'per_hour' && form.showsPlanningCard && !isBlank(form.sessionMaxPeople)) {
    const people = Number(form.sessionMaxPeople);
    if (!Number.isInteger(people) || people < 1 || people > 100) errors.sessionMaxPeople = FIELD.peopleRange;
  }
  Object.assign(errors, ...forms.map((f) => f.validate(form)));
  return errors;
}
