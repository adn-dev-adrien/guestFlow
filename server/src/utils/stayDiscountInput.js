/**
 * STAY DISCOUNT INPUT — how the three columns of the stay discount (`stayDiscountMode`, `stayDiscountValue`, `stayDiscountLabel`) travel
 * between a request body or a stored row, the engine input and the table (specs/devis/devis-discount-line.md rules 1, 5, 12).
 *
 * `stayDiscountOf(source)` → the engine's `{ mode, value, label }` (null when the source carries no value: empty or 0 is no discount).
 * `stayDiscountFields(source)` → the three columns as they are stored (`null` each when none).
 * `hasStayDiscountFields(body)` — whether a write body speaks of the discount at all (absent → what is stored stays).
 * `stayDiscountRefusal(quote)` → the 400 body of a save the quote refused (`stayDiscountError`), or null.
 * `stayDiscountHistoryText(request)` → « 10 % » / « 150,00 € » (the label after it when there is one): the one value the history journals (rule 15), null when none.
 *
 * Pure: no DB, no clock.
 */
const { STAY_DISCOUNT_MODES, stayDiscountLabelOf, stayDiscountRateText } = require('./pricing/discounts');
const { frenchEuros, NBSP } = require('./pricing/money');

const FIELDS = ['stayDiscountMode', 'stayDiscountValue', 'stayDiscountLabel'];

function hasStayDiscountFields(body) {
  return Boolean(body) && FIELDS.some((field) => body[field] !== undefined);
}

function stayDiscountOf(source) {
  if (!source) return null;
  const raw = source.stayDiscountValue;
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const value = typeof raw === 'string' ? Number(raw.trim().replace(',', '.')) : Number(raw);
  if (value === 0) return null;
  return { mode: source.stayDiscountMode, value: Number.isNaN(value) ? raw : value, label: stayDiscountLabelOf(source.stayDiscountLabel) };
}

function stayDiscountFields(source) {
  const request = stayDiscountOf(source);
  const value = request ? Math.round(Number(request.value) * 100) / 100 : null;
  if (!request || !STAY_DISCOUNT_MODES.includes(request.mode) || !(value > 0)) {
    return { stayDiscountMode: null, stayDiscountValue: null, stayDiscountLabel: null };
  }
  return { stayDiscountMode: request.mode, stayDiscountValue: value, stayDiscountLabel: request.label || null };
}

function stayDiscountRefusal(quote) {
  const error = quote && quote.stayDiscountError;
  return error ? { error: error.message, code: error.code, field: 'stayDiscountValue', status: 400 } : null;
}

function stayDiscountHistoryText(request) {
  if (!request || !(Number(request.value) > 0)) return null;
  const value = request.mode === 'percent' ? `${stayDiscountRateText(request.value)}${NBSP}%` : frenchEuros(request.value);
  const label = stayDiscountLabelOf(request.label);
  return label ? `${value} (${label})` : value;
}

module.exports = { FIELDS, hasStayDiscountFields, stayDiscountOf, stayDiscountFields, stayDiscountRefusal, stayDiscountHistoryText };
