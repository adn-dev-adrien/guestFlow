/**
 * Collects what needs translating (specs/site/translation-catalogue.md rule 1).
 *
 * Nobody types an entry into the catalogue: creating an option puts it there, and this is the pass
 * that notices. It is the only place that decides what is translatable, so what the operator sees in
 * their file is decided here and nowhere else.
 *
 * Deliberately included: **archived** options. Archiving is reversible and retyping a translation is
 * not, so an archived option keeps its entry (rule 6). Only a deleted row loses one, and it loses it
 * because it stops being yielded here.
 */

/** `option:12:title` — the provenance, not the text, so a French edit keeps its translation (rule 4). */
function optionKey(id, field) {
  return `option:${Number(id)}:${field}`;
}

function resourceKey(id) {
  return `resource:${Number(id)}:name`;
}

/**
 * A category has no id — its text IS its identity. Renaming one therefore retires the old entry and
 * opens a new one, which is right: a renamed category is a different category, and its English has to
 * be looked at again anyway.
 */
function categoryKey(text) {
  return `category:${String(text).trim()}`;
}

const CORE_KEY = /^(option|resource|category):/;

/** A key the core spells itself; anything else belongs to a plugin (specs/gift-vouchers/gift-voucher-titles-translated.md rule 2). */
function isCoreKey(entryKey) {
  return CORE_KEY.test(String(entryKey));
}

const reported = new Set();

/**
 * The labels every REGISTERED plugin declared with `ctx.translationSource`, live or not (rule 3). A source that throws, or yields a
 * key outside its plugin's prefix, contributes nothing and is reported in `keptPrefixes`: the model then leaves that plugin's
 * existing entries alone (rule 4). The error is logged once per source, without the labels.
 *
 * @returns {{sources: Array, keptPrefixes: string[]}}
 */
function collectPluginSources(registry = require('../plugins/sdk/registry'), logger = console) {
  const sources = [];
  const keptPrefixes = [];
  for (const record of registry.all()) {
    const prefix = `${record.id}:`;
    for (const declared of record.translationSources || []) {
      try {
        const rows = declared.collect();
        const yielded = [];
        for (const row of rows) {
          if (!row || typeof row.key !== 'string' || !row.key.startsWith(prefix)) {
            throw new Error(`a key outside "${prefix}"`);
          }
          yielded.push({ entryKey: row.key, kind: declared.kind, sourceId: null, sourceText: row.text });
        }
        sources.push(...yielded);
      } catch (err) {
        if (!keptPrefixes.includes(prefix)) keptPrefixes.push(prefix);
        if (!reported.has(declared.kind)) {
          reported.add(declared.kind);
          logger.warn(`[translations] source ${declared.kind} unavailable: ${err.message}`);
        }
      }
    }
  }
  return { sources, keptPrefixes };
}

/** `[{ kind, label }]` of the plugin sources, in registration order — the « Type » column of the file (rule 5). */
function pluginKinds(registry = require('../plugins/sdk/registry')) {
  return registry.all().flatMap((r) => (r.translationSources || []).map((s) => ({ kind: s.kind, label: s.label })));
}

/**
 * Core sources plus every plugin's, with what the model must not remove.
 * @returns {{sources: Array, keep: (entryKey: string) => boolean}}
 */
function collectAll(database) {
  const plugins = collectPluginSources();
  return {
    sources: [...collectSources(database), ...plugins.sources],
    keep: (entryKey) => plugins.keptPrefixes.some((p) => entryKey.startsWith(p)),
  };
}

/**
 * @param {object} database  better-sqlite3 handle
 * @returns {Array<{entryKey,kind,sourceId,sourceText}>} every translatable short label, today
 */
function collectSources(database) {
  const out = [];

  const options = database.prepare('SELECT id, title, description, category FROM options').all();
  for (const o of options) {
    const title = String(o.title == null ? '' : o.title).trim();
    if (title) out.push({ entryKey: optionKey(o.id, 'title'), kind: 'option.title', sourceId: o.id, sourceText: title });
    const description = String(o.description == null ? '' : o.description).trim();
    if (description) {
      out.push({ entryKey: optionKey(o.id, 'description'), kind: 'option.description', sourceId: o.id, sourceText: description });
    }
  }

  // One entry per DISTINCT category, not one per option: « Boissons » is translated once.
  const categories = new Set();
  for (const o of options) {
    const category = String(o.category == null ? '' : o.category).trim();
    if (category) categories.add(category);
  }
  for (const category of categories) {
    out.push({ entryKey: categoryKey(category), kind: 'category', sourceId: null, sourceText: category });
  }

  for (const r of database.prepare('SELECT id, name FROM resources').all()) {
    const name = String(r.name == null ? '' : r.name).trim();
    if (name) out.push({ entryKey: resourceKey(r.id), kind: 'resource.name', sourceId: r.id, sourceText: name });
  }

  return out;
}

module.exports = { collectSources, collectPluginSources, collectAll, pluginKinds, isCoreKey, optionKey, resourceKey, categoryKey };
