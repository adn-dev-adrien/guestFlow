// specs/guest-app/guest-app-link-email.md rules 5-6 — the panel’s « Envoyer par e-mail » against a source of its own: it never judges an address or a link, it asks, sends once per click and prints
// what the source answers. A new link (regenerated) forgets the previous « Lien envoyé ».
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import AppLinkPanel from '../AppLinkPanel';

const confirm = vi.fn();
vi.mock('../../sdk', () => ({ useAppDialogs: () => ({ confirm }) }));

const source = (over = {}) => ({
  load: vi.fn().mockResolvedValue({ url: 'https://x.example.test/1', qrDataUri: 'data:image/png;base64,AAAA', email: 'c@example.test' }),
  regenerate: vi.fn().mockResolvedValue({ url: 'https://x.example.test/2', qrDataUri: 'data:image/png;base64,BBBB', email: 'c@example.test' }),
  send: vi.fn().mockResolvedValue({ email: 'c@example.test' }),
  lead: 'Une ligne.',
  shareTitle: 'T',
  shareText: 'S',
  qrAlt: 'QR test',
  loadingText: 'Lecture…',
  regenerateMessage: 'Le lien actuel cessera.',
  errorText: () => 'Indisponible.',
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  confirm.mockResolvedValue(true);
});

test('rule 5 — one click, one send, then the success line', async () => {
  const s = source();
  render(<AppLinkPanel source={s} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Envoyer par e-mail' }));
  expect(await screen.findByText('Lien envoyé à c@example.test.')).toBeInTheDocument();
  expect(s.send).toHaveBeenCalledTimes(1);
});

test('rule 5 — the button is inert while the send is under way', async () => {
  let release;
  const s = source({ send: vi.fn(() => new Promise((resolve) => { release = resolve; })) });
  render(<AppLinkPanel source={s} />);
  const send = await screen.findByRole('button', { name: 'Envoyer par e-mail' });
  fireEvent.click(send);
  await waitFor(() => expect(s.send).toHaveBeenCalled());
  expect(send).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(send);
  expect(confirm).toHaveBeenCalledTimes(1);
  release({ email: 'c@example.test' });
  await screen.findByText('Lien envoyé à c@example.test.');
});

test('rule 6 — a refusal shows the words of the source and no success line', async () => {
  const s = source({ send: vi.fn().mockRejectedValue(new Error('Cette séance est annulée.')) });
  render(<AppLinkPanel source={s} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Envoyer par e-mail' }));
  expect(await screen.findByText('Cette séance est annulée.')).toBeInTheDocument();
  expect(screen.queryByText(/Lien envoyé/)).toBeNull();
});

test('rule 5 — a regenerated link starts a clean answer', async () => {
  render(<AppLinkPanel source={source()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Envoyer par e-mail' }));
  await screen.findByText('Lien envoyé à c@example.test.');
  fireEvent.click(screen.getByRole('button', { name: 'Régénérer le lien' }));
  await waitFor(() => expect(screen.queryByText('Lien envoyé à c@example.test.')).toBeNull());
});
