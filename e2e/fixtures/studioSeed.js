// @ts-check
// Seeds for the Studio characterization specs (specs/guest-app/guest-app-studio-subject-interface.md §7). Every spec seeds
// its own lodging / bath through the API, with a name made of its own tag, and finds it again by that name — never by
// position — so specs running side by side never read each other's rows.

const { withRequest, createProperty, createHourlyResource } = require('./apiSeed');

/** A lodging that is in the guest app (« Application clients » on). */
async function createStudioLodging(name, body = {}) {
  const property = await createProperty({ name });
  await withRequest(async (ctx) => {
    const res = await ctx.put(`/api/guest-app/lodgings/${property.id}`, { data: { enabled: true, ...body } });
    if (!res.ok()) throw new Error(`createStudioLodging failed: ${res.status()} ${await res.text()}`);
  });
  return { id: property.id, name };
}

/** A per-hour resource sold outside a stay (the bath), with its « Mon bain » app on. */
async function createStudioBath(name, body = { enabled: true }) {
  const resource = await createHourlyResource({ name, soldOutside: true });
  await withRequest(async (ctx) => {
    const res = await ctx.put(`/api/guest-app/bath-spaces/${resource.id}`, { data: body });
    if (!res.ok()) throw new Error(`createStudioBath failed: ${res.status()} ${await res.text()}`);
  });
  return { id: resource.id, name };
}

/** A GET of the admin API, parsed. */
async function apiGet(path) {
  return withRequest(async (ctx) => {
    const res = await ctx.get(path);
    if (!res.ok()) throw new Error(`GET ${path} failed: ${res.status()}`);
    return res.json();
  });
}

/** A write of the admin API, parsed. */
async function apiSend(method, path, data) {
  return withRequest(async (ctx) => {
    const res = await ctx.fetch(path, { method, data });
    if (!res.ok()) throw new Error(`${method} ${path} failed: ${res.status()} ${await res.text()}`);
    return res.json();
  });
}

module.exports = { createStudioLodging, createStudioBath, apiGet, apiSend };
