// specs/clients/client-purchases-and-merge.md rule 4 — an order opened from a client sheet carries `?from=`: the bar's back button returns there.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { MemoryRouter, Route, Routes } from 'react-router';
import theme from '../../../theme';
import DialogProvider from '../../../components/DialogProvider';
import guestAppApi from '../guestAppApi';
import GuestOrdersPage from '../GuestOrdersPage';

vi.mock('../guestAppApi', () => ({ default: { getOrders: vi.fn(), markDelivered: vi.fn() } }));

function renderAt(url) {
  return render(
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={[url]}>
        <DialogProvider>
          <Routes>
            <Route path="/commandes-app" element={<GuestOrdersPage />} />
            <Route path="*" element={<div data-testid="elsewhere" />} />
          </Routes>
        </DialogProvider>
      </MemoryRouter>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  guestAppApi.getOrders.mockResolvedValue({ orders: [] });
});

test('« Retour » goes back to the page named by ?from=', async () => {
  renderAt(`/commandes-app?order=11&from=${encodeURIComponent('/clients?clientId=42')}`);
  await userEvent.click(await screen.findByRole('button', { name: 'Retour' }));
  expect(await screen.findByTestId('elsewhere')).toBeInTheDocument();
});

test('without ?from=, or with a foreign one, there is no back button', async () => {
  renderAt('/commandes-app?from=https%3A%2F%2Fevil.test');
  await screen.findByText('Commandes clients');
  expect(screen.queryByRole('button', { name: 'Retour' })).not.toBeInTheDocument();
});
