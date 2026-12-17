// specs/payments/single-payment-at-check-in.md §3.3 rule 13 — the folded line shows the totals the SERVER sent (the bank movement); the page adds nothing up.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, test } from 'vitest';
import { EncaissementRow } from '../AccountingPage';

const GROUP = { id: '22281:2026-08-31', at: '2026-08-31', cash: false, total: 281.98 }; // date-literal-ok: a payload date shown or grouped, compared with nothing of today
const row = (over = {}) => ({
  reservationId: 22281, propertyName: 'Aventura lodge', client: 'Whiskey Lima', platform: 'direct',
  date: '2026-08-31', kind: 'balance', encaissement: 100, net: 100, commission: null, paymentGroup: GROUP, ...over, // date-literal-ok: a payload date shown or grouped, compared with nothing of today
});

describe('EncaissementRow — a « Paiement unique » line', () => {
  test('renders the group totals of the server, not a sum of its rows', () => {
    const block = {
      group: GROUP,
      rows: [
        row({ groupEncaissement: 281.98, groupNet: 261.98, groupCommission: 20 }),
        row({ kind: 'endOfStayComplement', encaissement: 100, net: 100, groupEncaissement: 281.98, groupNet: 261.98, groupCommission: 20 }),
      ],
    };
    render(<MemoryRouter><table><tbody><EncaissementRow block={block} canOpenReservation={false} onOpen={() => {}} /></tbody></table></MemoryRouter>);
    const line = screen.getAllByRole('row')[0].textContent;
    expect(line).toMatch(/281,98/);
    expect(line).toMatch(/261,98/);
    expect(line).toMatch(/20,00/);
    expect(line).not.toMatch(/200,00/);
  });
});
