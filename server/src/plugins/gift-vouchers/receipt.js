/**
 * The e-mail of a voucher (specs/gift-vouchers/gift-vouchers.md rule 23, specs/gift-vouchers/gift-voucher-campaigns.md rules 20, 48-49). One delivery path for the operator's « Renvoyer » and for the
 * receipt sent on its own when a voucher sold on the site is issued: the template, the voucher link, the `mail` movement
 * and the « Mail non parti » flag (`mailError`) are the same; the voucher's PDF travels attached, with its code in the body. A voucher sold on the site is mailed automatically — the
 * receipt of a payment the buyer just made (specs/emails/no-automatic-email-without-approval.md); a failed send is retried by a job.
 */

const crypto = require('crypto');
const rules = require('./voucherRules');
const { voucherMailFacts } = require('./mailTemplate');
const { mailFailedNotice } = require('./voucherNotices');

const RECEIPT_KIND = 'voucher-receipt';
const RECEIPT_LABEL = 'Bon cadeau';
const clientLabelOf = (voucher) => [voucher.senderName, voucher.recipientName].find((name) => String(name || '').trim()) || '';
const RETRY_FOR_MS = 3 * 24 * 60 * 60 * 1000;
const SETTLE_MS = 60 * 1000;
const SYSTEM = 'system';

const refused = (code) => Object.assign(new Error(code), { code });

function createReceipt({
  vouchers, orders, movements, campaigns, documents, decrypt, transaction, sendTemplate, pageUrl, notify = () => {}, now = () => new Date(), invoiceFile = async () => null,
}) {
  const inflight = new Map();

  /** The page that shows the voucher, for the buyer: `?gf_voucher=<order>&gf_token=<token>`. Null when it cannot be built. */
  function linkOf(voucher) {
    const base = pageUrl();
    const token = orders.tokenOf(voucher.orderId);
    if (!base || !token) return null;
    return `${base.replace(/#.*$/, '')}${base.includes('?') ? '&' : '?'}gf_voucher=${voucher.orderId}&gf_token=${token}`;
  }

  /** The public title of the campaign a voucher was sold from, as the mail names it. */
  function titleOf(voucher) {
    const contents = rules.contentsOf(voucher);
    if (contents.kind === 'resource' && contents.title) return contents.title;
    const campaign = voucher.campaignId ? campaigns.find(voucher.campaignId) : null;
    return campaign ? campaign.title : 'Bon cadeau';
  }

  /**
   * Sends the mail of `voucher` with its PDF attached through the stored template `voucher_receipt`, and records it (the core writes the row of the e-mail history). `to` is the address the
   * operator typed, the giver's by default; a resend names it in the history. → `{ sent: true }`, or `{ sent: false }` when the operator switched the template off (nothing leaves, nothing is recorded).
   * Throws a refusal whose `code` is `NO_EMAIL`, `NO_SITE_ORIGIN`, `CODE_UNREADABLE` or `MAIL_FAILED` (the last one after flagging the voucher).
   */
  async function deliver(voucher, {
    actor, idempotencyKey, to = null,
  }) {
    const address = to || voucher.email;
    if (!address) throw refused('NO_EMAIL');
    const plain = decrypt(voucher.codeEncrypted);
    if (!plain.ok) throw refused('CODE_UNREADABLE');
    const pdf = await documents.voucherPdf(voucher);
    // Sale-invoice-billing-address rules 11, 13 — the invoice travels with the voucher while the customer has not had it and the mail goes to the buyer, never to another address; a failure to read it never holds the voucher back.
    const toBuyer = String(address).trim().toLowerCase() === String(voucher.email || '').trim().toLowerCase();
    const invoice = !voucher.invoiceMailedAt && toBuyer ? await invoiceFile(voucher).catch((error) => {
      console.warn(`[gift-vouchers] voucher ${voucher.number} mailed without its invoice: ${error && error.message}`);
      return null;
    }) : null;
    const title = titleOf(voucher);
    const link = linkOf(voucher);
    // Rule 19 — the facts are built for the side the core really uses (a template without English leaves in French, facts included).
    const factsIn = (language) => voucherMailFacts({
      voucher, title, plainCode: plain.value, link, language,
    });
    let done;
    try {
      done = await sendTemplate({
        stableKey: 'voucher_receipt',
        to: address,
        lang: voucher.language === 'en' ? 'en' : 'fr',
        vars: factsIn,
        attachments: [
          { filename: `${voucher.number}.pdf`, content: pdf, contentType: 'application/pdf' },
          ...(invoice ? [{ filename: invoice.fileName, content: Buffer.from(invoice.bytes), contentType: 'application/pdf' }] : []),
        ],
        key: `gift-voucher:${voucher.id}`,
        record: {
          automatic: actor === SYSTEM,
          kind: RECEIPT_KIND,
          label: RECEIPT_LABEL,
          mailKey: `gift-voucher:${voucher.id}`,
          ficheUrl: `/bons-cadeaux?bon=${Number(voucher.id)}`,
          clientLabel: clientLabelOf(voucher),
          placeLabel: `Bon n° ${voucher.number}`,
        },
      });
    } catch (error) {
      const message = String(error && error.message ? error.message : error).slice(0, 200);
      // Rule 14 — a failed click of the operator must not re-open the automatic retry/notice of a voucher that had left: only the failure is noted.
      if (actor === SYSTEM) vouchers.setMail(voucher.id, { error: message });
      else vouchers.setMailError(voucher.id, message);
      throw refused('MAIL_FAILED');
    }
    if (done && done.skipped === 'disabled') return { sent: false };
    transaction(() => {
      vouchers.setMail(voucher.id, { sentAt: now().toISOString() });
      if (invoice) vouchers.setInvoiceMailed(voucher.id, now().toISOString());
      movements.append({
        voucherId: voucher.id, kind: 'mail', actor, idempotencyKey, note: to && to !== voucher.email ? `Renvoyé à ${to}` : null,
      });
    });
    return { sent: true };
  }

  /** The receipt of a voucher sold on the site: at most one at a time per voucher, never twice once it has left. */
  function deliverReceipt(voucherId, { after = null } = {}) {
    if (inflight.has(voucherId)) return inflight.get(voucherId);
    const run = (async () => {
      // Sale-invoice-billing-address rule 12 — `after` is what the mail waits for (the voucher's invoice, at most 30 s): it counts as in flight from now on.
      if (after) await after;
      const voucher = vouchers.find(voucherId);
      if (!voucher || voucher.source !== 'site' || voucher.mailSentAt || voucher.cancelledAt) return;
      try {
        const out = await deliver(voucher, { actor: SYSTEM, idempotencyKey: `mail:receipt:${voucher.id}` });
        // Rule 20 — a template switched off is the operator's choice: the receipt is not retried (« Renvoyer » stays), and nobody is told it failed.
        if (out && out.sent === false) vouchers.setMailGaveUp(voucher.id, now().toISOString());
      } catch (error) {
        if (error.code === 'NO_EMAIL' || error.code === 'NO_SITE_ORIGIN') vouchers.setMail(voucher.id, { error: error.code });
      }
    })().finally(() => inflight.delete(voucherId));
    inflight.set(voucherId, run);
    return run;
  }

  /** Rule 23 — the job: receipts that did not leave (a failed send, a restart in between), for three days after issue. */
  async function retryPending() {
    const at = now().getTime();
    const waiting = vouchers.awaitingMail({
      since: new Date(at - RETRY_FOR_MS).toISOString(), before: new Date(at - SETTLE_MS).toISOString(),
    });
    for (const voucher of waiting) await deliverReceipt(voucher.id); // eslint-disable-line no-await-in-loop
    closeWindows(at);
    return waiting.length;
  }

  /**
   * Rule 13 of specs/emails/outside-stay-email-log.md — a receipt whose three days of retry ended without success is told to the operator once, not at each attempt. A voucher whose last
   * attempt left a failure is the one the operator must send again; a template switched off is the operator's own choice and says nothing.
   */
  function closeWindows(at) {
    for (const voucher of vouchers.mailWindowClosed({ before: new Date(at - RETRY_FOR_MS).toISOString() })) {
      vouchers.setMailGaveUp(voucher.id, new Date(at).toISOString());
      if (voucher.mailError && !['NO_EMAIL', 'NO_SITE_ORIGIN'].includes(voucher.mailError)) {
        notify(mailFailedNotice({ label: RECEIPT_LABEL, name: clientLabelOf(voucher) || 'le client', date: rules.formatFrDate(rules.parisDate(new Date(voucher.issuedAt))) }));
      }
    }
  }

  const idle = () => Promise.all([...inflight.values()]);
  const manualKey = (voucherId) => `mail:${voucherId}:${crypto.randomUUID()}`;

  return {
    linkOf, deliver, deliverReceipt, retryPending, idle, manualKey,
  };
}

module.exports = { createReceipt, SYSTEM };
