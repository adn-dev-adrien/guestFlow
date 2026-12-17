/**
 * Emails — what the payments call of the emails domain (above them): the e-mails a payment sends and the templates it reads.
 *
 *   installmentNoticeKeys() / templateAutoSends(template)
 *       `emails/utils/defaultEmailTemplatesRegistry.js`, `emails/utils/autoSendPolicy.js`
 *   namesUsedOutside(text, flag)
 *       `emails/utils/templateTokens.js`
 *   findTemplateByStableKey(stableKey)
 *       `emails/models/emailTemplatesModel.js`
 *   sendReservationTemplateEmail(args)
 *       `reservations/utils/reservationEmailSender.js`, with the e-mail templates and log models supplied by the composition root
 *   sendPaidConfirmation(reservationId) / sendBalanceReceived(reservationId)
 *       the gated senders of a paid link's confirmation and balance receipt, built once by the composition root
 *   notifyOperator(notice), notifyBookingConflict(reservationId), notifyPaidAfterCancel(link, options), notifyDeactivationStuck(link, options), notifyPaymentInFlight(link)
 *       `emails/utils/notificationService.js`
 *   guestEmailMessage(args) / emailDisplayNameOf(template)
 *       `emails/utils/guestEmailHtml.js`, emails/utils/emailTimeline.js
 *   outsideStayVisitKind() / recordOutsideStayMail(entry, deps)
 *       `emails/utils/outsideStayMailLog.js`
 *   findEmailLogByTemplateIdAndReservationId(db, ph0, ...params) / listEmailManualQueueByTemplateId(db, id)
 *       `emails/models/paymentEmailReadsModel.js`: the reads of the e-mail tables the installment notice pass makes (specs/tech/owner-read-views.md, rule 6)
 * `db/bootstrap.js` (a composition root) wires it, lazily: nothing of the domain above is loaded until a function is called, and an
 * unwired port throws `PAYMENTS_EMAILS_PORT_UNWIRED`. Each function is a thin delegation with the arguments and the return value of the function it names;
 * a model a function needs is supplied by the composition root, never by the caller.
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('PAYMENTS_EMAILS_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  installmentNoticeKeys: (...args) => wired().installmentNoticeKeys(...args),
  templateAutoSends: (...args) => wired().templateAutoSends(...args),
  namesUsedOutside: (...args) => wired().namesUsedOutside(...args),
  findTemplateByStableKey: (...args) => wired().findTemplateByStableKey(...args),
  sendReservationTemplateEmail: (...args) => wired().sendReservationTemplateEmail(...args),
  sendPaidConfirmation: (...args) => wired().sendPaidConfirmation(...args),
  sendBalanceReceived: (...args) => wired().sendBalanceReceived(...args),
  notifyOperator: (...args) => wired().notifyOperator(...args),
  notifyBookingConflict: (...args) => wired().notifyBookingConflict(...args),
  notifyPaidAfterCancel: (...args) => wired().notifyPaidAfterCancel(...args),
  notifyDeactivationStuck: (...args) => wired().notifyDeactivationStuck(...args),
  notifyPaymentInFlight: (...args) => wired().notifyPaymentInFlight(...args),
  guestEmailMessage: (...args) => wired().guestEmailMessage(...args),
  emailDisplayNameOf: (...args) => wired().emailDisplayNameOf(...args),
  outsideStayVisitKind: (...args) => wired().outsideStayVisitKind(...args),
  recordOutsideStayMail: (...args) => wired().recordOutsideStayMail(...args),
  findEmailLogByTemplateIdAndReservationId: (...args) => wired().findEmailLogByTemplateIdAndReservationId(...args),
  listEmailManualQueueByTemplateId: (...args) => wired().listEmailManualQueueByTemplateId(...args),
};
