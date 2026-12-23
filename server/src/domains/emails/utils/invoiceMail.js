/**
 * The e-mail of an invoice (specs/accounting/online-sale-invoices.md rules 26-28, specs/accounting/sale-invoice-billing-address.md rule 13): the template `outside_invoice`, rendered from the facts a plugin
 * hands it, with Qonto's PDF attached by the plugin that sends it. The plugin states the facts; the core owns the words. It leaves on the operator's click only (the invoice of a voucher or a bath
 * travels with the voucher mail or the confirmation, which `settleWithin` lets wait for it).
 *
 *   isValidEmail(value)                                  → boolean
 *   attachmentName(number)                               → « F-2026-0231.pdf »
 *   factsOf({ firstName, number, saleLabel, amountCents }) → `(usedLang) => { vars, flags }` — for `ctx.mail.sendTemplate`; `saleLabel` is a string or `(lang) => string`
 *   preview({ to, lang, firstName, number, saleLabel, amountCents, stableKey? }) → { to, lang, subject, text, attachmentName }, or throws `ENGLISH_VERSION_MISSING` (an operator's click never leaves in the wrong language)
 *   settleWithin(promise, ms)                            → resolves when `promise` settles or after `ms`, whichever is first, never rejecting: how a mail waits for its invoice
 *   waitForFile(issuing, read, ms, everyMs = 10 000)     → the file `read()` returns (null: none due, no wait), or null at `ms`: waits for `issuing`, then asks at once and every `everyMs` (Qonto renders the PDF after the invoice exists); never rejects, no timer left
 *   createMailer({ kind, label, sendTemplate, find, pdf, markMailed, stableKey? }) → { preview(id, body), send(id, body), resend({ mailKey, to }) } — the dialog, the send and the « Renvoyer » of a plugin's invoices.
 *       `find(id)` → null (no invoice) or `{ cancelled, number, amountCents, firstName, to, lang, saleLabel, clientLabel, placeLabel, ficheUrl?, saleId? }`;
 *       `markMailed(id)` records that the invoice reached the customer (by this mail or by the one that carries it);
 *       `pdf(id)` → `{ bytes }` or `{ error, status, code }`. The mail is traced under `kind` (`<kind>:<id>` is its mail key) and resent with the PDF read again.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const STABLE_KEY = 'outside_invoice';

const isValidEmail = (value) => typeof value === 'string' && EMAIL.test(value.trim());
const attachmentName = (number) => `${String(number || 'facture').replace(/[^\w.-]+/g, '-')}.pdf`;

function factsOf({
  firstName = '', number, saleLabel, amountCents,
}) {
  const { emailAmount } = require('../../../shared/emailMoney');
  return (lang) => ({
    vars: {
      clientFirstName: String(firstName || '').trim(),
      invoiceNumber: String(number || ''),
      saleLabel: typeof saleLabel === 'function' ? saleLabel(lang) : String(saleLabel || ''),
      invoiceAmount: emailAmount(Number(amountCents) / 100, lang),
    },
    flags: {},
  });
}

function preview({
  to = '', lang = 'fr', firstName, number, saleLabel, amountCents, stableKey = STABLE_KEY,
}) {
  const template = require('../models/emailTemplatesModel').findByStableKey(stableKey);
  if (!template) throw Object.assign(new Error('NO_TEMPLATE'), { code: 'NO_TEMPLATE' });
  const rendered = require('./outsideMailTemplates').renderOutsideMail(template, {
    lang, vars: factsOf({ firstName, number, saleLabel, amountCents }), onEnglishMissing: 'refuse', settings: require('../../settings/models/settingsModel').read(),
  });
  if (rendered.englishMissing) throw Object.assign(new Error('ENGLISH_VERSION_MISSING'), { code: 'ENGLISH_VERSION_MISSING' });
  return {
    to, lang: rendered.lang, subject: rendered.subject, text: rendered.text, attachmentName: attachmentName(number),
  };
}

const refusal = (status, code, error) => ({ status, body: { error, code } });
const refusedByOwner = (message) => Object.assign(new Error(message), { refused: true });
const ENGLISH_MISSING = 'Le modèle n’a pas de version anglaise.';

/** Rule 12 of sale-invoice-billing-address — a mail waits for its invoice, at most `ms`: a slow or failing issuer never holds the voucher or the confirmation back. */
function settleWithin(promise, ms) {
  let timer;
  const limit = new Promise((resolve) => { timer = setTimeout(resolve, ms); });
  return Promise.race([Promise.resolve(promise).catch(() => {}), limit]).finally(() => clearTimeout(timer));
}

/** Rule 12 — the invoice's PDF is rendered by Qonto after the invoice exists: ask for it once the issue settles, then every `everyMs`, all within the same `ms` budget. `read` → the file, null when none is due (the wait ends), or throws while it is not ready (asked again). */
function waitForFile(issuing, read, ms, everyMs = 10 * 1000) {
  let over = false;
  const timers = [];
  const wait = (delay) => new Promise((resolve) => { timers.push(setTimeout(resolve, delay)); });
  const poll = (async () => {
    await Promise.resolve(issuing).catch(() => {});
    while (!over) {
      try {
        return await read(); // eslint-disable-line no-await-in-loop
      } catch (error) { /* not ready yet: asked again */ }
      if (over) break;
      await wait(everyMs); // eslint-disable-line no-await-in-loop
    }
    return null;
  })();
  return Promise.race([poll, wait(ms).then(() => null)]).finally(() => { over = true; timers.forEach(clearTimeout); });
}

// `stableKey` (default `outside_invoice`): the stay-invoices plugin sends its own template, `stay_invoice`.
function createMailer({
  kind, label, sendTemplate, find, pdf, markMailed = () => {}, stableKey = STABLE_KEY,
}) {
  function checked(id, body = {}) {
    const facts = find(id);
    if (!facts) return { refused: refusal(404, 'NO_INVOICE', 'Pas de facture.') };
    if (facts.cancelled) return { refused: refusal(409, 'INVOICE_CANCELLED', 'Facture annulée dans Qonto : rien à envoyer.') };
    const to = typeof body.to === 'string' ? body.to.trim() : facts.to;
    const lang = body.lang === 'en' || body.lang === 'fr' ? body.lang : facts.lang;
    return { facts, to, lang };
  }

  const detailsOf = (facts) => ({
    firstName: facts.firstName, number: facts.number, saleLabel: facts.saleLabel, amountCents: facts.amountCents,
  });

  async function previewOf(id, body) {
    const found = checked(id, body);
    if (found.refused) return found.refused;
    try {
      return { status: 200, body: preview({ to: found.to, lang: found.lang, stableKey, ...detailsOf(found.facts) }) };
    } catch (err) {
      if (err && err.code === 'ENGLISH_VERSION_MISSING') return refusal(422, 'ENGLISH_MISSING', ENGLISH_MISSING);
      throw err;
    }
  }

  async function deliver(id, { to, lang, facts }) {
    const file = await pdf(id);
    if (file.error) throw Object.assign(new Error(file.error), { pdf: file });
    const mailKey = `${kind}:${id}`;
    return sendTemplate({
      stableKey,
      to,
      lang,
      vars: factsOf(detailsOf(facts)),
      attachments: [{ filename: attachmentName(facts.number), content: Buffer.from(file.bytes), contentType: 'application/pdf' }],
      key: mailKey,
      onEnglishMissing: 'refuse',
      record: {
        kind, label, mailKey, saleId: facts.saleId == null ? undefined : facts.saleId, ficheUrl: facts.ficheUrl, clientLabel: facts.clientLabel, placeLabel: facts.placeLabel,
      },
    });
  }

  async function send(id, body) {
    const found = checked(id, body);
    if (found.refused) return found.refused;
    const { facts, to, lang } = found;
    if (!isValidEmail(to)) return refusal(400, 'INVALID_EMAIL', to ? 'Adresse invalide.' : 'Adresse requise.');
    try {
      const done = await deliver(id, { to, lang, facts });
      if (done && done.skipped === 'disabled') return refusal(409, 'TEMPLATE_DISABLED', 'Le modèle de l’e-mail est désactivé.');
      markMailed(id);
      return { status: 200, body: { sent: true, to } };
    } catch (err) {
      if (err && err.pdf) return refusal(err.pdf.status, err.pdf.code, err.pdf.error);
      if (err && err.code === 'ENGLISH_VERSION_MISSING') return refusal(422, 'ENGLISH_MISSING', ENGLISH_MISSING);
      return refusal(502, 'MAIL_FAILED', 'L’e-mail n’a pas pu partir.');
    }
  }

  /** « Renvoyer » of the history: the same mail to the same address, the PDF read again now. Refuses with `{ refused: true }` what can no longer be sent. */
  async function resend({ mailKey, to }) {
    const id = String(mailKey || '').slice(kind.length + 1);
    const found = checked(id);
    if (found.refused) throw refusedByOwner(found.refused.body.error);
    try {
      const done = await deliver(id, { to: to || found.to, lang: found.lang, facts: found.facts });
      if (done && done.skipped === 'disabled') throw refusedByOwner('Le modèle de l’e-mail est désactivé.');
    } catch (err) {
      if (err && err.pdf) throw refusedByOwner(err.pdf.error);
      if (err && err.code === 'ENGLISH_VERSION_MISSING') throw refusedByOwner(ENGLISH_MISSING);
      throw err;
    }
  }

  return { preview: previewOf, send, resend };
}

module.exports = {
  STABLE_KEY, isValidEmail, attachmentName, factsOf, preview, settleWithin, waitForFile, createMailer,
};
