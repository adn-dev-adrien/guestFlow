// specs/plugins/plugins-list-detail.md rule 13 — inside the Plugins page the draft is kept, so neither the browser « Retour » nor a
// guarded click asks; leaving the page still does. Other pages keep the plain guard.
import React, { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router';
import useDirtyFormGuard from '../useDirtyFormGuard';
import installBackGuard from '../../utils/backGuard';
import { navigateThroughGuard } from '../../utils/guardedNavigation';
import UnsavedChangesDialog from '../../components/UnsavedChangesDialog';

installBackGuard();

function Form({ staysWithin }) {
  const navigate = useNavigate();
  const [value, setValue] = useState('a');
  const guard = useDirtyFormGuard({ draft: value, saved: 'a', navigate, staysWithin });
  return (
    <div>
      <input aria-label="champ" value={value} onChange={(e) => setValue(e.target.value)} />
      <button type="button" onClick={() => navigateThroughGuard(navigate, '/zone/autre')}>autre plugin</button>
      <button type="button" onClick={() => navigateThroughGuard(navigate, '/ailleurs')}>ailleurs</button>
      <UnsavedChangesDialog open={guard.guardDialogOpen} onStay={guard.dismissGuard} onDiscard={guard.confirmLeave} onSaveAndQuit={guard.confirmLeave} />
    </div>
  );
}

const App = ({ staysWithin }) => (
  <BrowserRouter>
    <Routes>
      <Route path="/zone/liste" element={<p>liste</p>} />
      <Route path="/zone/autre" element={<p>autre</p>} />
      <Route path="/ailleurs" element={<p>ailleurs</p>} />
      <Route path="/zone/page" element={<Form staysWithin={staysWithin} />} />
    </Routes>
  </BrowserRouter>
);

async function dirty(staysWithin) {
  window.history.replaceState(null, '', '/zone/liste');
  window.history.pushState(null, '', '/zone/page');
  render(<App staysWithin={staysWithin} />);
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('champ'), 'b');
  return user;
}

afterEach(() => { window.history.replaceState(null, '', '/'); });

test('Back to another address inside the zone does not ask', async () => {
  await dirty('/zone');
  window.history.back();
  expect(await screen.findByText('liste')).toBeInTheDocument();
  expect(screen.queryByText('Modifications non enregistrées')).not.toBeInTheDocument();
});

test('a guarded click inside the zone does not ask; one outside does', async () => {
  const user = await dirty('/zone');
  await user.click(screen.getByText('ailleurs'));
  expect(await screen.findByText('Modifications non enregistrées')).toBeInTheDocument();
  expect(window.location.pathname).toBe('/zone/page');
  await user.click(screen.getByRole('button', { name: 'Rester sur la page' }));
  await user.click(screen.getByText('autre plugin'));
  await waitFor(() => expect(screen.getByText('autre')).toBeInTheDocument());
});

test('without the option, Back asks as before', async () => {
  await dirty(undefined);
  window.history.back();
  expect(await screen.findByText('Modifications non enregistrées')).toBeInTheDocument();
});
