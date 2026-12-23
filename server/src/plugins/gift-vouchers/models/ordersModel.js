/**
 * `gift_voucher_orders` — what was asked for and by whom (specs/gift-vouchers/gift-vouchers.md §5). The public token (rule 21) is 24
 * random bytes kept twice: its SHA-256 to find the order, and encrypted through the core helper because the voucher
 * link must be sent again. Never logged.
 */

const crypto = require('crypto');
const sdk = require('../../sdk');

const { encrypt, safeDecrypt } = sdk.coreModule('encryption');

const TOKEN_BYTES = 24;
const PENDING_KEPT_DAYS = 7;
const REQUESTED_KEPT_DAYS = 30;

const hashToken = (token) => crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
const iso = (date) => (date instanceof Date ? date.toISOString() : date);

function createOrdersModel(db, { now = () => new Date() } = {}) {
  /** → `{ id, token }`. */
  function create({
    amountCents, recipientFirstName = '', recipientLastName = '', senderName = '', message = '', email = '', language = 'fr', visitorHash = null, source, paymentMethod = null, createdBy = 'public', campaignId = null, contents = { kind: 'lodging' }, vatLines = null, promoCode = null, discountCents = 0, billing = null,
  }) {
    const token = crypto.randomBytes(TOKEN_BYTES).toString('base64url');
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO gift_voucher_orders (publicTokenHash, publicTokenEncrypted, amountCents, recipientName, recipientFirstName, recipientLastName, senderName, message, email,
        language, visitorHash, source, paymentMethod, state, createdAt, createdBy, campaignId, contents, vatLines, promoCode, discountCents, billing)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, COALESCE(?, (SELECT id FROM gift_voucher_campaigns WHERE kind = 'lodging' AND oneShot = 0 ORDER BY id LIMIT 1)), ?, ?, ?, ?, ?)
    `).run(hashToken(token), encrypt(token), amountCents, recipientFirstName, recipientFirstName, recipientLastName, senderName, message, email, language,
      visitorHash, source, paymentMethod, iso(now()), String(createdBy), campaignId, JSON.stringify(contents),
      vatLines ? JSON.stringify(vatLines) : null, promoCode, discountCents, billing ? JSON.stringify(billing) : null);
    return { id: Number(lastInsertRowid), token };
  }

  const find = (id) => db.prepare('SELECT * FROM gift_voucher_orders WHERE id = ?').get(Number(id)) || null;

  /** Rule 21 — the order behind `id` when `token` is its token, else null (a wrong token and an unknown id are the same answer). */
  function findByToken(id, token) {
    const order = find(id);
    if (!order || !order.publicTokenHash || typeof token !== 'string' || !token) return null;
    const given = Buffer.from(hashToken(token), 'hex');
    const stored = Buffer.from(order.publicTokenHash, 'hex');
    return given.length === stored.length && crypto.timingSafeEqual(given, stored) ? order : null;
  }

  const setLink = (id, linkId) => db.prepare('UPDATE gift_voucher_orders SET linkId = ? WHERE id = ?').run(Number(linkId), Number(id));

  /** Rule 15 — the orders a visitor started in the last `windowMs`. */
  const countSince = (visitorHash, windowMs) => db.prepare('SELECT COUNT(*) AS n FROM gift_voucher_orders WHERE visitorHash = ? AND createdAt >= ?')
    .get(String(visitorHash), new Date(now().getTime() - windowMs).toISOString()).n;

  /** Rule 19 — the order priced again at the moment of its payment link: the amount, the frozen contents and the VAT lines it will issue with. */
  const reprice = (id, {
    amountCents, contents, vatLines, discountCents,
  }) => db.prepare('UPDATE gift_voucher_orders SET amountCents = ?, contents = ?, vatLines = ?, discountCents = COALESCE(?, discountCents) WHERE id = ? AND state = \'pending\'')
    .run(amountCents, JSON.stringify(contents), vatLines ? JSON.stringify(vatLines) : null, discountCents === undefined ? null : discountCents, Number(id));

  const markIssued = (id) => db.prepare("UPDATE gift_voucher_orders SET state = 'issued' WHERE id = ?").run(Number(id));

  /** The order's token, for a link the buyer asks again; null when the key changed and it no longer decrypts. */
  function tokenOf(id) {
    const row = db.prepare('SELECT publicTokenEncrypted FROM gift_voucher_orders WHERE id = ?').get(Number(id));
    const read = row && row.publicTokenEncrypted ? safeDecrypt(row.publicTokenEncrypted) : null;
    return read && read.ok && read.value ? read.value : null;
  }

  const DAY_MS = 24 * 60 * 60 * 1000;

  /** Payment-failure-fallback rule 7 — the buyer's request on a pending order, once. → true the first time, false when already requested or no longer pending. */
  const markRequested = (id) => db.prepare("UPDATE gift_voucher_orders SET paymentRequestedAt = ? WHERE id = ? AND state = 'pending' AND paymentRequestedAt IS NULL")
    .run(iso(now()), Number(id)).changes > 0;

  /** Rule 10 — the requests the owner has not yet turned into a voucher, oldest first. */
  const listRequested = () => db.prepare("SELECT * FROM gift_voucher_orders WHERE state = 'pending' AND paymentRequestedAt IS NOT NULL ORDER BY paymentRequestedAt, id").all();

  const markLinkSent = (id) => db.prepare("UPDATE gift_voucher_orders SET linkSentAt = ? WHERE id = ? AND state = 'pending'").run(iso(now()), Number(id));

  /** Promo codes rule 9 — an order abandoned for good gives its held use back. */
  const releasePromo = (ids) => ids.forEach(({ id }) => sdk.coreModule('promoCodes').release(`voucher:${id}`, 'abandoned'));

  /** Rule 10 — the owner sets a request aside: the pending order goes, its promo use is given back. → true when something was deleted. */
  function dismiss(id) {
    const held = db.prepare("SELECT id FROM gift_voucher_orders WHERE id = ? AND state = 'pending' AND paymentRequestedAt IS NOT NULL AND promoCode IS NOT NULL").all(Number(id));
    const gone = db.prepare("DELETE FROM gift_voucher_orders WHERE id = ? AND state = 'pending' AND paymentRequestedAt IS NOT NULL").run(Number(id)).changes > 0;
    if (gone) releasePromo(held);
    return gone;
  }

  /** Rules 9 and 18 — an order never paid goes after 7 days; one the buyer asked the owner to follow up, 30 days after that request. → the number deleted. */
  function purgeStalePending() {
    const cutoff = new Date(now().getTime() - PENDING_KEPT_DAYS * DAY_MS).toISOString();
    const requestedCutoff = new Date(now().getTime() - REQUESTED_KEPT_DAYS * DAY_MS).toISOString();
    const stale = "state = 'pending' AND ((paymentRequestedAt IS NULL AND createdAt < ?) OR paymentRequestedAt < ?)";
    const abandoned = db.prepare(`SELECT id FROM gift_voucher_orders WHERE ${stale} AND promoCode IS NOT NULL`).all(cutoff, requestedCutoff);
    const purged = db.prepare(`DELETE FROM gift_voucher_orders WHERE ${stale}`).run(cutoff, requestedCutoff).changes;
    releasePromo(abandoned);
    // A one-shot campaign is bound to its voucher (rule 46): the one of an order that never came to be goes with it.
    db.prepare(`DELETE FROM gift_voucher_campaigns WHERE oneShot = 1 AND id NOT IN (SELECT campaignId FROM gift_voucher_orders WHERE campaignId IS NOT NULL)
      AND id NOT IN (SELECT campaignId FROM gift_vouchers WHERE campaignId IS NOT NULL)`).run();
    return purged;
  }

  return {
    create, find, findByToken, setLink, countSince, reprice, markIssued, tokenOf, purgeStalePending, markRequested, listRequested, markLinkSent, dismiss,
  };
}

module.exports = createOrdersModel;
