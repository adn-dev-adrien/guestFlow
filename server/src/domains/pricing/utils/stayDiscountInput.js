/**
 * STAY DISCOUNT INPUT — how the three columns of the stay discount (`stayDiscountMode`, `stayDiscountValue`, `stayDiscountLabel`) travel
 * between a request body or a stored row, the engine input and the table (specs/devis/devis-discount-line.md rules 1, 5, 12).
 *
 * `stayDiscountOf(source)` → the engine's `{ mode, value, label }` (null when the source carries no value: empty or 0 is no discount).
 * `stayDiscountFields(source)` → the three columns as they are stored (`null` each when none).
 * `hasStayDiscountFields(body)` — whether a write body speaks of the discount at all (absent → what is stored stays).
 * `stayDiscountRefusal(quote, { fromSale })` → the 400 body of a save the quote refused (`stayDiscountError`), or null.
 * `stayDiscountHistoryText(request)` → « 10 % » / « 150,00 € » (the label after it when there is one): the one value the history journals (rule 15), null when none.
 *
 * Pure: no DB, no clock.
 */
const { STAY_DISCOUNT_MODES, stayDiscountLabelOf, stayDiscountRateText } = require('./pricing/discounts');
const { frenchEuros, NBSP, roundMoney } = require('../../../shared/money');

const FIELDS = ['stayDiscountMode', 'stayDiscountValue', 'stayDiscountLabel'];

function hasStayDiscountFields(body) {
  return Boolean(body) && FIELDS.some((field) => body[field] !== undefined);
}

// A text field is a string; anything else (an array, a number, a boolean) is no text and is never stringified into a label.
const textOf = (value) => (typeof value === 'string' ? value : '');

function stayDiscountOf(source) {
  if (!source) return null;
  const raw = source.stayDiscountValue;
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  // Only a number or a numeric text is a rate or an amount: `true` is not 1 and `[5]` is not 5 (they stay raw, so the engine refuses them).
  const typedValue = typeof raw === 'string' ? Number(raw.trim().replace(',', '.')) : (typeof raw === 'number' ? raw : Number.NaN);
  if (typedValue === 0) return null;
  return { mode: typeof source.stayDiscountMode === 'string' ? source.stayDiscountMode : undefined, value: Number.isNaN(typedValue) ? raw : typedValue, label: stayDiscountLabelOf(textOf(source.stayDiscountLabel)) };
}

function stayDiscountFields(source) {
  const request = stayDiscountOf(source);
  const value = request && typeof request.value === 'number' ? roundMoney(request.value) : null;
  if (!request || !STAY_DISCOUNT_MODES.includes(request.mode) || !(value > 0)) {
    return { stayDiscountMode: null, stayDiscountValue: null, stayDiscountLabel: null };
  }
  return { stayDiscountMode: request.mode, stayDiscountValue: value, stayDiscountLabel: request.label || null };
}

// `fromSale`: the request comes from a line gesture or a sale — a dialog with no discount field — so the refusal names no field and says what to do.
function stayDiscountRefusal(quote, { fromSale = false } = {}) {
  const error = quote && quote.stayDiscountError;
  if (!error) return null;
  if (!fromSale) return { error: error.message, code: error.code, field: 'stayDiscountValue', status: 400 };
  const message = error.code === 'STAY_DISCOUNT_ABOVE_BASE' ? 'Réduction sur le séjour supérieure au séjour restant : à baisser d’abord.' : error.message;
  return { error: message, code: error.code, status: 400 };
}

function stayDiscountHistoryText(request) {
  if (!request || !(Number(request.value) > 0)) return null;
  const value = request.mode === 'percent' ? `${stayDiscountRateText(request.value)}${NBSP}%` : frenchEuros(request.value);
  const label = stayDiscountLabelOf(request.label);
  return label ? `${value} (${label})` : value;
}

module.exports = { FIELDS, hasStayDiscountFields, stayDiscountOf, stayDiscountFields, stayDiscountRefusal, stayDiscountHistoryText };
