// specs/guest-app/guest-app-link-email.md rules 3-4 — one panel, the same buttons for the stay and the bath: « Partager » / « Copier le lien », « Ouvrir » (new tab), « Régénérer le lien »
// (confirmed first) and « Envoyer par e-mail », whatever the source.
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import AppLinkPanel from '../AppLinkPanel';
import { stayLinkSource, bathLinkSource } from '../appLinkSources';
import guestAppApi from '../guestAppApi';

vi.mock('../guestAppApi', () => ({
  default: {
    getStayLink: vi.fn(), regenerateStayLink: vi.fn(), sendStayLink: vi.fn(), getBathLink: vi.fn(), regenerateBathLink: vi.fn(), sendBathLink: vi.fn(),
  },
}));
const confirm = vi.fn();
vi.mock('../../sdk', () => ({ useAppDialogs: () => ({ confirm }) }));

const STAY = { url: 'https://sejour.example.test/s/AAAA', qrDataUri: 'data:image/png;base64,AAAA', email: 'a@example.test' };
const BATH = { url: 'https://bain.example.test/b/BBBB', qrDataUri: 'data:image/png;base64,BBBB', email: 'b@example.test' };

beforeEach(() => {
  vi.clearAllMocks();
  guestAppApi.getStayLink.mockResolvedValue(STAY);
  guestAppApi.getBathLink.mockResolvedValue(BATH);
  confirm.mockResolvedValue(true);
});

const CASES = [
  ['the stay', () => stayLinkSource(42), STAY, 'QR du lien Mon séjour'],
  ['the bath', () => bathLinkSource(7), BATH, 'QR du lien Mon bain'],
];

test.each(CASES)('%s — the same four buttons around the QR', async (name, make, link, alt) => {
  const source = make();
  render(<AppLinkPanel source={source} />);
  expect(await screen.findByAltText(alt)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Copier le lien|Partager/ })).toBeInTheDocument();
  const open = screen.getByRole('link', { name: 'Ouvrir' });
  expect([open.getAttribute('href'), open.getAttribute('target'), open.getAttribute('rel')]).toEqual([link.url, '_blank', 'noopener noreferrer']);
  expect(screen.getByRole('button', { name: 'Régénérer le lien' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Envoyer par e-mail' })).toBeInTheDocument();
});

test.each(CASES)('%s — « Régénérer le lien » asks first and a declined ask keeps the link', async (name, make, link, alt) => {
  const source = make();
  const regenerate = name === 'the stay' ? guestAppApi.regenerateStayLink : guestAppApi.regenerateBathLink;
  regenerate.mockResolvedValue({ ...link, qrDataUri: 'data:image/png;base64,ZZZZ' });
  render(<AppLinkPanel source={source} />);
  confirm.mockResolvedValueOnce(false);
  fireEvent.click(await screen.findByRole('button', { name: 'Régénérer le lien' }));
  await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Régénérer le lien ?', confirmLabel: 'Régénérer' })));
  expect(regenerate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Régénérer le lien' }));
  await waitFor(() => expect(screen.getByAltText(alt).getAttribute('src')).toBe('data:image/png;base64,ZZZZ'));
});

test('the share button uses the native sheet when the phone has one, else copies the link', async () => {
  const share = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'share', { value: share, configurable: true });
  const { unmount } = render(<AppLinkPanel source={bathLinkSource(7)} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Partager' }));
  expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: BATH.url, title: 'Mon bain' }));
  unmount();
  delete navigator.share;
  render(<AppLinkPanel source={stayLinkSource(42)} />);
  expect(await screen.findByRole('button', { name: 'Copier le lien' })).toBeInTheDocument();
});

test('a link already read by the host is shown without a second read', async () => {
  render(<AppLinkPanel source={bathLinkSource(7)} initialLink={BATH} />);
  expect(await screen.findByAltText('QR du lien Mon bain')).toBeInTheDocument();
  expect(guestAppApi.getBathLink).not.toHaveBeenCalled();
});

test('the host’s fallback is told whether the link is unavailable', async () => {
  guestAppApi.getStayLink.mockRejectedValue(new Error('boom'));
  const fallback = vi.fn(({ unavailable }) => <p>{unavailable ? 'gate-open' : 'gate-folded'}</p>);
  render(<AppLinkPanel source={stayLinkSource(42)} fallback={fallback} />);
  expect(await screen.findByText('gate-open')).toBeInTheDocument();
});
