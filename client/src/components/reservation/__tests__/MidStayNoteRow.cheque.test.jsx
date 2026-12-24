// specs/payments/cheque-planned-bank-date.md rule 1 — a note paid by cheque reads « Chèque » and its editor cannot turn it into « CB ».
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import MidStayNoteRow from '../MidStayNoteRow';

const note = { id: 'n1', paidDate: '2026-07-11', paidCash: 0, total: 24, lines: [] }; // date-literal-ok: a fixed day handed to the component, nothing compares it with today

test('« Chèque », the edit button off, « Reporter au départ » kept', () => {
  render(<MidStayNoteRow note={note} cheque onCancel={vi.fn()} onAdjust={vi.fn()} />);
  expect(screen.getByText(/Chèque$/)).toBeInTheDocument();
  expect(screen.queryByText(/CB/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Modifier la note' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Reporter au départ' })).toBeEnabled();
});
