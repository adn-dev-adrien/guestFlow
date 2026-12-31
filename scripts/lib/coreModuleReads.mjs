/**
 * The names a plugin's source reads from the core modules (`coreModule('m')`), for the two that judge them against
 * `coreModules.json`: the census of the SDK (plugins-phase-4-registry.md rule 35) and the core kit (plugin-core-kit.md rule 6).
 * A second-level read (`coreModule('qonto').qontoService.x`) belongs to the object it is read from, not to the contract.
 * Forms read: destructuring, `coreModule('m').x`, a constant holding the module, `require('../sdk').coreModule('m')`, a getter
 * `x = () => [y ||] sdk.coreModule('m')` read as `x().n`, a default parameter or an injected property
 * `x = / x: sdk.coreModule('m')` read as `x.n`.
 */
const MODULE = String.raw`(?:[\w.]+\.|require\([^)]*\)\.)?coreModule\('([^']+)'\)`;
const names = (list) => list.split(',').map((part) => part.trim().split(/[:=\s]/)[0]).filter((name) => /^\w+$/.test(name));

/** Comments name specs (`money.md`), not names of the contract. */
const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

/** → the modules the source asks for. */
export const modulesOf = (text) => [...withoutComments(text).matchAll(/coreModule\('([^']+)'\)/g)].map((m) => m[1]);

/** → [[file, module, name]] for every name the source reads from a core module. */
export function readsOf(file, text) {
  const source = withoutComments(text);
  const out = [];
  for (const m of source.matchAll(new RegExp(String.raw`(?:const|let|var)\s*\{([^}]+)\}\s*=\s*${MODULE}\s*(?=[;\n,)])`, 'g'))) {
    names(m[1]).forEach((name) => out.push([file, m[2], name]));
  }
  for (const m of source.matchAll(new RegExp(String.raw`${MODULE}\.(\w+)`, 'g'))) out.push([file, m[1], m[2]]);
  for (const m of source.matchAll(new RegExp(String.raw`(?:const|let|var)\s+(\w+)\s*=\s*${MODULE}\s*;`, 'g'))) {
    const [, variable, mod] = m;
    for (const u of source.matchAll(new RegExp(String.raw`(?<![\w.])${variable}\.(\w+)`, 'g'))) out.push([file, mod, u[1]]);
    for (const u of source.matchAll(new RegExp(String.raw`\{([^}]+)\}\s*=\s*${variable}\s*;`, 'g'))) names(u[1]).forEach((name) => out.push([file, mod, name]));
  }
  for (const m of source.matchAll(new RegExp(String.raw`(\w+)\s*=\s*\(\)\s*=>\s*(?:\w+\s*\|\|\s*)?${MODULE}`, 'g'))) {
    const [, getter, mod] = m;
    for (const u of source.matchAll(new RegExp(String.raw`(?<![\w.])${getter}\(\)\.(\w+)`, 'g'))) out.push([file, mod, u[1]]);
    for (const u of source.matchAll(new RegExp(String.raw`\{([^}]+)\}\s*=\s*${getter}\(\)`, 'g'))) names(u[1]).forEach((name) => out.push([file, mod, name]));
  }
  for (const m of source.matchAll(new RegExp(String.raw`(?<!(?:const|let|var)\s+)(?<!\w)(\w+)\s*[:=]\s*${MODULE}(?!\s*\.)`, 'g'))) {
    const [, holder, mod] = m;
    for (const u of source.matchAll(new RegExp(String.raw`(?<!\w)${holder}\.(\w+)`, 'g'))) out.push([file, mod, u[1]]);
  }
  return out;
}
