// specs/plugins/plugins-list-detail.md rule 2 — the former Intégrations page leads to the plugin page, whichever way an old
// link named the plugin: ?tab=, the #plugin-<id> anchor, or the Google OAuth return; other parameters are kept.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import IntegrationsRedirect from '../IntegrationsRedirect';

function Where() {
  const { pathname, search } = useLocation();
  return <p>{`Ouvert : ${pathname}${search}`}</p>;
}

function open(entry) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/settings/integrations" element={<IntegrationsRedirect />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

test.each([
  ['/settings/integrations?tab=neat', 'Ouvert : /parametres/plugins/neat'],
  ['/settings/integrations#plugin-weather-alerts', 'Ouvert : /parametres/plugins/weather-alerts'],
  ['/settings/integrations?google=connected', 'Ouvert : /parametres/plugins/google-calendar?google=connected'],
  ['/settings/integrations', 'Ouvert : /parametres/plugins'],
])('%s opens %s', (entry, expected) => {
  open(entry);
  expect(screen.getByText(expected)).toBeInTheDocument();
});
