// specs/plugins/plugins-phase-1-sdk.md rule 54 (reading of 2026-11-18, loop t23 S23-1) — a recompute that FAILS after an earlier answer leaves no
// figure of that answer on screen and no money control set from it: `useLatestPreview` turns `data` null and `failed` true until a new
// answer, and every screen that previews money through it (enumerated from the code below) shows the reason with « Réessayer », keeps its
// commit disabled, keeps every draft input mounted and the focus in place, and draws the new answer once « Réessayer » brings it. A screen
// added to that list fails here until it has its row.
// Loop t24 UI24-2 — the failure belongs to its draft: an edit puts the new draft in its ordinary pending state, without the older error.
import fs from 'fs';
import path from 'path';
import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import { catalogueApi } from '../../services/catalogueApi';
import { clientsApi } from '../../services/clientsApi';
import { dashboardApi } from '../../services/dashboardApi';
import { paymentsApi } from '../../services/paymentsApi';
import { reservationsApi } from '../../services/reservationsApi';
import { settingsApi } from '../../services/settingsApi';
import useLatestPreview from '../useLatestPreview';
import StandaloneSaleDialog from '../../components/StandaloneSaleDialog';
import DialogProvider from '../../components/DialogProvider';
import PlatformPenaltyDialog from '../../components/reservation/PlatformPenaltyDialog';
import RefundDialog from '../../components/reservation/RefundDialog';
import { echoPreview } from '../../components/reservation/__tests__/refundDialogFake';
import ResourceArrivalDialog from '../../plugins/hourly-resources/ResourceArrivalDialog';
import ResourceDepartureDialog from '../../plugins/hourly-resources/ResourceDepartureDialog';
import { departurePayload, fakeDepartureQuote, goToStep as goToDepartureStep, stepTitle as departureStepTitle } from '../../plugins/hourly-resources/__tests__/departureFixtures';
import SplitSharesDialog from '../../plugins/online-payment/SplitSharesDialog';
import LinkTransactionDialog from '../../plugins/online-payment/LinkTransactionDialog';
import AddProductDialog from '../../components/AddProductDialog';
import MidStayNoteDialog from '../../components/reservation/MidStayNoteDialog';
import { ReservationFormProvider } from '../../components/reservation/ReservationFormContext';
import { makeMockContext } from '../../components/reservation/__tests__/mockReservationForm';
import { visitPayload, fakeQuote, goToStep, stepTitle } from '../../plugins/hourly-resources/__tests__/arrivalVisitFixtures';
import { ficheCreditsPayload, previewPayload } from '../../plugins/online-payment/__tests__/reconciliationFixtures';
import {
  sasPayload, stayDue, renderDialog as renderSas, clickBtn,
} from '../../plugins/sas/__tests__/sasFixtures';
import { recapFor, departurePreviewLikeTheServer } from '../../plugins/sas/__tests__/sasPreviewFake';
import giftVouchersApi from '../../plugins/gift-vouchers/giftVouchersApi';
import CampaignEditor from '../../plugins/gift-vouchers/CampaignEditor';
import NewVoucherPage from '../../plugins/gift-vouchers/NewVoucherPage';
import {
  campaign as giftCampaign, CATALOGUE as GIFT_CATALOGUE, OFFER as GIFT_OFFER, PRICE as GIFT_PRICE, renderWithShell, visual as giftVisual,
} from '../../plugins/gift-vouchers/__tests__/giftVoucherFixtures';

const api = { ...catalogueApi, ...clientsApi, ...dashboardApi, ...paymentsApi, ...reservationsApi, ...settingsApi };

// The arrival dialog reads the plugins' arrival steps (`useSlot`); with no AuthProvider here, no plugin contributes.
vi.mock('../usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getResources: vi.fn(), getProperties: vi.fn(() => Promise.resolve([])) } }));
vi.mock('../../services/clientsApi', () => ({ __esModule: true, clientsApi: { getClientPicker: vi.fn(() => Promise.resolve({ options: [] })) } }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getToday: vi.fn(() => Promise.resolve({ today: '2026-11-15' })) } }));
vi.mock('../../services/paymentsApi', () => ({
  __esModule: true, paymentsApi: {
    quoteStandaloneSale: vi.fn(),
    sellStandaloneSale: vi.fn(),
    previewReconciliationAllocation: vi.fn(),
    getReconciliationFicheCredits: vi.fn(),
    getReconciliationCandidates: vi.fn(),
  },
}));
vi.mock('../../services/reservationsApi', () => ({
  __esModule: true, reservationsApi: {
    getResourceDeparture: vi.fn(),
    quoteResourceDeparture: vi.fn(),
    commitResourceDeparture: vi.fn(),
    getResourceVisit: vi.fn(),
    quoteResourceVisit: vi.fn(),
    commitResourceVisit: vi.fn(),
    searchResourceVisitArticles: vi.fn(),
    issueResourceBookingInvoice: vi.fn(),
    attachResourceBookingInvoice: vi.fn(),
    getOccupiedSlots: vi.fn(() => Promise.resolve({ occupiedSlots: [] })),
    previewResourceBooking: vi.fn(),
    getReservationSas: vi.fn(),
    previewArrivalSas: vi.fn(),
    previewDepartureSas: vi.fn(),
    commitArrivalSas: vi.fn(),
    commitDepartureSas: vi.fn(),
    getReservationWeatherAlerts: vi.fn(() => Promise.resolve({ configured: false, resolved: false, department: null, alerts: [] })),
    listPlatformPenalties: vi.fn(() => Promise.resolve({ items: [], suggestions: [] })),
    previewPlatformPenalty: vi.fn(),
    previewReservationRefund: vi.fn(),
    declarePlatformPenalty: vi.fn(),
    previewMidStayNote: vi.fn(),
    quoteExtraSale: vi.fn(),
    sellExtra: vi.fn(),
  },
}));
vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSuggestedArticlesCatalogue: vi.fn() } }));
vi.mock('../../plugins/gift-vouchers/giftVouchersApi', () => ({
  default: {
    getCampaign: vi.fn(), listVisuals: vi.fn(), catalogue: vi.fn(), previewPrice: vi.fn(), getOffer: vi.fn(), offerPrice: vi.fn(), create: vi.fn(),
    updateCampaign: vi.fn(), createCampaign: vi.fn(), getProperties: vi.fn(() => Promise.resolve([])), visualImageUrl: vi.fn(() => '/img'),
  },
}));
vi.mock('../usePostalCodeCities', () => ({ default: () => [] }));
vi.mock('../usePlugins', () => ({ usePlugin: () => true }));

const offline = () => Object.assign(new Error('Service indisponible'), { status: 503 });
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
// The focus is never left on the page or on the dialog's own root (loop t23 verifier): after a draft edit whose request fails, and after a
// click on « Réessayer » — whose alert stays until the new answer.
const focusLost = () => {
  const active = document.activeElement;
  return !active || active === document.body || active.getAttribute('role') === 'dialog' || active.classList.contains('MuiDialog-container');
};
const press = (control) => { control.focus(); fireEvent.click(control); };
// No money field set from an answer may stay live on an unknown amount (a tender amount, « Montant CB »…). The draft's own inputs — what
// the operator types to be priced (the penalty's amount) — stay editable: they are the request, not a figure of the answer.
const labelOf = (input) => input.getAttribute('aria-label') || input.labels?.[0]?.textContent || '';
const liveMoneyFields = (draftInputs = []) => screen.queryAllByRole('textbox')
  .filter((input) => !input.disabled && /montant/i.test(labelOf(input)) && !draftInputs.includes(labelOf(input)));

const SRC = path.resolve(__dirname, '..', '..');
const HOOKS = ['useLatestPreview', 'useVisitQuote', 'useDepartureQuote', 'useResourceBookingPreview', 'useSasRecapPreview'];
function filesOf(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : filesOf(full);
    return /\.jsx?$/.test(entry.name) ? [full] : [];
  });
}
const CONSUMERS = filesOf(SRC)
  .filter((f) => !HOOKS.includes(path.basename(f).replace(/\.jsx?$/, '')))
  .filter((f) => HOOKS.some((hook) => new RegExp(`\\b${hook}\\(`).test(fs.readFileSync(f, 'utf8'))))
  .map((f) => path.basename(f).replace(/\.jsx?$/, ''))
    // The session fiche is a page, not a dialog: its failure contract (« Prix indisponible », « Réessayer », the save held) is OutsideBookingPage.actions rule 14.
  .filter((name) => name !== 'useResourceBookingForm')
  .sort();

const BEER = [{ articleRef: 'option:7', label: 'Bière locale', unitCents: 650, max: 12, category: 'Boissons' }];
const counterQuote = (lines) => {
  const priced = lines.map((e, i) => ({
    id: null, ref: `draft:${i}`, kind: 'extra', label: 'Bière locale', detail: `${e.quantity} × 6,50 €`, quantity: e.quantity, unitCents: 650,
    totalCents: e.quantity * 650, catalogueCents: e.quantity * 650, offered: false, status: 'due', statusLabel: 'À payer',
  }));
  const total = priced.reduce((sum, l) => sum + l.totalCents, 0);
  return {
    document: { lines: priced, totals: { totalCents: total, paidCents: 0, remainingCents: total, refundOwedCents: 0 }, vatByRate: [{ rate: 20, vatCents: Math.round(total / 6) }] },
    customer: { clientId: null, label: 'Passage', kind: 'passage' },
    refusals: [],
    paymentLink: { available: false, reason: 'PROVIDER_NOT_READY', email: null, open: null },
  };
};
const RESOURCE = { id: 3, name: 'Bain fictif', isComplex: 1, priceType: 'per_hour', openTime: '08:00', closeTime: '22:00', slotDuration: 30, minimumUsageMinutes: 60 };
const BOOKING = { id: 9, date: '2099-02-13', startTime: '18:00', endTime: '20:00', clientName: 'X', notes: '', paid: false };
const bookingPrice = (total) => ({ total, pricing: 'banded', rateGrid: 'external', durationMinutes: 120, freeMinutesApplied: 0, billedMinutes: 120, grossTotal: total, bands: [], freeValue: 0, lines: [], vat: null });
const PROPOSAL = {
  id: 'p:7|balance,8|balance', bank: { transactionId: 'p', amountCents: 70000, dateLabel: '15/10' },
  pairs: [{ transactionId: 'p', reservationId: 7, ledgerKey: 'balance', amountCents: 41800 }, { transactionId: 'p', reservationId: 8, ledgerKey: 'balance', amountCents: 25100 }],
};
const FIGURES = (commission) => ({ valid: true, needsChoice: false, warnings: [], errors: [], before: { payout: 570.02, commission: 229.98, netReceived: 570.02 }, after: { payout: 610.02, commission, netReceived: 570.02 } });
const SAS_STAY = sasPayload({
  reservation: { cautionAmount: 0, complementAmount: 20, options: [{ optionId: 5, title: 'Panier gourmand', inComplement: 1, offered: 0, totalPrice: 20, originalTotalPrice: 20, unitPrice: 20, billedUnits: 1, quantity: 1 }] },
  cleaning: { included: true, price: 80 },
  stayPayment: stayDue(),
});

// Each row: `answer()` reaches a first accepted answer, `fail()` makes the next request fail and triggers it from a draft control it
// focuses first, `stale` matches what the first answer drew, `check()` the row's own placeholders and disabled controls, `drafts()` the
// draft inputs that must still be mounted after the failure (never rendered from the answer), `recover()` the new answer once « Réessayer »
// brings it.
const NOTE_LINES = [
  { label: 'Petit-déjeuner', amount: 24, key: 'opt:9', source: 'midStayExtra' },
  { label: 'Location vélo', amount: 18, key: 'res:3', source: 'midStayExtra' },
];
const ROWS = {
  // Loop t26 UI26-2 — « Nouvelle note » previews its total through the hook too.
  MidStayNoteDialog: {
    async answer(state) {
      api.previewMidStayNote.mockImplementation(async ({ checkedKeys }) => {
        if (state.fail) throw offline();
        return { items: checkedKeys.map((key) => ({ key, amount: 24 })), total: 24 * checkedKeys.length };
      });
      render(
        <ReservationFormProvider value={makeMockContext({ editingReservationId: 7, pricingQuote: { midStayExtrasLines: NOTE_LINES } })}>
          <MidStayNoteDialog open onClose={() => {}} pendingLines={NOTE_LINES} onSettle={vi.fn()} onSellOnly={vi.fn()} />
        </ReservationFormProvider>,
      );
      fireEvent.click(screen.getAllByRole('checkbox')[0]);
      await waitFor(() => expect(screen.getByTestId('note-total')).toHaveTextContent('24,00'));
      fireEvent.click(screen.getByRole('button', { name: 'Plusieurs moyens' }));
      await waitFor(() => expect(document.querySelectorAll('[data-tender-amount]').length).toBeGreaterThan(0));
    },
    async fail(state) { state.fail = true; press(screen.getAllByRole('checkbox')[1]); await screen.findByText('Service indisponible'); },
    stale: /^24,00 €$|Encaisser 24,00/,
    drafts: () => screen.getAllByRole('checkbox'),
    check() {
      expect(screen.getByTestId('note-total')).toHaveTextContent('—');
      expect(screen.getByTestId('tenders-unknown')).toHaveTextContent('À encaisser : —');
      expect(screen.getByRole('button', { name: 'Encaisser —' })).toBeDisabled();
    },
    async recover() {
      await waitFor(() => expect(screen.getByTestId('note-total')).toHaveTextContent('48,00'));
      expect(document.querySelectorAll('[data-tender-amount]').length).toBeGreaterThan(0);
    },
  },
  StandaloneSaleDialog: {
    async answer(state) {
      api.getSuggestedArticlesCatalogue.mockResolvedValue({ articles: BEER });
      api.quoteStandaloneSale.mockImplementation(async (body) => { if (state.fail) throw offline(); return counterQuote(body.lines); });
      render(<StandaloneSaleDialog open onClose={() => {}} onSold={() => {}} />);
      fireEvent.click(await screen.findByRole('button', { name: /Bière locale/ }));
      await waitFor(() => expect(screen.getByTestId('sale-total')).toHaveTextContent('6,50'));
    },
    async fail(state) { state.fail = true; press(screen.getByRole('button', { name: /Bière locale/ })); await screen.findByText('Service indisponible'); },
    stale: /× 6,50 €|encaisser 6,50/,
    drafts: () => [screen.getByRole('textbox', { name: /Quantité/ })],
    check() {
      expect(screen.getByTestId('sale-total')).toHaveTextContent('—');
      expect(screen.getByRole('button', { name: /^Enregistrer la vente/ })).toBeDisabled();
    },
    async recover() { await waitFor(() => expect(screen.getByTestId('sale-total')).toHaveTextContent('13,00')); },
  },
  ResourceArrivalDialog: {
    // The arrival SAS is the stay's wizard (specs/resources/outside-booking-fiche-page.md rules 31, 35): the draft is typed on « Options », the amounts are read on « Récapitulatif ».
    async answer(state) {
      api.getResourceVisit.mockResolvedValue(visitPayload());
      const real = fakeQuote();
      api.quoteResourceVisit.mockImplementation(async (id, body, options) => { if (state.fail) throw offline(); return real(id, body, options); });
      render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
      await goToStep('Options');
      fireEvent.click(await screen.findByRole('switch', { name: /Bière locale/ }));
      await goToStep('Récapitulatif');
      await waitFor(() => expect(screen.getByTestId('remaining')).toHaveTextContent('126,50'));
      await pause(300);
    },
    async fail(state) {
      state.fail = true;
      press(screen.getByRole('button', { name: 'Précédent' }));
      await waitFor(() => expect(stepTitle()).toBe('Options'));
      const quantity = await screen.findByRole('textbox', { name: /Quantité/ });
      quantity.focus();
      fireEvent.change(quantity, { target: { value: '2' } });
      await screen.findByText('Service indisponible');
      await pause(300);
    },
    stale: /126,50|× 6,50 €/,
    // « Options » holds the typed quantity, « Prestations » the offered time: both inputs are the request, so both stay mounted — each read on its own step.
    async drafts() {
      expect(screen.getByRole('textbox', { name: /Quantité/ })).toBeInTheDocument();
      press(screen.getByRole('button', { name: 'Précédent' }));
      await waitFor(() => expect(stepTitle()).toBe('Prestations'));
      return [screen.getByRole('button', { name: 'Plus 15 minutes' })];
    },
    async check() {
      await goToStep('Récapitulatif');
      expect(screen.getByTestId('remaining')).toHaveTextContent('—');
      expect(screen.getByRole('button', { name: 'Valider et terminer' })).toBeDisabled();
    },
    async recover() { await waitFor(() => expect(screen.getByTestId('remaining')).toHaveTextContent('133,00')); },
  },
  ResourceDepartureDialog: {
    // The departure SAS: the draft (options, missing items) is typed on « Pendant la séance », the amounts are read on « Récapitulatif ».
    async answer(state) {
      api.getResourceDeparture.mockResolvedValue({ departure: departurePayload() });
      const real = fakeDepartureQuote();
      api.quoteResourceDeparture.mockImplementation(async (id, body, options) => { if (state.fail) throw offline(); return real(id, body, options); });
      render(<ResourceDepartureDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
      await goToDepartureStep('Pendant la séance');
      fireEvent.click(await screen.findByRole('switch', { name: /Bière locale/ }));
      press(screen.getByRole('button', { name: 'Suivant' }));
      press(await screen.findByRole('button', { name: 'Oui' }));
      await waitFor(() => expect(screen.getByTestId('remaining')).toHaveTextContent('6,50'));
      await pause(300);
    },
    async fail(state) {
      state.fail = true;
      press(screen.getByRole('button', { name: 'Précédent' }));
      press(await screen.findByRole('button', { name: 'Précédent' }));
      await waitFor(() => expect(departureStepTitle()).toBe('Pendant la séance'));
      fireEvent.click(await screen.findByRole('switch', { name: /Limonade/ }));
      await screen.findByText('Service indisponible');
      await pause(300);
    },
    stale: /× 6\.5 €/,
    async drafts() {
      return [screen.getByRole('switch', { name: /Limonade/ })];
    },
    async check() {
      press(screen.getByRole('button', { name: 'Suivant' }));
      press(await screen.findByRole('button', { name: 'Oui' }));
      await waitFor(() => expect(departureStepTitle()).toBe('Récapitulatif'));
      expect(screen.getByTestId('remaining')).toHaveTextContent('—');
      expect(screen.getByRole('button', { name: 'Valider et terminer' })).toBeDisabled();
    },
    async recover() { await waitFor(() => expect(screen.getByTestId('remaining')).toHaveTextContent('10,50')); },
  },
  ReservationSasDialog: {
    async answer(state) {
      api.getReservationSas.mockResolvedValue(SAS_STAY);
      api.previewArrivalSas.mockImplementation(async (id, draft) => { if (state.fail) throw offline(); return recapFor(SAS_STAY, draft); });
      renderSas({ mode: 'arrival' });
      await screen.findByText('Commencer');
      clickBtn('Commencer');
      for (let i = 0; i < 12 && !screen.queryByText(/Récapitulatif — /); i += 1) {
        await waitFor(() => expect(screen.getByRole('button', { name: 'Suivant' })).toBeEnabled());
        clickBtn('Suivant');
        await pause(50);
      }
      await waitFor(() => expect(screen.getByRole('button', { name: 'Valider et terminer' })).toBeEnabled());
      // « Régler séparément »: the stay is settled by its own buttons, under « Règlement du séjour » (the member the reviewer found live).
      fireEvent.click(screen.getByRole('button', { name: /Régler séparément/ }));
      await screen.findByText('Règlement du séjour');
    },
    async fail(state) { state.fail = true; press(screen.getAllByRole('button', { name: 'Offrir' })[0]); await screen.findByText(/Total indisponible/); },
    stale: null,
    drafts: () => [screen.getAllByRole('button', { name: /Offrir|Offert/ })[0]],
    check() {
      expect(screen.getAllByText(/^Séjour : /).map((n) => n.textContent)).toEqual(['Séjour : —']);
      const box = screen.getByText('Règlement du séjour').nextElementSibling;
      const buttons = [...box.querySelectorAll('button')];
      expect(buttons.length).toBeGreaterThan(0);
      buttons.forEach((b) => expect(b).toBeDisabled());
      expect(screen.getByRole('button', { name: 'Valider et terminer' })).toBeDisabled();
    },
    async recover() { await waitFor(() => expect(screen.getByRole('button', { name: 'Valider et terminer' })).toBeEnabled()); },
  },
  PlatformPenaltyDialog: {
    async answer(state) {
      api.previewPlatformPenalty.mockImplementation(async (id, body) => {
        if (state.fail) throw offline();
        return { ...FIGURES(state.commission || 189.98), needsChoice: true, valid: body.payoutIncludesPenalty != null };
      });
      render(<DialogProvider><PlatformPenaltyDialog open onClose={() => {}} reservationId={7} source="fiche" onDone={() => {}} initialAmount={40} /></DialogProvider>);
      await screen.findByText(/Commission 229,98 € → 189,98 €/);
    },
    async fail(state) {
      press(screen.getAllByRole('radio')[0]);
      await waitFor(() => expect(api.previewPlatformPenalty).toHaveBeenCalledTimes(2));
      await pause(300);
      state.fail = true;
      press(screen.getAllByRole('radio')[1]);
      await screen.findByText('Service indisponible');
    },
    stale: /189,98/,
    draftInputs: ['Montant (€)'],
    drafts: () => [screen.getByLabelText('Montant (€)'), ...screen.getAllByRole('radio')],
    check() { expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled(); },
    beforeRetry(state) { state.commission = 179.98; },
    async recover() { await screen.findByText(/Commission 229,98 € → 179,98 €/); },
  },
  RefundDialog: {
    async answer(state) {
      const echo = echoPreview([]);
      api.previewReservationRefund.mockImplementation(async (id, body) => { if (state.fail) throw offline(); return state.recovered ? echo(id, { ...body, lines: body.lines.map((l) => ({ ...l, amountTtc: l.amountTtc + 1 })) }) : echo(id, body); });
      render(<RefundDialog open onClose={() => {}} reservationId={7} refundableLines={[]} overpaymentTtc={40} onSubmit={() => {}} />);
      await screen.findByText('− 40,00 €');
    },
    async fail(state) {
      state.fail = true;
      const amount = screen.getByLabelText('Montant');
      amount.focus();
      fireEvent.change(amount, { target: { value: '25' } });
      await screen.findByText('Service indisponible');
    },
    stale: /− 40,00 €/,
    draftInputs: ['Montant'],
    drafts: () => [screen.getByLabelText('Montant'), screen.getByLabelText('Libellé')],
    check() { expect(screen.getByRole('button', { name: 'Enregistrer le remboursement' })).toBeDisabled(); },
    beforeRetry(state) { state.recovered = true; },
    async recover() { await screen.findByText('− 26,00 €'); },
  },
  SplitSharesDialog: {
    async answer(state) {
      api.previewReconciliationAllocation.mockImplementation(async () => {
        if (state.fail) throw offline();
        return previewPayload({ valid: false, errors: [{ code: 'SHARES_DO_NOT_SUM', field: 'shares', message: state.message || 'Il manque 9,00 € : les parts doivent faire 700,00 €.' }] });
      });
      render(<SplitSharesDialog open onClose={() => {}} onSubmit={() => {}} proposal={PROPOSAL} labels={{ '7|balance': 'Séjour 7', '8|balance': 'Séjour 8' }} />);
      await screen.findByText(/Il manque 9,00 €/);
    },
    async fail(state) {
      state.fail = true;
      screen.getByLabelText('Séjour 8 (€)').focus();
      fireEvent.change(screen.getByLabelText('Séjour 8 (€)'), { target: { value: '252,00' } });
      await screen.findByText('Service indisponible');
    },
    stale: /Il manque 9,00 €/,
    drafts: () => [screen.getByLabelText('Séjour 7 (€)'), screen.getByLabelText('Séjour 8 (€)')],
    check() { expect(screen.getByRole('button', { name: 'Répartir et confirmer' })).toBeDisabled(); },
    beforeRetry(state) { state.message = 'Il manque 8,00 € : les parts doivent faire 700,00 €.'; },
    async recover() { await screen.findByText(/Il manque 8,00 €/); },
  },
  // Loop t26 verifier — « Ajouter un produit » previews its price through the hook too.
  AddProductDialog: {
    async answer(state) {
      api.quoteExtraSale.mockImplementation(async (id, body) => { if (state.fail) throw offline(); return { totalCents: 1213 * body.requests[0].quantity, lines: [{ momentLabel: 'Au départ', merged: false }] }; });
      render(<AddProductDialog open onClose={() => {}} reservationId={7} articles={[{ articleRef: 'option:8', label: 'Bois' }]} onSold={() => {}} />);
      fireEvent.mouseDown(screen.getByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: 'Bois' }));
      await screen.findByText('12,13 €');
    },
    async fail(state) {
      state.fail = true;
      const qty = screen.getByLabelText('Quantité');
      qty.focus();
      fireEvent.change(qty, { target: { value: '2' } });
      await screen.findByText('Service indisponible');
    },
    stale: /^12,13 €$/,
    draftInputs: [],
    drafts: () => [screen.getByLabelText('Quantité')],
    check() { expect(screen.getByRole('button', { name: 'Ajouter' })).toBeDisabled(); },
    async recover() { await screen.findByText('24,26 €'); },
  },
  LinkTransactionDialog: {
    async answer(state) {
      api.getReconciliationFicheCredits.mockResolvedValue(ficheCreditsPayload());
      api.previewReconciliationAllocation.mockImplementation(async () => { if (state.fail) throw offline(); return previewPayload(state.summary ? { summaryLabel: state.summary } : {}); });
      render(<LinkTransactionDialog open onClose={() => {}} onSubmit={() => {}} reservationId={7} />);
      fireEvent.click((await screen.findAllByRole('checkbox'))[0]);
      await screen.findByText('1 virement · 300,00 €');
    },
    async fail(state) { state.fail = true; press(screen.getAllByRole('checkbox')[1]); await screen.findByText(/Service indisponible/); },
    stale: /1 virement · 300,00 €/,
    drafts: () => screen.getAllByRole('checkbox').slice(0, 2),
    check() { expect(screen.getByRole('button', { name: 'Rattacher' })).toBeDisabled(); },
    beforeRetry(state) { state.summary = '2 virements · 450,00 €'; },
    async recover() { await screen.findByText('2 virements · 450,00 €'); },
  },
  CampaignEditor: {
    async answer(state) {
      giftVouchersApi.getCampaign.mockResolvedValue(giftCampaign());
      giftVouchersApi.listVisuals.mockResolvedValue({ items: [giftVisual()] });
      giftVouchersApi.catalogue.mockResolvedValue({ elements: GIFT_CATALOGUE });
      giftVouchersApi.previewPrice.mockImplementation(async () => { if (state.fail) throw offline(); return state.price || GIFT_PRICE; });
      renderWithShell(<CampaignEditor />, { route: '/bons-cadeaux/campagnes/5', path: '/bons-cadeaux/campagnes/:id' });
      await screen.findByText(/109,00/);
    },
    async fail(state) { state.fail = true; press(screen.getByRole('radio', { name: /soirée/ })); await screen.findByText(/Service indisponible/); },
    stale: /109,00/,
    drafts: () => screen.getAllByRole('radio'),
    check() { expect(screen.queryByTestId('price-recap')).not.toBeInTheDocument(); },
    beforeRetry(state) { state.price = { ...GIFT_PRICE, totalCents: 13300 }; },
    async recover() { await screen.findByText(/133,00/); },
  },
  NewVoucherPage: {
    async answer(state) {
      api.getResources.mockResolvedValue([]);
      giftVouchersApi.getOffer.mockResolvedValue(GIFT_OFFER);
      giftVouchersApi.listVisuals.mockResolvedValue({ items: [giftVisual()] });
      giftVouchersApi.catalogue.mockResolvedValue({ elements: GIFT_CATALOGUE });
      giftVouchersApi.offerPrice.mockImplementation(async () => { if (state.fail) throw offline(); return state.price || GIFT_PRICE; });
      renderWithShell(<NewVoucherPage />, { route: '/bons-cadeaux/nouveau', path: '/bons-cadeaux/nouveau' });
      await screen.findByText(/109,00/);
      press(screen.getByRole('button', { name: /Ajouter au bon/ })); // specs/gift-vouchers/gift-voucher-campaigns.md rule 64: the extras sit in a fold, closed by default
      await screen.findAllByRole('button', { name: 'Augmenter' });
    },
    async fail(state) { state.fail = true; press(screen.getAllByRole('button', { name: 'Augmenter' })[0]); await screen.findByText(/Service indisponible/); },
    // The campaign's card keeps the offer's own figure (« dès 109,00 € »): the answer's figures are the recap's « dont TVA » lines.
    stale: /dont TVA/,
    drafts: () => [screen.getAllByRole('button', { name: 'Augmenter' })[0]],
    check() {
      expect(screen.queryByTestId('price-recap')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Créer le bon' })).toBeDisabled();
    },
    beforeRetry(state) { state.price = { ...GIFT_PRICE, totalCents: 13300 }; },
    async recover() { await screen.findByText(/133,00/); },
  },
};

beforeEach(() => { window.innerWidth = 1280; });

test('the hook: a failed request makes the answer unknown until a new one, through a pending « Réessayer »', async () => {
  let fail = false;
  let release;
  const fetcher = vi.fn((draft) => (fail ? Promise.reject(offline()) : new Promise((resolve) => { release = () => resolve({ n: draft.n }); })));
  const { result, rerender } = renderHook(({ n }) => useLatestPreview({ fetcher, draft: { n }, enabled: true, delay: 0 }), { initialProps: { n: 1 } });
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  await act(async () => { release(); });
  expect(result.current).toMatchObject({ data: { n: 1 }, last: { n: 1 }, failed: false, fresh: true });
  fail = true;
  rerender({ n: 2 });
  await waitFor(() => expect(result.current.error).not.toBeNull());
  expect(result.current).toMatchObject({ data: null, last: { n: 1 }, failed: true, fresh: false, pending: false });
  fail = false;
  act(() => { result.current.retry(); });
  expect(result.current).toMatchObject({ data: null, failed: true, pending: true });
  expect(result.current.error).not.toBeNull();
  await act(async () => { release(); });
  expect(result.current).toMatchObject({ data: { n: 2 }, last: { n: 2 }, failed: false, fresh: true });
});

// Loop t24 UI24-2 — the failure belongs to the draft it was asked for. A retry of THAT draft keeps `error` and `failed` (the alert and its
// focused « Réessayer » stay); a request for ANOTHER draft is in its ordinary pending state — the latest answer, no error — and only its
// own outcome can fail it. Every row drives the hook through the same steps: `steps(h)` returns the expected state after each one.
const hookHarness = () => {
  const outcome = { fail: false };
  const pendingReleases = [];
  const fetcher = vi.fn((draft) => (outcome.fail
    ? Promise.reject(offline())
    : new Promise((resolve) => { pendingReleases.push(() => resolve({ n: draft.n })); })));
  const view = renderHook(({ n, scope, enabled = true }) => useLatestPreview({
    fetcher, draft: { n }, enabled, scope, delay: 0,
  }), { initialProps: { n: 1, scope: 'a' } });
  const release = async () => { await act(async () => { pendingReleases.splice(0).forEach((go) => go()); }); };
  const failWith = async (props) => {
    outcome.fail = true;
    view.rerender(props);
    await waitFor(() => expect(view.result.current.failed).toBe(true));
    outcome.fail = false;
  };
  return { outcome, fetcher, view, release, failWith, state: () => view.result.current };
};
const UNKNOWN = { data: null, failed: true, fresh: false };
const HOOK_ROWS = {
  'a retry of the same draft keeps the error and the failure until its answer': async (h) => {
    await h.failWith({ n: 2, scope: 'a' });
    expect(h.state()).toMatchObject({ ...UNKNOWN, pending: false, last: { n: 1 } });
    act(() => { h.state().retry(); });
    expect(h.state()).toMatchObject({ ...UNKNOWN, pending: true });
    expect(h.state().error).not.toBeNull();
    await h.release();
    expect(h.state()).toMatchObject({ data: { n: 2 }, failed: false, error: null, fresh: true });
  },
  'an edit after a successful retry shows no error while its request is pending': async (h) => {
    await h.failWith({ n: 2, scope: 'a' });
    act(() => { h.state().retry(); });
    await h.release();
    h.view.rerender({ n: 3, scope: 'a' });
    expect(h.state()).toMatchObject({ data: { n: 2 }, failed: false, error: null, pending: true, fresh: false });
    await waitFor(() => expect(h.fetcher).toHaveBeenCalledTimes(4));
    expect(h.state()).toMatchObject({ failed: false, error: null, pending: true });
    await h.release();
    expect(h.state()).toMatchObject({ data: { n: 3 }, failed: false, error: null, fresh: true });
  },
  'an edit while failed is pending without the older error, then shows its own outcome (success)': async (h) => {
    await h.failWith({ n: 2, scope: 'a' });
    h.view.rerender({ n: 3, scope: 'a' });
    expect(h.state()).toMatchObject({ data: { n: 1 }, failed: false, error: null, pending: true, fresh: false });
    await waitFor(() => expect(h.fetcher).toHaveBeenCalledTimes(3));
    expect(h.state()).toMatchObject({ failed: false, error: null, pending: true });
    await h.release();
    expect(h.state()).toMatchObject({ data: { n: 3 }, failed: false, error: null, fresh: true });
  },
  'an edit while failed is pending without the older error, then shows its own outcome (failure)': async (h) => {
    await h.failWith({ n: 2, scope: 'a' });
    const first = h.state().error;
    h.view.rerender({ n: 3, scope: 'a' });
    expect(h.state()).toMatchObject({ failed: false, error: null, pending: true });
    await h.failWith({ n: 4, scope: 'a' });
    expect(h.state()).toMatchObject({ ...UNKNOWN, pending: false });
    expect(h.state().error).not.toBe(first);
  },
  'going back to the failed draft after another request left asks it afresh, without its older error': async (h) => {
    await h.failWith({ n: 2, scope: 'a' });
    h.view.rerender({ n: 3, scope: 'a' });
    await waitFor(() => expect(h.fetcher).toHaveBeenCalledTimes(3));
    h.view.rerender({ n: 2, scope: 'a' });
    expect(h.state()).toMatchObject({ failed: false, error: null, pending: true });
    await waitFor(() => expect(h.fetcher).toHaveBeenCalledTimes(4));
    await h.release();
    expect(h.state()).toMatchObject({ data: { n: 2 }, failed: false, fresh: true });
  },
  'the failed draft asked again on its own (disabled, then enabled again) is pending without its older error': async (h) => {
    await h.failWith({ n: 2, scope: 'a' });
    h.view.rerender({ n: 2, scope: 'a', enabled: false });
    h.view.rerender({ n: 2, scope: 'a', enabled: true });
    await waitFor(() => expect(h.fetcher).toHaveBeenCalledTimes(3));
    expect(h.state()).toMatchObject({ failed: false, error: null, pending: true });
    await h.release();
    expect(h.state()).toMatchObject({ data: { n: 2 }, failed: false, fresh: true });
  },
  'a draft that can no longer be asked (disabled) ends the failure, and « Réessayer » asks nothing meanwhile (loop t24 S24-2)': async (h) => {
    await h.failWith({ n: 2, scope: 'a' });
    h.view.rerender({ n: 2, scope: 'a', enabled: false });
    expect(h.state()).toMatchObject({ failed: false, error: null, pending: false });
    act(() => { h.state().retry(); });
    expect(h.fetcher).toHaveBeenCalledTimes(2);
    expect(h.state()).toMatchObject({ failed: false, error: null, pending: false });
  },
  'an emptied draft (another draft, disabled) shows no error, and « Réessayer » sends nothing (loop t24 S24-2)': async (h) => {
    await h.failWith({ n: 2, scope: 'a' });
    h.view.rerender({ n: 0, scope: 'a', enabled: false });
    expect(h.state()).toMatchObject({ failed: false, error: null, pending: false });
    act(() => { h.state().retry(); });
    await pause(20);
    expect(h.fetcher).toHaveBeenCalledTimes(2);
  },
  'a new scope for the same draft is a new request: the failure of the older scope is not shown': async (h) => {
    await h.failWith({ n: 2, scope: 'a' });
    h.view.rerender({ n: 2, scope: 'b' });
    expect(h.state()).toMatchObject({ failed: false, error: null, pending: true });
    await waitFor(() => expect(h.fetcher).toHaveBeenCalledTimes(3));
    await h.release();
    expect(h.state()).toMatchObject({ data: { n: 2 }, failed: false, fresh: true });
  },
};

test.each(Object.keys(HOOK_ROWS))('the hook (loop t24): %s', async (name) => {
  const h = hookHarness();
  await waitFor(() => expect(h.fetcher).toHaveBeenCalledTimes(1));
  await h.release();
  expect(h.state()).toMatchObject({ data: { n: 1 }, failed: false, error: null, fresh: true });
  await HOOK_ROWS[name](h);
});

test('every screen that previews money through the hook, read from the code, has its row', () => {
  expect(CONSUMERS).toEqual(Object.keys(ROWS).sort());
});

test.each(Object.keys(ROWS))('%s — a recompute that fails after an answer: no figure of that answer, no live money field, the draft inputs kept, the focus kept, reason + « Réessayer » until the new answer', async (name) => {
  const row = ROWS[name];
  const state = {};
  await row.answer(state);
  await row.fail(state);
  if (row.stale) expect(screen.queryAllByText(row.stale)).toHaveLength(0);
  expect(liveMoneyFields(row.draftInputs)).toHaveLength(0);
  (await row.drafts()).forEach((control) => expect(control).toBeInTheDocument());
  expect(focusLost()).toBe(false);
  await row.check();
  state.fail = false;
  if (row.beforeRetry) row.beforeRetry(state);
  const again = screen.getByRole('button', { name: 'Réessayer' });
  press(again);
  // The alert and its button stay while the new request is asked: the focus stays on « Réessayer ».
  expect(again).toBeInTheDocument();
  expect(document.activeElement).toBe(again);
  await row.recover(state);
  expect(focusLost()).toBe(false);
});

test('LinkTransactionDialog — a list that fails after a tick hides the ticked rows, so « Rattacher » waits for the list again', async () => {
  const state = {};
  await ROWS.LinkTransactionDialog.answer(state);
  expect(screen.getByRole('button', { name: 'Rattacher' })).toBeEnabled();
  api.getReconciliationFicheCredits.mockRejectedValue(offline());
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '12/03' } });
  await screen.findByText(/Service indisponible|Lecture impossible/);
  expect(screen.getByRole('button', { name: 'Rattacher' })).toBeDisabled();
});

// Loop t24 S24-2 — a draft emptied after a failure (« Retirer » on the only line): nothing is left to price, so neither the failure's
// message nor its « Réessayer » stays, and no empty draft is ever asked (before: « Réessayer » posted `lines: []` / `{}`).
const EMPTIED = {
  StandaloneSaleDialog: { empty: () => api.quoteStandaloneSale.mock.calls.some(([body]) => body.lines.length === 0) },
  ResourceArrivalDialog: { empty: () => api.quoteResourceVisit.mock.calls.some(([, body]) => !body.payment && !(body.extras || []).length && body.offeredMinutes == null) },
};
test.each(Object.keys(EMPTIED))('%s — the draft emptied after a failure: no message, no « Réessayer », no empty draft asked', async (name) => {
  const state = {};
  await ROWS[name].answer(state);
  await ROWS[name].fail(state);
  state.fail = false;
  fireEvent.click(screen.getAllByRole('button', { name: 'Retirer' })[0]);
  await waitFor(() => expect(screen.queryByText('Service indisponible')).toBeNull());
  await pause(400);
  expect(screen.queryAllByRole('button', { name: 'Réessayer' })).toHaveLength(0);
  expect(EMPTIED[name].empty()).toBe(false);
  expect(focusLost()).toBe(false);
});

// Loop t24 A24-2 — the SAS with « Plusieurs moyens » open: after a failed recompute no amount of the older answer stays in the tender
// lines or in the commit button (« Encaisser — », disabled); the next answer brings both back.
const figuresIn = (text) => (text.match(/\d+,\d\d\s?€/g) || []);
const SAS_SPLIT = {
  arrival: {
    async open(state) {
      api.getReservationSas.mockResolvedValue(SAS_STAY);
      api.previewArrivalSas.mockImplementation(async (id, draft) => { if (state.fail) throw offline(); return recapFor(SAS_STAY, draft); });
      renderSas({ mode: 'arrival' });
      await screen.findByText('Commencer');
      clickBtn('Commencer');
      for (let i = 0; i < 12 && !screen.queryByText(/Récapitulatif — /); i += 1) {
        await waitFor(() => expect(screen.getByRole('button', { name: 'Suivant' })).toBeEnabled());
        clickBtn('Suivant');
        await pause(50);
      }
      await waitFor(() => expect(screen.getByRole('button', { name: 'Valider et terminer' })).toBeEnabled());
      fireEvent.click(document.querySelector('[data-split-toggle="arrival"]'));
      await waitFor(() => expect(document.querySelector('[data-tender-amount]')).not.toBeNull(), { timeout: 5000 });
    },
  },
  departure: {
    async open(state) {
      const real = departurePreviewLikeTheServer(api);
      api.previewDepartureSas.mockImplementation(async (...a) => { if (state.fail) throw offline(); return real(...a); });
      api.getReservationSas.mockResolvedValue(sasPayload({ reservation: { cautionAmount: 0 }, cleaning: { included: false, price: 80 } }));
      renderSas({ mode: 'departure' });
      await screen.findByText('Commencer'); clickBtn('Commencer');
      await screen.findByText(/fait correctement/); clickBtn('Pas OK');
      await screen.findByText(/serviettes, les peignoirs et les draps sont-ils tous là/); clickBtn('Oui');
      await screen.findByText(/Clés du logement récupérées/); clickBtn('Oui');
      await screen.findByText(/bon état/i); clickBtn('Oui');
      await screen.findByText(/Total à percevoir : 80,00 €/);
      fireEvent.click(document.querySelector('[data-split-toggle="departure"]'));
      await waitFor(() => expect(document.querySelector('[data-tender-amount]')).not.toBeNull(), { timeout: 5000 });
    },
  },
};
test.each(Object.keys(SAS_SPLIT))('ReservationSasDialog %s, « Plusieurs moyens » open — a failed recompute leaves no amount in the lines or the button', async (end) => {
  const state = {};
  await SAS_SPLIT[end].open(state);
  const collect = () => screen.getAllByRole('button').find((b) => /^Encaisser/.test(b.textContent));
  expect(figuresIn(collect().textContent)).not.toHaveLength(0);
  state.fail = true;
  press(screen.getAllByRole('button', { name: 'Offrir' })[0]);
  await screen.findByText(/Total indisponible/);
  await pause(300);
  expect(collect().textContent).toBe('Encaisser —');
  expect(collect()).toBeDisabled();
  expect(document.querySelectorAll('[data-tender-amount]')).toHaveLength(0);
  expect(focusLost()).toBe(false);
  state.fail = false;
  press(screen.getByRole('button', { name: 'Réessayer' }));
  // The new answer is drawn (here the offered line leaves nothing to split): no « — » placeholder stays.
  await waitFor(() => expect(document.body.textContent).not.toMatch(/Total indisponible/));
  expect(screen.queryByText('Encaisser —')).toBeNull();
  expect(screen.queryByTestId('tenders-unknown')).toBeNull();
  expect(focusLost()).toBe(false);
});

