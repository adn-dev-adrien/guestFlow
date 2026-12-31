/**
 * The payments a direct stay has received, one entry per payment (specs/accounting/stay-invoices.md rules 2-3, 6): what the invoices of a stay are made from.
 * Published to the plugins as `core.payments.paidPaymentsOf`. Read only, it writes nothing.
 *
 * An acompte, a solde, each installment, each complement and each mid-stay note is one payment; a stay paid in full at once (acompte and solde recorded together, no plan) is ONE payment.
 * A payment split across several methods is still one payment. The part taken in internal cash (« caisse interne ») is left out, amount and split alike.
 *
 *   paidPaymentsOf(reservationId, db?, { keepApart?, includeInternal? }) → [{ ledgerKey, ledgerKeys, amountCents, paidDate, method, paymentLinkId, split, kind, number }], oldest first
 *     ledgerKey   `deposit` | `balance` | `installment-<n>` | `complement` | `endOfStayComplement` | `note-<id>` — the key of the row in the ledger and of a bank reconciliation line; `ledgerKeys` lists every key a merged payment covers
 *     method      `link` | `transfer` | `card` | `cash` | `cheque` | `other`
 *     split       { taxCents, accommodationCents, optionsCents, resourcesCents }, adding up to `amountCents`
 *     insurance   { premiumCents, marginCents, marginVatRate } — only when the stay holds a processor-priced insurance line (rule 36 of specs/payments/cancellation-insurance.md): the part of `split.optionsCents` it makes
 *     keepApart   ledger keys that already have an invoice: an acompte listed there is never merged with the solde
 *     includeInternal  also returns, after the others and flagged `internalOnly`, the payments kept out of the books (no number, no kind)
 *     kind        `deposit` (more is due), `final` (settles the stay after earlier payments) or `full` (the only payment, settles the stay)
 */

const { localIsoDate } = require('../../../shared/localDate');
const { toCents, allocateCents } = require('../../../shared/money');
const { storedStayDiscount } = require('../../pricing/utils/stayDiscountStored');
const { weighOptions } = require('../../pricing/utils/insuranceSplit');
const { storedMoneyBuckets } = require('../../reservations/utils/storedMoneySplit');
const { parsePaidSplit } = require('./installmentPaidSplit');
const { readComplementPaidSplit } = require('../../pricing/utils/storedComplementSplit');
const { parseNotes } = require('../../pricing/utils/midStayExtras');
const stayPaymentsReadModel = require('../models/stayPaymentsReadModel');

const flag = (v) => Number(v || 0) === 1;
const day = (iso) => (iso ? String(iso).slice(0, 10) : null);
const METHODS = { card: 'card', cash: 'cash', cheque: 'cheque', transfer: 'transfer', link: 'link' };
const LINK_TYPES = {
  deposit: ['deposit', 'full', 'installment-deposit'], balance: ['balance', 'full'], complement: ['complement'], endOfStayComplement: [],
};

/** The method a payment was made with, and the payment link that carried it when it was a link. */
function methodOf({ links, tenders, fallback }) {
  const link = links[0] || null;
  if (link) return { method: 'link', paymentLinkId: link.id };
  const money = tenders.filter((t) => !flag(t.internal));
  if (money.length > 0) {
    const biggest = money.reduce((a, b) => (Number(b.amountCents) > Number(a.amountCents) ? b : a));
    return { method: METHODS[biggest.method] || 'other', paymentLinkId: null };
  }
  return { method: METHODS[fallback] || (fallback ? 'other' : 'transfer'), paymentLinkId: null };
}

/** The split of an acompte or a solde: the tax it carries, the rest on the stored postes (accommodation takes the cents). */
function bucketSplit(db, stay, kind, amountCents) {
  const taxCents = Math.min(amountCents, toCents(kind === 'deposit' ? stay.touristTaxAcompteContribTtc : stay.touristTaxSoldeContribTtc));
  const rest = amountCents - taxCents;
  const stored = storedMoneyBuckets(db, stay, { kind, revenueTtc: rest / 100, vatRate: 0 });
  const optionsCents = toCents(stored.options);
  const resourcesCents = toCents(stored.resources);
  return { taxCents, accommodationCents: rest - optionsCents - resourcesCents, optionsCents, resourcesCents };
}

const addSplit = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + b[k]]));

/** The payment without its internal-cash part: the amount and each poste scaled down, the cents that rounding leaves on the largest poste. */
function withoutInternal(payment, internalCents) {
  const left = payment.amountCents - Math.min(internalCents, payment.amountCents);
  if (internalCents <= 0 || left === payment.amountCents) return payment;
  if (left <= 0) return { ...payment, amountCents: 0, internalOnly: true };
  const split = Object.fromEntries(Object.entries(payment.split).map(([k, v]) => [k, Math.floor((v * left) / payment.amountCents)]));
  const biggest = Object.keys(split).reduce((a, b) => (payment.split[b] > payment.split[a] ? b : a));
  split[biggest] += left - Object.values(split).reduce((sum, v) => sum + v, 0);
  return { ...payment, amountCents: left, split };
}

const internalOf = (tenders) => tenders.filter((t) => flag(t.internal)).reduce((sum, t) => sum + Number(t.amountCents), 0);

/**
 * Rule 36 of specs/payments/cancellation-insurance.md — the part of a payment's options that is a processor-priced insurance line, in its two parts (the premium,
 * exempt, and the margin at its rate): the options of the payment weighed by the insurance share of the stay's options, as the receipts of the books are.
 * A payment weighs only the lines its moment collects (rule 36, round 2): the plan's payments (`deposit`, `balance`, `installment-n`) the lines collected by the plan,
 * the complements and the notes every line but a split line the plan collects — so the premium is never charged twice. `null` when no split line is left.
 */
const atPlan = (line) => (line.collectAt || 'plan') === 'plan';
function insuranceOf(read, stay, reservationId, optionsCents, ledgerKey = 'deposit') {
  if (!(optionsCents > 0)) return null;
  const all = read.optionLines(reservationId);
  if (!all.some((line) => line.premiumCents != null)) return null;
  const planKey = /^(deposit|balance|installment-)/.test(ledgerKey);
  const lines = all.filter((line) => (planKey ? atPlan(line) : line.premiumCents == null || !atPlan(line)));
  const split = lines.filter((line) => line.premiumCents != null);
  if (!split.length) return null;
  // The same weighing, the same allocation vector as the journal's receipt cut (weighOptions): they agree to the cent.
  const { others, premium, margin } = weighOptions(lines, (storedStayDiscount(stay) || { optionsCents: 0 }).optionsCents);
  const [, premiumCents, marginCents] = allocateCents(optionsCents, [others, premium, margin]);
  return { premiumCents, marginCents, marginVatRate: split[0].marginVatRate };
}

function paidPaymentsOf(reservationId, db = require('../../../database'), { keepApart = [], includeInternal = false } = {}) {
  const read = stayPaymentsReadModel.create(db);
  const stay = read.stay(reservationId);
  if (!stay) return [];
  const installments = read.installments(reservationId);
  const links = read.paidLinks(reservationId);
  const tenders = read.tenders(reservationId);
  const hasPlan = installments.length > 0;
  const obligations = [];
  const paid = [];
  const tendersOf = (kind, key) => tenders.filter((t) => t.targetKind === kind && t.targetKey === String(key));
  // The row flag « caisse interne » with no tender of its own and no link is a payment kept out of the books.
  const add = (payment, mine, caisse = false) => paid.push(caisse && mine.length === 0 && !payment.paymentLinkId
    ? { ...payment, amountCents: 0, internalOnly: true }
    : withoutInternal(payment, internalOf(mine)));

  const bucket = (kind) => {
    const amountCents = toCents(stay[`${kind}Amount`]);
    if (kind === 'deposit' && flag(stay.depositDisabled)) return;
    if (amountCents <= 0 || (kind === 'balance' && hasPlan)) return;
    obligations.push(kind);
    const cash = flag(stay[`${kind}PaidCash`]);
    if (!flag(stay[`${kind}Paid`]) && !cash) return;
    const mine = tendersOf('bucket', kind);
    add({
      ledgerKey: kind,
      ledgerKeys: [kind],
      amountCents,
      paidDate: day(stay[`${kind}PaidDate`]),
      ...methodOf({ links: links.filter((l) => LINK_TYPES[kind].includes(l.type)), tenders: mine, fallback: cash ? 'cash' : null }),
      split: bucketSplit(db, stay, kind, amountCents),
    }, mine, cash);
  };
  bucket('deposit');
  bucket('balance');

  installments.forEach((row) => {
    obligations.push(`installment-${row.number}`);
    if (!flag(row.paid)) return;
    const mine = tendersOf('installment', row.id);
    const frozen = parsePaidSplit(row.paidSplit);
    // The « Payer l'acompte » link of a quote carries no installment id: it paid installment 1.
    const mineLinks = links.filter((l) => Number(l.installmentId) === Number(row.id) || (row.number === 1 && l.type === 'installment-deposit' && l.installmentId == null));
    add({
      ledgerKey: `installment-${row.number}`,
      ledgerKeys: [`installment-${row.number}`],
      amountCents: Number(row.amountCents),
      paidDate: day(row.paidDate),
      ...methodOf({ links: mineLinks, tenders: mine, fallback: row.paidMethod }),
      split: frozen || { taxCents: 0, accommodationCents: Number(row.amountCents), optionsCents: 0, resourcesCents: 0 },
    }, mine);
  });

  // A guest-app link (specs/accounting/platform-stay-direct-payment-invoices.md rule 8): the note its basket names, the complement it carried that day.
  const basketLinks = read.basketLinks(reservationId);
  const linksCarrying = (key, date) => basketLinks.filter((l) => Array.isArray(l.basket.carries) && l.basket.carries.includes(key) && localIsoDate(new Date(l.paidAt)) === date);
  // The complements and the notes of the stay (rule 2): payments of their own, their split frozen when they were collected.
  const complement = (key, amountField, paidField, cashField, dateField, split) => {
    const amountCents = toCents(stay[amountField]);
    if (amountCents <= 0) return;
    obligations.push(key);
    const cash = flag(stay[cashField]);
    if (!flag(stay[paidField]) && !cash) return;
    const mine = tendersOf('bucket', key);
    add({
      ledgerKey: key,
      ledgerKeys: [key],
      amountCents,
      paidDate: day(stay[dateField]),
      ...methodOf({ links: [...links.filter((l) => LINK_TYPES[key].includes(l.type)), ...linksCarrying(key, day(stay[dateField]))], tenders: mine, fallback: cash ? 'cash' : null }),
      split: split || { taxCents: 0, accommodationCents: amountCents, optionsCents: 0, resourcesCents: 0 },
    }, mine, cash);
  };
  const arrival = readComplementPaidSplit(stay);
  complement('complement', 'complementAmount', 'complementPaid', 'complementPaidCash', 'complementPaidDate',
    arrival && { taxCents: arrival.taxCents, accommodationCents: arrival.accommodationCents, optionsCents: arrival.optionsCents, resourcesCents: arrival.resourcesCents });
  complement('endOfStayComplement', 'endOfStayComplementAmount', 'endOfStayComplementPaid', 'endOfStayComplementPaidCash', 'endOfStayComplementPaidDate', null);
  const linksOfNote = (note) => (note.ref ? basketLinks.filter((l) => l.basket.source === note.source && String(l.basket.ref) === String(note.ref)) : []);
  parseNotes(stay.midStaySettledNotes).forEach((note) => {
    const amountCents = toCents(note.total);
    if (amountCents <= 0) return;
    const key = `note-${note.id}`;
    const mine = tendersOf('midStayNote', note.id);
    const cash = flag(note.paidCash);
    add({
      ledgerKey: key,
      ledgerKeys: [key],
      amountCents,
      paidDate: day(note.paidDate),
      ...methodOf({ links: linksOfNote(note), tenders: mine, fallback: cash ? 'cash' : null }),
      split: { taxCents: 0, accommodationCents: 0, optionsCents: amountCents, resourcesCents: 0 },
    }, mine, cash);
  });

  // A stay paid in full at once — one payment link for the full amount, or one settlement covering both — is ONE payment; an acompte that already has its invoice stays apart.
  const [first, second] = [paid.find((p) => p.ledgerKey === 'deposit'), paid.find((p) => p.ledgerKey === 'balance')];
  const together = first && second && (
    (first.paymentLinkId != null && first.paymentLinkId === second.paymentLinkId)
    || tendersOf('bucket', 'deposit').reduce((sum, t) => sum + Number(t.amountCents), 0) >= toCents(stay.depositAmount) + toCents(stay.balanceAmount));
  if (together && first.paidDate === second.paidDate && !keepApart.includes('deposit')) {
    first.amountCents += second.amountCents;
    first.ledgerKeys = ['deposit', 'balance'];
    first.split = addSplit(first.split, second.split);
    first.internalOnly = first.internalOnly && second.internalOnly;
    paid.splice(paid.indexOf(second), 1);
  }

  const order = (p) => {
    const [head, n] = p.ledgerKey.split('-');
    return { deposit: 0, balance: 1, complement: 100, endOfStayComplement: 101, installment: 2 + Number(n), note: 200 + Number(n) }[head];
  };
  paid.sort((a, b) => String(a.paidDate).localeCompare(String(b.paidDate)) || order(a) - order(b));
  const covered = new Set(paid.flatMap((p) => p.ledgerKeys));
  const settled = obligations.every((key) => covered.has(key));
  const shown = paid.filter((p) => !p.internalOnly).map((p, i, list) => {
    const { internalOnly, ...rest } = p;
    const insurance = insuranceOf(read, stay, reservationId, rest.split.optionsCents, rest.ledgerKey);
    return {
      ...rest,
      ...(insurance ? { insurance } : {}),
      number: i + 1,
      kind: settled && i === list.length - 1 ? (list.length === 1 ? 'full' : 'final') : 'deposit',
    };
  });
  // includeInternal: the payments kept out of the books come last, still flagged, so a reader can tell « paid but internal » from « unpaid ».
  return includeInternal ? [...shown, ...paid.filter((p) => p.internalOnly)] : shown;
}

module.exports = { paidPaymentsOf, insuranceOf };
