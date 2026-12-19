// specs/planning/planning-two-views.md rule 2 — /calendar opens the « Occupation » view, the query kept.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { CalendarRedirect } from '../../App';

const Where = () => { const l = useLocation(); return <div data-testid="where">{`${l.pathname}${l.search}`}</div>; };

test('/calendar?propertyId=2&year=2026&month=3 becomes /planning?vue=occupation&logement=2&year=2026&month=3', () => {
  render(
    <MemoryRouter initialEntries={['/calendar?propertyId=2&year=2026&month=3']}>
      <Routes><Route path="/calendar" element={<CalendarRedirect />} /><Route path="/planning" element={<Where />} /></Routes>
    </MemoryRouter>,
  );
  expect(screen.getByTestId('where').textContent).toBe('/planning?vue=occupation&logement=2&year=2026&month=3');
});
