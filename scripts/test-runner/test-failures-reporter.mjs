/** A `node --test` reporter: one JSON line per failure, `{ name, nesting, type }` (`publish-plugin.mjs`, specs/plugins/plugin-repositories.md rule 6b). */
export default async function* failures(source) {
  for await (const { type, data } of source) {
    if (type === 'test:fail') yield `${JSON.stringify({ name: data.name, nesting: data.nesting, type: data.details?.error?.failureType })}\n`;
  }
}
