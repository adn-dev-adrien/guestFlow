const router = require('express').Router();

const { buildController } = require('../controllers/emailsController');
const db = require('../../../database');
const templatesModel = require('../models/emailTemplatesModel');
const logModel       = require('../models/emailLogModel');
const manualQueueModel = require('../models/emailManualQueueModel');
const settingsModel  = require('../../settings/models/settingsModel');
const paymentLinksModel = require('../../payments/models/paymentLinksModel');
const { createEmailService } = require('../../settings/utils/emailService');
const ledger = require('../models/guestEmailSendsModel');
const preferences = require('../models/emailPreferencesModel');

const controller = buildController({
  database: db,
  templatesModel,
  logModel,
  manualQueueModel,
  settingsModel,
  paymentLinksModel,
  emailServiceFactory: createEmailService,
  ledger,
  preferences,
  installmentRequests: require('../../payments/utils/installmentRequests').createInstallmentRequests(),
  paymentRequests: require('../../payments/utils/paymentRequests').createPaymentRequests(),
  testMailer: require('../../settings/utils/accountMailer').createAccountMailer({ settingsModel }),
});

router.get('/preview', controller.preview);
// specs/emails/guest-email-texts-made-simple.md rules 13–15 — a draft rendered, and a test to oneself.
router.post('/preview', controller.previewDraft);
router.post('/test', controller.sendTest);
router.post('/send',   controller.send);
router.get('/pending', controller.pending);
router.post('/pending/:templateId/:reservationId/acknowledge', controller.acknowledge);
router.post('/pending/:templateId/:reservationId/mark-sent', controller.markSent);
router.get('/history', controller.history);
router.get('/history/:id/html', controller.historyHtml);
router.post('/history/:id/resend', controller.resendOutsideStay);
router.get('/eligible-reservations', controller.eligibleReservations);
router.post('/queue', controller.queue);

module.exports = router;
// The home's « À traiter » counts the pending list through this very handler
// (specs/planning/shell-and-home-day-first.md rule 7).
module.exports.controller = controller;
