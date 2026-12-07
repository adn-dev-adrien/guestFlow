/**
 * « Envoyer par mail » of a bath booking's invoice (specs/accounting/online-sale-invoices.md rules 26-28): the manual template `outside_invoice` sent by GuestFlow with Qonto's PDF
 * attached, recorded in the outside-stay mail history (kind `bath-invoice`) and sent again from there with the PDF read again at that moment. Never automatic.
 *
 *   preview(id, { to?, lang? }) → { status, body }   the recipient, the language, the rendered subject and text, the attachment name — or a refusal
 *   send(id, { to, lang })      → { status, body }   `{ sent: true, to }`, or `{ error, code }`
 *   resend({ mailKey, to })                           « Renvoyer » of the history; refuses with `{ refused: true }`
 */

const sdk = require('../sdk');
const { frDate } = require('./sessionFacts');

const KIND = 'bath-invoice';
const LABEL = 'Facture';
const STABLE_KEY = 'outside_invoice';

const refusal = (status, code, error) => ({ status, body: { error, code } });
const refusedByOwner = (message) => Object.assign(new Error(message), { refused: true });

function createInvoiceMail({
  db, bookings, visits, invoicing, sendTemplate,
}) {
  const mail = () => sdk.coreModule('invoiceMail');
  const orderOf = (bookingId) => (db.prepare("SELECT firstName, lastName, email, language FROM resource_session_orders WHERE bookingId = ? AND state = 'booked'").get(bookingId)) || null;

  // What the mail says of the invoice and who gets it: the booking's own customer, prefilled and editable.
  function factsOf(id) {
    const raw = bookings().rawById(id);
    if (!raw || !raw.qontoInvoiceId) return null;
    const resource = db.prepare('SELECT name FROM resources WHERE id = ?').get(raw.resourceId);
    const order = orderOf(id);
    const document = raw.saleRef && visits ? visits().documentOf(raw) : null;
    const client = raw.clientId ? db.prepare('SELECT firstName, lastName, email FROM clients WHERE id = ?').get(raw.clientId) : null;
    const fullName = (client && `${client.firstName || ''} ${client.lastName || ''}`.trim()) || raw.clientName || (document && document.document.customerName) || '';
    return {
      raw,
      cancelled: Boolean(raw.invoiceCancelledAt),
      number: raw.invoiceNumber,
      amountCents: Math.round(Number(raw.invoiceTotal || 0) * 100),
      firstName: (order && order.firstName) || (client && client.firstName) || fullName.split(/\s+/)[0] || '',
      to: (order && order.email) || (document && document.document.customerEmail) || (client && client.email) || '',
      lang: order && order.language === 'en' ? 'en' : 'fr',
      clientLabel: fullName,
      resourceName: (resource && resource.name) || 'Séance',
      saleId: document ? Number(String(raw.saleRef).replace('standalone:', '')) : null,
    };
  }

  const saleLabelOf = (facts) => (lang) => (lang === 'en' ? `${facts.resourceName} session on ${frDate(facts.raw.date)}` : `${facts.resourceName} du ${frDate(facts.raw.date)}`);

  function checked(id, body = {}) {
    const facts = factsOf(id);
    if (!facts) return { refused: refusal(404, 'NO_INVOICE', 'Pas de facture.') };
    if (facts.cancelled) return { refused: refusal(409, 'INVOICE_CANCELLED', 'Facture annulée dans Qonto : rien à envoyer.') };
    const to = typeof body.to === 'string' ? body.to.trim() : facts.to;
    const lang = body.lang === 'en' ? 'en' : (body.lang === 'fr' ? 'fr' : facts.lang);
    return { facts, to, lang };
  }

  async function preview(id, body) {
    const found = checked(id, body);
    if (found.refused) return found.refused;
    const { facts, to, lang } = found;
    try {
      return {
        status: 200,
        body: mail().preview({
          to, lang, firstName: facts.firstName, number: facts.number, saleLabel: saleLabelOf(facts), amountCents: facts.amountCents,
        }),
      };
    } catch (err) {
      if (err && err.code === 'ENGLISH_VERSION_MISSING') return refusal(422, 'ENGLISH_MISSING', 'Le modèle n’a pas de version anglaise.');
      throw err;
    }
  }

  async function deliver(id, { to, lang, facts }) {
    const pdf = await invoicing().invoicePdf(id);
    if (pdf.error) throw Object.assign(new Error(pdf.error), { pdf });
    const mailKey = `${KIND}:${id}`;
    return sendTemplate({
      stableKey: STABLE_KEY,
      to,
      lang,
      vars: mail().factsOf({
        firstName: facts.firstName, number: facts.number, saleLabel: saleLabelOf(facts), amountCents: facts.amountCents,
      }),
      attachments: [{ filename: mail().attachmentName(facts.number), content: Buffer.from(pdf.bytes), contentType: 'application/pdf' }],
      key: mailKey,
      onEnglishMissing: 'refuse',
      record: {
        kind: KIND,
        label: LABEL,
        mailKey,
        saleId: facts.saleId,
        ficheUrl: `/passages/${Number(id)}`,
        clientLabel: facts.clientLabel,
        placeLabel: `Passage du ${frDate(facts.raw.date)}`,
      },
    });
  }

  async function send(id, body) {
    const found = checked(id, body);
    if (found.refused) return found.refused;
    const { facts, to, lang } = found;
    if (!mail().isValidEmail(to)) return refusal(400, 'INVALID_EMAIL', to ? 'Adresse invalide.' : 'Adresse requise.');
    try {
      const done = await deliver(id, { to, lang, facts });
      if (done && done.skipped === 'disabled') return refusal(409, 'TEMPLATE_DISABLED', 'Le modèle de l’e-mail est désactivé.');
      return { status: 200, body: { sent: true, to } };
    } catch (err) {
      if (err && err.pdf) return refusal(err.pdf.status, err.pdf.code, err.pdf.error);
      if (err && err.code === 'ENGLISH_VERSION_MISSING') return refusal(422, 'ENGLISH_MISSING', 'Le modèle n’a pas de version anglaise.');
      return refusal(502, 'MAIL_FAILED', 'L’e-mail n’a pas pu partir.');
    }
  }

  /** « Renvoyer » (rule 28): the same mail to the same address, the PDF read again now. */
  async function resend({ mailKey, to }) {
    const id = Number(String(mailKey || '').replace(`${KIND}:`, ''));
    const found = Number.isInteger(id) && id > 0 ? checked(id) : { refused: refusal(404, 'NO_INVOICE', 'Pas de facture.') };
    if (found.refused) throw refusedByOwner(found.refused.body.error);
    try {
      const done = await deliver(id, { to: to || found.to, lang: found.lang, facts: found.facts });
      if (done && done.skipped === 'disabled') throw refusedByOwner('Le modèle de l’e-mail est désactivé.');
    } catch (err) {
      if (err && err.pdf) throw refusedByOwner(err.pdf.error);
      if (err && err.code === 'ENGLISH_VERSION_MISSING') throw refusedByOwner('Le modèle n’a pas de version anglaise.');
      throw err;
    }
  }

  return {
    preview, send, resend, KIND,
  };
}

module.exports = { createInvoiceMail, KIND };
