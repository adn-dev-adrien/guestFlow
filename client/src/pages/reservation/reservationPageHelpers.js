// Module-level constants and date helpers of the reservation fiche, shared by its hooks and the page.



export const DEVIS_STATUS_OPTIONS = [
  { value: 'draft', label: 'Brouillon' },
  { value: 'sent', label: 'Envoyé' },
  { value: 'accepted', label: 'Accepté' },
];

// What a devis or a brand-new stay starts with: nothing paid, nothing collected.
export const UNPAID_STAY_FORM_FIELDS = {
  depositPaid: false,
  depositPaidDate: '',
  balancePaid: false,
  balancePaidDate: '',
  complementPaid: false,
  complementPaidDate: '',
  complementPaidCash: false,
  endOfStayComplementAmount: 0,
  endOfStayComplementPaid: false,
  endOfStayComplementPaidDate: '',
  endOfStayComplementPaidCash: false,
  endOfStayComplementDetail: null,
  midStaySettledNotes: null,
  arrivalPayment: null,
  complementDeferredToCheckout: false,
  checkoutComplement: null,
  complementAmountOverride: '',
  complementOfferedGaps: [],
  removeAddedGuests: false,
  endOfStayOfferedLines: null,
  endOfStayComplementAmountOverride: '',
  endOfStayComplementAmountAuto: 0,
  complementAdjustment: null,
  platformCommissionAmount: '',
  acompteCommissionAmount: '',
  platformGrossAmount: '',
  platformPayoutAmount: '',
  platformTouristTaxAmount: '',
  platformOptionsAmount: '',
};

export function formatDate(y, m, d) {
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseDate(dateStr) {
  if (!dateStr) return null;
  const date = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

export function diffDays(startDate, endDate) {
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start || !end) return 0;
  return Math.round((end - start) / 86400000);
}

export function addDays(dateStr, days) {
  const date = parseDate(dateStr);
  if (!date) return '';
  date.setDate(date.getDate() + days);
  return formatDate(date.getFullYear(), date.getMonth(), date.getDate());
}

export const shiftDate = addDays;

export function parseCustomPrice(value) {
  if (value === '' || value === null || value === undefined) return '';
  return Number(value);
}

// planning-two-views rule 4: the back URL keeps the filter of the screen left; `logement` is kept only when `from` had one.
export function backUrlWithFocus(from, propertyId, startDate, endDate) {
  if (!from) return from;
  const [basePath, rawQuery = ''] = from.split('?');
  const params = new URLSearchParams(rawQuery);
  if (basePath !== '/planning' || params.get('vue') !== 'occupation') return from;
  if (params.has('logement') && propertyId) params.set('logement', String(propertyId));
  if (startDate) params.set('focusStartDate', startDate);
  if (endDate) params.set('focusEndDate', endDate);
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}

// specs/payments/payment-link-lifecycle.md rule 46 (audit R12-C1) — the devis is built from the stored stay, not the typed values;
// payment-schedule-and-cancellation §6 (audit R44-C-L2) — « Annuler le séjour » and « Supprimer » wait for the save too.
export const SAVE_FIRST_REASON = "Enregistrer d'abord les modifications.";
// Pricing-components rule 101 (reading 2026-11-17, loop t14) — why a save-first action of the bar is disabled while the fiche re-reads.
export const SAVE_BLOCKED_REASON = 'Fiche à relire.';
export const COMPOSED_QUOTE_DELAY_MS = 300;
export const STAY_PLACEMENT_ANCHOR_ID = 'stay-composition-placement';
export const EMPTY_GROUPS = [];
// The scope of a line sold for the whole stay of a composed fiche (composed-stay-shared-options rule 3).
export const STAY_SCOPE = 'stay';
// The property a composed fiche opens on until the server names its lead: the largest one (rule 22).
export const largestProperty = (list) => list.reduce((best, p) => (Number(p.maxGuests || 0) > Number(best.maxGuests || 0) ? p : best), list[0]);
// specs/reservations/domain-privatization.md §4.3 — the save refusals of a composed stay, each shown on the field it names.
export const STAY_COMPOSITION_REFUSALS = new Set(['OVER_CAPACITY', 'UNPLACED', 'OVER_PLACED', 'NONE_OCCUPIED']);
// Rule 101 — the sale is stored, the fiche could not read it back: it stays read-only until a retry succeeds.
export const REREAD_FAILED_MESSAGE = 'Fiche non relue après la vente.';
// Loop t24 S24-3 — the live quote failed: the figures below are the older quote's, not this fiche's.
export const QUOTE_FAILED_MESSAGE = 'Tarif non recalculé : les montants ci-dessous ne sont pas à jour.';
// The clean baseline of a prefilled devis: no form snapshot equals it (rule 51).
export const PREFILLED_DEVIS_BASELINE = 'prefilled-devis';
// Thrown by a page load once a newer load of the page has started: it stops there, silently.
export const STALE_LOAD = Symbol('stale-load');
export const NO_ARRIVAL_LINES = {};
export const NO_FROZEN_CUSTOM_IDS = [];

// specs/payments/reservation-refunds.md — an empty refund register: what a devis, a creation form or a
// reservation without any refund reads.
export const EMPTY_REFUND_REGISTER = {
  refunds: [],
  refundableLines: [],
  refundTotals: { book: 0, withCash: 0 },
  collectedTtc: 0,
};


// Only the 404 of the fiche or quote being opened means « introuvable »; a 404 on a side lookup (the
// property of a new stay) is an ordinary load failure.
export function markMissingLookup(err) {
  if (err && err.status === 404) err.missingLookup = true;
  throw err;
}
export const withoutTypedAtTags = (lines) => (lines || []).map(({ typedAtParty, typedAtNights, ...line }) => line);
export const withoutRowIds = (lines) => (lines || []).map(({ customOptionId, ...line }) => line);
/**
 * specs/sas/offer-whole-complement.md rule 12 (last gesture wins) — taking the added people off the stay is a gesture on the party as it stood:
 * any edit of the party in the form drops it, so a later edit is never silently overwritten at save by the restored party.
 */
const PARTY_FIELDS = ['adults', 'teens', 'children'];
export function withPartyGesture(prev, changes) {
  const partyEdited = PARTY_FIELDS.some((field) => field in changes);
  return { ...prev, ...changes, ...(partyEdited && !('removeAddedGuests' in changes) ? { removeAddedGuests: false } : {}) };
}
