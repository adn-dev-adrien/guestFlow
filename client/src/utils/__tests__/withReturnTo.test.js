// specs/emails/guest-email-texts-made-simple.md rule 57 — the state a link passes to say where it comes from.
import withReturnTo from '../withReturnTo';

test('rule 57: the origin is the path, query and hash of the page left', () => {
  expect(withReturnTo({ pathname: '/properties/4', search: '?tab=sejour', hash: '#j7' })).toEqual({ from: '/properties/4?tab=sejour#j7' });
});

test('rule 57: a bare path stays bare', () => {
  expect(withReturnTo({ pathname: '/emails' })).toEqual({ from: '/emails' });
});
