// The operator view of the garage socket as the server words it, and the render both « Prise VE » suites share.
import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import DialogProvider from '../../../components/DialogProvider';

export const jean = { reservationId: 7, guestName: 'Jean Martin', lodgingName: 'Le Gîte' };
export const anna = { reservationId: 8, guestName: 'Anna Roche', lodgingName: 'La Granja' };
export const SILENT = { code: 'EV_HOUSE_SILENT', message: 'La maison ne répond pas : impossible de relever le compteur.' };

export const payerOf = (c, over = {}) => ({
  ...c, sinceLabel: 'depuis 14 h 02', priceLabel: '0,35 € le kWh', energyLabel: '12,3 kWh', amountLabel: '4,31 €', ...over,
});

export const session = { since: 'x', sinceLabel: '18 h 42', fromLabel: 'Depuis le branchement, 18 h 42', movable: true };

export const view = (over = {}) => ({
  configured: true,
  ownerLabel: 'Votre véhicule',
  price: { cents: 35, label: '0,35 € le kWh' },
  socket: { vehicle: 'charging', stateLabel: 'En charge · 7,2 kW', silent: false, indexLabel: '1 234,5 kWh' },
  payer: null,
  candidates: [jean, anna],
  session: null,
  refusal: null,
  ...over,
});

/** `probe.search` follows the URL; `probe.go(path)` navigates inside the app. */
export function renderWith(node, path = '/') {
  const probe = {};
  function Location() {
    probe.search = useLocation().search;
    probe.go = useNavigate();
    return null;
  }
  const utils = render(
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={[path]}>
        <DialogProvider>{node}<Location /></DialogProvider>
      </MemoryRouter>
    </ThemeProvider>,
  );
  return { ...utils, probe };
}
