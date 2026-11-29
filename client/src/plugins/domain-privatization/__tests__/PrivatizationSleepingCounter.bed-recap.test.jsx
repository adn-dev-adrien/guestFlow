// specs/reservations/multi-property-stays.md rule 5 — the strip carries the server's bed recap beside its sentence: the label, one muted badge per count, the
// extra beds in the honey one. The client adds nothing up; the multi sentence is the server's too.
import React from 'react';
import { render, screen, act, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';

import PrivatizationSleepingCounter from '../PrivatizationSleepingCounter';
import { publishPreview, resetPreview } from '../previewStore';

const ID = 'domain-privatization';
const show = () => render(
  <ThemeProvider theme={theme}>
    <PrivatizationSleepingCounter pluginDrafts={{ [ID]: { plugin: ID, mode: 'multi' } }} placementAnchorId="placement-anchor" />
  </ThemeProvider>,
);
const answer = (data) => act(() => publishPreview({ data, pending: false, failed: false }));

beforeEach(() => resetPreview());

test('the multi sentence and the recap read as the server worded them', () => {
  show();
  answer({
    summary: { ok: true, text: '9 personnes, toutes couchées · 2 logements choisis' },
    bedRecap: {
      text: 'Lits des logements choisis : 5 doubles · 8 simples · 3 lits bébé',
      counts: [{ key: 'doubleBeds', text: '5 doubles' }, { key: 'singleBeds', text: '8 simples' }, { key: 'babyBeds', text: '3 lits bébé' }],
      extraText: null,
    },
  });
  expect(screen.getByRole('button', { name: '9 personnes, toutes couchées · 2 logements choisis' })).toBeInTheDocument();
  const recap = screen.getByTestId('bed-recap');
  expect(within(recap).getByText('Lits des logements choisis :')).toBeInTheDocument();
  ['5 doubles', '8 simples', '3 lits bébé'].forEach((text) => expect(within(recap).getByText(text)).toBeInTheDocument());
});

test('the extra beds of a privatization are a badge of their own', () => {
  show();
  answer({
    summary: { ok: true, text: '14 personnes, toutes couchées · 2 logements occupés' },
    bedRecap: {
      text: 'Lits des logements occupés : 5 doubles',
      counts: [{ key: 'doubleBeds', text: '5 doubles' }],
      extraText: '2 couchages d’appoint',
    },
  });
  expect(within(screen.getByTestId('bed-recap')).getByText('2 couchages d’appoint')).toBeInTheDocument();
});

test('no recap, no recap row', () => {
  show();
  answer({ summary: { ok: true, text: '3 personnes, toutes couchées · 1 logement choisi' } });
  expect(screen.queryByTestId('bed-recap')).toBeNull();
});
