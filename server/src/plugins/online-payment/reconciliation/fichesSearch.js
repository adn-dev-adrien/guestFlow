/**
 * « Autres fiches » — finding any fiche by name, booking number or property, and the incoming money rows a credit can be linked to
 * (specs/accounting/reconciliation-link-any-fiche.md rules 1–5).
 *
 * Pure: the readers (`briefs`, `rowsOf`, `usageOf`, `listedElsewhere`) are injected by the controller, which owns the database.
 * A row's wording (« Perçue le 06/11 », « 11,20 € déjà rattachés ») and the amounts it still accepts are shaped here, so the
 * client only draws them.
 */

const { normalize } = require('./matcher');
const { day } = require('./dates');
const { euros } = require('./receiptStates');
const { dateMatches, amountMatches } = require('./ficheCredits');

const PAGE_SIZE = 20;
// A search that matches thousands of fiches is bounded: the most recent stays are read, the rest is « Afficher plus ».
const READ_CAP = 200;
const MIN_TEXT = 2;
// A whole number this long is a booking number, not an amount of euros.
const NUMBER_DIGITS = 6;

const frShort = (iso) => { const d = day(iso); return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : ''; };
const frFull = (iso) => { const d = day(iso); return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : ''; };

const isNumber = (t) => t.kind === 'amount' && t.whole && /^\d+$/.test(t.value) && t.value.length >= NUMBER_DIGITS;
/** Rule 1 — the text the fiches are searched by: text tokens of two characters at least, and booking numbers. */
const needlesOf = (tokens) => tokens.filter((t) => (t.kind === 'text' && String(t.value).length >= MIN_TEXT) || isNumber(t))
  .map((t) => (t.kind === 'text' ? t.needle : t.value));
/** The tokens that filter a fiche's rows once the fiche is found (an amount, a date). */
const filtersOf = (tokens) => tokens.filter((t) => (t.kind === 'date' || t.kind === 'amount') && !isNumber(t));

/** Rule 3 — what a row says about itself. */
function rowView(fr, usage) {
  const linkedCents = usage.linkedCents;
  // A row a Mollie link already split in two tranches is settled by those tranches, never by a third line.
  const linkableCents = fr.tranched ? 0 : Math.max(0, fr.amountCents - linkedCents - usage.reserveCents);
  const state = fr.paid ? `Perçue${fr.paidDate ? ` le ${frShort(fr.paidDate)}` : ''}` : `Due${fr.dueDate ? ` le ${frShort(fr.dueDate)}` : ''}`;
  const parts = [state];
  if (linkableCents === 0) parts.push('Déjà entièrement rattachée');
  else if (linkedCents > 0) parts.push(`${euros(linkedCents)} déjà rattachés`);
  return {
    key: `${fr.reservationId}|${fr.ledgerKey}`, ledgerKey: fr.ledgerKey, label: fr.label, amountCents: fr.amountCents, paid: fr.paid,
    paidDate: fr.paidDate || null, dueDate: fr.dueDate || null, stateLabel: state, detailLabel: parts.join(' · '), linkedCents, linkableCents,
  };
}

/**
 * @param {object} p
 * @param {object[]} p.tokens          `parseSearch(q)`
 * @param {object[]} p.briefs          every fiche that can be searched: `{ id, clientName, reservationNumber, propertyName, platform, platformDisplay, startDate, endDate }`
 * @param {Function} p.rowsOf          `(reservationId) → incomingRows`
 * @param {Function} p.usageOf         `(reservationId, ledgerKey) → { linkedCents, reserveCents }`
 * @param {Function} p.hidden          `(reservationId, row) → boolean` — a row the other groups already list (rule 4)
 * @param {string} p.startDate         the reconciliation start date (« Hors période »)
 * @returns {null | { total: number, offset: number, items: object[] }} null = no text token, no group (rule 1)
 */
function searchFiches({ tokens, briefs, rowsOf, usageOf, hidden, startDate, offset = 0, pageSize = PAGE_SIZE }) {
  const needles = needlesOf(tokens);
  if (needles.length === 0) return null;
  const filters = filtersOf(tokens);
  const found = briefs
    .filter((b) => {
      const hay = normalize([b.clientName, b.reservationNumber, b.propertyName].join(' '));
      return needles.every((n) => hay.includes(n));
    })
    .sort((a, b) => String(day(b.endDate) || '').localeCompare(String(day(a.endDate) || '')) || b.id - a.id)
    .slice(0, READ_CAP);
  const items = found.map((b) => {
    const rows = rowsOf(b.id)
      .filter((fr) => !hidden(b.id, fr))
      .map((fr) => rowView(fr, usageOf(b.id, fr.ledgerKey)))
      .filter((v) => filters.every((t) => (t.kind === 'date'
        ? [v.paidDate, v.dueDate].some((d) => dateMatches(t, d)) : amountMatches(t, v.amountCents, v.linkableCents))));
    return {
      reservation: {
        id: b.id, clientName: b.clientName, reservationNumber: b.reservationNumber, propertyName: b.propertyName, platform: b.platform,
        platformDisplay: b.platformDisplay || b.platform, startDate: b.startDate, endDate: b.endDate,
        datesLabel: `${frShort(b.startDate)} → ${frFull(b.endDate)}`, outOfPeriod: Boolean(day(b.endDate)) && day(b.endDate) < startDate,
      },
      rows,
    };
  }).filter((f) => f.rows.length > 0);
  const start = Math.max(0, Number(offset) || 0);
  return { total: items.length, offset: start, items: items.slice(start, start + pageSize) };
}

module.exports = { searchFiches, rowView, needlesOf, filtersOf, PAGE_SIZE, READ_CAP };
