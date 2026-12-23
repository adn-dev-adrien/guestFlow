/**
 * A stored e-mail template rendered as the message a platform sends itself, from its own scheduled messages
 * (specs/platforms/airbnb-scheduled-messages.md rules 6-8). Pure: the property's real context and the platform's markers come in.
 *
 *   - the names of PROPERTY_LEVEL keep the value they have for a real stay of the property;
 *   - a name in `markers` becomes the platform's placeholder (`[Prénom du voyageur]`), and its `has…` condition is true;
 *   - `extraTokens` / `extraFlags` are set as given;
 *   - every other name renders empty / false and is listed in `leftOut` by its French label, so the operator knows the stay itself has to carry it.
 *
 * Returns `{ text, leftOut }`: the subject as the first line, then the body.
 */

const { renderTemplate } = require('../../../shared/emailTemplateRenderer');
const { VARIABLES, FLAGS } = require('./templateTokens');

const PROPERTY_LEVEL = Object.freeze([
  'propertyName', 'propertyWithArticle', 'propertyAddress', 'propertyHook', 'bagList', 'travelLightParagraph', 'localProductsParagraph',
  'addressParagraph', 'parkingLine', 'companyName', 'companyPhone', 'companyEmail', 'senderName', 'cgvUrl',
  'checkInTime', 'checkOutTime', 'arrivalTimeAppParagraph',
]);

// The condition each kept name goes with, when it is not simply `has<Name>`.
const KEPT_FLAGS = Object.freeze({
  travelLightParagraph: 'hasTravelLight', localProductsParagraph: 'hasLocalProducts', companyPhone: 'hasCompanyPhone', cgvUrl: 'hasCgvUrl',
});
const IF_RE = /\{\{\s*#if\s+([a-zA-Z0-9_]+)\s*\}\}/g;

const TOKEN_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
const hasName = (name) => `has${name.charAt(0).toUpperCase()}${name.slice(1)}`;
const labelOf = (name) => (VARIABLES.find((v) => v.name === name) || FLAGS.find((f) => f.name === name) || { label: name }).label;

function renderPlatformMessage({
  template, vars = {}, flags = {}, markers = {}, extraTokens = {}, extraFlags = {}, keep = PROPERTY_LEVEL,
}) {
  const kept = new Set(keep);
  const supplied = new Set([...Object.keys(markers), ...Object.keys(extraTokens)]);
  const keptFlags = new Set(keep.map((name) => KEPT_FLAGS[name] || hasName(name)));
  const markerFlags = new Set(Object.keys(markers).map(hasName));
  const context = {
    vars: {
      ...Object.fromEntries(Object.keys(vars).map((name) => [name, kept.has(name) ? vars[name] : ''])),
      ...markers,
      ...extraTokens,
    },
    flags: {
      ...Object.fromEntries(Object.keys(flags).map((name) => [name, keptFlags.has(name) ? flags[name] : false])),
      ...Object.fromEntries(Object.keys(markers).map((name) => [hasName(name), true])),
      ...extraFlags,
    },
  };
  const { subject, body } = renderTemplate({ subject: template.subject, body: template.body }, context);
  const absent = (name) => !kept.has(name) && !supplied.has(name);
  const namesOf = (source) => new Set([...String(source).matchAll(TOKEN_RE)].map((m) => m[1]));
  const source = `${template.subject}\n${template.body}`;
  // A condition no kept name, marker or caller flag answers is false here: its block goes, and the card says so (rule 7).
  const droppedIfs = [...new Set([...source.matchAll(IF_RE)].map((m) => m[1]))]
    .filter((flag) => !keptFlags.has(flag) && !markerFlags.has(flag) && !(flag in extraFlags) && ![...keep, ...namesOf(source)].some((name) => hasName(name) === flag));
  const leftOut = [...[...namesOf(source)].filter(absent), ...droppedIfs].map(labelOf);
  // A subject built on a left-out name (« À {{arrivalWeekday}}, … ») would read with a hole: it is not the first line then.
  const heading = [...namesOf(template.subject)].some(absent) ? '' : `${subject}\n\n`;
  // A bullet whose value was left out (« - Montant du séjour : ») says nothing: it goes.
  const text = `${heading}${body}`
    .split('\n').filter((line) => !/^\s*-[^:]*:\s*$/.test(line)).map((line) => line.trimEnd()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
  return { text, leftOut: [...new Set(leftOut)] };
}

module.exports = { renderPlatformMessage, PROPERTY_LEVEL };
