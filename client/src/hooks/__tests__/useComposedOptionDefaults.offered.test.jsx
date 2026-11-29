// specs/reservations/multi-property-stays.md rule 17 — a group's defaults are its own pre-selection, and « Comprise » belongs to the line of that property: one article
// offered by La Granja's defaults is offered on La Granja's line, never on Aventura's line of the same article.
import { renderHook } from '@testing-library/react';
import { act } from 'react';

import useComposedOptionDefaults from '../useComposedOptionDefaults';

const MENAGE = 10;
const GROUPS = [
  { propertyId: 1, defaults: [{ optionId: MENAGE, quantity: 1, offered: true }] },
  { propertyId: 2, defaults: [{ optionId: MENAGE, quantity: 1, offered: false }] },
];

function run(groups = GROUPS) {
  let form = { selectedOptions: [] };
  const setForm = (update) => { form = update(form); };
  const view = renderHook((props) => useComposedOptionDefaults({
    composed: true, groups: props.groups, mode: 'multi', leadId: 1, freezeFirstGroups: false, resetKey: 'new', setForm,
  }), { initialProps: { groups } });
  return { view, form: () => form };
}

test('each group\'s default line carries its own « offered »', () => {
  const { form } = run();
  expect(form().selectedOptions.map((l) => [l.propertyId, l.optionId, l.offered])).toEqual([[1, MENAGE, true], [2, MENAGE, false]]);
});

test('a property ticked later brings its own defaults, and the lines already there are left as they are', () => {
  const { view, form } = run([GROUPS[0]]);
  act(() => { view.rerender({ groups: GROUPS }); });
  expect(form().selectedOptions.map((l) => [l.propertyId, l.offered])).toEqual([[1, true], [2, false]]);
});
