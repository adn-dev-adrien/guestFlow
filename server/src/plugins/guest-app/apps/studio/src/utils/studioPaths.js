/**
 * The Studio's addresses (specs/guest-app/guest-app-studio-subject-interface.md rule 16): `/:slug/:id/:screen[/:sub]` for a subject with instances
 * (`/logement/2/modules`, `/bain/2/infos`, `/logement/2/livret/14`), `/:slug/:screen` for a singleton (`/etablissement/service`). Pure.
 */

export const subjectsOf = (groups) => groups.flatMap((g) => g.subjects.map((s) => ({ ...s, group: g.key })));

/** `/logement/2/livret/14` → `{ subject, id: '2', screen: 'livret', sub: '14' }`; null when the first segment names no subject. */
export function parsePath(pathname, groups) {
  const [slug, ...rest] = pathname.split('/').filter(Boolean);
  const subject = subjectsOf(groups).find((s) => s.slug === slug);
  if (!subject) return null;
  if (subject.singleton) return { subject, id: 'main', screen: rest[0] || null, sub: rest.slice(1).join('/') || null };
  return { subject, id: rest[0] || null, screen: rest[1] || null, sub: rest.slice(2).join('/') || null };
}

export const screenPath = (subject, id, screen) => `/${subject.slug}${subject.singleton ? '' : `/${id}`}/${screen}`;

/** The place the Studio opens on: the first instance of the first `places` subject that is in the app, else the first one there is. */
export function firstPlace(groups) {
  const places = groups.filter((g) => g.key === 'places').flatMap((g) => g.subjects.flatMap((s) => s.instances.map((i) => ({ subject: s, instance: i }))));
  return places.find((p) => p.instance.enabled) || places[0] || null;
}
