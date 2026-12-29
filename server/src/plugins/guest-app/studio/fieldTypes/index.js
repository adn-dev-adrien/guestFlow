/**
 * The closed catalogue of field types (specs/guest-app/guest-app-studio-subject-interface.md rule 7): one server handler for each type the Studio has a renderer for.
 * Adding a type is a change of the spec, of the Studio and of this catalogue together — never a subject-local widget.
 *
 * A handler: `{ type, saveable, read?(def, frame), props?(def, frame), validate(def, value, frame, path), write?(def, value, frame), ops? }`.
 */

const simple = require('./simple');
const rows = require('./rows');
const moduleList = require('./moduleList');
const hours = require('./hours');
const media = require('./media');
const booklet = require('./booklet');
const shopItems = require('./shopItems');
const homeBlocks = require('./homeBlocks');
const places = require('./places');
const demoLink = require('./demoLink');
const posters = require('./posters');
const bedPlan = require('./bedPlan');
const estateMap = require('./estateMap');

const HANDLERS = Object.freeze([
  ...Object.values(simple), rows, moduleList, hours.weeklyHours, hours.dateExceptions, media.media, media.mediaLibrary, booklet, shopItems, homeBlocks, places, demoLink, posters, bedPlan, estateMap,
]);

const byType = new Map(HANDLERS.map((h) => [h.type, h]));

/** The handler of a type, or `null` for a type this build does not know (a newer declaration). */
const get = (type) => byType.get(type) || null;

rows.bindCatalogue(get);

module.exports = { TYPES: Object.freeze([...byType.keys()]), get };
