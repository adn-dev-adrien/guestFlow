// specs/sas/outside-booking-sas.md rules 11, 12, 35 and specs/resources/outside-booking-fiche-page.md rule 31 — « Options » of the arrival SAS: a suggestion is a switch, the stepper stays inside its bounds, the server's refusal of a
// quantity is shown under its line and blocks « Valider l'arrivée », « Autre article » searches the articles sellable with no stay, a draft line is removed freely.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceArrivalDialog from '../ResourceArrivalDialog';
import { reservationsApi } from '../../../services/reservationsApi';
import { visitPayload, fakeQuote, goToStep } from './arrivalVisitFixtures';

// The arrival dialog reads the plugins' arrival steps (`useSlot`); with no AuthProvider here, no plugin contributes.
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getResourceVisit: vi.fn(),
    quoteResourceVisit: vi.fn(),
    commitResourceVisit: vi.fn(),
    searchResourceVisitArticles: vi.fn(),
    issueResourceBookingInvoice: vi.fn(),
    attachResourceBookingInvoice: vi.fn(),
  },
}));
vi.mock('../../../hooks/usePostalCodeCities', () => ({ default: () => [] }));

beforeEach(() => {
  vi.clearAllMocks();
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload());
  reservationsApi.quoteResourceVisit.mockImplementation(fakeQuote());
});

const open = async () => {
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Options');
  return screen.findByLabelText('Bière locale');
};
const finish = () => screen.getByRole('button', { name: 'Valider et terminer' });
const toRecap = () => goToStep('Récapitulatif');

test('rules 35, 31 — a suggestion is added with its switch: the quote is asked with the extra, its line and « Total options » come from the answer', async () => {
  fireEvent.click(await open());
  await waitFor(() => expect(reservationsApi.quoteResourceVisit).toHaveBeenLastCalledWith(5, expect.objectContaining({ extras: [{ articleRef: 'option:7', quantity: 1, offered: false }] }), expect.anything()));
  const list = await screen.findByRole('list', { name: 'Articles ajoutés' });
  expect(await within(list).findByText('1 × 6,50 € · TVA 20 %')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByText('Total options : 6,50 €')).toBeInTheDocument());
  await toRecap();
  await waitFor(() => expect(screen.getByTestId('remaining')).toHaveTextContent('126,50'));
});

test('rule 12 — « Retirer » and the switch drop an unsaved line; the switch of a line already there is on', async () => {
  const toggle = await open();
  fireEvent.click(toggle);
  await screen.findByText('1 × 6,50 € · TVA 20 %');
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  await waitFor(() => expect(screen.getByText('Aucun article ajouté.')).toBeInTheDocument());
  fireEvent.click(toggle);
  await screen.findByText('1 × 6,50 € · TVA 20 %');
  fireEvent.click(screen.getByRole('button', { name: 'Retirer' }));
  await waitFor(() => expect(toggle).not.toBeChecked());
  await toRecap();
  await waitFor(() => expect(screen.getByTestId('remaining')).toHaveTextContent('120,00'));
});

test('rule 12 — the stepper stops at the article\'s maximum; a quantity typed out of bounds is refused by the server under its line and blocks the commit', async () => {
  fireEvent.click(await open());
  const quantity = await screen.findByRole('textbox', { name: 'Quantité Bière locale' });
  fireEvent.change(quantity, { target: { value: '12' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Un de plus' })).toBeDisabled());
  fireEvent.change(quantity, { target: { value: '13' } });
  expect(await screen.findByText('Quantité : 1 à 12.')).toBeInTheDocument();
  await toRecap();
  await waitFor(() => expect(finish()).toBeDisabled());
  fireEvent.click(screen.getByRole('button', { name: 'Précédent' }));
  fireEvent.change(await screen.findByRole('textbox', { name: 'Quantité Bière locale' }), { target: { value: '3' } });
  await waitFor(() => expect(screen.queryByText('Quantité : 1 à 12.')).toBeNull());
  await toRecap();
  await waitFor(() => expect(finish()).toBeEnabled());
});

test('rule 12 — a quantity that is not a number is a hint, nothing is asked of the server', async () => {
  fireEvent.click(await open());
  const quantity = await screen.findByRole('textbox', { name: 'Quantité Bière locale' });
  // The quotes that carry the payment typed ask whether the invoice can be made (loop t2 B2-7): only the draft's own quotes count here.
  const draftQuotes = () => reservationsApi.quoteResourceVisit.mock.calls.filter(([, body]) => !body.payment).length;
  const calls = draftQuotes();
  fireEvent.change(quantity, { target: { value: '2x' } });
  expect(await screen.findByText('Quantité : un nombre entier.')).toBeInTheDocument();
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  expect(draftQuotes()).toBe(calls);
});

test('rule 11 — « Autre article » searches the articles sellable with no stay, grouped by category, and adds the chosen one', async () => {
  reservationsApi.searchResourceVisitArticles.mockImplementation(async (_id, q) => {
    const articles = [
      { articleRef: 'option:9', label: 'Planche apéritive', unitCents: 1400, max: 10, category: 'Restauration' },
      { articleRef: 'option:8', label: 'Limonade', unitCents: 400, max: 12, category: 'Boissons' },
    ].filter((a) => a.label.toLowerCase().includes(q.toLowerCase()));
    return { articles, groups: articles.map((a) => ({ category: a.category, articles: [a] })) };
  });
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Autre article' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Chercher un article' }), { target: { value: 'plan' } });
  const hit = await screen.findByRole('button', { name: /Planche apéritive/ });
  expect(screen.getByText('Restauration')).toBeInTheDocument();
  fireEvent.click(hit);
  await waitFor(() => expect(reservationsApi.quoteResourceVisit).toHaveBeenLastCalledWith(5, expect.objectContaining({ extras: [{ articleRef: 'option:9', quantity: 1, offered: false }] }), expect.anything()));
  expect(reservationsApi.searchResourceVisitArticles).toHaveBeenCalledWith(5, 'plan');
});

test('rule 21 — the commit carries the extras and the total the operator saw', async () => {
  reservationsApi.commitResourceVisit.mockResolvedValue({ visit: visitPayload(), invoice: null });
  fireEvent.click(await open());
  await screen.findByText('1 × 6,50 € · TVA 20 %');
  await toRecap();
  await waitFor(() => expect(finish()).toBeEnabled());
  fireEvent.click(finish());
  await waitFor(() => expect(reservationsApi.commitResourceVisit).toHaveBeenCalled());
  const body = reservationsApi.commitResourceVisit.mock.calls[0][1];
  expect(body.extras).toEqual([{ articleRef: 'option:7', quantity: 1, offered: false }]);
  expect(body.acceptedTotalCents).toBe(12650);
});
