// specs/guest-app/guest-app-heating-control.md (amendment 2026-12-08) rules 16, 21, 22 — the room page's header: the
// degree marks and the named setpoint the server wrote, and the finger reading — the large figure, the eyebrow and the
// facts follow the point read, come back when it closes, and never carry the setpoint.
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, stubApi } from './guestFixtures';
import { heatedHome, heatingOf, homeRoutes } from './heatingFixtures';

let widthSpy;
let heightSpy;
beforeEach(() => {
  widthSpy = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(340);
  heightSpy = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300);
});
afterEach(() => { widthSpy.mockRestore(); heightSpy.mockRestore(); });

const open = async (heating) => {
  stubApi(homeRoutes({ 'GET /home': heatedHome(heating) }));
  renderApp('/domotique/r9');
  await screen.findByText('En direct · 18:42');
  // The host is named by the curve's effect, after the render that shows the live time: wait for it.
  return screen.findByRole('group', { name: 'Température de la pièce sur les 10 dernières heures' });
};
const head = (host) => host.querySelector('.hr-in');

describe('Chauffage — the curve on the room page (rules 16, 21, 22)', () => {
  it('writes the degree marks and names the setpoint on its dashed line', async () => {
    await open();
    expect(await screen.findByText('16°')).toBeInTheDocument();
    expect(screen.getByText('Consigne 20°')).toBeInTheDocument();
  });

  it('while off, the dashed line and its name are gone', async () => {
    await open(heatingOf({ on: false, state: 'frost', stateLabel: 'Hors gel', statusLine: 'Hors gel', curve: { ...heatingOf().curve, setpointY: null, setpointLabel: null } }));
    await screen.findByText('16°');
    expect(screen.queryByText(/^Consigne 20/)).toBeNull();
  });

  it('touching the header shows the point read: its hour, its value, how long ago', async () => {
    const host = await open();
    fireEvent.pointerDown(host, { clientX: 0, pointerId: 1 });
    expect(head(host)).toHaveTextContent('8 h');
    expect(head(host)).toHaveTextContent('12,7°');
    expect(head(host)).toHaveTextContent('il y a 10 h');
    expect(head(host)).not.toHaveTextContent('En direct');
    expect(head(host)).not.toHaveTextContent('min 12,7');
    expect(host.querySelector('[aria-live="polite"]')).toHaveTextContent('8 h, 12,7°');
  });

  it('sliding moves the reading; the last point is « Maintenant · » with the live facts', async () => {
    const host = await open();
    fireEvent.pointerDown(host, { clientX: 0, pointerId: 1 });
    fireEvent.pointerMove(host, { clientX: 150, pointerId: 1 });
    expect(head(host)).toHaveTextContent('13 h');
    expect(head(host)).toHaveTextContent('16,7°');
    fireEvent.pointerMove(host, { clientX: 300, pointerId: 1 });
    expect(head(host)).toHaveTextContent('Maintenant · 18:42');
    expect(head(host)).toHaveTextContent('18,4°');
    expect(head(host)).toHaveTextContent('min 12,7° · max 19,4°');
  });

  it('the setpoint is never part of the reading, nor of the axis row', async () => {
    const host = await open();
    fireEvent.pointerDown(host, { clientX: 90, pointerId: 1 });
    expect(head(host).textContent).not.toMatch(/onsigne/i);
    expect(host.querySelector('.hr-axis').textContent).toBe('il y a 10 hmaintenant');
  });

  it('Escape, or a touch outside the header, brings the live values back', async () => {
    const host = await open();
    fireEvent.pointerDown(host, { clientX: 0, pointerId: 1 });
    fireEvent.keyDown(host, { key: 'Escape' });
    expect(head(host)).toHaveTextContent('En direct · 18:42');
    expect(head(host)).toHaveTextContent('18,4°');
    fireEvent.pointerDown(host, { clientX: 0, pointerId: 1 });
    fireEvent.pointerDown(screen.getByRole('switch', { name: 'Chauffage' }), { pointerId: 1 });
    expect(head(host)).toHaveTextContent('En direct · 18:42');
    expect(host.querySelector('[aria-live="polite"]')).toBeEmptyDOMElement();
  });

  it('rule 16 — the state line is the state, not the setpoint', async () => {
    await open();
    expect(screen.getByText('Chauffe')).toBeInTheDocument();
    expect(screen.queryByText(/20,0 °C/)).toBeNull();
  });

  it('no curve: the header is not touchable', async () => {
    stubApi(homeRoutes({ 'GET /home': heatedHome(heatingOf({ curve: null })) }));
    const { container } = renderApp('/domotique/r9');
    await screen.findByText('18,4');
    expect(container.querySelector('.hr-head')).not.toHaveAttribute('tabindex');
  });
});
