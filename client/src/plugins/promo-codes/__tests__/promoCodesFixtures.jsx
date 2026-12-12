// Shared fixtures of the promo-codes client suites (not a test file).
import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import DialogProvider from '../../../components/DialogProvider';

export const renderWithShell = (ui) => render(
  <ThemeProvider theme={theme}>
    <MemoryRouter>
      <DialogProvider>{ui}</DialogProvider>
    </MemoryRouter>
  </ThemeProvider>,
);

export const code = (over = {}) => ({
  id: 1,
  code: 'NOEL25',
  mode: 'percent',
  value: 15,
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  startsAt: '2026-12-01 00:00',
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  endsAt: '2026-12-31 23:59',
  maxUses: 50,
  note: 'Newsletter de Noël',
  disabled: false,
  targets: [{ kind: 'lodging', items: 'all' }],
  targetWords: ['Séjours : tous'],
  state: 'active',
  stateLabel: 'Actif',
  used: 12,
  discountCents: 24000,
  deletable: false,
  ...over,
});

export const KINDS = [
  { kind: 'lodging', label: 'Séjours', items: [{ id: 1, label: 'Gîte' }, { id: 2, label: 'Bains' }] },
  { kind: 'session', label: 'Séances de bain', items: [{ id: 3, label: 'Bain nordique' }] },
];

export const matchMediaStub = () => {
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false, media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }));
};
