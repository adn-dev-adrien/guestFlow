/** `fill('Livret de {name}', { name: 'La Granja' })` — the server's sentences carry `{placeholders}`; the Studio only puts the values in. */
export const fill = (template, vars = {}) => String(template ?? '').replace(/\{(\w+)\}/g, (match, key) => (vars[key] === undefined ? match : String(vars[key])));

/** « A, B et C » — a list of names as the server's sentences take it (`{names}`). */
export const joinNames = (names) => names.join(', ');
