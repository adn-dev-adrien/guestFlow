/**
 * Emails — what the reservations ask of the e-mail domain (above them): the render context of a stay, the guest sequence runner and
 * its HTML message, the send policy, the template e-mail send, the operator push, the stay texts and the mentions. `db/bootstrap.js`
 * (a composition root) wires it; a send keeps its place and its synchronous or asynchronous nature, only the module that answers changed.
 *
 *   buildContext(args)                                    `emails/utils/emailContextBuilder.js`
 *   attachEnglishNames(db, { options, resources })        `emails/utils/translationResolver.js`
 *   cancellationKeptForEmail(db, reservation)             `emails/utils/cancellationKeptForEmail.js`
 *   stableKeyAutoSends(templatesModel, stableKey) / autoSendExceptions()   `emails/utils/autoSendPolicy.js`
 *   sendSequenceMail(deps, plan)                          `emails/utils/guestEmailSequenceRunner.js`, with the sends ledger and the preferences supplied
 *                                                         by the composition root unless `deps` carries its own
 *   sendReservationTemplateEmail(args)                    `reservations/utils/reservationEmailSender.js`, with the e-mail templates and log models supplied
 *                                                         by the composition root unless `args` carries its own
 *   guestEmailMessage(args)                               `emails/utils/guestEmailHtml.js`
 *   houseVars(settings) / mapLinkOf(address, fallback)    `emails/utils/outsideMailTemplates.js`, `emails/utils/stayContentContext.js`
 *   sendToOperators(preference, payload)                  `emails/utils/pushService.js` (`sendToPref`)
 *   stayTexts(db, propertyId)                             `emails/models/stayTextsModel.js` (`forContext`)
 *   listMentions(db) / mentionsConfirmationOrder(db)      `emails/models/emailMentionsModel.js`
 * The reads of the e-mail tables the stays make (specs/tech/owner-read-views.md, rule 6), all in `emails/models/stayEmailReadsModel.js`:
 *   findEmailTemplatesByStableKey, findEmailLogByReservationIdAndOccurrenceKey, listPaymentDeadlineCandidates (the whole statement: it reads the stays, the clients, the properties, the payment links and the log)
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('RESERVATIONS_EMAILS_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  buildContext: (args) => wired().buildContext(args),
  attachEnglishNames: (db, lists) => wired().attachEnglishNames(db, lists),
  cancellationKeptForEmail: (db, reservation) => wired().cancellationKeptForEmail(db, reservation),
  stableKeyAutoSends: (templatesModel, stableKey) => wired().stableKeyAutoSends(templatesModel, stableKey),
  autoSendExceptions: () => wired().autoSendExceptions(),
  sendSequenceMail: (deps, plan, opts) => wired().sendSequenceMail(deps, plan, opts),
  guestEmailMessage: (args) => wired().guestEmailMessage(args),
  houseVars: (settings) => wired().houseVars(settings),
  mapLinkOf: (...args) => wired().mapLinkOf(...args),
  sendToOperators: (preference, payload) => wired().sendToOperators(preference, payload),
  sendReservationTemplateEmail: (args) => wired().sendReservationTemplateEmail(args),
  stayTexts: (db, propertyId) => wired().stayTexts(db, propertyId),
  listMentions: (db) => wired().listMentions(db),
  mentionsConfirmationOrder: (db) => wired().mentionsConfirmationOrder(db),
  findEmailTemplatesByStableKey: (...args) => wired().findEmailTemplatesByStableKey(...args),
  findEmailLogByReservationIdAndOccurrenceKey: (...args) => wired().findEmailLogByReservationIdAndOccurrenceKey(...args),
  listPaymentDeadlineCandidates: (...args) => wired().listPaymentDeadlineCandidates(...args),
};
