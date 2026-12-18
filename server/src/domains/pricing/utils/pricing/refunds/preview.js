/**
 * REFUNDS / preview — the answer of `POST /api/reservations/:id/refunds/preview` (specs/payments/refund-and-complement-math-on-the-server.md
 * rule 6). Pure: the dialog's draft, the register's lines and the judge's own verdict in, the figures the dialog draws out. The judge
 * is the post's (`judgeRefundRequest`), so the preview refuses exactly what the save would refuse.
 */

const { frenchEuros: euros, roundMoneyOrZero: round2 } = require('../../../../../shared/money');
const { isOffBooks } = require('./register');
const { lineCapTtc, amountOfRawLine } = require('./judge');

// A whole number of units, or null (« Montant libre »).
const wholeUnits = (amount, unitPrice) => {
  if (!(unitPrice > 0)) return null;
  const quantity = Math.round(amount / unitPrice);
  return Math.abs(quantity * unitPrice - amount) < 0.005 ? quantity : null;
};

/**
 * @param {{ body: object, refundableLines: object[], collectedTtc: number, cancelled: object|null,
 *   judged: { refund?: object, refusal?: { code: string, error: string } } }} args
 * @returns {{ totalTtc: number, lines: object[], refusal: object|null, canSubmit: boolean }}
 */
function previewRefund({ body, refundableLines, collectedTtc, cancelled, judged }) {
  const method = String((body && body.method) || 'transfer');
  const byKey = new Map(refundableLines.map((l) => [l.key, l]));
  const lines = (Array.isArray(body && body.lines) ? body.lines : []).map((raw) => {
    const billed = raw && raw.key ? byKey.get(String(raw.key)) : null;
    const amountTtc = round2(amountOfRawLine(raw, byKey));
    return {
      key: raw && raw.key ? String(raw.key) : null,
      amountTtc,
      quantity: billed ? wholeUnits(amountTtc, Number(billed.unitPrice)) : null,
      refused: Boolean(billed) && amountTtc > lineCapTtc(billed, method),
    };
  });
  const totalTtc = round2(lines.reduce((sum, l) => sum + l.amountTtc, 0));
  let refusal = null;
  if (totalTtc > 0 && judged.refusal) refusal = { tone: 'error', code: judged.refusal.code, text: judged.refusal.error };
  else if (totalTtc > 0 && !cancelled && isOffBooks(method) && totalTtc > round2(collectedTtc)) {
    // Off the books the save accepts it: a warning, not a refusal (rule 50).
    refusal = { tone: 'warning', code: 'REFUND_ABOVE_COLLECTED_OFF_BOOKS', text: `Dépasse l’encaissé de ${euros(round2(totalTtc - collectedTtc))}.` };
  }
  return { totalTtc, lines, refusal, canSubmit: totalTtc > 0 && !(refusal && refusal.tone === 'error') };
}

module.exports = { previewRefund, wholeUnits };
