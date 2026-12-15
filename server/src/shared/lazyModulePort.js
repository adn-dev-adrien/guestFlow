/**
 * A port made of whole modules of a domain above, read at call time: `createModulePort(code, names)` answers `{ wire, <name>... }`.
 * Each `<name>` is a stand-in for the module a composition root wired under that name (`wire({ <name>: () => require(...) })`): reading a
 * property of it reads the real module's, a function bound to the module, so a caller keeps its own call shape and a module can be handed
 * round as a dependency. Nothing is resolved at load: an unwired port throws `<code>_PORT_UNWIRED` where it is first used.
 */
function createModulePort(code, names) {
  let impl = null;

  function wire(modules) {
    impl = modules;
  }

  function moduleOf(name) {
    if (!impl) throw new Error(`${code}_PORT_UNWIRED: db/bootstrap.js wires it`);
    return impl[name]();
  }

  const stand = (name) => new Proxy({}, {
    get(_, property) {
      const module = moduleOf(name);
      const value = module[property];
      return typeof value === 'function' ? value.bind(module) : value;
    },
    has: (_, property) => property in moduleOf(name),
  });

  return { wire, ...Object.fromEntries(names.map((name) => [name, stand(name)])) };
}

module.exports = { createModulePort };
