// Reads class-gf-rest-proxy.php as text (no PHP runs on the Mac): the ROUTES table, and the body of a method.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROXY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php');

export const proxySource = () => fs.readFileSync(PROXY, 'utf8');

/** The text of `function name(` up to its closing brace at the method's own indentation. */
export function phpFunction(php, name) {
  const start = php.search(new RegExp(`(public|private) function ${name}\\(`));
  if (start < 0) throw new Error(`no function ${name}`);
  return php.slice(start, php.indexOf('\n    }\n', start) + 6);
}

export const fingerprint = (text) => crypto.createHash('sha1').update(text.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 12);

// A PHP array literal made of strings, integers and nested arrays: `['a', 'b' => [1]]` → JS array or object.
function parseArray(src) {
  const tokens = src.match(/'(?:[^'\\]|\\.)*'|=>|[[\],]|\d+|[A-Za-z_:]+/g);
  let i = 0;
  const value = () => {
    const t = tokens[i++];
    if (t === '[') {
      const items = [];
      let keyed = false;
      while (tokens[i] !== ']') {
        let v = value();
        if (tokens[i] === '=>') { i++; keyed = true; items.push([v, value()]); } else items.push(v);
        if (tokens[i] === ',') i++;
      }
      i++;
      return keyed ? Object.fromEntries(items) : items;
    }
    if (t.startsWith("'")) return t.slice(1, -1).replace(/\\(['\\])/g, '$1');
    if (/^\d+$/.test(t)) return Number(t);
    throw new Error(`unexpected PHP token ${t}`);
  };
  return value();
}

/** ROUTES, one entry per line, in the shape of wordpressProxyRoutes.frozen.json. */
export function tableRoutes(php) {
  const table = php.slice(php.indexOf('private const ROUTES = ['), php.indexOf('\n    ];', php.indexOf('private const ROUTES = [')));
  const lines = table.split('\n').slice(1).filter((l) => l.trim());
  return lines.map((line) => {
    const row = parseArray(line.trim().replace(/,$/, ''));
    const [method, route, permission, kind, target, options = {}] = row;
    const entry = { method, route, permission, kind };
    if (kind === 'own') return { ...entry, handler: target };
    entry.upstream = target;
    if (kind === 'read') {
      entry.ttl = typeof options.ttl === 'number' ? { seconds: options.ttl } : { setting: options.ttl, default: tableTtlDefaults(php)[options.ttl] };
      entry.browserAge = options.age || 0;
      entry.query = options.query || [];
    } else if (kind === 'live') {
      entry.headers = { 'Cache-Control': 'no-store' };
    } else {
      entry.fields = options.fields;
      if (options.fields !== '*') entry.relaysProof = true;
    }
    return entry;
  });
}

function tableTtlDefaults(php) {
  return parseArray(php.match(/TTL_DEFAULTS = (\[.*?\]);/)[1]);
}
