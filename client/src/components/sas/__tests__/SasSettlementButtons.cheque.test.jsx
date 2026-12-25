// specs/payments/cheque-planned-bank-date.md rules 1, 3 — « CB » and « Chèque » at the SAS, the planned date under « Chèque ».
import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import SasSettlementButtons from '../SasSettlementButtons';

const dropped = vi.fn();
function Host() {
  const [mode, setMode] = useState('defer');
  const [date, setDate] = useState(null);
  const [number, setNumber] = useState('');
  const onDate = (value) => { if (value === null) dropped(); setDate(value); };
  return <SasSettlementButtons value={mode} onChange={setMode} showDefer cheque={{ value: date, onChange: onDate, error: '', number, onNumberChange: setNumber }} />;
}
const click = (name) => fireEvent.click(screen.getByRole('button', { name }));

test('two separate buttons; the date appears under « Chèque » only and another choice drops it', () => {
  render(<Host />);
  ['CB', 'Chèque', 'Payé en liquide'].forEach((name) => expect(screen.getByRole('button', { name })).toHaveStyle({ minHeight: '44px' }));
  expect(screen.queryByRole('button', { name: 'CB / Chèque' })).toBeNull();
  click('CB');
  expect(screen.queryByLabelText('Encaissement prévu le')).toBeNull();
  click('Chèque');
  expect(screen.getByLabelText('Encaissement prévu le')).not.toHaveValue('');
  click('CB');
  expect(screen.queryByLabelText('Encaissement prévu le')).toBeNull();
  expect(dropped).toHaveBeenCalled();
});
