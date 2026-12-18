// specs/site/wordpress-connector-lean-pass.md rule 8 — `{id}` and `{ref}` of an upstream path come from the URL's own
// groups: `$request['ref']` would let a `?ref=` query parameter replace what the route pattern matched.
import { phpFunction, proxySource } from './wordpressProxyRoutes';

const forward = phpFunction(proxySource(), 'forward');

test('the table handler fills {id} and {ref} from the URL params only', () => {
  expect(forward).toContain('$request->get_url_params()');
  expect(forward).not.toMatch(/\$request\[['"](id|ref)['"]\]/);
});
