/**
 * Devis public requests — what the website visitor does to a devis (changes, messages), the operator's
 * « seen » mark, the purge, and the retirement of the payment links a change makes stale.
 * Built by `devisModel.js` on the shared model context.
 */

const reservationWrites = require('../../reservations/models/devisWritesModel');
const paymentWrites = require('../../payments/models/devisWritesModel');
const { sqliteNow, devisChannelOf } = require('../utils/devisRowHelpers');

// The quote e-mail sent on its own after a website request is no operator action (specs/emails/site-quote-email.md rule 4): it
// neither makes the devis « sent » nor stops the visitor from changing it.
const SITE_QUOTE_EXCLUDED = "AND l.templateId NOT IN (SELECT id FROM read_email_templates WHERE stableKey = 'site_quote')";

function buildDevisPublicRequest(ctx) {
  const { database, hasReservationColumn } = ctx;
  function retireStaleLinks(devisId) {
    const exists = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'payment_links'").get();
    if (!exists) return [];
    const { staleLinks } = require('../../finance/utils/ledgerLinks');
    const row = database.prepare("SELECT depositAmount, balanceAmount FROM read_reservations WHERE id = ? AND kind = 'devis'").get(devisId);
    const open = database.prepare("SELECT * FROM read_payment_links WHERE reservationId = ? AND status = 'open' ORDER BY id").all(devisId);
    const hasSplit = row && row.depositAmount != null && row.balanceAmount != null;
    let stale = hasSplit ? staleLinks(open, row) : [];
    // « Payer l'acompte » charges installment 1 of the offer as it stands: a devis re-priced (or no longer offering installments) retires it
    // (specs/payments/quote-full-or-installments.md rule 17).
    const depositLinks = open.filter((l) => l.type === 'installment-deposit');
    if (depositLinks.length > 0) {
      const current = require('../../pricing/utils/quoteInstallmentDeposit').installmentDepositOf(database, devisId);
      stale = stale.concat(depositLinks.filter((l) => !current || Number(l.amountCents) !== current.amountCents));
    }
    // Prepaid money held (a gift voucher) lowers what the site's « Payer » charges below the devis's own acompte: the public
    // links are then judged by that amount, so a link already reduced is kept (site-quote-email rule 14d).
    const pay = require('../../payments/utils/publicDevisPaymentLink');
    if (open.some(pay.isPublicLink) && require('../../finance/utils/prepaidSources').heldCentsFor(devisId) > 0) {
      const full = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'devis'").get(devisId);
      stale = stale.filter((l) => !pay.isPublicLink(l)).concat(pay.mismatchedPublicLinks(full, open));
    }
    return retireLinks(devisId, stale);
  }

  /**
   * Retires the given open links the way a re-pricing does: cancelled locally at once (reason `amount-changed`,
   * remote-deactivation marker), a history entry, then settled after the commit — a link the guest paid meanwhile is booked by
   * the poll, one the provider cannot answer for is retried by it.
   */
  function retireLinks(devisId, stale) {
    if (!stale || stale.length === 0) return [];
    const at = new Date().toISOString();
    const retire = paymentWrites.prepareUpdatePaymentLinksStatus(database);
    const fmt = (cents) => require('../../reservations/utils/reservationLedger').formatEuros(Number(cents || 0) / 100);
    const retired = database.transaction(() => stale
      .filter((link) => retire.run(link.providerLinkId ? at : null, link.id).changes > 0)
      .map((link) => {
        ctx.addHistoryEntry(devisId, 'update', [{ field: 'paymentLinkRetired', label: 'Lien de paiement', from: fmt(link.amountCents), to: 'retiré : montant du devis modifié' }]);
        return { ...link, status: 'cancelled', remoteCancelPendingAt: link.providerLinkId ? at : null, cancelReason: 'amount-changed' };
      }))();
    if (retired.length === 0) return [];
    setImmediate(() => {
      const paymentLinksModel = require('../../payments/models/paymentLinksModel').buildModel(database);
      const paymentProviders = require('../../payments/utils/paymentProviders');
      const notificationService = require('../../emails/utils/notificationService');
      const { checkConflict } = require('../../payments/utils/paymentEffectDeps');
      require('../../payments/utils/retiredDevisLinks').settleRetiredDevisLinks(retired, {
        database, paymentLinksModel, devisModel: ctx.createModel(database), provider: paymentProviders.active(),
        notifyPaidAfterCancel: (link, options) => notificationService.notifyPaidAfterCancel(link, options),
        notifyConflict: (id) => notificationService.notifyBookingConflict(id),
        checkConflict,
      }).catch((err) => console.error('[devis] link deactivation:', err && err.message ? err.message : err));
    });
    return retired;
  }

  /**
   * A website request sent again for the same stay (specs/site/public-request-abuse-and-grouping.md rules
   * 12-14): the open devis takes the new party, times, options and resources, priced by the engine as
   * a creation would be (today's tariffs, the property's defaults), keeps its number, its token and
   * its acceptances, and appends `note` to its notes. A devis the operator already sent — status
   * `sent`/`accepted`, or a guest e-mail logged against it — is flagged « modifiée après envoi ».
   *
   * `payload` carries what `create` takes from a request (party, times, options, resources,
   * planningCardAsQuantity). The beds the operator arranged, the discount and a custom price stay.
   */
  function updateFromPublicRequest(id, payload, { note = '' } = {}) {
    const numId = Number(id);
    const existing = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'devis'").get(numId);
    if (!existing) return { error: 'Devis non trouvé', status: 404 };
    const status = existing.devisStatus || 'draft';
    const emailed = (() => {
      try {
        return Boolean(database.prepare(`SELECT 1 FROM read_email_log l WHERE l.reservationId = ? AND l.status = 'sent' ${SITE_QUOTE_EXCLUDED} LIMIT 1`).get(numId));
      } catch { return false; }
    })();
    const wasSent = status === 'sent' || status === 'accepted' || emailed;
    const notes = [String(existing.notes || '').trim(), String(note || '').trim()].filter(Boolean).join('\n\n');
    const prepared = ctx.withCreationDefaults({
      ...payload,
      propertyId: Number(existing.propertyId),
      startDate: existing.startDate,
      endDate: existing.endDate,
      clientId: Number(existing.clientId),
    });
    return ctx.update(numId, {
      ...prepared,
      refreshPricingToCurrent: true,
      status,
      platform: devisChannelOf(existing.platform),
      singleBeds: existing.singleBeds,
      doubleBeds: existing.doubleBeds,
      notes,
    }, { source: 'public', flagAfterSend: wasSent });
  }

  /**
   * The guest wrote again about a quote the operator already handled
   * (specs/site/public-request-abuse-and-grouping.md rule 21): nothing of the quote changes but its notes,
   * which gain `note` (nothing when empty); a quote already sent is flagged so the operator reads it.
   */
  function appendPublicMessage(id, note) {
    const numId = Number(id);
    const existing = database.prepare("SELECT * FROM read_reservations WHERE id = ? AND kind = 'devis'").get(numId);
    if (!existing) return { error: 'Devis non trouvé', status: 404 };
    const status = existing.devisStatus || 'draft';
    const emailed = (() => {
      try {
        return Boolean(database.prepare(`SELECT 1 FROM read_email_log l WHERE l.reservationId = ? AND l.status = 'sent' ${SITE_QUOTE_EXCLUDED} LIMIT 1`).get(numId));
      } catch { return false; }
    })();
    const wasSent = status === 'sent' || status === 'accepted' || emailed;
    const text = String(note || '').trim();
    database.transaction(() => {
      const before = ctx.snapshotFromDb(numId);
      if (text) {
        const notes = [String(existing.notes || '').trim(), text].filter(Boolean).join('\n\n');
        reservationWrites.updateReservationsNotes(database, notes, numId);
      }
      if (wasSent && hasReservationColumn('publicUpdatedAfterSendAt')) {
        reservationWrites.markDevisPublicUpdatedAfterSend(database, sqliteNow(), numId);
      }
      ctx.addHistoryEntry(numId, 'public_message', ctx.computeAuditChanges(before, ctx.snapshotFromDb(numId)));
    })();
    return { ok: true, data: ctx.findById(numId) };
  }

  // The operator opened the devis (GET /api/devis/:id): the first time is stamped, so the purge of
  // untouched website requests never deletes one somebody read (rule 10).
  function markOperatorSeen(id) {
    if (!hasReservationColumn('operatorSeenAt')) return;
    reservationWrites.updateReservationsOperatorSeenAt(database, sqliteNow(), Number(id));
  }

  /**
   * Delete a website request nobody acted on (specs/site/public-request-abuse-and-grouping.md rule 10),
   * with every row that names it (its lines, history, CGV acceptance) and its number retired. Refuses —
   * `{ deleted: false }` — the moment anything says the operator handled it: a status other than
   * draft, a conversion, an opening, an edit, a guest e-mail or a payment link. The caller chooses
   * which rows are old enough; this re-checks that they are untouched, in the same transaction.
   */
  function purgePublicRequest(id) {
    const numId = Number(id);
    const tx = database.transaction(() => {
      const row = database.prepare(`
        SELECT r.id, r.devisNumber, r.clientId FROM read_reservations r
         WHERE r.id = ? AND r.kind = 'devis' AND r.requestOrigin = 'public'
           AND COALESCE(r.devisStatus, 'draft') = 'draft'
           AND r.convertedReservationId IS NULL
           AND r.operatorSeenAt IS NULL
           AND NOT EXISTS (SELECT 1 FROM read_reservation_history h WHERE h.reservationId = r.id
                            AND h.eventType NOT IN ('create', 'public_update', 'public_message', 'terms_accepted'))
           AND NOT EXISTS (SELECT 1 FROM read_email_log l WHERE l.reservationId = r.id AND l.templateId NOT IN (SELECT id FROM read_email_templates WHERE stableKey = 'site_quote'))
           AND NOT EXISTS (SELECT 1 FROM read_payment_links p WHERE p.reservationId = r.id
                            AND NOT (COALESCE(p.origin, '') = 'site-quote-mail' AND p.status IN ('expired', 'cancelled')
                                     AND p.remoteCancelPendingAt IS NULL AND p.lastLookAt IS NULL))
      `).get(numId);
      if (!row) return { deleted: false };
      const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('reservations') AND name NOT LIKE 'sqlite_%'").all()
        .map((t) => t.name)
        .filter((name) => database.prepare(`PRAGMA table_info("${name}")`).all().some((c) => c.name === 'reservationId'));
      tables.forEach((name) => database.prepare(`DELETE FROM "${name}" WHERE reservationId = ?`).run(numId));
      reservationWrites.deleteReservationsByIdAndKind(database, numId);
      require('../../finance/utils/prepaidSources').releaseFor(numId, 'deleted');
      // specs/site/promo-codes.md rule 9 — a promo code's held use goes back with the request nobody acted on.
      require('../../pricing/utils/promoCodes').release(`lodging:${numId}`, 'deleted');
      return { deleted: true, clientId: row.clientId, devisNumber: row.devisNumber };
    });
    return tx();
  }

  return { retireStaleLinks, retireLinks, updateFromPublicRequest, appendPublicMessage, markOperatorSeen, purgePublicRequest };
}

module.exports = { buildDevisPublicRequest };
