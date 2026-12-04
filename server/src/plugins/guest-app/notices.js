/**
 * The home's notices (specs/sas/arrival-sas-rework.md rules 12-13): what the guest still owes the desk, one line each, in the order
 * caution then complement. Pure — the amounts come from the core's `pendingStayItems`, the words from here.
 */

const sdk = require('../sdk');

const { emailAmount } = sdk.coreModule('emailMoney');

const TEXTS = {
  fr: {
    caution: 'Pensez à nous remettre votre caution',
    complement: (amount) => `Il vous reste un complément à régler de ${amount}`,
  },
  en: {
    caution: 'Please remember to hand in your deposit',
    complement: (amount) => `You still have a balance of ${amount} to pay`,
  },
};

/** `pending` = `pendingOf(stay)`; → `[{ kind, text, amount?, detail? }]`. */
function noticesOf(pending, lang = 'fr') {
  const words = TEXTS[lang] || TEXTS.fr;
  const notices = [];
  if (pending && pending.caution) notices.push({ kind: 'caution', text: words.caution });
  if (pending && pending.complement) {
    notices.push({
      kind: 'complement',
      text: words.complement(emailAmount(pending.complement.amount, lang)),
      amount: pending.complement.amount,
      detail: {
        lines: pending.complement.lines.map((l) => ({ ...l, amountLabel: emailAmount(l.amount, lang) })),
        total: pending.complement.amount,
        totalLabel: emailAmount(pending.complement.amount, lang),
      },
    });
  }
  return notices;
}

/** The flat form of a push: the same words as the notice (rule 13bis). */
function pushOf(pending, lang = 'fr') {
  return noticesOf(pending, lang).map((n) => n.text);
}

module.exports = { noticesOf, pushOf };
