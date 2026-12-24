/**
 * The nordic bath as a card of the Suivi financier (specs/accounting/finance-internal-cash-and-plugin-activity.md rules 14-22, `ctx.financeActivity`):
 * one card per resource sold by the hour that shows a planning card.
 *
 * Revenue is the sessions OUTSIDE a stay only (rule 15): a session taken during a stay keeps its money in the stay's total, hence in its logement's
 * revenue; the card counts its hours and says so in a note. A session's money is read where it lives (rule 16): the core sale document of the visit
 * (`saleRef`, its payments and refunds) and the legacy columns of the booking (`paid`, `paidAt`, `paymentTenders`, `paidVatRate`), both added without
 * counting a payment twice. A session counts like a stay (rule 16, amended 2026-12-11): its revenue is its price on the books, paid or still owed —
 * `collected` is what was paid on the books, `toCollect` what is still owed. What a voucher paid (`prepaid` tenders) is off the books — the voucher's own sale counted it (rule 18) — and what went
 * to the caisse interne is the card's caisse, never its revenue (rule 17).
 *
 *   createFinanceActivity({ db, occupancy, vatRateFor }) — `vatRateFor(row)` is the rate in force for a session with no frozen rate (percent or null) → ({ from, to, today }) → [card]
 */

const sdk = require('../sdk');
const { toMinutes } = require('./hourlyPricing');
const { weekdayOf } = require('./availability');

const standaloneSale = () => sdk.coreModule('standaloneSale');
const SALE_REF = /^standalone:([1-9]\d*)$/;
const NATURE = 'Séance de bain';
const REFUND_NATURE = 'Remboursement de séance';
const ORDER = 10;
const MAX_DAYS = 800;

const { fromCentsRounded: euros, roundMoneyOrZero } = sdk.coreModule('money');
const ratioOf = (a, b) => (b > 0 ? Math.round((a / b) * 10000) / 10000 : null);
const frDate = (iso) => String(iso).split('-').reverse().join('/');
const htOf = (cents, ratePercent) => sdk.coreModule('vat').htFromTtc(Math.round(Number(cents) || 0), sdk.coreModule('vat').rateToBasis(ratePercent));

function parseJson(raw) {
  try {
    const parsed = JSON.parse(raw || 'null');
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

const isInternal = (tender) => tender.internal === true || Number(tender.internal) === 1;
const isPrepaid = (tender) => tender.method === 'prepaid';
const sumOf = (tenders, keep) => tenders.filter(keep).reduce((n, t) => n + Number(t.amountCents || 0), 0);
// A tender on the books is neither the caisse interne nor a prepaid instrument (rules 17-18).
const split = (tenders) => ({
  books: sumOf(tenders, (t) => !isInternal(t) && !isPrepaid(t)),
  internal: sumOf(tenders, isInternal),
  prepaid: sumOf(tenders, (t) => isPrepaid(t) && !isInternal(t)),
});

const dayAfter = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const minutesOf = (slot) => {
  const raw = toMinutes(slot.end) - toMinutes(slot.start);
  return raw > 0 ? raw : raw + 1440;
};

function createFinanceActivity({ db, occupancy, vatRateFor }) {
  // cheque-planned-bank-date rule 30 — a dated cheque is « à encaisser » until the bank credits it, then collected on the day of the credit.
  const chequesOf = (saleId) => sdk.coreModule('pendingChequesModel').list(db).filter((c) => c.saleId === saleId);

  // Rule 16 — what one outside session put in the books: its payments (day, books / caisse / voucher), its refunds, what it still owes.
  function moneyOf(row, resourceName) {
    const payments = [];
    const refunds = [];
    let totalCents = Math.round(Number(row.totalPrice || 0) * 100);
    let remainingCents = 0;
    let vatCents = 0;
    let cancelled = false;
    const chequeDue = [];
    const paidOnBooking = Number(row.paid) === 1 && row.paymentRecordedAt;
    const rate = row.paidVatRate === null || row.paidVatRate === undefined ? null : Number(row.paidVatRate);
    if (paidOnBooking) {
      payments.push({ day: row.paidAt, ...split(parseJson(row.paymentTenders)) });
      vatCents += totalCents - htOf(totalCents, rate);
    } else {
      // A session ticked « Payé » before the V2 payment record (paid = 1, paymentRecordedAt NULL) never reached the journal: it owes
      // nothing and brings no revenue; its hours still count (rule 20, review of 2026-12-07).
      remainingCents = Number(row.paid) === 1 ? 0 : totalCents;
    }
    let hasDocument = false;
    const saleId = (SALE_REF.exec(String(row.saleRef || '')) || [])[1];
    if (saleId) {
      const document = standaloneSale().documentOf(Number(saleId));
      if (document) {
        hasDocument = true;
        cancelled = document.document.status === 'cancelled';
        const documentTotal = document.totals.totalCents;
        // The session paid on the booking is the legacy part of the visit: the document then holds the extras only.
        totalCents = (paidOnBooking ? totalCents : 0) + documentTotal;
        // A refund only ever settles an obligation, and the document's remaining already nets what was given back (SETTLEMENT).
        remainingCents = cancelled ? 0 : document.totals.remainingCents;
        const documentVat = document.vatByRate.reduce((n, r) => n + r.vatCents, 0);
        vatCents += documentVat;
        const cheques = chequesOf(Number(saleId));
        standaloneSale().paymentsOf(Number(saleId)).forEach((p) => {
          const cheque = cheques.find((c) => c.paymentId === p.id);
          if (!cheque) { payments.push({ day: p.paidAt, ...split(p.tenders || []) }); return; }
          const parts = split(p.tenders || []);
          payments.push({ day: p.paidAt, ...parts, books: parts.books - cheque.amountCents });
          if (cheque.creditDay) payments.push({ day: cheque.creditDay, books: cheque.amountCents, internal: 0, prepaid: 0 });
          else chequeDue.push(cheque);
        });
        standaloneSale().refundsOf(Number(saleId)).forEach((r) => refunds.push(r));
      }
    }
    // A session not yet validated has no document and no frozen rate: what it owes carries the rate in force for it.
    if (!hasDocument && !paidOnBooking && remainingCents > 0) vatCents += totalCents - htOf(totalCents, vatRateFor(row));
    if (cancelled) remainingCents = 0;
    const booksCents = payments.reduce((n, p) => n + p.books, 0);
    const internalCents = payments.reduce((n, p) => n + p.internal, 0);
    const prepaidCents = payments.reduce((n, p) => n + p.prepaid, 0);
    const received = booksCents + internalCents + prepaidCents;
    // Rule 20 — a no-show with nothing paid owes nothing.
    if (row.noShowAt && received === 0) remainingCents = 0;
    const chequeCents = chequeDue.reduce((n, c) => n + c.amountCents, 0);
    remainingCents += chequeCents;
    // Rule 19 — settled: the last payment day; otherwise the session's own day, or the day an awaited cheque is due.
    const settled = remainingCents === 0 && received > 0;
    const date = (chequeDue.length && chequeDue.map((c) => c.plannedBankDate).sort().pop())
      || (settled && payments.map((p) => p.day).filter(Boolean).sort().pop()) || row.date;
    const vatShare = totalCents > 0 ? Math.round((vatCents * booksCents) / totalCents) : 0;
    const owedVat = totalCents > 0 ? Math.round((vatCents * remainingCents) / totalCents) : 0;
    return {
      date, booksCents, internalCents, prepaidCents, remainingCents, htCents: booksCents + remainingCents - vatShare - owedVat, vatShare,
      vatRatio: totalCents > 0 ? vatCents / totalCents : 0, refunds, label: `${resourceName} du ${frDate(row.date)}`,
    };
  }

  const entriesOfSession = (row, resourceName, { from, to }) => {
    const money = moneyOf(row, resourceName);
    const out = [];
    const ref = `/passages/${row.id}`;
    const inWindow = money.date >= from && money.date <= to;
    if (inWindow && (money.booksCents || money.internalCents || money.remainingCents)) {
      out.push({
        date: money.date, revenue: euros(money.booksCents + money.remainingCents), revenueHt: euros(money.htCents), internalCash: euros(money.internalCents),
        collected: euros(money.booksCents), toCollect: euros(money.remainingCents), ref, label: money.label, nature: NATURE,
      });
    }
    for (const refund of money.refunds) {
      if (refund.at < from || refund.at > to) continue;
      // A voucher's share given back left neither the books nor the caisse (rule 18): nothing to show.
      if (!refund.books && refund.prepaid) continue;
      // The VAT of a refund follows the document's own share of VAT (the books' avoir cuts it by line; the page needs the order of magnitude to the cent).
      const ht = refund.books ? euros(refund.amountCents - Math.round(refund.amountCents * money.vatRatio)) : 0;
      out.push({
        date: refund.at,
        revenue: refund.books ? -euros(refund.amountCents) : 0,
        revenueHt: -ht,
        internalCash: refund.books ? 0 : -euros(refund.amountCents),
        collected: refund.books ? -euros(refund.amountCents) : 0,
        toCollect: 0, ref, label: money.label, nature: REFUND_NATURE,
      });
    }
    return { entries: out, paidByVoucher: money.prepaidCents > 0 };
  };

  // Rule 21 — the hours the resource could be sold over the window: its open days and hours × its quantity, the closed days and the establishment's closures out.
  function openHours(resource, { from, to }) {
    const days = Math.min(MAX_DAYS, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1);
    const openDays = parseJson(resource.openDays).map(Number);
    const open = openDays.length ? openDays : [0, 1, 2, 3, 4, 5, 6];
    const closedDays = parseJson(resource.closedDays).map(String);
    const closures = db.prepare('SELECT startDate, endDate FROM read_establishment_closures WHERE propertyId IS NULL AND endDate >= ? AND startDate <= ?').all(from, to);
    const perDay = Math.max(0, toMinutes(resource.closeTime || '23:59') - toMinutes(resource.openTime || '00:00')) * Math.max(1, Number(resource.quantity) || 1);
    let minutes = 0;
    let day = from;
    for (let i = 0; i < days; i += 1, day = dayAfter(day)) {
      if (!open.includes(weekdayOf(day)) || closedDays.includes(day) || closures.some((c) => day >= c.startDate && day <= c.endDate)) continue;
      minutes += perDay;
    }
    return minutes / 60;
  }

  function cardOf(resource, index, window) {
    const { from, to } = window;
    const sessions = db.prepare('SELECT * FROM resource_bookings WHERE resourceId = ? AND reservationId IS NULL').all(resource.id);
    const entries = [];
    let byVoucher = 0;
    for (const row of sessions) {
      const found = entriesOfSession(row, resource.name, window);
      entries.push(...found.entries);
      if (found.paidByVoucher && row.date >= from && row.date <= to) byVoucher += 1;
    }
    // Hours and sessions of the window, outside and during stays (rule 21); a no-show is no session taken.
    const noShows = new Set(sessions.filter((s) => s.noShowAt).map((s) => Number(s.id)));
    const slots = occupancy.listRange({ resourceId: resource.id, from, to }).filter((slot) => slot.kind !== 'hold' && !noShows.has(Number(slot.bookingId)));
    const outside = slots.filter((slot) => slot.kind === 'booking' && !slot.reservationId);
    const hoursOf = (list) => list.reduce((n, slot) => n + minutesOf(slot), 0) / 60;
    const outsideHours = hoursOf(outside);
    const stayHours = hoursOf(slots) - outsideHours;
    const bookedHours = outsideHours + stayHours;
    const sellable = openHours(resource, window);
    const rate = ratioOf(bookedHours, sellable);
    const revenue = entries.reduce((n, e) => n + e.revenue, 0);
    const price = outsideHours > 0 ? roundMoneyOrZero(revenue / outsideHours) : null;
    const roundedHours = (h) => Math.round(h * 10) / 10;
    const notes = [];
    if (stayHours > 0) notes.push(`dont ${String(roundedHours(stayHours)).replace('.', ',')} h pendant des séjours, comptées dans les logements`);
    if (byVoucher > 0) notes.push(`dont ${byVoucher} ${byVoucher > 1 ? 'séances payées' : 'séance payée'} par bon`);
    const percent = rate == null ? null : Math.round(rate * 100);
    return {
      key: `bath-${resource.id}`,
      name: resource.name,
      order: ORDER + index,
      entries,
      measure: {
        units: { value: slots.length, label: slots.length > 1 ? 'séances' : 'séance' },
        volume: { value: roundedHours(bookedHours), unit: 'h', label: 'heures' },
        occupancy: rate == null ? null : {
          rate, sold: roundedHours(bookedHours), sellable: roundedHours(sellable), unit: 'h',
        },
        pricePerUnit: price == null ? null : { amount: price, unit: 'h' },
        notes,
      },
      caption: [percent == null ? null : `${percent} % occupé`, price == null ? null : `${Math.round(price)} €/h`].filter(Boolean).join(' · ') || 'aucune séance',
    };
  }

  return function financeActivity(window) {
    const resources = db.prepare("SELECT * FROM read_resources WHERE priceType = 'per_hour' AND showsPlanningCard = 1 ORDER BY name, id").all();
    return resources.map((resource, index) => cardOf(resource, index, window));
  };
}

module.exports = { createFinanceActivity };
