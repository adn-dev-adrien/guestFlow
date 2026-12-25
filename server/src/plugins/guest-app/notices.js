/**
 * The home's notices (specs/sas/arrival-sas-rework.md rules 12-13): what the guest still owes the desk, one line each, in the order
 * caution then complement (pending or deferred to the check-out, specs/sas/arrival-sas-rework.md rule 42). Pure — the amounts come from the core's `pendingStayItems`, the words from here.
 */

const sdk = require('../sdk');

const { emailAmount } = sdk.coreModule('emailMoney');

const TEXTS = {
  fr: {
    caution: 'Pensez à nous remettre votre caution',
    complement: (amount) => `Il vous reste un complément à régler de ${amount}`,
    balance: (amount) => `Votre note : ${amount}`,
    deferred: (amount) => `Il vous reste ${amount} à régler avant votre départ`,
    deferredTitle: 'À régler avant votre départ',
  },
  en: {
    caution: 'Please remember to hand in your deposit',
    complement: (amount) => `You still have a balance of ${amount} to pay`,
    balance: (amount) => `Your bill: ${amount}`,
    deferred: (amount) => `You have ${amount} left to pay before you leave`,
    deferredTitle: 'To pay before you leave',
  },
};

/** `pending` = `pendingOf(stay)`; `canPay`: the lodging shows « Ma note », whose card payment the sheet opens; → `[{ kind, text, amount?, detail? }]`. */
function noticesOf(pending, lang = 'fr', { canPay = true } = {}) {
  const words = TEXTS[lang] || TEXTS.fr;
  const notices = [];
  if (pending && pending.caution) notices.push({ kind: 'caution', text: words.caution });
  const owed = pending && (pending.complement || pending.deferred);
  if (owed) {
    const english = lang === 'en';
    notices.push({
      kind: 'complement',
      text: (pending.complement ? words.complement : words.deferred)(emailAmount(owed.amount, lang)),
      amount: owed.amount,
      detail: {
        ...(pending.complement ? {} : { title: words.deferredTitle }),
        ...(canPay ? {} : { atDesk: true }),
        lines: owed.lines.map((l) => {
          const detail = english ? (l.detailEn || l.detail) : l.detail;
          return {
            label: (english && l.labelEn) || l.label,
            ...(detail ? { detail } : {}),
            quantity: l.quantity,
            amount: l.amount,
            amountLabel: emailAmount(l.amount, lang),
          };
        }),
        total: owed.amount,
        totalLabel: emailAmount(owed.amount, lang),
        // « Régler ma note » bills the whole note: when it is more than this complement, the button says what it will charge.
        ...(pending.payable && pending.payable.total > owed.amount ? { payLabel: emailAmount(pending.payable.total, lang) } : {}),
      },
    });
  }
  return notices;
}

/** Rule 45 — the purchases left to pay, never the complement: `{ amount, text }`, or null at 0 €. */
function noteBalanceOf(pending, lang = 'fr') {
  const amount = pending && pending.payable ? pending.payable.note : 0;
  return amount > 0 ? { amount, text: (TEXTS[lang] || TEXTS.fr).balance(emailAmount(amount, lang)) } : null;
}

/** The flat form of a push: the same words as the notice (rule 13bis). */
function pushOf(pending, lang = 'fr') {
  return noticesOf(pending, lang).map((n) => n.text);
}

module.exports = { noticesOf, noteBalanceOf, pushOf };
