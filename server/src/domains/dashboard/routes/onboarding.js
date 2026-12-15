// specs/plugins/plugins-phase-p-productisation.md §3.D — the start assistant. Admin-only through the role guard.
const router = require('express').Router();
const { buildController } = require('../controllers/onboardingController');

const controller = buildController({
  database: require('../../../database'),
  settingsModel: require('../../settings/models/settingsModel'),
  propertiesModel: require('../../catalogue/models/propertiesModel'),
  usersModel: require('../../settings/models/usersModel'),
  plugins: require('../../../plugins/hostSupport/pluginsController'),
  ensureVapid: (settings) => require('../../settings/utils/vapid').ensureVapid(settings),
  pluginStep: () => !require('../../settings/utils/pluginGovernance').isOperatorManaged(),
});

router.get('/', controller.get);
router.get('/default-capacity', controller.defaultCapacity);
router.put('/company', controller.saveCompany);
router.put('/property', controller.saveProperty);
router.put('/plugins', controller.savePlugins);
router.put('/emails', controller.saveEmails);
router.post('/done', controller.done);

module.exports = router;
