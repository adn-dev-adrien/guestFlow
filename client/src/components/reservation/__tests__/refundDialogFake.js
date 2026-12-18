// A double of the server for the refund dialog tests (specs/payments/refund-and-complement-math-on-the-server.md): the dialog renders
// what `POST /refunds/preview` answers, so a test says what the server answers. The arithmetic itself is tested on the server
// (`server/src/tests/refund-preview*.unit.test.js`); here a draft is only echoed back (amount or quantity × unit price, summed, whole units read back).

/** The register's lines as the server ships them: `capByMethod` reads `availableTtc` for a book means, `refundableTtc` otherwise. */
export const withCaps = (lines) => lines.map((line) => {
  const book = line.availableTtc == null ? line.refundableTtc : line.availableTtc;
  return { ...line, capByMethod: { transfer: book, cash: book, card: book, internal: line.refundableTtc } };
});

/** One answer: its lines are `[key, amountTtc, quantity?, refused?]`. */
export const answer = (lines, { refusal = null, canSubmit } = {}) => {
  const totalTtc = lines.reduce((sum, [, amount]) => sum + amount, 0);
  return {
    totalTtc: Math.round(totalTtc * 100) / 100,
    lines: lines.map(([key, amountTtc, quantity = null, refused = false]) => ({ key, amountTtc, quantity, refused })),
    refusal,
    canSubmit: canSubmit ?? (totalTtc > 0 && !(refusal && refusal.tone === 'error')),
  };
};

/** An echo of the draft: every keyed line is accepted at its amount (or quantity × unit price), nothing refused. */
export const echoPreview = (refundableLines) => async (id, body) => answer(body.lines.map((l) => {
  const unit = (refundableLines.find((r) => r.key === l.key) || {}).unitPrice;
  const amount = l.amountTtc ?? l.quantity * unit;
  const whole = unit > 0 ? Math.round(amount / unit) : null;
  return [l.key || null, amount, whole != null && Math.abs(whole * unit - amount) < 0.005 ? whole : null];
}));
