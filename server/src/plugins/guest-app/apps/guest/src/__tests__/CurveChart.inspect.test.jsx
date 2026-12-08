// specs/guest-app/guest-app-heating-control.md (amendment 2026-12-08) rules 21, 22 — the generic chart: degree marks and
// a named level drawn from what it is given, and the finger reading (touch → nearest point, slide, outside touch /
// Escape / blur close, ← / →), inert without `onInspect`.
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CurveChart from '../components/CurveChart';

const POINTS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9];
const SERIES = [{ id: 'a', points: POINTS }];

let widthSpy;
let heightSpy;
beforeEach(() => {
  widthSpy = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(340);
  heightSpy = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
});
afterEach(() => { widthSpy.mockRestore(); heightSpy.mockRestore(); });

// The plot is 340 - 40 = 300 px wide, 11 points: one every 30 px.
function setup(props = {}) {
  const onInspect = vi.fn();
  const view = render(
    <div data-testid="host" style={{ position: 'relative' }}>
      <CurveChart series={SERIES} label="Courbe" onInspect={onInspect} {...props} />
      <button type="button">hors du graphique</button>
    </div>,
  );
  return { onInspect, host: screen.getByTestId('host'), ...view };
}
const touch = (host, x) => fireEvent.pointerDown(host, { clientX: x, pointerId: 1 });

describe('CurveChart — drawing', () => {
  it('writes the degree marks and names the level, without any grid line', () => {
    const { container } = setup({ ticks: [{ y: 0.3, label: '16°' }, { y: 0.6, label: '17,5°' }], levels: [{ y: 0.85, label: 'Consigne 20°' }] });
    expect(screen.getByText('16°')).toBeInTheDocument();
    expect(screen.getByText('17,5°')).toBeInTheDocument();
    expect(screen.getByText('Consigne 20°')).toBeInTheDocument();
    expect(container.querySelectorAll('line.cc-level')).toHaveLength(1);
    expect(container.querySelectorAll('line')).toHaveLength(1);
    expect(container.querySelector('path.cc-line')).not.toBeNull();
  });

  it('keeps its curve and fill out of the gutter', () => {
    const { container } = setup();
    expect(container.querySelector('path[fill^="url(#cc-"]').getAttribute('d')).toContain('L300,300');
  });
});

describe('CurveChart — the finger reading (rule 22)', () => {
  it('a touch reads the nearest hourly point, never a value between two', () => {
    const { host, onInspect, container } = setup();
    touch(host, 80);
    expect(onInspect).toHaveBeenLastCalledWith(3);
    touch(host, 91);
    expect(onInspect).toHaveBeenLastCalledWith(3);
    touch(host, 400);
    expect(onInspect).toHaveBeenLastCalledWith(10);
    expect(container.querySelector('line.cc-guide')).not.toBeNull();
    expect(container.querySelector('circle.cc-dot-read')).not.toBeNull();
  });

  it('sliding after the touch moves the reading hour by hour; releasing stops following', () => {
    const { host, onInspect } = setup();
    touch(host, 0);
    expect(onInspect).toHaveBeenLastCalledWith(0);
    fireEvent.pointerMove(host, { clientX: 150, pointerId: 1 });
    expect(onInspect).toHaveBeenLastCalledWith(5);
    fireEvent.pointerMove(host, { clientX: 300, pointerId: 1 });
    expect(onInspect).toHaveBeenLastCalledWith(10);
    fireEvent.pointerUp(host, { pointerId: 1 });
    onInspect.mockClear();
    fireEvent.pointerMove(host, { clientX: 30, pointerId: 1 });
    expect(onInspect).not.toHaveBeenCalled();
  });

  it('a touch outside the host closes it; a touch inside does not', () => {
    const { host, onInspect } = setup();
    touch(host, 150);
    onInspect.mockClear();
    fireEvent.pointerDown(host.querySelector('svg'), { clientX: 10, pointerId: 1 });
    expect(onInspect).not.toHaveBeenCalledWith(null);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'hors du graphique' }), { pointerId: 1 });
    expect(onInspect).not.toHaveBeenCalledWith(null);
    fireEvent.pointerDown(document.body, { pointerId: 1 });
    expect(onInspect).toHaveBeenLastCalledWith(null);
  });

  it('a touch whose target the redraw detached still counts as inside', () => {
    const { host, onInspect } = setup();
    touch(host, 150);
    onInspect.mockClear();
    const svg = host.querySelector('svg');
    const circle = svg.querySelector('circle');
    const event = new MouseEvent('pointerdown', { bubbles: true, composed: true, clientX: 150 });
    circle.addEventListener('pointerdown', () => circle.remove(), { once: true });
    circle.dispatchEvent(event);
    expect(onInspect).not.toHaveBeenCalledWith(null);
  });

  it('Escape closes it, and so does the host losing focus', () => {
    const { host, onInspect } = setup();
    touch(host, 150);
    fireEvent.keyDown(host, { key: 'Escape' });
    expect(onInspect).toHaveBeenLastCalledWith(null);
    onInspect.mockClear();
    touch(host, 150);
    fireEvent.blur(host);
    expect(onInspect).toHaveBeenLastCalledWith(null);
    onInspect.mockClear();
    touch(host, 150);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onInspect).toHaveBeenLastCalledWith(null);
  });

  it('a vertical scroll that took the touch (pointercancel) closes the reading it opened', () => {
    const { host, onInspect } = setup();
    touch(host, 150);
    expect(onInspect).toHaveBeenLastCalledWith(5);
    fireEvent.pointerCancel(host, { pointerId: 1 });
    expect(onInspect).toHaveBeenLastCalledWith(null);
  });

  it('a reload that changes the points closes an open reading', () => {
    const { host, onInspect, rerender } = setup();
    touch(host, 150);
    rerender(
      <div data-testid="host" style={{ position: 'relative' }}>
        <CurveChart series={[{ id: 'a', points: POINTS.slice(0, 6) }]} label="Courbe" onInspect={onInspect} />
        <button type="button">hors du graphique</button>
      </div>,
    );
    expect(onInspect).toHaveBeenLastCalledWith(null);
  });

  it('the host is focusable and ← / → move the reading, starting from the live point', () => {
    const { host, onInspect } = setup();
    expect(host).toHaveAttribute('tabindex', '0');
    expect(host).toHaveAttribute('aria-label', 'Courbe');
    expect(host).toHaveAttribute('role', 'group');
    fireEvent.keyDown(host, { key: 'ArrowLeft' });
    expect(onInspect).toHaveBeenLastCalledWith(9);
    fireEvent.keyDown(host, { key: 'ArrowLeft' });
    expect(onInspect).toHaveBeenLastCalledWith(8);
    fireEvent.keyDown(host, { key: 'ArrowRight' });
    expect(onInspect).toHaveBeenLastCalledWith(9);
    fireEvent.keyDown(host, { key: 'ArrowRight' });
    fireEvent.keyDown(host, { key: 'ArrowRight' });
    expect(onInspect).toHaveBeenLastCalledWith(10);
  });

  it('without onInspect it is inert: not focusable, nothing to read', () => {
    const { host, container } = setup({ onInspect: undefined });
    expect(host).not.toHaveAttribute('tabindex');
    touch(host, 150);
    fireEvent.keyDown(host, { key: 'ArrowLeft' });
    expect(container.querySelector('line.cc-guide')).toBeNull();
  });
});
