/**
 * The figures of the fiche's « Résumé tarifaire » (specs/resources/outside-booking-fiche-page.md rule 29), read off a sale document's lines and totals — the stored document of a visit, or
 * the quote of a draft (the preview). Nothing is computed here but the split of what the document already states: the session line (gross = its catalogue figure, adjusted = its total),
 * the equipment line, the options, the VAT it carries and what is paid and left. The screen renders this and adds nothing.
 *
 *   summaryFigures({ lines, totals, vatByRate, sessionRef, facts, buckets, coverage }) → { resourceName, date, startTime, endTime, session, equipment, options, buckets, payments, vat, htCents, tvaCents, totalCents, paidCents, remainingCents }
 *   `facts`: { resourceName, date, startTime, endTime, offeredMinutes, adjustCents, reductionPercent }
 *   `coverage`: `paymentCoverage.coverageOf` of the stored document (specs/payments/fiche-payment-coverage.md rules 4-9) — each priced line carries its `coverage` and the summary the `payments` that paid them; null for a draft (rule 11): `coverage: null`, `payments: []`
 *   `buckets`: the groups of the summary by moment (rule 36) — `visitBuckets.bucketsOf` of the document: « Séance », « À l'arrivée », « En fin de séance », each with its lines, total, paid and remaining
 */

function summaryFigures({
  lines, totals, vatByRate, sessionRef, facts, buckets = [], coverage = null,
}) {
  const coverageOf = (line) => (coverage && line ? coverage.byLine.get(line.ref) || null : null);
  const live = lines.filter((line) => line.status !== 'cancelled' && !line.legacy && line.source !== 'paidElsewhere');
  const sessionLine = lines.find((line) => line.status !== 'cancelled' && line.fulfilmentRef === sessionRef) || null;
  const equipmentLine = live.find((line) => line.fulfilmentRef && line.fulfilmentRef.endsWith(':equipment')) || null;
  const tvaCents = vatByRate.reduce((sum, rate) => sum + rate.vatCents, 0);
  const brutCents = sessionLine ? sessionLine.catalogueCents : null;
  const sessionCents = sessionLine ? sessionLine.totalCents : null;
  return {
    resourceName: facts.resourceName,
    date: facts.date,
    startTime: facts.startTime,
    endTime: facts.endTime,
    session: sessionLine ? {
      lineId: sessionLine.id == null ? null : sessionLine.id,
      label: sessionLine.label,
      detail: sessionLine.detail,
      brutCents,
      totalCents: sessionCents,
      offered: Boolean(sessionLine.offered),
      adjusted: !sessionLine.offered && sessionCents !== brutCents,
      status: sessionLine.status,
      settledCents: sessionLine.settledCents,
      offeredMinutes: Number(facts.offeredMinutes) || 0,
      adjustCents: Number.isInteger(facts.adjustCents) ? facts.adjustCents : null,
      reductionPercent: facts.reductionPercent == null ? null : Number(facts.reductionPercent),
      coverage: coverageOf(sessionLine),
    } : null,
    equipment: equipmentLine ? {
      label: equipmentLine.label, quantity: equipmentLine.quantity, totalCents: equipmentLine.totalCents, coverage: coverageOf(equipmentLine),
    } : null,
    options: live.filter((line) => !line.fulfilmentRef).map((line) => ({
      lineId: line.id == null ? null : line.id, articleRef: line.articleKey, label: line.label, quantity: line.quantity, totalCents: line.totalCents, catalogueCents: line.catalogueCents, offered: Boolean(line.offered), status: line.status, coverage: coverageOf(line),
    })),
    buckets: buckets.map((bucket) => ({ ...bucket, lines: bucket.lines.map((line) => ({ ...line, coverage: coverageOf(line) })) })),
    payments: coverage ? coverage.payments : [],
    vat: vatByRate.map((rate) => ({ rate: rate.rate, vatCents: rate.vatCents })),
    htCents: totals.totalCents - tvaCents,
    tvaCents,
    totalCents: totals.totalCents,
    paidCents: totals.paidCents,
    remainingCents: totals.remainingCents,
  };
}

module.exports = { summaryFigures };
