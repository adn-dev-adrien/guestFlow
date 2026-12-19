import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import OptionDayCard from '../OptionDayCard';

// specs/planning/planning-two-views.md rules 9, 13 — an option or breakfast occurrence is one line with its « préparé » tick.

const ITEM = {
  reservationId: 1, optionId: 16, title: 'Petit déjeuner', clientName: 'Famille Dupont',
  propertyName: 'Gîte', date: '2026-06-02', time: '08:30', done: false, breakfastPersons: 3,
  coffee: 2, tea: 1, pastries: 3, bread: 1.5, note: 'Sans gluten',
};

test('the breakfast shows its headcount on the line and its drinks, food and note in the detail', () => {
  render(<OptionDayCard theme="breakfast" data={{ items: [ITEM] }} onItemClick={vi.fn()} />);
  expect(screen.getByText('Gîte · Famille Dupont · 3 petits déjeuners')).toBeInTheDocument();
  expect(screen.queryByText('Sans gluten')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  expect(screen.getByText('Café 2, Thé 1')).toBeInTheDocument();
  expect(screen.getByText('Viennoiseries 3, Pain 1,5')).toBeInTheDocument();
  expect(screen.getByText('Sans gluten')).toBeInTheDocument();
});

test('the breakfast preparation opens from the detail with the item', () => {
  const onItemClick = vi.fn();
  render(<OptionDayCard theme="breakfast" data={{ items: [ITEM] }} onItemClick={onItemClick} />);
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la préparation' }));
  expect(onItemClick).toHaveBeenCalledWith(1, ITEM);
});

test('an option with nothing to unfold opens its fiche from the line', () => {
  const onItemClick = vi.fn();
  render(<OptionDayCard data={{ items: [{ ...ITEM, title: 'Bouquet', breakfastPersons: undefined, coffee: 0, tea: 0, pastries: 0, bread: 0, note: '' }] }} onItemClick={onItemClick} />);
  fireEvent.click(screen.getByRole('button', { name: /Bouquet/ }));
  expect(onItemClick).toHaveBeenCalledWith(1, expect.objectContaining({ title: 'Bouquet' }));
});

test('the tick toggles the occurrence and is labelled with the option', () => {
  const onToggleDone = vi.fn();
  render(<OptionDayCard data={{ items: [ITEM] }} onToggleDone={onToggleDone} />);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Marquer comme préparé : Petit déjeuner' }));
  expect(onToggleDone).toHaveBeenCalledWith(ITEM, true);
});

test('a prepared occurrence reads as ticked, and no tick without a handler', () => {
  const { rerender } = render(<OptionDayCard data={{ items: [{ ...ITEM, done: true }] }} onToggleDone={vi.fn()} />);
  expect(screen.getByRole('checkbox', { name: 'Préparé : Petit déjeuner' })).toHaveAttribute('aria-checked', 'true');
  rerender(<OptionDayCard data={{ items: [ITEM] }} />);
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});

test('no items, no line', () => {
  const { container } = render(<OptionDayCard data={{ items: [] }} />);
  expect(container).toBeEmptyDOMElement();
});
