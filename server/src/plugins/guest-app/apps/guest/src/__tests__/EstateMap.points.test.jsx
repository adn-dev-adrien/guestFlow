// specs/guest-app/guest-app-estate-map.md rules 6, 10 — the titles that would cover one another, and the device's own position.
import { createRef } from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import EstateMap from '../components/EstateMap';
import { BEES, ESTATE, SHEEP } from './estateFixtures';
import { state } from './fakeMaplibre';

vi.mock('maplibre-gl', () => import('./fakeMaplibre'));

beforeEach(() => { state.maps = []; state.markers = []; });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('rule 6: a title that would cover another one is hidden, and comes back once there is room', () => {
  let gap = 10;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function box() {
    const pin = this.closest('.est-pin');
    const left = pin && pin.dataset.estateCard === String(BEES.id) ? gap : 0;
    // The photo above, the title 60 px below it.
    const top = this.tagName === 'B' ? 60 : 0;
    return { left, right: left + 80, top, bottom: top + 20 };
  });
  render(<EstateMap cards={[SHEEP, BEES]} center={ESTATE.center} />);
  expect(screen.getByRole('button', { name: 'Les brebis' })).not.toHaveClass('untitled');
  expect(screen.getByRole('button', { name: 'Les abeilles' })).toHaveClass('untitled');
  gap = 200;
  act(() => state.maps[0].fire('moveend'));
  expect(screen.getByRole('button', { name: 'Les abeilles' })).not.toHaveClass('untitled');
});

it('rule 10: the position is drawn on the map and no request carries it; a refusal is told', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const getCurrentPosition = vi.fn((done) => done({ coords: { latitude: 45.17, longitude: 4.64 } }));
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });
  const ref = createRef();
  const onLocateError = vi.fn();
  render(<EstateMap ref={ref} cards={[SHEEP]} center={ESTATE.center} onLocateError={onLocateError} />);
  act(() => ref.current.locate());
  expect(state.markers).toHaveLength(2);
  expect(state.maps[0].flyTo).toHaveBeenLastCalledWith(expect.objectContaining({ center: [4.64, 45.17] }));
  expect(fetch).not.toHaveBeenCalled();
  getCurrentPosition.mockImplementation((done, refuse) => refuse());
  act(() => ref.current.locate());
  expect(onLocateError).toHaveBeenCalled();
  delete navigator.geolocation;
});
