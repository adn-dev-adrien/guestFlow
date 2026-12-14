// The `api` object of the plugin SDK stays a mutable object: what a plugin assigns onto it is read back before the services' methods,
// and deleting it brings the service's method back (specs/plugins/plugins-phase-1-sdk.md rule 16).
import { describe, expect, it } from 'vitest';
import { api } from '../coreApi';
import { clientsApi } from '../../../services/clientsApi';

describe('SDK api object', () => {
  const name = Object.keys(clientsApi)[0];

  it('reads the method of the service that owns it', () => {
    expect(api[name]).toBe(clientsApi[name]);
  });

  it('keeps what a plugin assigns, ahead of the service, without touching the service', () => {
    const original = clientsApi[name];
    const replacement = () => 'replaced';
    api[name] = replacement;
    try {
      expect(api[name]).toBe(replacement);
      expect(name in api).toBe(true);
      expect(clientsApi[name]).toBe(original);
    } finally {
      delete api[name];
    }
    expect(api[name]).toBe(original);
  });

  it('lists a method a plugin added, and forgets it once deleted', () => {
    api.pluginOnlyMethod = () => 1;
    expect(Object.keys(api)).toContain('pluginOnlyMethod');
    delete api.pluginOnlyMethod;
    expect(Object.keys(api)).not.toContain('pluginOnlyMethod');
    expect(api.pluginOnlyMethod).toBeUndefined();
  });
});
