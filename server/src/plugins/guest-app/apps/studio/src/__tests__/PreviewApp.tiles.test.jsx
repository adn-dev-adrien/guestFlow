// specs/guest-app/guest-app-local-amenities.md rules 19-20, 26 (R21, 2026-11-28) — the Studio's phone frame draws the home's tiles with the
// guest app's own block: up to six tiles the grid, more than six the endless row, so the preview cannot show a grid guests never get.
import { act, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import PreviewApp, { MESSAGE_SOURCE } from '../preview/PreviewApp';

const KEYS = ['gate', 'wifi', 'shop', 'bath', 'soliomap', 'places', 'booklet', 'contacts'];
const homeWith = (n) => ({
  source: MESSAGE_SOURCE, view: 'home', lang: 'fr', night: false, lodgingName: 'Le gîte', appName: 'Mon séjour', modules: [],
  tiles: KEYS.slice(0, n).map((key) => ({ key, label: key })), soliomapEmbed: false,
});
const send = (data) => act(() => { window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin })); });

describe('PreviewApp — the home tiles', () => {
  it('six tiles: the grid', () => {
    const { container } = render(<PreviewApp />);
    send(homeWith(6));
    expect(container.querySelector('.tiles.n6')).not.toBeNull();
    expect(container.querySelector('.tiles.loop')).toBeNull();
  });

  it('seven tiles: the endless row, as guests get it', () => {
    const { container } = render(<PreviewApp />);
    send(homeWith(7));
    expect(container.querySelector('.tiles.loop')).not.toBeNull();
    expect(container.querySelectorAll('.tiles.loop .tile')).toHaveLength(7 * 5);
  });
});
