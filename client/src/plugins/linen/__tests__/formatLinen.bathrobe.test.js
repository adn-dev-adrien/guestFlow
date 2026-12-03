// specs/linen/bathrobe-stay-option.md rule 16 — on one line, the laundry reads « 3 grandes · 3 petites · 2 tapis · 4 peignoirs ».
import { expect, test } from 'vitest';
import { formatTowels, formatLinenBlock } from '../formatLinen';

test('the bathrobes close the towel line, singular at 1', () => {
  expect(formatTowels({ largeTowels: 3, smallTowels: 3, bathMats: 2, bathrobes: 4 })).toBe('3 grandes · 3 petites · 2 tapis · 4 peignoirs');
  expect(formatTowels({ bathrobes: 1 })).toBe('1 peignoir');
});

test('a block with only bathrobes is not empty, one without any still is', () => {
  expect(formatLinenBlock({ bathrobes: 2 })).toBe('Serviettes : 2 peignoirs');
  expect(formatTowels({ largeTowels: 0, bathrobes: 0 })).toBeNull();
  expect(formatTowels({ largeTowels: 1 })).toBe('1 grande');
});
