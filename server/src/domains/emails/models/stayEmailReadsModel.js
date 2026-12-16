/**
 * What the reservations read of the e-mail tables (specs/tech/owner-read-views.md, rule 6): the log, the templates and the manual queue are
 * above the reservations, so they ask through their `emails` port, wired by `db/bootstrap.js`. Same statement text as before the move,
 * the tables of the stays, the clients, the properties and the payment links read through their views.
 */

function findEmailTemplatesByStableKey(db, CONFIRMATION) {
  return db.prepare('SELECT id FROM email_templates WHERE stableKey = ?').get(CONFIRMATION);
}

function findEmailLogByReservationIdAndOccurrenceKey(db, id, occurrenceKeyOf) {
  return db.prepare('SELECT id FROM email_log WHERE reservationId = ? AND occurrenceKey = ? ORDER BY id DESC LIMIT 1').get(id, occurrenceKeyOf);
}

function listPaymentDeadlineCandidates(database, today) {
  return database.prepare(`
        SELECT r.id, r.reservationNumber, r.platform, r.startDate, r.endDate, r.finalPrice,
               r.depositAmount, r.depositPaid, r.depositDueDate,
               r.balanceAmount, r.balancePaid, r.balanceDueDate, r.platformCommissionAmount, r.platformPenaltyAmount,
               r.paymentAlertSnoozedUntil,
               c.firstName, c.lastName, c.email,
               p.name AS propertyName, p.cancelAfterBalanceDueDays,
               -- Has the guest ever actually been ASKED for this money? (rule 15) The pure layer needs
               -- it to tell « à demander » from « en retard », and to refuse to propose a cancellation
               -- over a solde nobody ever claimed (rule 12bis).
               -- A reminder sent by hand asks too: it is the request of an instance without online
               -- payment (specs/plugins/plugins-phase-3a-online-payment.md rule 25).
               -- The quote e-mail of a website request carries the same link (specs/emails/site-quote-email.md rule 14d): once it
               -- left with an acompte or full link minted for the stay, that request has been made. Conversion creates a new
               -- row and leaves the devis' log and links on the devis, so the stay is the reservation and its devis.
               (EXISTS (SELECT 1 FROM email_log l JOIN email_templates t ON t.id = l.templateId
                        WHERE l.reservationId = r.id AND t.stableKey IN ('deposit_request', 'deposit_reminder')
                          AND l.status = 'sent')
                OR (EXISTS (SELECT 1 FROM email_log l JOIN email_templates t ON t.id = l.templateId
                             WHERE (l.reservationId = r.id OR l.reservationId IN (SELECT d.id FROM read_reservations d WHERE d.convertedReservationId = r.id))
                               AND t.stableKey = 'site_quote' AND l.status = 'sent')
                    AND EXISTS (SELECT 1 FROM read_payment_links pl
                                 WHERE (pl.reservationId = r.id OR pl.reservationId IN (SELECT d.id FROM read_reservations d WHERE d.convertedReservationId = r.id))
                                   AND pl.type IN ('deposit', 'full')))) AS depositRequestSent,
               EXISTS (SELECT 1 FROM email_log l JOIN email_templates t ON t.id = l.templateId
                        WHERE l.reservationId = r.id AND t.stableKey IN ('balance_request', 'balance_reminder')
                          AND l.status = 'sent') AS balanceRequestSent
          FROM read_reservations r
          JOIN read_clients c ON c.id = r.clientId
          JOIN read_properties p ON p.id = r.propertyId
         WHERE r.kind = 'reservation'
           AND (
             -- Money outstanding on an échéance.
             (r.endDate >= date(@today, '-60 days')
              AND ((r.depositAmount > 0 AND r.depositPaid = 0)
                OR (r.balanceAmount > 0 AND r.balancePaid = 0)))
             -- specs/platforms/platform-payout-due-date.md §3.2bis — a platform booking carrying NO figures at
             -- all. The clause above cannot see it (every amount is 0), which is exactly why an
             -- import whose price was never entered went unnoticed for good. No date floor here: an
             -- amount missing from the books does not become acceptable by ageing (rule 29).
             OR (COALESCE(r.finalPrice, 0) = 0
                 AND COALESCE(r.depositAmount, 0) = 0
                 AND COALESCE(r.balanceAmount, 0) = 0
                 AND is_direct_channel(r.platform) = 0)
           )
         ORDER BY r.startDate, r.id
      `).all({ today });
}

module.exports = {
  findEmailTemplatesByStableKey,
  findEmailLogByReservationIdAndOccurrenceKey,
  listPaymentDeadlineCandidates,
};
