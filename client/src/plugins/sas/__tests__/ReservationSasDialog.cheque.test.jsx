// specs/payments/cheque-planned-bank-date.md §4.3 — « Chèque » at the SAS: its planned date replaces the card / cash mode of the same block.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import { reservationsApi } from '../../../services/reservationsApi';
import { sasPayload, renderDialog, clickBtn } from './sasFixtures';
import { previewLikeTheServer, departurePreviewLikeTheServer } from './sasPreviewFake';

const api = { ...reservationsApi };

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getReservationSas: vi.fn(),
    previewArrivalSas: vi.fn(),
    previewDepartureSas: vi.fn(),
    commitArrivalSas: vi.fn(),
    commitDepartureSas: vi.fn(),
    getReservationWeatherAlerts: vi.fn().mockResolvedValue({ configured: false, resolved: false, department: null, alerts: [] }),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  api.previewArrivalSas.mockImplementation(previewLikeTheServer(api));
  api.previewDepartureSas.mockImplementation(departurePreviewLikeTheServer(api));
  api.commitArrivalSas.mockResolvedValue({ ok: true });
});

async function openRecap() {
  api.getReservationSas.mockResolvedValue(sasPayload({
    reservation: { cautionReceived: 1, complementAmount: 50 },
    cleaning: { included: true, price: null },
  }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await screen.findByText('Récapitulatif — complément à percevoir');
}
const field = () => screen.getByLabelText('Encaissement prévu le');

test('the arrival sends arrivalPaymentCheque and none of the card / cash keys', async () => {
  await openRecap();
  clickBtn('Chèque');
  fireEvent.change(field(), { target: { value: '2027-02-01' } }); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  clickBtn('Valider et terminer');
  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  const payload = api.commitArrivalSas.mock.calls[0][1];
  expect(payload.arrivalPaymentCheque).toEqual({ plannedBankDate: '2027-02-01' }); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  ['arrivalPaymentMode', 'complementSettled', 'complementPaidCash', 'complementPending'].forEach((key) => expect(payload[key]).toBeUndefined());
});

test('an empty date cannot be validated; another method drops the typed date', async () => {
  await openRecap();
  clickBtn('Chèque');
  fireEvent.change(field(), { target: { value: '' } });
  expect(screen.getByRole('button', { name: 'Valider et terminer' })).toBeDisabled();
  clickBtn('CB');
  expect(screen.queryByLabelText('Encaissement prévu le')).toBeNull();
  clickBtn('Chèque');
  expect(field().value).not.toBe('');
});

test('the server refusal is shown on the field', async () => {
  api.commitArrivalSas.mockRejectedValue(Object.assign(new Error('Date trop lointaine : un an au plus après la réception.'), { field: 'plannedBankDate' }));
  await openRecap();
  clickBtn('Chèque');
  clickBtn('Valider et terminer');
  await waitFor(() => expect(field()).toHaveAttribute('aria-invalid', 'true'));
});

async function reopen(mode, { reservation = {}, ...over }, title) {
  api.getReservationSas.mockResolvedValue(sasPayload({
    reservation: { cautionReceived: 1, ...reservation }, cleaning: { included: true, price: null }, ...over,
  }));
  renderDialog({ mode });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await screen.findByText(title);
}

const STAY_PAID = {
  applicable: true, paid: true, paidCash: false, total: 100, channel: 'direct',
  deposit: { amount: 0, applicable: false, due: 0 }, balance: { amount: 100, applicable: true, settled: true, due: 0, owned: true, collectible: 100 },
  installments: { amount: 0, applicable: false, due: 0 },
};

test('a check-in paid by cheque reopens on « Chèque », its date not editable, and both blocks are sent back as stored', async () => {
  await reopen('arrival', {
    reservation: { complementAmount: 50, complementPaid: 1, arrivalSasDoneAt: '2026-07-10T15:00:00Z' }, // date-literal-ok: a fixed day handed to the component, nothing compares it with today
    stayPayment: STAY_PAID,
    arrivalPayment: { complementOpen: false, group: null },
    cheques: { stay: { plannedBankDate: '2026-07-12' }, arrival: { plannedBankDate: '2026-07-13' }, departure: null }, // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  }, 'Récapitulatif — à percevoir');
  expect(screen.getByRole('button', { name: 'Chèque' })).toHaveAttribute('aria-pressed', 'true');
  expect(field()).toBeDisabled();
  expect(screen.getByText('Déjà enregistrée : à corriger depuis la fiche.')).toBeInTheDocument();
  clickBtn('Valider et terminer');
  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  const payload = api.commitArrivalSas.mock.calls[0][1];
  expect(payload.stayPaymentCheque).toEqual({ plannedBankDate: '2026-07-12' }); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  expect(payload.arrivalPaymentCheque).toEqual({ plannedBankDate: '2026-07-13' }); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
});

test('a stay paid by cheque with the complement left for later reopens settled on its own', async () => {
  await reopen('arrival', {
    reservation: { complementAmount: 50, complementPaid: 0, complementDeferredToCheckout: 1, arrivalSasDoneAt: '2026-07-10T15:00:00Z' }, // date-literal-ok: a fixed day handed to the component, nothing compares it with today
    stayPayment: STAY_PAID,
    cheques: { stay: { plannedBankDate: '2026-07-12' }, arrival: null, departure: null }, // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  }, 'Récapitulatif — à percevoir');
  clickBtn('Valider et terminer');
  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  const payload = api.commitArrivalSas.mock.calls[0][1];
  expect(payload.stayPaymentCheque).toEqual({ plannedBankDate: '2026-07-12' }); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  expect(payload.arrivalPaymentSplit).toBe(true);
});

test('a refusal shows on the field of the block it names only', async () => {
  api.commitArrivalSas.mockRejectedValue(Object.assign(new Error('Date passée.'), { field: 'plannedBankDate', block: 'stayPaymentCheque' }));
  await openRecap();
  clickBtn('Chèque');
  clickBtn('Valider et terminer');
  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalled());
  await waitFor(() => expect(screen.getByRole('button', { name: 'Valider et terminer' })).toBeEnabled());
  expect(field()).not.toHaveAttribute('aria-invalid', 'true');
});
