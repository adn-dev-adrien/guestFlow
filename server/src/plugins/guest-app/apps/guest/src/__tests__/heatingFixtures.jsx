// Shared fixtures of the heating suites (specs/guest-app/guest-app-heating-control.md): the `/home` payload as the server
// writes it once the house pre-heated — a room with its heating and its curve, a plain room — and a way to vary the heating.
import { HOME, homeRoutes } from './smartHomeFixtures';

const curve = { points: [0.1, 0.12, 0.2, 0.35, 0.5, 0.62, 0.7, 0.74, 0.76, 0.78, 0.8], setpointY: 0.85, min: '12,7', max: '19,4' };

export const heatingOf = (over = {}) => ({
  pilotable: true,
  on: true,
  setpoint: '20,0',
  setpointValue: 20,
  min: 17,
  max: 22,
  step: 0.5,
  state: 'heat',
  stateLabel: 'Chauffe',
  statusLine: 'Chauffe jusqu’à 20,0 °C',
  editable: true,
  at: '18:42',
  curve,
  ...over,
});

export const heatedHome = (heating = heatingOf(), { plainFirst = false } = {}) => ({
  ...HOME,
  blocks: HOME.blocks.map((b) => {
    if (b.kind !== 'rooms') return b;
    const heated = { id: 'r9', label: 'Chambre Marron', temperature: '18,4', min: '12,7', max: '19,4', humidity: '54 %', state: 'fresh', heating };
    return { ...b, items: plainFirst ? [...b.items, heated] : [heated, ...b.items] };
  }),
});

export { homeRoutes };
