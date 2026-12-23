// specs/platforms/airbnb-scheduled-messages.md rules 5-10 — the « Messages Airbnb » section: four cards per property, « Copier » stores the text on the
// clipboard and asks the server to remember it, the stale chip, the left-out list, the underlined e-mail lines, no guest host. Fictitious data.
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

const api = vi.hoisted(() => ({ getAirbnbScheduledMessages: vi.fn(), markAirbnbMessageCopied: vi.fn() }));
const showError = vi.hoisted(() => vi.fn());
vi.mock('../../sdk', async () => ({
  api,
  useToast: () => ({ showError }),
  PageTabs: (await vi.importActual('../../../components/PageTabs')).default,
  StatusCard: (await vi.importActual('../../../components/StatusCard')).default,
  ErrorAlert: (await vi.importActual('../../../components/ErrorAlert')).default,
  LoadingState: (await vi.importActual('../../../components/LoadingState')).default,
}));

import ScheduledMessagesSection from '../ScheduledMessagesSection';

const card = (key, over = {}) => ({
  key,
  title: { confirmation: 'Confirmation', j7: 'J-7', j2: 'J-2', j1: 'J+1' }[key],
  schedule: key === 'confirmation' ? "5 minutes après la réservation d'un voyageur" : 'Heure personnalisée · Arrivée · 7 jours avant · 10:00',
  text: `Bonjour [Prénom du voyageur],\nRépondez simplement à ce mail.\nhttps://app.example.com/a/[Code de confirmation] (${key})`,
  leftOut: ['Montant du séjour', 'Paragraphe enfants'],
  emailLines: ['Répondez simplement à ce mail.'],
  state: 'never',
  copiedAt: null,
  textHash: `h-${key}`,
  ...over,
});
const property = (over = {}) => ({
  propertyId: 1, name: 'Gîte', hasStayApp: true, hostSet: true, messages: ['confirmation', 'j7', 'j2', 'j1'].map((k) => card(k)), ...over,
});

let writeText;
beforeEach(() => {
  writeText = vi.fn().mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
afterEach(() => vi.clearAllMocks());

test('four cards, each titled by its message and the Airbnb schedule to pick, with the text, the left-out list and a « Jamais copié » chip', async () => {
  api.getAirbnbScheduledMessages.mockResolvedValue({ properties: [property()] });
  render(<ScheduledMessagesSection />);
  expect(await screen.findByText("Confirmation · 5 minutes après la réservation d'un voyageur")).toBeInTheDocument();
  expect(screen.getByText('J-7 · Heure personnalisée · Arrivée · 7 jours avant · 10:00')).toBeInTheDocument();
  expect(screen.getAllByText('Jamais copié')).toHaveLength(4);
  expect(screen.getAllByText('Montant du séjour, Paragraphe enfants')).toHaveLength(4);
  expect(screen.getAllByRole('button', { name: 'Copier' })).toHaveLength(4);
  expect(screen.getAllByText('[Prénom du voyageur]')[0].tagName).toBe('MARK');
});

test('rule 8: the line meant for an e-mail is flagged « À adapter »', async () => {
  api.getAirbnbScheduledMessages.mockResolvedValue({ properties: [property()] });
  render(<ScheduledMessagesSection />);
  expect((await screen.findAllByText(/À adapter : on répond dans la conversation Airbnb/)).length).toBe(4);
});

test('« Copier » puts the text on the clipboard, tells the server, then reloads the cards', async () => {
  api.getAirbnbScheduledMessages
    .mockResolvedValueOnce({ properties: [property()] })
    .mockResolvedValue({ properties: [property({ messages: [card('confirmation'), card('j7', { state: 'copied' }), card('j2'), card('j1')] })] });
  api.markAirbnbMessageCopied.mockResolvedValue({ copiedAt: new Date().toISOString() });
  render(<ScheduledMessagesSection />);
  const j7 = (await screen.findByText(/^J-7 ·/)).closest('.MuiCard-root');
  await userEvent.click(within(j7).getByRole('button', { name: 'Copier' }));
  expect(writeText).toHaveBeenCalledWith(card('j7').text);
  expect(api.markAirbnbMessageCopied).toHaveBeenCalledWith(1, 'j7', 'h-j7');
  await waitFor(() => expect(screen.getByText('Copié')).toBeInTheDocument());
});

test('« Copier » refused (text changed since the page opened) says so and does not read « Copié ✓ »', async () => {
  api.getAirbnbScheduledMessages.mockResolvedValue({ properties: [property()] });
  api.markAirbnbMessageCopied.mockRejectedValue(new Error('Le texte a changé depuis l’ouverture de la page : recharger puis recopier.'));
  render(<ScheduledMessagesSection />);
  const j7 = (await screen.findByText(/^J-7 ·/)).closest('.MuiCard-root');
  await userEvent.click(within(j7).getByRole('button', { name: 'Copier' }));
  await waitFor(() => expect(showError).toHaveBeenCalledWith('Le texte a changé depuis l’ouverture de la page : recharger puis recopier.'));
  expect(within(j7).getByRole('button', { name: 'Copier' })).toBeInTheDocument();
});

test('rule 10: a card whose text changed since the copy shows « À recopier dans Airbnb »', async () => {
  api.getAirbnbScheduledMessages.mockResolvedValue({ properties: [property({ messages: [card('confirmation', { state: 'stale' }), card('j7'), card('j2'), card('j1')] })] });
  render(<ScheduledMessagesSection />);
  expect(await screen.findByText('À recopier dans Airbnb')).toBeInTheDocument();
});

test('edge: without the guest host the cards show no text and no « Copier », and the section says why', async () => {
  const messages = ['confirmation', 'j7', 'j2', 'j1'].map((k) => ({ key: k, title: card(k).title, schedule: card(k).schedule, state: 'noHost' }));
  api.getAirbnbScheduledMessages.mockResolvedValue({ properties: [property({ hostSet: false, hasStayApp: false, messages })] });
  render(<ScheduledMessagesSection />);
  expect(await screen.findAllByText('Adresse de l’appli non renseignée')).not.toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'Copier' })).not.toBeInTheDocument();
});

test('edge: a property outside the guest app says the J-7 and J-2 texts have no link', async () => {
  api.getAirbnbScheduledMessages.mockResolvedValue({
    properties: [property({ hasStayApp: false, messages: [card('confirmation', { emailLines: [] }), card('j7', { emailLines: [] }), card('j2', { emailLines: [] }), card('j1', { emailLines: [] })] })],
  });
  render(<ScheduledMessagesSection />);
  expect((await screen.findAllByText(/n’est pas dans l’application clients/)).length).toBe(2);
});

test('two properties: a tab each, the first shown', async () => {
  api.getAirbnbScheduledMessages.mockResolvedValue({ properties: [property(), property({ propertyId: 2, name: 'Chalet' })] });
  render(<ScheduledMessagesSection />);
  await userEvent.click(await screen.findByRole('tab', { name: 'Chalet' }));
  await userEvent.click(within((await screen.findByText(/^J-7 ·/)).closest('.MuiCard-root')).getByRole('button', { name: 'Copier' }));
  expect(api.markAirbnbMessageCopied).toHaveBeenCalledWith(2, 'j7', 'h-j7');
});

test('no Airbnb property: nothing is shown', async () => {
  api.getAirbnbScheduledMessages.mockResolvedValue({ properties: [] });
  const { container } = render(<ScheduledMessagesSection />);
  await waitFor(() => expect(api.getAirbnbScheduledMessages).toHaveBeenCalled());
  await waitFor(() => expect(container).toBeEmptyDOMElement());
});
