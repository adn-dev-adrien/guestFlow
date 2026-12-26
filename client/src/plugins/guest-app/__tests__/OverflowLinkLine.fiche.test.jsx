// specs/guest-app/guest-app-party-and-beds.md rule 38 — both fiches show the link between a stay and the reservation of its overflow lodging, in the server's words.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import guestAppApi from '../guestAppApi';
import OverflowLinkLine from '../OverflowLinkLine';

vi.mock('../guestAppApi', () => ({ default: { getOverflowLink: vi.fn() } }));

beforeEach(() => vi.clearAllMocks());
const draw = () => render(<MemoryRouter><OverflowLinkLine reservationId={12} /></MemoryRouter>);

test('rule 38 — the main stay names the linked fiche of the overflow lodging, with a link to it', async () => {
  guestAppApi.getOverflowLink.mockResolvedValue({ link: { kind: 'overflow', reservationId: 40, reservationNumber: '202612040', name: 'Annexe Granja' } });
  draw();
  expect(await screen.findByText('Fiche liée :')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Annexe Granja' })).toHaveAttribute('href', '/reservations/40');
  expect(guestAppApi.getOverflowLink).toHaveBeenCalledWith(12);
});

test('rule 38 — the stay of the overflow lodging points back at the main stay', async () => {
  guestAppApi.getOverflowLink.mockResolvedValue({ link: { kind: 'main', reservationId: 9, reservationNumber: '202612009', name: 'La Granja' } });
  draw();
  expect(await screen.findByText('Séjour principal :')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'La Granja · n° 202612009' })).toHaveAttribute('href', '/reservations/9');
});

test('rule 38 — no link draws nothing', async () => {
  guestAppApi.getOverflowLink.mockResolvedValue({ link: null });
  const { container } = draw();
  await waitFor(() => expect(guestAppApi.getOverflowLink).toHaveBeenCalledTimes(1));
  expect(container).toBeEmptyDOMElement();
});
