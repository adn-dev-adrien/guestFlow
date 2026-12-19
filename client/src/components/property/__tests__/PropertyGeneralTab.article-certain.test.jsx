// specs/settings/settings-fewer-fields.md rule 17 — « Article du nom » is asked only when the server cannot read the article in the name.
import React from 'react';
import { render, screen } from '@testing-library/react';
import PropertyGeneralTab from '../PropertyGeneralTab';

const props = {
  property: { name: 'Le Fournil' }, form: { name: 'Le Fournil', nameArticle: 'au' }, updateField: () => {}, onZeroFocus: () => {}, timeOptions: ['15:00'],
  articleLabels: [{ value: 'au', label: 'au Fournil' }],
};

test('a name that holds its own article shows no select, only what the e-mails will say', () => {
  render(<PropertyGeneralTab {...props} articleCertain />);
  expect(screen.queryByLabelText('Article du nom (e-mails clients)')).toBeNull();
  expect(screen.getByText('Dans les e-mails : « votre séjour au Fournil ».')).toBeInTheDocument();
});

test('a name the server cannot read is asked its article', () => {
  render(<PropertyGeneralTab {...props} form={{ name: 'Sapinière', nameArticle: '' }} articleLabels={[{ value: 'au', label: 'au Sapinière' }, { value: 'à la', label: 'à la Sapinière' }]} articleCertain={false} />);
  expect(screen.getByLabelText('Article du nom (e-mails clients)')).toBeInTheDocument();
});
