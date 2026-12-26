// ui-uniformity-3 (loop dec3) — the bar row is as tall with no action, a text node or an icon action.
// jsdom does no layout: the test pins the emitted min-height (the Playwright tour measured 48 / 52 / 65 px).
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import PageActionBar from '../PageActionBar';

function rowCss(props) {
  const { unmount } = render(
    <MemoryRouter><ThemeProvider theme={theme}><PageActionBar title="Page" {...props} /></ThemeProvider></MemoryRouter>,
  );
  const row = screen.getByTestId('page-action-bar-row');
  const own = [...row.classList].filter((c) => c.startsWith('css-')).pop();
  const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');
  unmount();
  return new RegExp(`@media \\(min-width:600px\\)\\{\\.${own}\\{[^}]*min-height:64px`).test(css);
}

test.each([
  ['no action', {}],
  ['a labelled node', { actionsBefore: [{ node: <button type="button">Nouveau</button> }] }],
  ['an icon action', { actionsBefore: [{ icon: <span>+</span>, tooltip: 'Ajouter', onClick: () => {} }] }],
])('the row keeps a 64 px minimum from sm with %s', (_name, props) => {
  expect(rowCss(props)).toBe(true);
});
