/**
 * Emails — what the reservations ask of the e-mail domain (above them): the render context of a stay, the guest sequence runner and
 * its HTML message, the send policy, the template, log, ledger and preference models, the operator push, and the stay texts. `db/bootstrap.js`
 * (a composition root) wires it; a send keeps its place and its synchronous or asynchronous nature, only the module that answers changed.
 *
 *   buildContext(args)                                    `emails/utils/emailContextBuilder.js`
 *   attachEnglishNames(db, { options, resources })        `emails/utils/translationResolver.js`
 *   cancellationKeptForEmail(db, reservation)             `emails/utils/cancellationKeptForEmail.js`
 *   stableKeyAutoSends(templatesModel, stableKey) / autoSendExceptions()   `emails/utils/autoSendPolicy.js`
 *   sendSequenceMail(deps, plan)                          `emails/utils/guestEmailSequenceRunner.js`
 *   guestEmailMessage(args)                               `emails/utils/guestEmailHtml.js`
 *   houseVars(settings) / mapLinkOf(address, fallback)    `emails/utils/outsideMailTemplates.js`, `emails/utils/stayContentContext.js`
 *   sendToOperators(preference, payload)                  `emails/utils/pushService.js` (`sendToPref`)
 *   templatesModel() / logModel() / ledgerModel() / preferencesModel()   the default e-mail models (`emailTemplatesModel`, `emailLogModel`,
 *                                                         `guestEmailSendsModel`, `emailPreferencesModel`)
 *   stayTexts(db, propertyId) / mentionsModel(db)         `emails/models/stayTextsModel.js` (`forContext`), `emails/models/emailMentionsModel.js`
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
  sendSequenceMail: (deps, plan) => wired().sendSequenceMail(deps, plan),
  guestEmailMessage: (args) => wired().guestEmailMessage(args),
  houseVars: (settings) => wired().houseVars(settings),
  mapLinkOf: (...args) => wired().mapLinkOf(...args),
  sendToOperators: (preference, payload) => wired().sendToOperators(preference, payload),
  templatesModel: () => wired().templatesModel(),
  logModel: () => wired().logModel(),
  ledgerModel: () => wired().ledgerModel(),
  preferencesModel: () => wired().preferencesModel(),
  stayTexts: (db, propertyId) => wired().stayTexts(db, propertyId),
  mentionsModel: (db) => wired().mentionsModel(db),
};
