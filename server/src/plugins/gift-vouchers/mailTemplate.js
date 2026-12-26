/**
 * The facts of the e-mail of a voucher (specs/gift-vouchers/gift-voucher-campaigns.md rule 20, which lifts the « code never in the mail » rule of specs/gift-vouchers/gift-vouchers.md rule 23): the
 * campaign's public title, « Pour … de la part de … », the code, the same lines as the PDF's back, the validity date and — for a voucher that was paid — an invoice-style recap read from what
 * was frozen when the voucher was issued (its priced lines and its VAT lines), never computed again. The words around them are the stored templates `voucher_receipt` and `voucher_payment_link`
 * (specs/emails/outside-stay-email-log.md rule 17); the PDF travels attached. French or English.
 */

const rules = require('./voucherRules');
const code = require('./code');
const { contentLines } = require('./contentsText');

const TEXTS = Object.freeze({
  fr: {
    parties: (to, from) => [to && `Pour ${to}`, from && `de la part de ${from}`].filter(Boolean).join(' '),
    validUntil: (date) => rules.formatFrDate(date),
    date: (date) => `Date : ${rules.formatFrDate(date)}`,
    number: (n) => `Bon n° ${n}`,
    line: ({ qty, label, unit, rate, total }) => `${qty} × ${label} · ${unit} TTC l’unité · TVA ${rules.formatPercent(rate)} · ${total}`,
    promo: (code, cents) => `Code ${code} : −${rules.formatEuros(cents)}`,
    total: (cents) => `Total payé TTC : ${rules.formatEuros(cents)}`,
    vat: (percent, cents) => `dont TVA ${rules.formatPercent(percent)} : ${rules.formatEuros(cents)}`,
  },
  en: {
    parties: (to, from) => [to && `For ${to}`, from && `from ${from}`].filter(Boolean).join(' '),
    validUntil: (date) => rules.formatEnDate(date),
    date: (date) => `Date: ${rules.formatEnDate(date)}`,
    number: (n) => `Voucher no. ${n}`,
    line: ({ qty, label, unit, rate, total }) => `${qty} × ${label} · ${unit} incl. VAT each · VAT ${String(Number(rate))}% · ${total}`,
    promo: (code, cents) => `Code ${code}: −${rules.formatEuros(cents)}`,
    total: (cents) => `Total paid incl. VAT: ${rules.formatEuros(cents)}`,
    vat: (percent, cents) => `including VAT ${String(Number(percent))}%: ${rules.formatEuros(cents)}`,
  },
});

/** The lines of the recap: a composed voucher's frozen priced lines, a lodging voucher's single amount at its frozen rate. */
function recapLines(voucher, title) {
  const contents = rules.contentsOf(voucher);
  if (contents.kind === 'resource' && Array.isArray(contents.lines) && contents.lines.length) return contents.lines;
  const [first] = rules.vatLinesOf(voucher);
  return [{
    label: title, qty: 1, unitCents: voucher.amountCents, totalCents: voucher.amountCents, vatRate: first ? first.ratePercent : 0,
  }];
}

/**
 * The facts of the receipt of a voucher (the stored template `voucher_receipt`, specs/emails/outside-stay-email-log.md rules 17-18): what is computed, ready to print — the words around
 * them are the template's. `title` is the campaign's public title, `plainCode` the normalised code, `link` the voucher page when the site has one. A voucher given away (« Offert »)
 * has no payment: no recap. → `{ vars, flags, filename }`.
 */
function voucherMailFacts({
  voucher, title, plainCode, link = null, language = 'fr',
}) {
  const t = TEXTS[language === 'en' ? 'en' : 'fr'];
  const paid = voucher.paymentMethod !== rules.OFFERED_METHOD;
  const parties = t.parties(voucher.recipientName, voucher.senderName);
  const includes = contentLines(voucher);
  const vatLines = paid ? rules.vatLinesOf(voucher).filter((l) => l.vatCents > 0) : [];
  const priced = paid ? recapLines(voucher, title).map((l) => ({
    qty: l.qty, label: l.label, unit: rules.formatEuros(l.unitCents), rate: l.vatRate, total: rules.formatEuros(l.totalCents),
  })) : [];
  const issued = rules.parisDate(new Date(voucher.issuedAt));
  return {
    vars: {
      voucherTitle: title,
      voucherParties: parties,
      voucherMessage: voucher.message || '',
      voucherCode: code.format(plainCode),
      voucherIncluded: includes.map((line) => `- ${line}`).join('\n'),
      voucherValidUntil: t.validUntil(voucher.expiresOn),
      voucherLink: link || '',
      voucherRecap: paid ? [
        `${t.date(issued)} · ${t.number(voucher.number)}`,
        ...priced.map((l) => `- ${t.line(l)}`),
        ...(Number(voucher.discountCents) > 0 ? [`- ${t.promo(voucher.promoCode, voucher.discountCents)}`] : []),
        t.total(rules.paidCentsOf(voucher)),
        ...vatLines.map((l) => t.vat(l.ratePercent, l.vatCents)),
      ].join('\n') : '',
    },
    flags: {
      hasVoucherParties: Boolean(parties), hasVoucherMessage: Boolean(voucher.message), hasVoucherLink: Boolean(link), hasVoucherRecap: paid,
    },
    filename: `${voucher.number}.pdf`,
  };
}

/** Rule 41 — the facts of the mail an operator sends with the one-hour payment link of a voucher sold by telephone. → `{ vars, flags }`. */
function paymentLinkFacts({ url, label, termsUrl = '', language = 'fr', validityMinutes = 60 }) {
  const hours = Math.round(validityMinutes / 60);
  const linkValidity = language === 'en' ? (hours === 1 ? 'one hour' : `${hours} hours`) : (hours === 1 ? 'une heure' : `${hours} heures`);
  return { vars: { voucherLabel: label, paymentLink: url, termsLink: termsUrl, linkValidity }, flags: { hasTermsLink: Boolean(termsUrl) } };
}

module.exports = { voucherMailFacts, paymentLinkFacts };
