// The `api` object the SDK has always handed to plugins: every domain service of the core client merged into one,
// so each method a plugin calls keeps its name (specs/plugins/plugins-phase-1-sdk.md rule 16).
import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import { clientsApi } from '../../services/clientsApi';
import { dashboardApi } from '../../services/dashboardApi';
import { devisApi } from '../../services/devisApi';
import { emailsApi } from '../../services/emailsApi';
import { financeApi } from '../../services/financeApi';
import { paymentsApi } from '../../services/paymentsApi';
import { pluginsApi } from '../../services/pluginsApi';
import { pricingApi } from '../../services/pricingApi';
import { reservationsApi } from '../../services/reservationsApi';
import { settingsApi } from '../../services/settingsApi';

const DOMAINS = [
  settingsApi, clientsApi, catalogueApi, pricingApi, reservationsApi, paymentsApi,
  financeApi, emailsApi, devisApi, calendarApi, dashboardApi, pluginsApi,
];

// Read through the services on every access: a plugin sees the method a service holds now, whatever replaced it since.
export const api = new Proxy({}, {
  get: (_target, name) => {
    for (const domain of DOMAINS) {
      const method = domain[name];
      if (method !== undefined) return method;
    }
    return undefined;
  },
  has: (_target, name) => DOMAINS.some((domain) => name in domain),
  ownKeys: () => [...new Set(DOMAINS.flatMap((domain) => Reflect.ownKeys(domain)))],
  getOwnPropertyDescriptor: (_target, name) => {
    const domain = DOMAINS.find((d) => Object.prototype.hasOwnProperty.call(d, name));
    return domain ? { enumerable: true, configurable: true, writable: true, value: domain[name] } : undefined;
  },
});
