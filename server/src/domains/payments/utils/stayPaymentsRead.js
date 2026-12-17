/**
 * The payments a direct stay has received, one entry per payment (specs/accounting/stay-invoices.md rules 2-3, 6): what the invoices of a stay are made from.
 * Published to the plugins as `core.payments.paidPaymentsOf`. Read only, it writes nothing.
 *
 * An acompte, a solde and each installment is one payment; a stay paid in full at once (acompte and solde the same day, no plan) is ONE payment. A payment
 * split across several methods is still one payment.
 *
 *   paidPaymentsOf(reservationId, db?) → [{ ledgerKey, ledgerKeys, amountCents, paidDate, method, paymentLinkId, split, kind, number }], oldest first
 *     ledgerKey   `deposit` | `balance` | `installment-<n>` — the key of the row in the ledger and of a bank reconciliation line; `ledgerKeys` lists every key a merged payment covers
 *     method      `link` | `transfer` | `card` | `cash` | `cheque` | `other`
 *     split       { taxCents, accommodationCents, optionsCents, resourcesCents }, adding up to `amountCents`
 *     kind        `deposit` (more is due), `final` (settles the stay after earlier payments) or `full` (the only payment, settles the stay)
 */

const { toCents } = require('../../../shared/money');
const { storedMoneyBuckets } = require('../../reservations/utils/storedMoneySplit');
const { parsePaidSplit } = require('./installmentPaidSplit');
const stayPaymentsReadModel = require('../models/stayPaymentsReadModel');

const flag = (v) => Number(v || 0) === 1;
const day = (iso) => (iso ? String(iso).slice(0, 10) : null);
const METHODS = { card: 'card', cash: 'cash', cheque: 'cheque', transfer: 'transfer', link: 'link' };
const LINK_TYPES = { deposit: ['deposit', 'full', 'installment-deposit'], balance: ['balance', 'full'] };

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

function paidPaymentsOf(reservationId, db = require('../../../database')) {
  const read = stayPaymentsReadModel.create(db);
  const stay = read.stay(reservationId);
  if (!stay) return [];
  const installments = read.installments(reservationId);
  const links = read.paidLinks(reservationId);
  const tenders = read.tenders(reservationId);
  const hasPlan = installments.length > 0;
  const obligations = [];
  const paid = [];

  const bucket = (kind) => {
    const amountCents = toCents(stay[`${kind}Amount`]);
    if (kind === 'deposit' && flag(stay.depositDisabled)) return;
    if (amountCents <= 0 || (kind === 'balance' && hasPlan)) return;
    obligations.push(kind);
    const cash = flag(stay[`${kind}PaidCash`]);
    if (!flag(stay[`${kind}Paid`]) && !cash) return;
    const mine = tenders.filter((t) => t.targetKind === 'bucket' && t.targetKey === kind);
    if (mine.length > 0 && mine.every((t) => flag(t.internal))) return;
    paid.push({
      ledgerKey: kind,
      ledgerKeys: [kind],
      amountCents,
      paidDate: day(stay[`${kind}PaidDate`]),
      ...methodOf({ links: links.filter((l) => LINK_TYPES[kind].includes(l.type)), tenders: mine, fallback: cash ? 'cash' : null }),
      split: bucketSplit(db, stay, kind, amountCents),
    });
  };
  bucket('deposit');
  bucket('balance');

  installments.forEach((row) => {
    obligations.push(`installment-${row.number}`);
    if (!flag(row.paid)) return;
    const mine = tenders.filter((t) => t.targetKind === 'installment' && t.targetKey === String(row.id));
    if (mine.length > 0 && mine.every((t) => flag(t.internal))) return;
    const frozen = parsePaidSplit(row.paidSplit);
    paid.push({
      ledgerKey: `installment-${row.number}`,
      ledgerKeys: [`installment-${row.number}`],
      amountCents: Number(row.amountCents),
      paidDate: day(row.paidDate),
      ...methodOf({ links: links.filter((l) => Number(l.installmentId) === Number(row.id)), tenders: mine, fallback: row.paidMethod }),
      split: frozen || { taxCents: 0, accommodationCents: Number(row.amountCents), optionsCents: 0, resourcesCents: 0 },
    });
  });

  // A stay paid in full at once: the acompte and the solde of one day, with no plan, are one payment.
  const [first, second] = [paid.find((p) => p.ledgerKey === 'deposit'), paid.find((p) => p.ledgerKey === 'balance')];
  if (first && second && first.paidDate === second.paidDate) {
    first.amountCents += second.amountCents;
    first.ledgerKeys = ['deposit', 'balance'];
    first.split = addSplit(first.split, second.split);
    paid.splice(paid.indexOf(second), 1);
  }

  const order = (p) => (p.ledgerKey === 'deposit' ? 0 : p.ledgerKey === 'balance' ? 1 : 2 + Number(p.ledgerKey.split('-')[1]));
  paid.sort((a, b) => String(a.paidDate).localeCompare(String(b.paidDate)) || order(a) - order(b));
  const covered = new Set(paid.flatMap((p) => p.ledgerKeys));
  const settled = obligations.every((key) => covered.has(key));
  return paid.map((p, i) => ({
    ...p,
    number: i + 1,
    kind: settled && i === paid.length - 1 ? (paid.length === 1 ? 'full' : 'final') : 'deposit',
  }));
}

module.exports = { paidPaymentsOf };
