/**
 * The `demo` block of `/me` for a demo session (specs/guest-app/guest-app-demo-mode.md rules 8, 24, 27): the choice it is on and the choices the demo sheet offers — the enabled lodgings,
 * then the enabled « Mon bain » spaces (under the sheet's second heading). `target` says which of the two the session shows, so the app knows which moment labels to read.
 */

function buildDemoBlock({ lodgings, bathSpaces }) {
  return (guest) => ({
    demo: {
      moment: guest.session.demoMoment,
      lodgings: lodgings().listEnabled().map((l) => ({ propertyId: l.propertyId, name: l.name })),
      bathSpaces: bathSpaces().listEnabled().map((space) => ({ resourceId: space.resourceId, name: space.name })),
      target: guest.kind === 'session'
        ? { kind: 'session', id: guest.lodging.resourceId }
        : { kind: 'lodging', id: guest.lodging.propertyId },
    },
  });
}

module.exports = { buildDemoBlock };
