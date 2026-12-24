// specs/payments/cheque-planned-bank-date.md rule 10 — a SAS opened again on a recorded cheque: the dialog shows it read-only and asks only
// for what was added. `cheque-reopen-bodies.json` is shared with the server suite that feeds these very bodies to the controllers.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import CASES from '../../../../../server/src/plugins/sas/tests/cheque-reopen-bodies.json';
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

const PLANNED = '2027-01-12'; // date-literal-ok: a fixed day handed to the component, nothing compares it with today
const SETTLEMENT_KEYS = ['arrivalPaymentMode', 'complementSettled', 'complementPaidCash', 'complementPending', 'arrivalPaymentCheque',
  'arrivalPaymentSplit', 'stayPaid', 'stayPaidCash', 'stayPaymentCheque', 'complementsSettled', 'complementsPaidCash', 'complementsCheque'];
const STAY_PAID = {
  applicable: true, paid: true, paidCash: false, total: 604.8, channel: 'direct',
  deposit: { amount: 0, applicable: false, due: 0 }, balance: { amount: 604.8, applicable: true, settled: true, due: 0, owned: true, collectible: 604.8 },
  installments: { amount: 0, applicable: false, due: 0 },
};
const dated = (block) => (block ? { plannedBankDate: PLANNED, ...block } : block);
const sent = (body) => Object.fromEntries(SETTLEMENT_KEYS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));

beforeEach(() => {
  vi.clearAllMocks();
  api.commitArrivalSas.mockResolvedValue({ ok: true });
  api.commitDepartureSas.mockResolvedValue({ ok: true });
});

async function reopen(mode, name) {
  const { cheques, recapCheque } = CASES[name];
  const departure = mode === 'departure';
  const fake = departure ? departurePreviewLikeTheServer(api) : previewLikeTheServer(api);
  const extra = departure ? {} : {
    unifiable: false, stayDue: 604.8, arrivalComplementTotal: 30 + recapCheque.remaining, stayCheque: { amount: 604.8, plannedBankDate: PLANNED, remaining: 0 },
  };
  (departure ? api.previewDepartureSas : api.previewArrivalSas).mockImplementation(async (id, draft) => ({
    ...(await fake(id, draft)), ...extra, cheque: dated(recapCheque),
  }));
  api.getReservationSas.mockResolvedValue(sasPayload({
    reservation: departure
      ? { cautionReceived: 1, complementAmount: 30, complementPaid: 1, departureSasDoneAt: '2026-07-12T10:00:00Z' } // date-literal-ok: a fixed day handed to the component, nothing compares it with today
      : { cautionReceived: 1, complementAmount: 30, complementPaid: 1, arrivalSasDoneAt: '2026-07-10T15:00:00Z' }, // date-literal-ok: a fixed day handed to the component, nothing compares it with today
    cleaning: { included: true, price: null },
    ...(departure ? {} : { stayPayment: { ...STAY_PAID, balance: { ...STAY_PAID.balance } }, arrivalPayment: { complementOpen: false, group: null } }),
    cheques: Object.fromEntries(Object.entries(cheques).map(([k, v]) => [k, dated(v)])),
  }));
  renderDialog({ mode });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  // Every page before the recap is answered « Oui » (linen all there, keys and caution given back).
  for (let page = 0; departure && page < 6; page += 1) {
    await waitFor(() => expect(screen.queryAllByTestId('cheque-kept').length + screen.queryAllByRole('button', { name: /^(Oui|Rendue)$/ }).length).toBeGreaterThan(0));
    if (screen.queryAllByTestId('cheque-kept').length) break;
    const answer = screen.queryByRole('button', { name: 'Oui' }) || screen.getByRole('button', { name: 'Rendue' });
    fireEvent.click(answer);
  }
  await waitFor(() => expect(screen.getAllByTestId('cheque-kept').length).toBeGreaterThan(0));
}
const validate = async (commit) => {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Valider et terminer' })).toBeEnabled());
  clickBtn('Valider et terminer');
  await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
  return sent(commit.mock.calls[0][1]);
};
const pressed = () => screen.queryAllByRole('button', { pressed: true }).map((b) => b.textContent).filter((t) => /CB|Chèque|liquide/.test(t));

test('check-out paid by cheque: shown read-only, no method asked, « Valider » sends no settlement', async () => {
  await reopen('departure', 'departureUnchanged');
  expect(screen.getByTestId('cheque-kept')).toHaveTextContent(/Chèque · 30,00\s€ · encaissement prévu le 12\/01\/2027/);
  expect(screen.getByTestId('cheque-kept')).toHaveTextContent('à corriger depuis la fiche');
  expect(screen.queryByRole('button', { name: 'CB' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Chèque' })).toBeNull();
  expect(await validate(api.commitDepartureSas)).toEqual(CASES.departureUnchanged.body);
});

test('money added at a reopened check-out is asked on its own', async () => {
  await reopen('departure', 'departureAddedByCard');
  expect(screen.getByText(/Reste à percevoir : 20,00/)).toBeInTheDocument();
  expect(pressed()).toEqual([]);
  clickBtn('CB');
  expect(await validate(api.commitDepartureSas)).toEqual(CASES.departureAddedByCard.body);
});

test('money added and not answered leaves the check-out as it is', async () => {
  await reopen('departure', 'departureAddedNotAnswered');
  expect(await validate(api.commitDepartureSas)).toEqual(CASES.departureAddedNotAnswered.body);
});

test('one cheque for the stay and the complement: each block shows its part, nothing to press', async () => {
  await reopen('arrival', 'arrivalOneCheque');
  const [stay, complement] = screen.getAllByTestId('cheque-kept');
  expect(stay).toHaveTextContent(/604,80/);
  expect(complement).toHaveTextContent(/30,00/);
  ['CB', 'Chèque', 'Pas maintenant'].forEach((name) => expect(screen.queryByRole('button', { name })).toBeNull());
  expect(await validate(api.commitArrivalSas)).toEqual(CASES.arrivalOneCheque.body);
});

test('money added at a reopened check-in is settled with its own method', async () => {
  await reopen('arrival', 'arrivalAddedByCard');
  expect(screen.getByText(/Reste à percevoir : 20,00/)).toBeInTheDocument();
  clickBtn('CB');
  expect(await validate(api.commitArrivalSas)).toEqual(CASES.arrivalAddedByCard.body);
});
