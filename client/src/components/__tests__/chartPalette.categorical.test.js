/**
 * specs/design-system/report-grammar.md §3 rule 13 — the categories of a report chart take the theme's chart hues
 * minus the red (kept for alerts), each one a 3:1 mark on white; a series without its own colour gets
 * the n-th one, a dashed one the last-year edge.
 */
import { chart, categoricalColor } from '../../utils/chartColors';
import theme from '../../theme';
import { withColors } from '../TrendChart';

const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
  .reduce((a, x, i) => a + x * [0.2126, 0.7152, 0.0722][i], 0);

test('rule 13 — five hues, no alert red, all ≥ 3:1 on white', () => {
  expect(chart.categorical).toHaveLength(5);
  expect(chart.categorical).not.toContain(theme.palette.error.main);
  chart.categorical.forEach((hex) => {
    expect(chart.series).toContain(hex);
    expect(1.05 / (lum(hex) + 0.05)).toBeGreaterThanOrEqual(3);
  });
  expect(categoricalColor(6)).toBe(chart.categorical[1]);
});

test('rule 13 — default colours: palette order for solid series, last-year edge for dashed, own colour kept', () => {
  const out = withColors([{ key: 'a' }, { key: 'n1', dashed: true }, { key: 'b' }, { key: 'c', color: '#123456' }]);
  expect(out.map((s) => s.color)).toEqual([chart.categorical[0], chart.lastYearEdge, chart.categorical[1], '#123456']);
});

// specs/accounting/finance-dashboard-redesign.md rule 45 (UI/UX review 2026-10-18, proposal 9): every chart colour is a theme token, and the ones that carry information hold
// their contrast on white — 3:1 for a mark (WCAG 1.4.11), 4.5:1 for a tick or a written value (1.4.3).
const contrast = (a, b = '#FFFFFF') => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('finance-dashboard-redesign rule 45 — the palette lives in the theme, under palette.chart', () => {
  expect(theme.palette.chart).toBe(chart);
  expect(chart.current).toBe(theme.palette.primary.main);
});

test('finance-dashboard-redesign rule 45 — marks reach 3:1 on white, ticks and values 4.5:1', () => {
  ['current', 'upcoming', 'lastYearEdge', 'today'].forEach((k) => expect(contrast(chart[k])).toBeGreaterThanOrEqual(3));
  chart.series.forEach((hex) => expect(contrast(hex)).toBeGreaterThanOrEqual(3));
  expect(contrast(chart.tick)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(chart.value)).toBeGreaterThanOrEqual(4.5);
  // The sand bar alone is too light (1.5:1): it is always drawn with its edge, which holds 3:1 on the
  // white around it.
  expect(contrast(chart.lastYear)).toBeLessThan(3);
  expect(contrast(chart.lastYearEdge)).toBeGreaterThanOrEqual(3);
});
