// specs/plugins/plugins-phase-1-sdk.md rule 58 (loop t26) — the generative harness covers every money dialog, read from the code: every file that
// previews money through the shared hook (or one built on it), draws tender lines or commits a report of them, or renders a sale block.
// A file added to that set fails here until a family of `moneyDialogs.invariants.*.test.jsx` drives it.
import fs from 'fs';
import path from 'path';

const SRC = path.resolve(__dirname, '..');
// By behaviour too (loop t26 verifier): any file that asks the server for a quote or a preview (`api.quote…(` / `api.preview…(`) previews
// money unless it is listed below as previewing something else.
const ASKS = /\bapi\.(quote|preview)[A-Za-z]*\(/;
const NOT_MONEY = {
  'plugins/hourly-resources/useResourceBookingPreview.js': 'the session fiche is a page, not a dialog: its price contract is held by OutsideBookingPage.* (see PRICE_ONLY)',
  'components/EmailManualSendDialog.jsx': 'previews an e-mail text',
  'components/OnboardingEmailsStep.jsx': 'previews an e-mail text',
  'pages/settings/EmailTextsSettingsPage.jsx': 'previews an e-mail text',
  'pages/settings/TermsSettingsPage.jsx': 'previews the terms text',
  'pages/PropertyPricingSeasonsPage.jsx': 'previews a price configuration (seasons, degressivity); nothing is collected or sold',
  'plugins/tariff-recipes/TariffRecipeCard.jsx': 'previews a tariff recipe before it is applied; nothing is collected or sold',
  'plugins/domain-privatization/useCompositionPreview.js': 'previews the placement of a privatization devis being composed (specs/reservations/domain-privatization.md rule 24); no amount is drawn or collected',
  'plugins/linen/LaundryExtraTripDialog.jsx': 'previews laundry trip dates; no amount',
  'plugins/linen/LaundryScheduleSection.jsx': 'previews laundry dates; no amount',
};
// Files that preview a price through the shared hook but neither sell nor collect: their commit stores a configuration, never money.
const PRICE_ONLY = {
  // specs/resources/outside-booking-fiche-page.md rule 12: the session's editor is a page, not a dialog — the harness drives `[role="dialog"]` regions. Its contract (a save only on the
  // fresh answer for the draft on screen, « Prix indisponible » + « Réessayer », a refusal said) is held by OutsideBookingPage.actions / .navigation; the payments it takes go through the shared
  // PaymentMarkForm, which the « fiche » family drives.
  'plugins/hourly-resources/useResourceBookingPreview.js': 'the session fiche is a page: covered by OutsideBookingPage.* (see above)',
  'plugins/hourly-resources/useResourceBookingForm.js': 'the session fiche is a page: covered by OutsideBookingPage.* (see above)',
  'plugins/hourly-resources/ResourceBookingMoney.jsx': 'the session fiche is a page: covered by OutsideBookingPage.* (see above)',
  'plugins/gift-vouchers/CampaignEditor.jsx': 'previews the price of a campaign being configured; « Enregistrer » stores the campaign, nothing is sold or collected',
};
const MEMBER = /\b(useLatestPreview|useVisitQuote|useDepartureQuote|useResourceBookingPreview|useSasRecapPreview|useMoneyCommit)\(|<(TenderLines|BookingPaymentFields|BookingInvoiceBlock|StandaloneSaleDialog|StaySalesSection|SuggestedArticlesStep|SalePaymentLink)\b|\b(tendersForDue|paymentForDue)\(/;

function filesOf(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : filesOf(full);
    return /\.jsx?$/.test(entry.name) ? [full] : [];
  });
}

// Each member and the families whose generated runs drive it (a shared piece: every family that draws it).
const TENDERS = ['counter', 'visit', 'departure', 'sas', 'note', 'fiche'];
const PREVIEWS = ['counter', 'visit', 'departure', 'sas', 'note', 'penalty', 'refund', 'reconciliation'];
const MEMBERS = {
  'components/StandaloneSaleDialog.jsx': ['counter'],
  'components/AddProductDialog.jsx': ['product'],
  'pages/FinancePage.jsx': ['counter'],
  'components/TenderLines.jsx': TENDERS,
  'components/reservation/FinanceSection.jsx': ['fiche'],
  'components/reservation/PaymentMarkForm.jsx': ['fiche'],
  'components/reservation/MidStayNoteDialog.jsx': ['note'],
  'components/reservation/PlatformPenaltyDialog.jsx': ['penalty'],
  'components/reservation/RefundDialog.jsx': ['refund'],
  'hooks/useLatestPreview.js': PREVIEWS,
  'hooks/useMoneyCommit.jsx': [...new Set([...PREVIEWS, ...TENDERS])],
  'plugins/hourly-resources/BookingPaymentFields.jsx': ['visit'],
  'plugins/hourly-resources/ResourceArrivalDialog.jsx': ['visit'],
  'plugins/hourly-resources/useVisitQuote.js': ['visit'],
  'plugins/hourly-resources/ResourceDepartureDialog.jsx': ['departure'],
  'plugins/hourly-resources/useDepartureQuote.js': ['departure'],
  'plugins/online-payment/LinkTransactionDialog.jsx': ['reconciliation'],
  'plugins/online-payment/SplitSharesDialog.jsx': ['reconciliation'],
  'plugins/sas/ReservationSasDialog.jsx': ['sas'],
  'plugins/sas/renderSasDepartureRecap.jsx': ['sas'],
  'plugins/sas/renderSasStepContent.jsx': ['sas'],
  'plugins/sas/useSasRecapPreview.js': ['sas'],
  'plugins/gift-vouchers/NewVoucherPage.jsx': ['voucher'],
};
// The component each family renders (the host page of the counter is FinancePage: the family drives the dialog it opens).
const RENDERS = {
  counter: ['StandaloneSaleDialog'],
  visit: ['ResourceArrivalDialog'],
  departure: ['ResourceDepartureDialog'],
  sas: ['renderDialog'],
  note: ['MidStayNoteDialog'],
  penalty: ['PlatformPenaltyDialog'],
  refund: ['RefundDialog'],
  reconciliation: ['SplitSharesDialog', 'LinkTransactionDialog'],
  fiche: ['FinanceSection'],
  product: ['AddProductDialog'],
  voucher: ['NewVoucherPage'],
};

test('the money dialogs read from the code are exactly the members the harness drives', () => {
  const found = filesOf(SRC)
    .map((f) => path.relative(SRC, f).split(path.sep).join('/'))
    .filter((f) => !/\.test\.jsx?$/.test(f))
    .filter((f) => {
      const text = fs.readFileSync(path.join(SRC, f), 'utf8');
      return (MEMBER.test(text) && !PRICE_ONLY[f]) || (ASKS.test(text) && !NOT_MONEY[f]);
    })
    .filter((f) => fs.existsSync(path.join(SRC, f)))
    .sort();
  const known = Object.keys(MEMBERS).filter((f) => fs.existsSync(path.join(SRC, f))).sort();
  expect(found).toEqual(known);
});

test.each(Object.keys(RENDERS))('the family « %s » has its generated suite, which renders its dialog', (family) => {
  const file = path.join(__dirname, `moneyDialogs.invariants.${family}.test.jsx`);
  expect(fs.existsSync(file)).toBe(true);
  const text = fs.readFileSync(file, 'utf8');
  RENDERS[family].forEach((name) => expect(text).toMatch(new RegExp(`\\b${name}\\b`)));
  expect(text).toMatch(/runFamily\(/);
});

test('every member is driven by at least one family that exists', () => {
  Object.entries(MEMBERS).forEach(([, families]) => families.forEach((family) => expect(Object.keys(RENDERS)).toContain(family)));
});
