// ui-uniformity-10 (loop dec3) — the selected segment of every ToggleButton is filled fir, defined once in the theme.
import fs from 'node:fs';
import path from 'node:path';
import theme from '../theme';

test('the theme fills the selected toggle button with the primary colour', () => {
  const root = theme.components.MuiToggleButton.styleOverrides.root({ theme });
  expect(root['&.Mui-selected']).toEqual({ backgroundColor: theme.palette.primary.main, color: theme.palette.primary.contrastText });
  expect(root['&.Mui-selected:hover'].backgroundColor).toBe(theme.palette.primary.dark);
});

test('SegmentedSelect no longer restyles the selected segment itself', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../components/SegmentedSelect.jsx'), 'utf8');
  expect(source).not.toMatch(/Mui-selected/);
});
