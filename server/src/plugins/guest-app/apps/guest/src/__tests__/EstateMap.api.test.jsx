// specs/guest-app/guest-app-estate-map.md §4.2 — what the Studio asks of the shared map: drafts, dragging, a click on the map, the camera.
import { createRef } from 'react';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import EstateMap from '../components/EstateMap';
import { overviewCamera } from '../utils/estateView';
import { BEES, ESTATE, SHEEP } from './estateFixtures';
import { state } from './fakeMaplibre';

vi.mock('maplibre-gl', () => import('./fakeMaplibre'));

beforeEach(() => { state.maps = []; state.markers = []; });

describe('EstateMap — for the Studio', () => {
  const cards = [SHEEP, { ...BEES, published: false }];

  it('hides drafts unless asked, reports a drag, a map click and the camera, and cleans up', () => {
    const onMove = vi.fn();
    const onMapClick = vi.fn();
    const ref = createRef();
    const view = (props) => <EstateMap ref={ref} cards={cards} center={ESTATE.center} onMove={onMove} onMapClick={onMapClick} {...props} />;
    const { rerender, unmount } = render(view({}));
    expect(screen.queryByRole('button', { name: 'Les abeilles' })).toBeNull();
    rerender(view({ showDrafts: true, draggable: true }));
    expect(screen.getByRole('button', { name: 'Les abeilles' })).toHaveClass('draft');
    const marker = state.markers[0];
    expect(marker.draggable).toBe(true);
    marker.setLngLat([4.7, 45.2]);
    act(() => marker.handlers.dragend());
    expect(onMove).toHaveBeenCalledWith(SHEEP.id, { lat: 45.2, lng: 4.7 });
    act(() => state.maps[0].fire('click', { lngLat: { lat: 45, lng: 4 } }));
    expect(onMapClick).toHaveBeenCalledWith({ lat: 45, lng: 4 });
    expect(ref.current.camera()).toEqual({ zoom: expect.any(Number), bearing: 12, pitch: 34 });
    unmount();
    expect(state.maps[0].remove).toHaveBeenCalled();
  });
});

describe('EstateMap — the point under a viewport position', () => {
  it('unprojects from the map’s own corner, null outside it', () => {
    const ref = createRef();
    render(<EstateMap ref={ref} cards={[]} center={ESTATE.center} />);
    const box = screen.getByRole('region');
    box.getBoundingClientRect = () => ({ left: 100, top: 200, right: 500, bottom: 600 });
    expect(ref.current.pointAt(150, 230)).toEqual({ lng: 50, lat: 30 });
    expect(ref.current.pointAt(99, 230)).toBeNull();
    expect(ref.current.pointAt(150, 601)).toBeNull();
  });
});

describe('overviewCamera — every point framed (rule 5)', () => {
  const eastWest = [{ lat: 45.16, lng: 4.62 }, { lat: 45.16, lng: 4.64 }];

  it('puts the long axis of the points along the long side of the screen', () => {
    expect(Math.abs(overviewCamera(eastWest, { width: 390, height: 800 }).bearing)).toBeCloseTo(90);
    expect(overviewCamera(eastWest, { width: 1200, height: 700 }).bearing).toBeCloseTo(0);
  });

  it('centres between the points, closer on a bigger screen; one point gets the closest view', () => {
    const small = overviewCamera(eastWest, { width: 360, height: 640 });
    expect(small.center[0]).toBeCloseTo(4.63);
    expect(small.center[1]).toBeCloseTo(45.16);
    expect(overviewCamera(eastWest, { width: 800, height: 1200 }).zoom).toBeGreaterThan(small.zoom);
    expect(overviewCamera([eastWest[0]], { width: 360, height: 640 }).zoom).toBe(17.25);
  });
});
