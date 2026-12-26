// specs/guest-app/guest-app-ev-charging.md rules 4, 7, 13c — « Prise VE »: the payer, one row per possible payer, the session take-back, the house silent.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { MemoryRouter } from 'react-router';
import theme from '../../../theme';
import DialogProvider from '../../../components/DialogProvider';
import guestAppApi from '../guestAppApi';
import EvChargingPage from '../EvChargingPage';

vi.mock('../guestAppApi', () => ({ default: { getEvCharging: vi.fn(), setEvPayer: vi.fn() } }));

const jean = { reservationId: 7, guestName: 'Jean Martin', lodgingName: 'Le Gîte' };
const anna = { reservationId: 8, guestName: 'Anna Roche', lodgingName: 'La Granja' };
const payerOf = (c) => ({
  ...c, sinceLabel: 'depuis 14 h 02', priceLabel: '0,35 € / kWh', energyLabel: '12,3 kWh', amountLabel: '4,31 €',
});
const view = (over = {}) => ({
  configured: true,
  ownerLabel: 'Votre véhicule',
  socket: { stateLabel: 'En charge', silent: false, indexLabel: '1 234,5 kWh' },
  payer: null,
  candidates: [jean],
  session: null,
  refusal: null,
  ...over,
});

function renderPage() {
  return render(
    <ThemeProvider theme={theme}>
      <MemoryRouter><DialogProvider><EvChargingPage /></DialogProvider></MemoryRouter>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  guestAppApi.setEvPayer.mockResolvedValue({});
});

it('one stay in residence: a single « Facturer à » button, and the choice goes to the server', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view());
  renderPage();
  await userEvent.click(await screen.findByRole('button', { name: 'Facturer à Jean Martin · Le Gîte' }));
  expect(guestAppApi.setEvPayer).toHaveBeenCalledWith(7, false);
});

it('several stays: one row each, the current payer shown with its figures', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean), candidates: [jean, anna] }));
  renderPage();
  expect(await screen.findByText('12,3 kWh · 4,31 € · depuis 14 h 02 · 0,35 € / kWh')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Facturer à Votre véhicule' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Anna Roche · La Granja' })).toBeInTheDocument();
});

it('no stay in residence: the sentence replaces the buttons', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ candidates: [] }));
  renderPage();
  expect(await screen.findByText('Aucun séjour en cours : la prise ne peut être facturée à personne.')).toBeInTheDocument();
});

it('a list click during a plug-in session is a normal switch: fromSession stays false, so what the guest charged is kept', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean), candidates: [jean, anna], session: { sinceLabel: 'à 14 h 02', movable: true } }));
  renderPage();
  await userEvent.click(await screen.findByRole('button', { name: 'Anna Roche · La Granja' }));
  expect(guestAppApi.setEvPayer).toHaveBeenCalledWith(8, false);
  await userEvent.click(await screen.findByRole('button', { name: 'Facturer à Votre véhicule' }));
  expect(guestAppApi.setEvPayer).toHaveBeenLastCalledWith(null, false);
});

it('« Ce n’est pas Jean Martin » offers the owner and every other stay in residence, and moves the session (fromSession true)', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean), candidates: [jean, anna], session: { sinceLabel: 'à 14 h 02', movable: true } }));
  renderPage();
  expect(await screen.findByText('Ce n’est pas Jean Martin')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Reprendre pour Jean Martin · Le Gîte' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Reprendre pour Anna Roche · La Granja' }));
  expect(guestAppApi.setEvPayer).toHaveBeenLastCalledWith(8, true);
  await userEvent.click(screen.getByRole('button', { name: 'Reprendre pour Votre véhicule' }));
  expect(guestAppApi.setEvPayer).toHaveBeenLastCalledWith(null, true);
});

it('the house silent: the refusal sits above the single choice « Votre véhicule » while a guest is the payer', async () => {
  const refusal = { code: 'EV_HOUSE_SILENT', message: 'La maison ne répond pas : impossible de relever le compteur.' };
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean), candidates: [jean, anna], refusal }));
  renderPage();
  expect(await screen.findByText(refusal.message)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Facturer à Votre véhicule' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Anna Roche/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Facturer à Votre véhicule' }));
  expect(guestAppApi.setEvPayer).toHaveBeenCalledWith(null, false);
});

it('the house silent with nobody billed: the refusal alone, no « aucun séjour » sentence', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ refusal: { code: 'EV_HOUSE_SILENT', message: 'La maison ne répond pas : impossible de relever le compteur.' } }));
  renderPage();
  expect(await screen.findByText('La maison ne répond pas : impossible de relever le compteur.')).toBeInTheDocument();
  expect(screen.queryByText(/Aucun séjour en cours/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Facturer à/ })).toBeNull();
});

it('after a close the page shows the server’s flags and what to enter by hand', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean), candidates: [jean] }));
  guestAppApi.setEvPayer.mockResolvedValue({
    billed: false, flag: 'meter-reset', notes: ['Compteur incohérent : ligne à saisir à la main'], summary: 'Recharge arrêtée',
  });
  renderPage();
  await userEvent.click(await screen.findByRole('button', { name: 'Facturer à Votre véhicule' }));
  expect(await screen.findByText('Recharge arrêtée · Compteur incohérent : ligne à saisir à la main')).toBeInTheDocument();
});

it('a refused change shows the server’s sentence', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view());
  guestAppApi.setEvPayer.mockRejectedValue(new Error('Ce séjour n’est pas en cours.'));
  renderPage();
  await userEvent.click(await screen.findByRole('button', { name: /Facturer à Jean/ }));
  await waitFor(() => expect(screen.getAllByText('Ce séjour n’est pas en cours.').length).toBeGreaterThan(0));
});
