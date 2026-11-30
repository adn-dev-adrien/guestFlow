/**
 * « Autres fiches » — finding any fiche by name, booking number or property, and the incoming money rows a credit can be linked to
 * (specs/accounting/reconciliation-link-any-fiche.md rules 1–5).
 *
 * Pure: the readers (`briefs`, `rowsOf`, `usageOf`, `listedElsewhere`) are injected by the controller, which owns the database.
 * A row's wording (« Perçue le 06/11 », « 11,20 € déjà rattachés ») and the amounts it still accepts are shaped here, so the
 * client only draws them.
 */

const { day } = require('./dates');
const { euros } = require('./receiptStates');
const { dateMatches, amountMatches, isBookingNumber } = require('./ficheCredits');

const PAGE_SIZE = 20;
// One request reads at most this many fiches, whatever the filters leave of them: « Afficher plus » goes on from there.
const SCAN_CAP = 200;
const MIN_TEXT = 2;

const frShort = (iso) => { const d = day(iso); return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : ''; };
const frFull = (iso) => { const d = day(iso); return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : ''; };

/** Rule 1 — the text the fiches are searched by: text tokens of two characters at least, and booking numbers. */
const needlesOf = (tokens) => tokens.filter((t) => (t.kind === 'text' && String(t.value).length >= MIN_TEXT) || isBookingNumber(t))
  .map((t) => (t.kind === 'text' ? t.needle : t.value));
/** The tokens that filter a fiche's rows once the fiche is found (an amount, a date). */
const filtersOf = (tokens) => tokens.filter((t) => (t.kind === 'date' || t.kind === 'amount') && !isBookingNumber(t));

/** Rule 3 — what a row says about itself. */
function rowView(fr, usage) {
  const linkedCents = usage.linkedCents;
  // A row a Mollie link already split in two tranches is settled by those tranches, never by a third line.
  // A row a receipt of the period already covers is refused by the server whatever is left of its amount.
  const linkableCents = fr.tranched || usage.covered ? 0 : Math.max(0, fr.amountCents - linkedCents - usage.reserveCents);
  const state = fr.paid ? `Perçue${fr.paidDate ? ` le ${frShort(fr.paidDate)}` : ''}` : `Due${fr.dueDate ? ` le ${frShort(fr.dueDate)}` : ''}`;
  const parts = [state];
  if (linkableCents === 0) parts.push('Déjà entièrement rattachée');
  else if (linkedCents > 0) parts.push(`${euros(linkedCents)} déjà rattachés`);
  return {
    key: `${fr.reservationId}|${fr.ledgerKey}`, ledgerKey: fr.ledgerKey, label: fr.label, amountCents: fr.amountCents, paid: fr.paid,
    paidDate: fr.paidDate || null, dueDate: fr.dueDate || null, stateLabel: state, detailLabel: parts.join(' · '), linkedCents, linkableCents,
  };
}

/** One fiche of the group: its brief (dates labelled, out-of-period flagged) and the rows to show. */
const ficheItem = (b, rows, startDate) => ({
  reservation: {
    id: b.id, clientName: b.clientName, reservationNumber: b.reservationNumber, propertyName: b.propertyName, platform: b.platform,
    platformDisplay: b.platformDisplay || b.platform, startDate: b.startDate, endDate: b.endDate,
    datesLabel: `${frShort(b.startDate)} → ${frFull(b.endDate)}`, outOfPeriod: Boolean(day(b.endDate)) && day(b.endDate) < startDate,
  },
  rows,
});

/**
 * @param {object} p
 * @param {object[]} p.tokens          `parseSearch(q)`
 * @param {Function} p.count           `(needles) → number` — the fiches the text matches (the total, read in SQL)
 * @param {Function} p.page            `(needles, offset, limit) → briefs` — `{ id, clientName, reservationNumber, propertyName, platform, platformDisplay, startDate, endDate }`, most recent stay first
 * @param {Function} p.rowsOf          `(reservationId) → incomingRows`
 * @param {Function} p.usageOf         `(reservationId, ledgerKey) → { linkedCents, reserveCents, covered }`
 * @param {Function} p.hidden          `(reservationId, row) → boolean` — a row the other groups already show (rule 4)
 * @param {Function} [p.accepts]       `(row) → boolean` — a row the credit may be linked to (rule 17)
 * @param {string} p.startDate         the reconciliation start date (« Hors période »)
 * @returns {null | { total: number, offset: number, nextOffset: number|null, exactAmount: false, items: object[] }} null = no text token, no group (rule 1).
 *   `offset` / `nextOffset` index the fiches the text matches: a fiche left with no row is skipped, never counted as a page slot.
 */
function searchFiches({ tokens, count, page, rowsOf, usageOf, hidden, accepts = () => true, startDate, offset = 0, pageSize = PAGE_SIZE }) {
  const needles = needlesOf(tokens);
  if (needles.length === 0) return null;
  const filters = filtersOf(tokens);
  const total = count(needles);
  const start = Math.max(0, Number(offset) || 0);
  const items = [];
  let cursor = start;
  while (items.length < pageSize && cursor < total && cursor - start < SCAN_CAP) {
    const chunk = page(needles, cursor, Math.min(pageSize * 2, SCAN_CAP - (cursor - start)));
    if (chunk.length === 0) break;
    for (const b of chunk) {
      cursor += 1;
      const rows = rowsOf(b.id)
        .filter((fr) => accepts(fr) && !hidden(b.id, fr))
        .map((fr) => rowView(fr, usageOf(b.id, fr.ledgerKey)))
        .filter((v) => filters.every((t) => (t.kind === 'date'
          ? [v.paidDate, v.dueDate].some((d) => dateMatches(t, d)) : amountMatches(t, v.amountCents, v.linkableCents))));
      if (rows.length > 0) items.push(ficheItem(b, rows, startDate));
      if (items.length >= pageSize) break;
    }
  }
  return { total, offset: start, nextOffset: cursor < total ? cursor : null, exactAmount: false, items };
}

const EXACT_MAX_FICHES = 5;

/**
 * Rule 15 — « Fiches au montant exact »: the fiches that have a row whose linkable amount equals the credit's remaining amount to
 * the cent, and only those rows. The controller hands over the fiches of the date window, the stay closest to the credit first;
 * the reading stops at the fifth fiche that has such a row (a lazy iterable keeps the ledgers built to the strict minimum).
 *
 * @param {object} p
 * @param {number} p.remainingCents  the credit's remaining amount
 * @param {Iterable<object>} p.fiches  briefs, closest stay first
 * @param {Function} p.rowsOf          `(reservationId) → incomingRows`
 * @param {Function} p.usageOf         `(reservationId, ledgerKey) → { linkedCents, reserveCents, covered }`
 * @param {Function} p.hidden          `(reservationId, row) → boolean` — a row the other groups already show (rule 4)
 * @param {Function} [p.accepts]       `(row) → boolean` — a row the credit may be linked to (rule 17)
 * @param {object[]} [p.filters]       `filtersOf(tokens)`: an amount or a date typed beside no text
 * @param {string} p.startDate         the reconciliation start date (« Hors période »)
 * @returns {null | { total: number, offset: 0, nextOffset: null, exactAmount: true, items: object[] }} null = no fiche.
 */
function exactAmountFiches({ remainingCents, fiches, rowsOf, usageOf, hidden, accepts = () => true, filters = [], startDate, max = EXACT_MAX_FICHES }) {
  const items = [];
  for (const b of fiches) {
    const rows = rowsOf(b.id)
      .filter((fr) => accepts(fr) && !hidden(b.id, fr))
      .map((fr) => rowView(fr, usageOf(b.id, fr.ledgerKey)))
      .filter((v) => v.linkableCents > 0 && v.linkableCents === remainingCents)
      .filter((v) => filters.every((t) => (t.kind === 'date'
        ? [v.paidDate, v.dueDate].some((d) => dateMatches(t, d)) : amountMatches(t, v.amountCents, v.linkableCents))));
    if (rows.length > 0) items.push(ficheItem(b, rows, startDate));
    if (items.length >= max) break;
  }
  return items.length === 0 ? null : { total: items.length, offset: 0, nextOffset: null, exactAmount: true, items };
}

module.exports = { searchFiches, exactAmountFiches, EXACT_MAX_FICHES, rowView, needlesOf, filtersOf, PAGE_SIZE, SCAN_CAP };
