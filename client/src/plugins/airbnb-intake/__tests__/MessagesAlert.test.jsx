// specs/platforms/airbnb-scheduled-messages.md rule 13 — the home line for the Airbnb messages to copy again.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import MessagesAlert from '../MessagesAlert';

const attention = { key: 'airbnb-messages', severity: 'todo', count: 2, title: 'Messages Airbnb à recopier : 2', detail: 'Gîte : J-7, J-2' };

test('the card says which messages and opens the plugin page', () => {
  render(<ThemeProvider theme={theme}><MemoryRouter initialEntries={['/']}>
    <Routes>
      <Route path="/" element={<MessagesAlert attention={attention} />} />
      <Route path="/parametres/plugins/airbnb-intake" element={<p>page du plugin</p>} />
    </Routes>
  </MemoryRouter></ThemeProvider>);
  expect(screen.getByText('Gîte : J-7, J-2')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir les messages Airbnb' }));
  expect(screen.getByText('page du plugin')).toBeInTheDocument();
});
