// The alert line sits one row-gap above the buttons on sm+: `row-gap` must come after the constant's `gap` shorthand in the same media block.
import React from 'react';
import { render } from '@testing-library/react';
import { Box } from '@mui/material';
import { STACKED_ACTIONS_SX } from '../FormDialog';

test('row-gap is emitted after the gap shorthand inside the sm media block', () => {
  render(<Box data-testid="b" sx={{ ...STACKED_ACTIONS_SX, flexWrap: { xs: 'nowrap', sm: 'wrap' }, rowGap: { xs: 1, sm: 1 } }} />);
  const css = Array.from(document.querySelectorAll('style')).map((s) => s.textContent + Array.from(s.sheet?.cssRules || []).map((r) => r.cssText).join('')).join('');
  const sm = css.split('@media').filter((b) => /row-gap/.test(b) && /[^-]gap:/.test(b));
  expect(sm.length).toBeGreaterThan(0);
  sm.forEach((b) => expect(b.lastIndexOf('row-gap')).toBeGreaterThan(b.search(/[^-]gap:/)));
});
