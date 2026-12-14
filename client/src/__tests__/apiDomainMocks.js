// Test helper: one `vi.mock` factory written for the retired flat `api` object, served to every domain service
// (client/src/services/<domain>Api.js). Each domain module exposes the same mocked object under its own name, so the
// code under test and the test body keep talking to one set of mocks. The factory runs once, on the first import.
const DOMAINS = ['settings', 'clients', 'catalogue', 'pricing', 'reservations', 'payments', 'finance', 'emails', 'devis', 'calendar', 'dashboard', 'plugins'];

export function apiDomainMocks(factory) {
  let loaded;
  const load = () => {
    // Boxed: a Proxy default answers `then` like any other name and would never settle as a promise value.
    loaded ??= Promise.resolve(factory()).then((module) => ({ api: module.default }));
    return loaded;
  };
  return Object.fromEntries(DOMAINS.map((domain) => [domain, async () => ({ __esModule: true, [`${domain}Api`]: (await load()).api })]));
}
