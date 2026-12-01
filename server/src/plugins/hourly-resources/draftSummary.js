/**
 * The summary figures of a booking draft (specs/resources/outside-booking-fiche-page.md rules 26-29): what `POST /api/resource-bookings/preview` adds to the price — the options typed, the adjusted
 * price or reduction, the frozen « Séance » amount — as the sale document would state them, quoted by the core and written nowhere. The same shape as the fiche's `summary`.
 *
 *   draftSummary({ body, priced, resource, equipmentLine }) → { summary } | { refusals: [{ code, field?, error }] }
 */
const sdk = require('../sdk');
const sessionAdjust = require('./sessionAdjust');
const visitBuckets = require('./visitBuckets');
const { summaryFigures } = require('./summaryFigures');

const DRAFT_REF = 'hourly-slot:draft';

function optionsOf(body) {
  if (body.options === undefined) return { options: [] };
  if (!Array.isArray(body.options) || body.options.some((o) => !o || typeof o !== 'object' || Array.isArray(o))) return { refusal: { code: 'INVALID_PAYLOAD', field: 'options', error: 'Options invalides.' } };
  const refs = body.options.map((o) => o.articleRef);
  if (refs.some((ref) => typeof ref !== 'string' || !ref) || new Set(refs).size !== refs.length) return { refusal: { code: 'INVALID_PAYLOAD', field: 'options', error: 'Options invalides.' } };
  if (body.options.some((o) => !Number.isInteger(o.quantity) || o.quantity < 0 || o.quantity > 99)) return { refusal: { code: 'INVALID_PAYLOAD', field: 'options', error: 'Quantité : 0 à 99.' } };
  return { options: body.options.filter((o) => o.quantity > 0).map((o) => ({ articleRef: o.articleRef, quantity: o.quantity, offered: o.offered === true })) };
}

function draftSummary({
  body, priced, resource, equipmentLine = null,
}) {
  const typed = body.session && typeof body.session === 'object' && !Array.isArray(body.session) ? body.session : {};
  const shape = sessionAdjust.validate({ ...typed, ledger: body.ledger });
  if (shape) return { refusals: [{ code: 'INVALID_PAYLOAD', ...shape }] };
  const { options, refusal } = optionsOf(body);
  if (refusal) return { refusals: [refusal] };
  const { toCents } = sdk.coreModule('money');
  const brutCents = toCents(priced.total);
  const quote = (sessionCents) => sdk.coreModule('standaloneSale').quote({
    lines: options,
    fulfilments: [{
      articleRef: `resource:${Number(resource.id)}`,
      family: 'hourly',
      label: resource.name,
      quantity: 1,
      unitCents: sessionCents,
      totalCents: sessionCents,
      catalogueCents: brutCents,
      offered: false,
      vatClass: 'resources',
      components: [],
      fulfilmentRef: DRAFT_REF,
    }, ...(equipmentLine ? [equipmentLine] : [])],
  });
  let sessionCents = sessionAdjust.targetCents({ brutCents, adjustCents: typed.adjustedCents, reductionPercent: typed.reductionPercent });
  let quoted = quote(sessionCents);
  if (quoted.status !== 200) return { refusals: [{ code: quoted.body.code, error: quoted.body.error }] };
  const autoSessionCents = sessionCents;
  const frozen = body.ledger && Number.isInteger(body.ledger.seance) ? body.ledger.seance : null;
  // A booking still to be made is all « Séance » (rule 36): its one freeze is the Séance bucket's.
  if (frozen !== null) {
    const others = quoted.document.lines.filter((line) => line.fulfilmentRef !== DRAFT_REF).reduce((sum, line) => sum + line.totalCents, 0);
    const absorbed = sessionAdjust.absorbedCents({ ledgerTotalCents: frozen, othersCents: others });
    if (absorbed === null) return { refusals: [{ code: 'LEDGER_AMOUNT_TOO_LOW', field: 'ledger.seance', error: 'Montant ajusté inférieur aux options : le relever ou offrir une option.' }] };
    sessionCents = absorbed;
    quoted = quote(sessionCents);
  }
  const refusals = (quoted.refusals || []).map((r) => ({ code: r.code, field: r.articleRef, error: r.message }));
  const { document } = quoted;
  return {
    refusals,
    summary: summaryFigures({
      lines: document.lines,
      totals: document.totals,
      vatByRate: document.vatByRate,
      sessionRef: DRAFT_REF,
      facts: {
        resourceName: resource.name,
        date: body.date,
        startTime: body.startTime,
        endTime: body.endTime,
        offeredMinutes: body.offeredMinutes,
        adjustCents: typed.adjustedCents,
        reductionPercent: typed.reductionPercent,
      },
      buckets: visitBuckets.bucketsOf(document.lines, { overrides: { seance: frozen }, sessionRef: DRAFT_REF, sessionAutoCents: autoSessionCents }),
    }),
  };
}

module.exports = { draftSummary };
