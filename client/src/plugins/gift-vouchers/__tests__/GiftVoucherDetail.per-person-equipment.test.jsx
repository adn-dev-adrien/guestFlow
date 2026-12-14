// specs/resources/per-person-equipment.md rules 14, 32 — the back office shows the voucher's party in its contents lines (« pour 4 personnes », from the server's shared text) and,
// apart, the equipment line « Personne supplémentaire × 2 » (the server's label, the same on every view).
import React from 'react';
import { screen } from '@testing-library/react';
import GiftVoucherDetail from '../GiftVoucherDetail';
import { detail, renderWithShell } from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({ default: { get: vi.fn(), reveal: vi.fn() } }));
vi.mock('../../../services/dashboardApi', async (importOriginal) => {
  const mod = await importOriginal();
  return { ...mod, dashboardApi: { ...mod.dashboardApi, getToday: vi.fn().mockResolvedValue({ today: '2026-11-15' }) } }; // date-literal-ok: a payload the mocked server answers; the screen only shows it
});

test('rule 14 — the party is read in the contents, the equipment has its own line', () => {
  renderWithShell(<GiftVoucherDetail
    voucher={detail({
      contentLines: ['Bain nordique : 2 h en journée · semaine, pour 4 personnes'],
      contents: { kind: 'resource', people: 4, equipment: { articleRef: 'option:9', label: 'Personne supplémentaire', units: 2 } },
    })}
    onChange={vi.fn()}
  />);
  expect(screen.getByText('Bain nordique : 2 h en journée · semaine, pour 4 personnes')).toBeInTheDocument();
  expect(screen.getByText('Équipement')).toBeInTheDocument();
  expect(screen.getByText('Personne supplémentaire × 2')).toBeInTheDocument();
});

test('rule 17 — a voucher with no equipment shows no equipment line', () => {
  renderWithShell(<GiftVoucherDetail voucher={detail({ contents: { kind: 'resource' } })} onChange={vi.fn()} />);
  expect(screen.queryByText('Équipement')).not.toBeInTheDocument();
});
