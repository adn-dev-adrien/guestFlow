// specs/plugins/plugins-phase-1-sdk.md rule 54 (reading 2026-11-18, loop t21 UI21-1), specs/sas/outside-booking-sas.md rule 54 (reading 2026-11-18, loop
// t21 UI21-1 and the verifier's reserve), specs/pricing/pricing-components.md rule 117 (reading 2026-11-18, loop t21 UI21-1) — a block of a sale dialog
// that reads a SECOND request (a quote, a preview of the payment typed) is drawn with the content, in a pending state of the place it takes, and
// the answer fills it: nothing lands under content already drawn. The dialogs are enumerated from the code — every file that asks a quote/preview
// hook and renders a sale block — and a new one fails here until its late blocks are in the table. Each row holds the second request, checks the
// pending block is there with the content, then releases the answer and checks the block is filled in place. The « Facture » block is run
// through every outcome of its answer (accepted, a refusal's caption, a silent refusal, a failed quote), each keeping the pending block's height.
// Loop t22 UI22-1 (outside-booking-sas rule 54 reading, pricing-components rule 117 reading) — every row also checks that no control of a pending
// block (`data-pending-block`) can be used while it waits: nothing is typed into or chosen on a placeholder.
import fs from 'fs';
import path from 'path';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';

import { paymentsApi } from '../../services/paymentsApi';
import { reservationsApi } from '../../services/reservationsApi';
import { settingsApi } from '../../services/settingsApi';
import ResourceArrivalDialog from '../../plugins/hourly-resources/ResourceArrivalDialog';
import StandaloneSaleDialog from '../StandaloneSaleDialog';
import MidStayNoteDialog from '../reservation/MidStayNoteDialog';
import { ReservationFormProvider } from '../reservation/ReservationFormContext';
import { makeMockContext } from '../reservation/__tests__/mockReservationForm';
import { localIsoDate } from '../../plugins/hourly-resources/localDate';
import { visitPayload, fakeQuote, goToStep } from '../../plugins/hourly-resources/__tests__/arrivalVisitFixtures';

vi.mock('../../hooks/usePostalCodeCities', () => ({ default: () => [] }));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getProperties: vi.fn() } }));
vi.mock('../../services/clientsApi', () => ({ __esModule: true, clientsApi: { getClientPicker: vi.fn() } }));
vi.mock('../../services/paymentsApi', () => ({ __esModule: true, paymentsApi: { quoteStandaloneSale: vi.fn(), sellStandaloneSale: vi.fn() } }));
vi.mock('../../services/reservationsApi', () => ({
  __esModule: true, reservationsApi: {
    getResourceVisit: vi.fn(),
    quoteResourceVisit: vi.fn(),
    commitResourceVisit: vi.fn(),
    searchResourceVisitArticles: vi.fn(),
    getOccupiedSlots: vi.fn(),
    previewResourceBooking: vi.fn(),
    getReservationSas: vi.fn(),
    previewArrivalSas: vi.fn(),
    previewDepartureSas: vi.fn(),
    commitArrivalSas: vi.fn(),
    commitDepartureSas: vi.fn(),
    getReservationWeatherAlerts: vi.fn(),
    previewMidStayNote: vi.fn(),
  },
}));
vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSuggestedArticlesCatalogue: vi.fn() } }));

// The second request waits on `hold` until the row releases it.
let release = null;
let held = null;
const hold = () => { held = new Promise((resolve) => { release = resolve; }); };
const afterHold = (answer) => async (...args) => { await held; return answer(...args); };

const SALE_BLOCKS = ['StaySalesSection', 'SuggestedArticlesStep', 'SalePaymentLink', 'StandaloneSaleDialog', 'TenderLines', 'BookingPaymentFields', 'BookingInvoiceBlock'];
const SRC = path.resolve(__dirname, '..', '..');
function sourcesOf(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sourcesOf(full);
    return /\.jsx?$/.test(entry.name) ? [full] : [];
  });
}
// The SAS dialog draws its pages through the step renderers next to it: the dialog and its renderers are read as one source.
const SAS_DIR = path.join(SRC, 'plugins', 'sas');
const sourceOf = (file) => {
  const own = fs.readFileSync(file, 'utf8');
  if (file !== path.join(SAS_DIR, 'ReservationSasDialog.jsx')) return own;
  return [own, ...fs.readdirSync(SAS_DIR).filter((name) => /^renderSas.*\.jsx$/.test(name)).map((name) => fs.readFileSync(path.join(SAS_DIR, name), 'utf8'))].join('\n');
};
const dialogs = sourcesOf(SRC)
  .filter((file) => !file.includes(`${path.sep}plugins${path.sep}sdk${path.sep}`))
  .filter((file) => {
    const source = sourceOf(file);
    return /\buse[A-Za-z]*(Quote|Preview)\(/.test(source) && SALE_BLOCKS.some((name) => new RegExp(`<${name}\\b`).test(source));
  })
  .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
  .sort();

const invoiceBox = () => screen.getByRole('checkbox', { name: /Créer la facture dans Qonto/ });
const CONTROLS = 'input, textarea, select, button, [role="button"], [role="checkbox"], [role="combobox"], [tabindex]:not([tabindex="-1"])';
// The pending blocks drawn now, and the controls inside them that could still be used.
function pendingBlocksAndLiveControls() {
  const blocks = Array.from(document.querySelectorAll('[data-pending-block]'));
  const live = blocks.flatMap((block) => Array.from(block.querySelectorAll(CONTROLS)))
    .filter((control) => !control.disabled && control.getAttribute('aria-disabled') !== 'true' && !control.classList.contains('Mui-disabled'));
  return { blocks, live };
}

// jsdom lays nothing out: the pending block (the one holding `aria-busy`) is given a height, so the reserve the block keeps can be read.
const PENDING_HEIGHT = 137;
const realOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get() { return this.querySelector && this.querySelector('[aria-busy="true"]') ? PENDING_HEIGHT : 20; },
  });
});
afterAll(() => { Object.defineProperty(HTMLElement.prototype, 'offsetHeight', realOffsetHeight); });

const answeredWith = (invoiceable) => (quote) => async (id, body) => ({ ...(await quote(id, body)), invoiceable });
const INVOICE_OUTCOMES = [
  {
    name: 'accepted',
    answer: answeredWith({ ok: true, code: null, reason: null }),
    filled: async () => { await waitFor(() => expect(invoiceBox()).toBeEnabled()); expect(invoiceBox()).toBeChecked(); },
  },
  {
    name: 'refused (caption)',
    answer: answeredWith({ ok: false, code: 'TARIFF_CHANGED', reason: 'Le tarif a changé : facture à établir dans Qonto.', silent: false }),
    filled: async () => {
      expect(await screen.findByText('Le tarif a changé : facture à établir dans Qonto.')).toBeInTheDocument();
      expect(screen.queryByRole('checkbox', { name: /Créer la facture dans Qonto/ })).toBeNull();
    },
  },
  {
    name: 'silent refusal',
    answer: answeredWith({ ok: false, code: 'ISSUER_UNAVAILABLE', reason: 'Qonto non connecté.', silent: true }),
    filled: async () => {
      await waitFor(() => expect(screen.getByTestId('invoice-section')).toHaveAttribute('aria-hidden', 'true'));
      expect(screen.getByTestId('invoice-section')).toHaveStyle({ visibility: 'hidden' });
      expect(screen.queryByText('Qonto non connecté.')).toBeNull();
      expect(screen.queryByRole('checkbox', { name: /Créer la facture dans Qonto/ })).toBeNull();
    },
  },
  {
    name: 'failed quote',
    answer: () => async () => { throw Object.assign(new Error('Service indisponible'), { status: 503 }); },
    filled: async () => {
      expect(await screen.findByText('Facture non vérifiée pour ce paiement.')).toBeInTheDocument();
      expect(invoiceBox()).toBeDisabled();
    },
  },
];

const RESOURCE = {
  id: 3, name: 'Bain fictif', isComplex: 1, priceType: 'per_hour', openTime: '08:00', closeTime: '22:00', slotDuration: 30, minimumUsageMinutes: 60,
};
const PRICE = { total: 50, pricing: 'banded', rateGrid: 'external', durationMinutes: 60, freeMinutesApplied: 0, lines: [], vat: null, invoiceReady: true };
const CATALOGUE = [{ articleRef: 'option:7', label: 'Bière locale', unitCents: 650, max: 12, category: 'Boissons' }];
const saleQuote = (body) => {
  const total = body.lines.reduce((sum, l) => sum + l.quantity * 650, 0);
  const lines = body.lines.map((l, i) => ({
    id: null, ref: `draft:${i}`, kind: 'extra', label: 'Bière locale', detail: `${l.quantity} × 6,50 €`, quantity: l.quantity, unitCents: 650, totalCents: l.quantity * 650, catalogueCents: l.quantity * 650, offered: false, status: 'due', statusLabel: 'À payer',
  }));
  return {
    document: { lines, totals: { totalCents: total, paidCents: 0, remainingCents: total, refundOwedCents: 0 }, vatByRate: [{ rate: 20, vatCents: Math.round((total * 20) / 120) }] },
    customer: { clientId: 1, label: 'Passage', kind: 'passage' }, refusals: [], quoted: true, paymentLink: { available: false, reason: 'PROVIDER_NOT_READY', email: null, open: null },
  };
};
// One row per late block of each dialog: `open` mounts the dialog with the second request held and goes to the block, `pending` checks the block
// is drawn with the content, `filled` checks the answer filled it.
const DIALOGS = {
  'plugins/hourly-resources/ResourceArrivalDialog.jsx': INVOICE_OUTCOMES.map((outcome) => ({
    block: `« Facture » of « Payé maintenant », answer: ${outcome.name}`,
    open: async () => {
      const quote = fakeQuote();
      reservationsApi.getResourceVisit.mockResolvedValue(visitPayload());
      reservationsApi.quoteResourceVisit.mockImplementation(async (id, body) => (body.payment ? afterHold(outcome.answer(quote))(id, body) : quote(id, body)));
      render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
      await goToStep('Récapitulatif');
      fireEvent.click(screen.getByRole('button', { name: 'CB / Chèque' }));
      await goToStep('Récapitulatif');
    },
    pending: () => {
      expect(screen.getByText('Facture')).toBeInTheDocument();
      expect(invoiceBox()).toBeDisabled();
      expect(invoiceBox()).toBeChecked();
      expect(screen.getByTestId('invoice-block')).toHaveStyle({ minHeight: `${PENDING_HEIGHT}px` });
    },
    filled: async () => {
      await outcome.filled();
      // Whatever the answer, the block keeps the pending block's height: nothing around it moves.
      expect(screen.getByTestId('invoice-block')).toHaveStyle({ minHeight: `${PENDING_HEIGHT}px` });
    },
  })),
  // Loop t26 UI26-2 — « Total de la note » is drawn from the opening, « — » until the preview answers.
  'components/reservation/MidStayNoteDialog.jsx': [{
    block: '« Total de la note » on opening',
    open: async () => {
      const lines = [{ label: 'Petit-déjeuner', amount: 24, key: 'opt:9', source: 'midStayExtra' }];
      reservationsApi.previewMidStayNote.mockImplementation(afterHold(async ({ checkedKeys }) => ({ items: [], total: 24 * checkedKeys.length })));
      render(
        <ReservationFormProvider value={makeMockContext({ editingReservationId: 7, pricingQuote: { midStayExtrasLines: lines } })}>
          <MidStayNoteDialog open onClose={() => {}} pendingLines={lines} onSettle={vi.fn()} onSellOnly={vi.fn()} />
        </ReservationFormProvider>,
      );
      await waitFor(() => expect(reservationsApi.previewMidStayNote).toHaveBeenCalled());
    },
    pending: () => {
      expect(screen.getByText('Total de la note')).toBeInTheDocument();
      expect(screen.getByTestId('note-total')).toHaveTextContent('—');
      expect(screen.getByRole('button', { name: 'CB / Chèque' })).toBeDisabled();
    },
    filled: async () => {
      await waitFor(() => expect(screen.getByTestId('note-total')).toHaveTextContent('0,00 €'));
    },
  }],
  'components/StandaloneSaleDialog.jsx': [{
    block: '« Total » of the first article',
    open: async () => {
      settingsApi.getSuggestedArticlesCatalogue.mockResolvedValue({ articles: CATALOGUE });
      paymentsApi.quoteStandaloneSale.mockImplementation(afterHold(saleQuote));
      render(<StandaloneSaleDialog open onClose={() => {}} onSold={() => {}} />);
      fireEvent.click(await screen.findByRole('button', { name: /Bière locale/ }));
      await waitFor(() => expect(paymentsApi.quoteStandaloneSale).toHaveBeenCalled());
    },
    pending: () => {
      expect(within(screen.getByRole('dialog')).getByText('Total')).toBeInTheDocument();
      expect(screen.getByTestId('sale-total')).toHaveTextContent('—');
    },
    filled: async () => {
      await waitFor(() => expect(screen.getByTestId('sale-total')).toHaveTextContent('6,50 €'));
    },
  }],
};

beforeEach(() => {
  vi.clearAllMocks();
  hold();
});

// Dialogs that draw sale blocks but read no second request: nothing is drawn pending, so no late block is to be held.
const NO_SECOND_REQUEST = {
  'plugins/sas/ReservationSasDialog.jsx': 'the stay arrival SAS has one settlement summary, the recap (collect-stay-payment-at-check-in §3.2, 2026-12-01): it draws « Chargement » until its one preview answers, then the whole recap, so no block lands under content already drawn',
  'plugins/hourly-resources/ResourceDepartureDialog.jsx': 'the departure SAS asks one quote (its draft) and has no invoice question: while pending the stored figures are drawn dimmed and `gate.ready` blocks the commit; « — » is drawn only when the quote failed (useLatestPreview.failed-recompute)',
};
test('the dialogs enumerated from the code are exactly the table', () => {
  expect(dialogs).toEqual([...Object.keys(DIALOGS), ...Object.keys(NO_SECOND_REQUEST)].sort());
});

describe.each(Object.keys(DIALOGS))('%s', (file) => {
  test.each(DIALOGS[file].map((row) => [row.block, row]))('%s: drawn pending with the content, then filled in place', async (_, row) => {
    await row.open();
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    row.pending();
    const { blocks, live } = pendingBlocksAndLiveControls();
    expect(blocks.length).toBeGreaterThan(0);
    expect(live.map((control) => control.outerHTML.slice(0, 120))).toEqual([]);
    release();
    await row.filled();
  });
});

test('the reserve shields the answer, not the gesture: unticking the box gives the reserved height back', async () => {
  const [accepted] = DIALOGS['plugins/hourly-resources/ResourceArrivalDialog.jsx'];
  await accepted.open();
  release();
  await accepted.filled();
  fireEvent.click(invoiceBox());
  await waitFor(() => expect(invoiceBox()).not.toBeChecked());
  expect(screen.getByTestId('invoice-block')).toHaveStyle({ minHeight: '0px' });
});
