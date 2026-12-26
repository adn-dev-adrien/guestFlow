// specs/site/promo-codes.md rules 1-4 (loop dec3 money-8) — a code whose only use was given back (used 0, not deletable: `everUsed`) opens frozen like the server keeps it.
import React from 'react';
import { screen } from '@testing-library/react';
import promoCodesApi from '../promoCodesApi';
import PromoCodeDialog from '../PromoCodeDialog';
import {
  KINDS, code, matchMediaStub, renderWithShell,
} from './promoCodesFixtures';

vi.mock('../promoCodesApi', () => ({
  default: {
    targets: vi.fn(), generate: vi.fn(), create: vi.fn(), update: vi.fn(),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  matchMediaStub();
  promoCodesApi.targets.mockResolvedValue({ targets: KINDS });
});

const open = (c) => renderWithShell(<PromoCodeDialog open code={c} onClose={() => {}} onSaved={() => {}} />);

test('a code used once then released (used 0, not deletable) is frozen', async () => {
  open(code({ used: 0, deletable: false }));
  expect(await screen.findByText(/Ce code a déjà servi/)).toBeInTheDocument();
  expect(screen.getByLabelText('Pourcentage de remise')).toBeDisabled();
});

test('a code never used (deletable) stays editable', async () => {
  open(code({ used: 0, deletable: true }));
  expect(await screen.findByLabelText('Pourcentage de remise')).toBeEnabled();
  expect(screen.queryByText(/Ce code a déjà servi/)).toBeNull();
});
