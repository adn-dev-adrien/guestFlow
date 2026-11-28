import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DialogProvider, { useToast } from '../DialogProvider';

// specs/payments/reservation-payment-ledger.md rule 77 (loop r1 prod-data-2): a notice on a recorded payment mark (commission far above the
// platform's rate) shows as a WARNING toast, not as a success one.

function Probe() {
  const { showWarning } = useToast();
  return <button type="button" onClick={() => showWarning('Commission de 118,06 €')}>go</button>;
}

test('showWarning draws a warning-severity alert', async () => {
  render(<DialogProvider><Probe /></DialogProvider>);
  await userEvent.click(screen.getByRole('button', { name: 'go' }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Commission de 118,06 €');
  expect(alert.className).toMatch(/MuiAlert-(standard|filled|outlined)Warning|colorWarning/);
});
