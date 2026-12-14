const router = require('express').Router();

const settingsController = require('../controllers/settingsController');
const logoUpload = require('../../../middleware/multerLogoUpload');

router.get('/', settingsController.getSettings);

// specs/settings/settings-rationalization.md rule 25 — the one-line state of each page, for the summary.
const summary = require('../controllers/settingsSummaryController').createSettingsSummaryController({
  db: require('../../../database'),
  settings: () => require('../models/settingsModel').read(),
  platformAvailable: () => require('../../emails/utils/platformMail').available(),
  plugins: () => require('../controllers/pluginsController').views(),
  appVersion: () => require('../utils/appVersion').getAppVersion(),
  twoFactorEnabled: (userId) => require('../models/twoFactorModel').default.isEnabled(userId),
  today: () => require('../../../shared/localDate').localIsoDate(),
  pluginsManageable: () => !require('../../../plugins/hostSupport/pluginGovernance').isOperatorManaged(),
});
router.get('/summary', summary.get);

// specs/accounting/vat-optional-mode.md §4.3 — the VAT regime and its switch.
const vatRegime = require('../../finance/controllers/vatRegimeController');
router.get('/vat-regime', vatRegime.getState);
router.post('/vat-regime/preview', vatRegime.preview);
router.post('/vat-regime/switch', vatRegime.makeSwitch);
router.delete('/vat-regime/periods/:id', vatRegime.remove);
// Async since the sending server can be looked up (specs/settings/settings-rationalization.md rule 28).
const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

router.put('/', handle(settingsController.updateSettings));

// specs/settings/settings.md rule 8 — the format and size refusals are ours; any other failure answers a fixed message,
// never a library's or the disk's text.
function logoUploadRefusal(err) {
  if (err.code === 'LOGO_FORMAT') return logoUpload.LOGO_FORMAT_REFUSAL;
  if (err.code === 'LIMIT_FILE_SIZE') return 'Logo trop volumineux (2 Mo maximum).';
  console.error('[settings.logo] upload', err && err.code);
  return 'Fichier non enregistré.';
}

const logoRoute = (upload) => (req, res, next) => {
  logoUpload.single('logo')(req, res, (err) => {
    if (err) return res.status(400).json({ error: logoUploadRefusal(err) });
    return Promise.resolve(upload(req, res)).catch(next);
  });
};

router.post('/logo', logoRoute(settingsController.uploadLogo));
router.delete('/logo', settingsController.deleteLogo);

// specs/emails/guest-email-branding.md rule 4bis — the logo of the guest emails' night variant.
router.post('/logo-dark', logoRoute(settingsController.uploadLogoDark));
router.delete('/logo-dark', settingsController.deleteLogoDark);

router.post('/smtp-test', settingsController.sendSmtpTest);
router.post('/smtp-detect', handle(settingsController.detectSmtp));

module.exports = router;
