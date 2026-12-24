/**
 * specs/payments/cheque-planned-bank-date.md rule 18 — one entry of a settlement cut in two: the cheque's share, dated when the bank credits
 * it, and the rest, which keeps today's rules. The two add up to the uncut entry to the cent, line by line: each line of the uncut entry
 * (revenue and VAT per bucket, tourist tax, commission) is shared, never recomputed from a total. Pure.
 */

const { bookedBucketSplit } = require('../../../pricing/utils/legacyBucketSplit');
const { toCents, fromCents: euros } = require('../../../../shared/money');


// `target` cents shared over `amounts` in proportion: floors first, the cents left to the largest remainders. Each share and its
// complement add up to its amount.
function shareOut(amounts, target) {
  const total = amounts.reduce((sum, a) => sum + a, 0);
  if (total === 0) return amounts.map(() => 0);
  const exact = amounts.map((a) => (a * target) / total);
  const shares = exact.map(Math.floor);
  let left = target - shares.reduce((sum, a) => sum + a, 0);
  const order = exact.map((value, i) => [value - shares[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let i = 0; left > 0 && i < order.length; i += 1, left -= 1) shares[order[i][1]] += 1;
  return shares;
}

function discountHalves(entry, chequeCents) {
  const total = toCents(entry.encaissementTtc);
  const ht = toCents(entry.discount.ht);
  const chequeHt = total === 0 ? 0 : Math.round((ht * chequeCents) / total);
  const halfOf = (ttcCents, htCents) => ({
    ...entry,
    encaissementTtc: euros(ttcCents),
    encaissementNetTtc: euros(ttcCents),
    discount: { ...entry.discount, ttc: euros(ttcCents), ht: euros(htCents), vat: euros(ttcCents - htCents) },
  });
  return { cheque: halfOf(chequeCents, chequeHt), rest: halfOf(total - chequeCents, ht - chequeHt) };
}

// The entry's lines in cents, as `journalLines.saleLines` books them: the rounding cent absorbed on the last credit.
function saleAmounts(entry, splitFrom) {
  const buckets = (entry.buckets || []).map((bucket) => {
    const { ht, vat } = bookedBucketSplit(entry, bucket, splitFrom);
    return { name: bucket.name, ratePercent: bucket.ratePercent, ht: toCents(ht), vat: toCents(vat) };
  });
  const tax = toCents(entry.taxTtc);
  const residue = toCents(entry.encaissementTtc) - tax - buckets.reduce((sum, b) => sum + b.ht + b.vat, 0);
  if (residue === 0) return { buckets, tax };
  if (tax !== 0) return { buckets, tax: tax + residue };
  // VAT lines are one per rate, in the order the rates first appear: the last one takes the cent, else the last revenue.
  const rates = [...new Set(buckets.filter((b) => b.vat > 0).map((b) => Number(b.ratePercent)))];
  const taxed = buckets.filter((b) => b.vat > 0 && Number(b.ratePercent) === rates[rates.length - 1]).pop();
  const sold = buckets.filter((b) => b.ht > 0).pop();
  if (taxed) taxed.vat += residue;
  else if (sold) sold.ht += residue;
  return { buckets, tax };
}

function commissionHalves(commission, chequeCents, totalCents) {
  if (!commission) return { cheque: commission, rest: commission };
  const share = (amount) => (totalCents === 0 ? 0 : Math.round((toCents(amount) * chequeCents) / totalCents));
  const ttc = share(commission.ttc);
  const ht = commission.hasVat ? share(commission.ht) : ttc;
  const selfAssessed = share(commission.selfAssessed);
  const halfOf = (t, h, s) => ({ ...commission, ttc: euros(t), ht: euros(h), vat: commission.hasVat ? euros(t - h) : 0, ...(commission.selfAssessed != null ? { selfAssessed: euros(s) } : {}) });
  return {
    cheque: halfOf(ttc, ht, selfAssessed),
    rest: halfOf(toCents(commission.ttc) - ttc, toCents(commission.ht) - ht, toCents(commission.selfAssessed) - selfAssessed),
  };
}

/**
 * @param {object} entry       a sale entry or a settlement's discount entry, as it would be booked uncut
 * @param {number} chequeCents the cheque's share of the entry's `encaissementTtc`
 * @returns {{cheque:object, rest:object}}
 */
function cutChequeShare(entry, chequeCents, { splitFrom } = {}) {
  if (entry.direction === 'discount') return discountHalves(entry, chequeCents);
  const total = toCents(entry.encaissementTtc);
  const { buckets, tax } = saleAmounts(entry, splitFrom);
  const shares = shareOut([...buckets.flatMap((b) => [b.ht, b.vat]), tax], chequeCents);
  const commission = commissionHalves(entry.commission, chequeCents, total);
  const halfOf = (ttcCents, amountOf, commissionHalf) => ({
    ...entry,
    fraction: 1,
    buckets: buckets.map((b, i) => ({ name: b.name, ratePercent: b.ratePercent, ht: euros(amountOf(b.ht, 2 * i)), vat: euros(amountOf(b.vat, 2 * i + 1)) })),
    taxTtc: euros(amountOf(tax, shares.length - 1)),
    encaissementTtc: euros(ttcCents),
    encaissementNetTtc: euros(ttcCents - (commissionHalf ? toCents(commissionHalf.ttc) : 0)),
    commission: commissionHalf,
  });
  return {
    cheque: halfOf(chequeCents, (amount, i) => shares[i], commission.cheque),
    rest: halfOf(total - chequeCents, (amount, i) => amount - shares[i], commission.rest),
  };
}

module.exports = { cutChequeShare, shareOut };
