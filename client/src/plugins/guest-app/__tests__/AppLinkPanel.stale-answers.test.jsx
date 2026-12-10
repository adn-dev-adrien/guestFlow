// specs/guest-app/guest-app-link-email.md rules 3-6 — the panel never shows a link read for another record (a late answer or a changed source is ignored, the old link goes while the new one loads),
// the stay source prints the server's own refusal, and the « no address » reason is what the disabled send button is described by.
import React from 'react';
import { render, screen, waitFor, act } from '@testing-library/react';
import { vi } from 'vitest';

import AppLinkPanel from '../AppLinkPanel';
import { stayLinkSource } from '../appLinkSources';
import guestAppApi from '../guestAppApi';

vi.mock('../../sdk', () => ({ useAppDialogs: () => ({ confirm: vi.fn().mockResolvedValue(true) }) }));
vi.mock('../guestAppApi', () => ({ default: { getStayLink: vi.fn() } }));

const link = (n, email = 'c@example.test') => ({ url: `https://x.example.test/${n}`, qrDataUri: `data:image/png;base64,${n}`, email });
const source = (id, load, over = {}) => ({
  load, regenerate: vi.fn(), send: vi.fn(), lead: 'Une ligne.', shareTitle: 'T', shareText: 'S', qrAlt: `QR ${id}`, loadingText: `Lecture ${id}…`, regenerateMessage: 'x', errorText: () => 'Indisponible.', ...over,
});

test('rule 3 — a new source drops the old link while it loads, and the old source’s late answer never lands', async () => {
  let answerA;
  const a = source('A', () => new Promise((resolve) => { answerA = resolve; }));
  const b = source('B', vi.fn().mockResolvedValue(link('B')));
  const { rerender } = render(<AppLinkPanel source={a} />);
  rerender(<AppLinkPanel source={b} />);
  expect(await screen.findByAltText('QR B')).toBeInTheDocument();
  await act(async () => { answerA(link('A')); });
  expect(screen.queryByAltText('QR A')).toBeNull();
  expect(screen.getByAltText('QR B')).toBeInTheDocument();
});

test('rule 3 — while the next source loads, the previous record’s link is not on screen', async () => {
  const a = source('A', vi.fn().mockResolvedValue(link('A')));
  let answerB;
  const b = source('B', () => new Promise((resolve) => { answerB = resolve; }));
  const { rerender } = render(<AppLinkPanel source={a} />);
  await screen.findByAltText('QR A');
  rerender(<AppLinkPanel source={b} />);
  await waitFor(() => expect(screen.queryByAltText('QR A')).toBeNull());
  expect(screen.getByText('Lecture B…')).toBeInTheDocument();
  await act(async () => { answerB(link('B')); });
  expect(await screen.findByAltText('QR B')).toBeInTheDocument();
});

test('rule 6 — « Envoyer par e-mail » is described by the « no address » reason', async () => {
  render(<AppLinkPanel source={source('A', vi.fn().mockResolvedValue(link('A', null)))} />);
  const send = await screen.findByRole('button', { name: 'Envoyer par e-mail' });
  const reason = screen.getByText('Ce client n’a pas d’adresse e-mail.');
  expect(reason.id).toBeTruthy();
  expect(send).toHaveAttribute('aria-describedby', reason.id);
  expect(send).toHaveAccessibleDescription('Ce client n’a pas d’adresse e-mail.');
});

test('rule 3 — the stay source shows the server’s refusal, like the bath’s', async () => {
  guestAppApi.getStayLink.mockRejectedValue(new Error('Ce logement n’est pas dans l’application clients.'));
  render(<AppLinkPanel source={stayLinkSource(5)} />);
  expect(await screen.findByText('Ce logement n’est pas dans l’application clients.')).toBeInTheDocument();
  guestAppApi.getStayLink.mockRejectedValue({});
  expect(stayLinkSource(5).errorText({})).toBe('Le lien « Mon séjour » est indisponible pour ce séjour.');
});
