const router = require('express').Router();
const ctrl = require('../controllers/financeController');
const stayProfile = require('../../reservations/controllers/stayProfileController');
const platformMonthly = require('../controllers/platformMonthlyController');
const touristTaxReport = require('../../pricing/controllers/touristTaxReportController');

router.get('/dashboard', ctrl.getDashboard);
router.get('/dashboard/detail/:tile', ctrl.getDashboardDetail);
router.get('/incoming', ctrl.getIncoming);
router.get('/stay-profile', stayProfile.getStayProfile);
router.get('/platforms-monthly', platformMonthly.getPlatformsMonthly);
// specs/accounting/finance-data-checks.md — the « À vérifier » panel of the exercise.
router.get('/data-checks', require('../controllers/financeDataChecksController').getDataChecks);
router.patch('/data-checks/tourist-tax-missing/:reservationId', require('../controllers/financeDataChecksController').setTouristTaxMissingAccepted);
router.get('/pace', ctrl.getPace);
router.get('/pace/:month', ctrl.getPaceMonth);
router.get('/goal-context', ctrl.goalContext);
router.get('/vat-franchise', ctrl.getVatFranchise);
router.get('/tourist-tax', ctrl.touristTax);
// specs/tourist-tax/tourist-tax-declaration-due-alert.md — the home's « Taxe de séjour à déclarer » card.
router.get('/tourist-tax/declarations-due', touristTaxReport.getDeclarationsDue);
router.get('/tourist-tax/report', touristTaxReport.getReport);
router.get('/tourist-tax/report.csv', touristTaxReport.getReportCsv);
router.post('/tourist-tax/property/:propertyId/declared', touristTaxReport.declareProperty);
router.patch('/tourist-tax/:reservationId/declared', ctrl.setTouristTaxDeclared);

module.exports = router;
