// specs/design-system/ds-components.md rule 29 — switches, clickable chips, inline links and the sidebar rows reach 44 px on touch.
import theme from '../../theme';
import { COARSE_POINTER, touchHitArea } from '../touchHitArea';

test('rule 29: the switch input, the clickable chip, the link and the list row follow the touch target', () => {
  expect(theme.components.MuiSwitch.styleOverrides.input[COARSE_POINTER]).toMatchObject({ height: 44 });
  expect(theme.components.MuiChip.styleOverrides.clickable).toEqual(touchHitArea);
  expect(theme.components.MuiLink.styleOverrides.root).toEqual(touchHitArea);
  expect(theme.components.MuiListItemButton.styleOverrides.root[COARSE_POINTER]).toEqual({ minHeight: 44 });
});

// specs/design-system/ds-components.md rule 30 (audit R22-C7) — on touch only the height of a switch's input sticks out: its sides stay clipped, so it cannot scroll a container sideways nor take taps meant for the row's text.
test('rule 30: the switch root clips its sides and lets the 44 px height out', () => {
  expect(theme.components.MuiSwitch.styleOverrides.root[COARSE_POINTER]).toEqual({ overflowX: 'clip', overflowY: 'visible' });
  expect(theme.components.MuiSwitch.styleOverrides.input[COARSE_POINTER]).toMatchObject({ height: 44 });
});
