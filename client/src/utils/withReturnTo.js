/**
 * withReturnTo — the router `state` a link or a `navigate` call passes to say where it comes from
 * (specs/emails/guest-email-texts-made-simple.md rule 57). Generic: any page with several entry points
 * reads it back with `hooks/useReturnTo`.
 *
 *   <Link to="/x" state={withReturnTo(location)} />
 *   navigate('/x', { state: withReturnTo(location) })
 *
 * @param {{ pathname: string, search?: string, hash?: string }} location  the page being left
 * @returns {{ from: string }}  path, query and hash of that page
 */
export default function withReturnTo(location) {
  const { pathname = '/', search = '', hash = '' } = location || {};
  return { from: `${pathname}${search}${hash}` };
}
