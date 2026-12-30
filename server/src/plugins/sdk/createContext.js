/**
 * `ctx` — everything a plugin may ask of the core (specs/plugins/plugins-phase-1-sdk.md §3.B). `register(ctx)`
 * only DECLARES: nothing it declares runs before the loader mounts, migrates and schedules it, and
 * nothing runs while the plugin is not live.
 */

const registry = require('./registry');
const studioSubjects = require('./studioSubjects');
const eventBus = require('./eventBus');

const { EVENTS, PLUGIN_EMITTABLE } = eventBus;
const coreServices = require('./coreServices');
const articles = require('../../domains/pricing/utils/pricing/articles');
const articleFulfilment = require('../../domains/pricing/utils/pricing/articleFulfilment');
const momentClock = require('../../domains/catalogue/ports/momentClockProvider');

const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);
const PROVIDER_MEMBERS = ['id', 'label', 'errorCode', 'isReady', 'createLink', 'getPayment', 'getLinkStatus', 'cancelLink'];
const PROCESSOR_MEMBERS = ['id', 'isReady', 'priceSync', 'priceLive'];
const CONTRIBUTOR_MEMBERS = ['id', 'priceTypes', 'priceLine'];
const SAS_COMMIT_MEMBERS = ['step', 'validate', 'complementItems', 'write'];
const SCHEDULER_MEMBERS = ['slotsForStay', 'validateSessions'];
const SLOT_AVAILABILITY_MEMBERS = ['slots', 'validate'];
const OUTSIDE_SESSION_APP_MEMBERS = ['urlOf', 'gateSessions'];
const STAY_CODE_RESOLVER_MEMBERS = ['resolve', 'refresh'];
const STAY_CODE_LINK_MEMBERS = ['urlFor'];
const ACCOUNTING_JOURNAL_MEMBERS = ['roleLinesOfMonth'];
const PROMO_CODES_MEMBERS = ['judge', 'hold', 'confirm', 'release', 'activeKinds'];
const RESOURCE_BOOKING_OFFER_MEMBERS = ['freeSlots', 'quote', 'hold', 'release', 'bookOutside', 'limits'];
const HOME_DATA_MEMBERS = ['channel', 'catalog', 'readings', 'series', 'queueCommand', 'command', 'confirmed'];
const ISSUER_MEMBERS = ['id', 'isReady', 'issue', 'findCardBatch', 'attach', 'invoiceStatus'];
const STAY_COMPOSER_MEMBERS = ['compose'];
const STAY_SAVE_MEMBERS = ['normalize', 'validate', 'persist'];
const DEVIS_CONVERSION_MEMBERS = ['refuse', 'carry'];
const PUSH_CHANNEL_KEY = /^[a-z][a-z0-9-]{0,39}$/;

// The web apps of plugins never shadow the core's trees (rule 47).
const WEB_APP_PATH = /^\/[a-z0-9][a-z0-9-]*$/;
const RESERVED_WEB_PATHS = Object.freeze(['/api', '/public', '/uploads', '/plugin-assets', '/login', '/assets']);

// The core's own catalogue prefixes (option:, resource:, category:): a plugin of that id would collide with them.
const CORE_TRANSLATION_PREFIXES = Object.freeze(['option', 'resource', 'category']);

function createContext(id, {
  db, settingsModel, dataDir = null, mailService = null, houseSettings = null, mailLog = null, templates = null,
} = {}) {
  const record = registry.ensure(id);
  const prefix = `[plugin:${id}]`;

  const settings = {
    // [{ key, secret?, internal?, supportLocked?, default?, validate?, afterSave? }] — `supportLocked`: readable, but refused
    // to a support session like a secret (rule 18) — the keys `GET/PUT /api/plugins/:id/settings`
    // accept (rule 7); `validate(value)` returns a French message to refuse a write, or null;
    // `internal`: the plugin's own bookkeeping, refused by the PUT and left out of the GET (SDK 2.17.0);
    // `afterSave(value)` runs once the value is stored (specs/plugins/plugins-phase-p-productisation.md rule 16).
    declare(keys) { record.settings.push(...keys); },
    get(key) {
      const decl = record.settings.find((k) => k.key === key);
      const value = settingsModel().get(id, key, { secret: Boolean(decl && decl.secret) });
      return value === '' && decl && decl.default !== undefined ? decl.default : value;
    },
    set(key, value) {
      const decl = record.settings.find((k) => k.key === key);
      if (!decl) throw new Error(`${prefix} undeclared setting "${key}"`);
      settingsModel().set(id, key, value, { secret: Boolean(decl.secret) });
    },
    // The stored value, untouched — a secret's blob. Used as a cache key, never decrypted.
    raw: (key) => settingsModel().raw(id, key),
  };

  // SDK 2.33.0 — one e-mail that belongs to no stay (a receipt, a ticket): `{ to, subject, text, html?, key, attachments? }` (`attachments`: `[{ filename, content (Buffer), contentType }]`), sent through
  // the operator's own SMTP settings. `key` names the message in the log (never the address). → `{ messageId }`; throws `EMAIL_NOT_CONFIGURED`.
  // SDK 2.39.0 — `letter: true` (with `lang`, `fr` | `en`) dresses the mail as every guest mail of the house (specs/emails/guest-email-branding.md rule 8): the core derives the HTML from
  // `text` — the one source, so `html` is ignored — with the logo, the colours and the night variant of the Settings; the plugin's `attachments` travel beside the logo's.
  // SDK 2.51.0 (specs/emails/outside-stay-email-log.md) — `record: { kind, label, mailKey, saleId?, ficheUrl?, clientLabel?, placeLabel? }`: the CORE writes the row of the « Historique des emails »
  // (sent or failed, then throws as before) and the line of the sale's fiche; a plugin never writes `email_log`. Without `record`, nothing is recorded.
  // `vars` / `flags` of `sendTemplate` may be a function `(usedLang) => ({ vars, flags })` called once the core has chosen the side (a French fallback gets French facts, rule 19).
  // SDK 2.60.0 (specs/emails/session-confirmation-warm-and-calendar.md rules 8-12) — `invitation: { uid, date: 'YYYY-MM-DD', start: 'HH:MM', end: 'HH:MM', attendee: { name, email }, summaryName }` on `sendTemplate`:
  // the CORE builds the calendar invitation (`utils/sessionInvitation`: hours in Europe/Paris, the house's address and GPS position, the reminder, the stable `uid`) from those facts and the facts the
  // mail was rendered with, and sends it with the mail (`text/calendar; method=REQUEST` + the .ics attachment). Absent → no invitation, as before. May be a function `(usedLang) => invitation`,
  // like `vars`: the resource's name is said in the language the mail really leaves in.
  // SDK 2.73.0 (specs/emails/stay-confirmation-calendar-invitation.md rules 9-10) — `invitation: { …, cancel: true, confirmationMailKey }` takes the event of that confirmation back (same `uid`, `METHOD:CANCEL`,
  // SEQUENCE above every request sent), and `ctx.mail.sentCount(mailKey)` tells how many times a recorded message was sent (0 = never; stay-less rows are purged after 30 days, so a plugin must not gate an offer on it).
  // `sendTemplate({ stableKey, to, lang, vars, flags, attachments, record, key, onEnglishMissing, invitation })` renders the stored template of the plugin (`PLUGIN_OF_TEMPLATE`) — the plugin states the
  // facts, the core owns the words — and sends it as a letter: → `{ messageId, sent: true, lang }`, `{ sent: false, skipped: 'disabled' }` when the operator switched the template off (nothing is recorded),
  // throws `ENGLISH_VERSION_MISSING` when `onEnglishMissing` is 'refuse' (the default 'french' sends the French side). `onResend(kind, handler)` declares who sends a recorded kind again:
  // `handler({ mailKey, to, row })` sends with the data as it stands (through `send`/`sendTemplate` with `record`), and refuses with `Object.assign(new Error('<French sentence>'), { refused: true })`.
  const mailLogModule = () => (mailLog ? mailLog() : require('../../domains/emails/utils/outsideStayMailLog'));
  // A recording error never flips a successful send into a failure, nor masks the error the send itself raised.
  const recordAttempt = (entry) => {
    try { mailLogModule().record({ ...entry, ownerPluginId: id }); } catch (error) { console.error(prefix, 'mail history not written:', error && error.message); } // eslint-disable-line no-console
  };
  const failureCode = (error) => (error && error.code === 'EMAIL_NOT_CONFIGURED' ? 'EMAIL_NOT_CONFIGURED' : String((error && error.message) || 'unknown').slice(0, 300));
  const RECORD_KEYS = ['kind', 'label', 'mailKey', 'saleId', 'ficheUrl', 'clientLabel', 'placeLabel', 'automatic'];
  /** Rule 2 — what a plugin may say about its mail: its own kind (never a kind of the core), and only the keys of the contract. */
  function checkedRecord(recordOf) {
    if (!recordOf) return null;
    const text = (value) => typeof value === 'string' && value.trim().length > 0;
    if (!text(recordOf.kind) || !text(recordOf.label) || !text(recordOf.mailKey)) throw new Error(`${prefix} mail.send: record needs a kind, a label and a mailKey`);
    if (require('../../domains/emails/utils/outsideStayMailLog').isCoreKind(recordOf.kind)) throw new Error(`${prefix} mail.send: record.kind ${recordOf.kind} belongs to the core`);
    if (recordOf.saleId != null && !Number.isInteger(Number(recordOf.saleId))) throw new Error(`${prefix} mail.send: record.saleId must be a sale id`);
    return Object.fromEntries(RECORD_KEYS.filter((key) => recordOf[key] !== undefined).map((key) => [key, recordOf[key]]));
  }
  async function deliver({
    to, subject, text, html, key, attachments, letter = false, lang = 'fr', record: recordOf = null, icalEvent = null,
  } = {}, templateId = null) {
    if (typeof to !== 'string' || !to.trim() || typeof subject !== 'string' || !subject.trim() || typeof text !== 'string' || !text.trim()) {
      throw new Error(`${prefix} mail.send needs to, subject and text`);
    }
    const entry = checkedRecord(recordOf);
    let info;
    try {
      const service = mailService ? mailService() : require('../../domains/settings/utils/emailService').createEmailService(require('../../domains/settings/models/settingsModel').decryptedSmtpSettings());
      const own = Array.isArray(attachments) && attachments.length ? attachments : [];
      const message = letter === true
        ? await require('../../domains/emails/utils/guestEmailHtml').guestEmailMessage({
          to, subject, text, lang: lang === 'en' ? 'en' : 'fr', settings: houseSettings ? houseSettings() : require('../../domains/settings/models/settingsModel').read(),
        })
        : { to, subject, text, ...(html ? { html } : {}) };
      const all = [...(message.attachments || []), ...own];
      info = await service.send({ ...message, ...(all.length ? { attachments: all } : {}), ...(icalEvent ? { icalEvent } : {}) });
    } catch (error) {
      if (entry) recordAttempt({ ...entry, templateId, to, subject, text, status: 'failed', errorMessage: failureCode(error) });
      throw error;
    }
    if (entry) recordAttempt({ ...entry, templateId, to, subject, text, status: 'sent' });
    console.log(prefix, `mail sent${key ? ` (${key})` : ''}`); // eslint-disable-line no-console
    return { messageId: (info && info.messageId) || null };
  }
  // The template of a recorded row is the core's to name (`sendTemplate` sets it from the stable key): a plugin cannot pass one here.
  // A plugin never hands a raw calendar part to `send`: the invitation is the core's (`sendTemplate`'s `invitation`).
  const send = ({ icalEvent, ...message } = {}) => deliver(message, null); // eslint-disable-line no-unused-vars
  async function sendTemplate({
    stableKey, to, lang = 'fr', vars = {}, flags = {}, attachments, record: recordOf = null, key, onEnglishMissing = 'french', invitation = null,
  } = {}) {
    const { pluginsOfTemplate } = require('../../domains/emails/utils/defaultEmailTemplatesRegistry');
    if (typeof stableKey !== 'string' || !pluginsOfTemplate(stableKey).includes(id)) throw new Error(`${prefix} mail.sendTemplate: ${stableKey} is not a template of this plugin`);
    const template = (templates ? templates() : require('../../domains/emails/models/emailTemplatesModel')).findByStableKey(stableKey);
    if (!template) throw new Error(`${prefix} mail.sendTemplate: no stored template ${stableKey}`);
    if (!(template.enabled === true || Number(template.enabled) === 1)) return { sent: false, skipped: 'disabled' };
    const settings = houseSettings ? houseSettings() : require('../../domains/settings/models/settingsModel').read();
    const rendered = require('../../domains/emails/utils/outsideMailTemplates').renderOutsideMail(template, {
      lang, vars, flags, onEnglishMissing, settings,
    });
    if (rendered.englishMissing && onEnglishMissing === 'refuse') throw Object.assign(new Error('ENGLISH_VERSION_MISSING'), { code: 'ENGLISH_VERSION_MISSING' });
    // Rules 8-12 — built for the side the mail really leaves in, from the very facts it was rendered with.
    // A re-sent confirmation moves the SAME event, so its SEQUENCE must rise on every send (RFC 5546 §2.1.4): the larger of the earlier sent rows of the
    // message and the seconds since 2026-01-01, a clock that survives the 30-day purge of the e-mail log (session-confirmation-warm-and-calendar rule 9).
    // SDK 2.73.0 (specs/emails/stay-confirmation-calendar-invitation.md rule 9) — `cancel: true` takes the event of a confirmation back (`METHOD:CANCEL`, same `uid`): its
    // sequence counts the confirmations sent, read from the `confirmationMailKey` it names (the cancellation's own `mailKey` is another message), under the same clock floor.
    const { cancel = false, confirmationMailKey = null, ...invitationEvent } = (typeof invitation === 'function' ? invitation(rendered.lang) : invitation) || {};
    const invitationFacts = invitation ? invitationEvent : null;
    const sentAt = new Date();
    const sequenceKey = cancel ? confirmationMailKey : recordOf && recordOf.mailKey;
    const sentRows = invitationFacts && sequenceKey && typeof mailLogModule().sentCount === 'function' ? mailLogModule().sentCount(sequenceKey) : 0;
    const sequence = invitationFacts ? Math.max(sentRows, Math.floor((sentAt.getTime() - Date.UTC(2026, 0, 1)) / 1000)) : 0;
    const icalEvent = invitationFacts ? require('../../domains/reservations/utils/sessionInvitation').buildSessionInvitation({
      lang: rendered.lang,
      now: sentAt,
      settings,
      fromAddress: require('../../shared/emailIdentity').resolveEmailIdentity(settings).fromEmail,
      invitation: { sequence, ...invitationEvent },
      facts: { ...rendered.vars, ...rendered.flags },
      cancel: Boolean(cancel),
    }) : null;
    const done = await deliver({
      to, subject: rendered.subject, text: rendered.text, key, attachments, letter: true, lang: rendered.lang, record: recordOf, icalEvent,
    }, template.id);
    return { ...done, sent: true, lang: rendered.lang };
  }
  function onResend(kind, handler) {
    if (typeof kind !== 'string' || !kind || typeof handler !== 'function') throw new Error(`${prefix} mail.onResend needs a kind and a handler`);
    record.resendHandlers.set(kind, handler);
  }
  const sentCount = (mailKey) => (typeof mailKey === 'string' && mailKey && typeof mailLogModule().sentCount === 'function' ? mailLogModule().sentCount(mailKey) : 0);
  // specs/accounting/stay-invoices.md rule 13 — whether the stored template sends by itself (enabled and « auto »); fails closed. A plugin never mails a guest on its own without asking.
  const autoSends = (stableKey) => require('../../domains/emails/utils/autoSendPolicy').stableKeyAutoSends(templates ? templates() : require('../../domains/emails/models/emailTemplatesModel'), stableKey);
  const mail = Object.freeze({ send, sendTemplate, onResend, sentCount, autoSends });

  return Object.freeze({
    id,
    // A prefix the plugin owns. `public: true` only under /public/ or /connector/ (SDK 2.75.0: signed machine-to-machine
    // connectors, specs/accounting/accounting-receipts-connector.md) — outside the /api guards.
    mount(path, router, { public: isPublic = false } = {}) {
      if (isPublic && !path.startsWith('/public/') && !path.startsWith('/connector/')) throw new Error(`${prefix} public mounts must live under /public/ or /connector/`);
      if (!isPublic && !path.startsWith('/api/')) throw new Error(`${prefix} mounts must live under /api/`);
      record.mounts.push({ path, router, public: isPublic });
    },
    // SDK 2.26.0 (specs/plugins/plugins-phase-1-sdk.md rule 48) — a web app the plugin serves itself: under `path` (one
    // segment of its own, e.g. '/studio') on every host, or on its own `host()` (a hostname, read on each request;
    // null = none yet) at every path. Never under /api, /public, /uploads or /plugin-assets: those stay the core's,
    // on every host. Reached only while the plugin is live.
    webApp({ key, path = null, host = null, handler } = {}) {
      if (!key || typeof key !== 'string') throw new Error(`${prefix} a web app needs a key`);
      if (typeof handler !== 'function') throw new Error(`${prefix} web app "${key}" needs a handler`);
      if (path === null && host === null) throw new Error(`${prefix} web app "${key}" needs a path or a host`);
      if (path !== null && (!WEB_APP_PATH.test(String(path)) || RESERVED_WEB_PATHS.includes(path))) {
        throw new Error(`${prefix} web app "${key}" path must be one segment of its own, like "/studio"`);
      }
      if (host !== null && typeof host !== 'function') throw new Error(`${prefix} web app "${key}" host must be a function`);
      record.webApps.push({ key, path, host, handler });
    },
    // One route under a core prefix, at its full URL (rule 5).
    route(method, path, ...handlers) {
      if (!METHODS.has(method)) throw new Error(`${prefix} unknown method ${method}`);
      if (!path.startsWith('/api/')) throw new Error(`${prefix} routes must live under /api/`);
      record.routes.push({ method, path, handlers });
    },
    // Allowlist entries for a restricted role, matched like enforceRoleAccess's own ({ method, re }
    // on the path below /api) — specs/plugins/plugins-phase-2-hosts.md rule 3. `reception(entries)` is its
    // shorthand from phase 1.
    roleAccess(role, entries) {
      if (!Object.prototype.hasOwnProperty.call(record.roleAccess, role)) throw new Error(`${prefix} unknown role ${role}`);
      record.roleAccess[role].push(...entries);
    },
    reception(entries) { record.roleAccess.reception.push(...entries); },
    // Routes that hand out, create or rotate a secret ({ method: 'GET' | … | '*', re } on the lower-case
    // path below /api, like roleAccess). A support session is refused them
    // (specs/hosting/hosting-h2-account-security.md rule 23).
    secretRoutes(entries) {
      (entries || []).forEach((e) => {
        if (!e || !(e.re instanceof RegExp) || typeof e.method !== 'string') throw new Error(`${prefix} a secret route needs { method, re }`);
      });
      record.secretRoutes.push(...entries);
    },
    // A POST under /api/ that no session reaches — a provider calling back. It bypasses the session,
    // role and read-only guards, so the plugin authenticates it itself (specs/plugins/plugins-phase-3a-online-payment.md rule 12).
    webhook(path, handler) {
      if (!path.startsWith('/api/')) throw new Error(`${prefix} webhooks must live under /api/`);
      record.webhooks.push({ path, handler });
    },
    // The payment provider the core's money path talks to (rule 4). One per instance.
    paymentProvider(provider) {
      PROVIDER_MEMBERS.forEach((m) => {
        if (provider == null || provider[m] == null) throw new Error(`${prefix} payment provider lacks "${m}"`);
      });
      const other = registry.all().find((r) => r.id !== id && r.paymentProvider);
      if (other) throw new Error(`${prefix} a payment provider is already declared by ${other.id}`);
      record.paymentProvider = provider;
    },
    // The quote post-processor (specs/plugins/plugins-phase-3b-neat.md rule 1): its single output is the
    // cancellation insurance unit price. Every bundled plugin registers, installed or not: each record keeps its own
    // processor and the core uses the first LIVE one (`quotePostProcessors.declared`).
    quotePostProcessor(processor) {
      PROCESSOR_MEMBERS.forEach((m) => {
        if (processor == null || processor[m] == null) throw new Error(`${prefix} quote post-processor lacks "${m}"`);
      });
      record.quotePostProcessor = processor;
    },
    // The price-line contributor (specs/plugins/plugins-phase-3c-hourly-resources.md rule 1): it prices the
    // resource lines of its price types, inside the engine's loop. At most one per price type.
    priceLineContributor(contributor) {
      CONTRIBUTOR_MEMBERS.forEach((m) => {
        if (contributor == null || contributor[m] == null) throw new Error(`${prefix} price-line contributor lacks "${m}"`);
      });
      contributor.priceTypes.forEach((type) => {
        const other = registry.all().find((r) => r.id !== id && r.priceLineContributor
          && r.priceLineContributor.priceTypes.includes(type));
        if (other) throw new Error(`${prefix} the "${type}" lines are already priced by ${other.id}`);
      });
      record.priceLineContributor = contributor;
    },
    // SDK 2.30.0 (specs/pricing/pricing-components.md rules 5, 47; plugins-phase-1-sdk rule 54) — a pricing family for the Articles head:
    // `{ id, configSchema, validate(config, request, ctx), price(config, request, ctx), describe(config, line) }`.
    // `ctx.priceLineContributor` stays as the alias of the hourly one. A family id is declared once
    // (DUPLICATE_FAMILY); it prices only while this plugin is live (FAMILY_UNAVAILABLE otherwise).
    articleFamily(familyId, family) {
      articles.registerFamily(familyId, family, { owner: id, isLive: () => registry.isLive(id) });
      record.articleFamilies.push(familyId);
    },
    // SDK 2.26.0 (specs/guest-app/guest-app.md rules 28-31) — the slots of an hourly resource for a stay, read from the
    // resource planning by the plugin that owns it: `slotsForStay(args)` → `{ days }` | null and
    // `validateSessions(args)` → `{ results }` | null, and optionally `orderSupplement(args)` → the evening supplement of sessions an order
    // places on hours the stay already holds (guest-app rule 82). `slotsForStay` and `validateSessions` also take `ignoreSessions: [{ date, start }]` (stored sessions of the stay that
    // the request moves) and `validateSessions` `alreadyHeating` (guest-bath-session-move rules 1-2: no heat-up asked of a session already heating). Also optional: `eveningNeed` / `eveningLines` (what sessions owe in the evening, what
    // a stay's lines bill of it: guest-bath-session-move rules 10-11). One per instance; the core hands it out as
    // `ctx.core.resourceScheduler()`, so a plugin never requires another.
    resourceScheduler(provider) {
      SCHEDULER_MEMBERS.forEach((m) => {
        if (provider == null || typeof provider[m] !== 'function') throw new Error(`${prefix} resource scheduler lacks "${m}"`);
      });
      const other = registry.all().find((r) => r.id !== id && r.resourceScheduler);
      if (other) throw new Error(`${prefix} a resource scheduler is already declared by ${other.id}`);
      record.resourceScheduler = provider;
    },
    // SDK 2.30.0 (specs/pricing/pricing-components.md rule 49) — the downstream booking an article names (`fulfilment: 'hourly-slot'`):
    // `{ reserve(draft, ctx), confirm(hold, line, tx), release(hold, reason) }`. A fulfilment id is declared once (DUPLICATE_FULFILMENT);
    // it is asked only while this plugin is live.
    articleFulfilment(fulfilmentId, adapter) {
      articleFulfilment.register(fulfilmentId, adapter, { owner: id, isLive: () => registry.isLive(id) });
      record.articleFulfilments.push(fulfilmentId);
    },
    // SDK 2.83.0 (specs/options/option-day-evening-prices.md rule 3) — where the evening and the weekend start, for the options priced by moment:
    // `momentOf({ resourceId, date, time })` → `{ band: 'day' | 'evening', period: 'week' | 'weekend' }` or null (`resourceId` null = the default clock).
    // The catalogue and the pricing read it through their own port; one per instance, ignored once the plugin is off.
    momentClock(provider) {
      if (provider == null || typeof provider.momentOf !== 'function') throw new Error(`${prefix} moment clock lacks "momentOf"`);
      momentClock.setMomentClock(provider, { isLive: () => registry.isLive(id) });
    },
    // specs/pricing/hourly-absences.md rule 16 — what this plugin holds booked inside an absence:
    // `({ startAt, endAt }) → { sessions?, orders? }`, each `[{ key, label, detail, url }]`, read-only.
    absenceImpact(provider) {
      if (typeof provider !== 'function') throw new Error(`${prefix} absence impact must be a function`);
      record.absenceImpact = provider;
    },
    // specs/pricing/closures-absences-split.md rule 19 — the plugin's own words of « Fermetures & absences »:
    // `{ order, closures: { stops, goes }, absences: { stops, goes, purposes }, groups: { sessions, orders } }`, every part optional.
    absenceWording(wording) {
      if (wording == null || typeof wording !== 'object') throw new Error(`${prefix} absence wording must be an object`);
      record.absenceWording = wording;
    },
    // SDK 2.30.0 (specs/pricing/pricing-components.md rule 48) — the SlotAvailabilityProvider: `slots(resourceId, range)` and
    // `validate(sessions)`, one per instance, handed out as `ctx.core.slotAvailability()`.
    slotAvailability(provider) {
      SLOT_AVAILABILITY_MEMBERS.forEach((m) => {
        if (provider == null || typeof provider[m] !== 'function') throw new Error(`${prefix} slot availability lacks "${m}"`);
      });
      const other = registry.all().find((r) => r.id !== id && r.slotAvailability);
      if (other) throw new Error(`${prefix} a slot availability provider is already declared by ${other.id}`);
      record.slotAvailability = provider;
    },
    // SDK 2.33.0 (rules 25, 29, 53 of the campaigns spec) — what another plugin may ask of the plugin that owns the outside bookings of an hourly resource,
    // handed out as `ctx.core.resourceBookingOffer()`; one per instance:
    //   freeSlots({ resourceId, from, to, minutes, band? })  → `{ horizonUntil, days: [{ date, slots: [{ start, end }] }] }`, bounded by the resource's horizon; the starts are the slot grid plus those chained to another use (its reset end, or one reset before it — specs/resources/session-start-after-reset.md);
    //   quote({ resourceId, date, start, coveredBand, coveredMinutes, extraMinutes, coveredPeriod?, judgeHeat? }) → the engine's priced breakdown of a session partly covered in advance;
    //     `coveredPeriod: null` is a session with no reference period (no supplement, judged by its own placed price); `judgeHeat: false` (a payment's reading) does not judge the hour by the heating delay;
    //   hold({ resourceId, date, start, end, ref, minutes? }) / release(ref)  a slot held for a few minutes, blocking every availability read;
    //   bookOutside({ ..., atPayment? }) (`atPayment: true` judges the hour by what is booked and by the past, never by the heating delay; a line `{ articleRef, quantity, confirmed: true }` stays sellable outside a stay) → `{ ok: true, bookingId, saleId, announce? }` | `{ ok: false, code, message }`, in one transaction; called inside the caller's own transaction it sends nothing
    //   (the operator's notice would leave before the commit) and returns `announce()` for the caller to run once its outermost transaction has committed (SDK 2.35.0);
    //   limits({ resourceId }) → `{ ok: true, stepMinutes, minMinutes, maxMinutes, maxPeople }` | `{ ok: false, code, message }`: what a session of the resource may ask (SDK 2.35.0);
    //   bookingsIn({ from, to, fromTime?, toTime? }) → `[{ bookingId, resourceId, resourceName, date, start, end, clientName }]`: the outside bookings (no stay) whose day is in [from, to] (with `fromTime` / `toTime`, HH:MM, only those overlapping check-in on `from` → check-out on `to`) — an optional member (SDK 2.41.0);
    //   equipmentFor({ resourceId, people?, count?, customer?, fulfilmentRef?, propertyId? }) → `{ ok: true, units, label, line }` | `{ ok: false, code, message }`: the equipment per person a party owes and its priced fulfilled line (specs/resources/per-person-equipment.md rules 5-7), an optional member (SDK 2.44.0);
    //   `bookOutside` takes `discount?: { cents, label }` (SDK 2.78.0, specs/site/promo-codes.md rule 14): a promo code's discount judged by the caller on `acceptedTotalCents`, shared over the sale's lines;
    //   `bookOutside` takes `billing?: { street, postcode, city, country }` (specs/resources/session-booking-billing-address.md rules 6-7): the address replaces the client record's, the country goes on the booking;
    //   `limits` also answers `equipment: { label, included } | null`, and `bookOutside` takes the equipment as a fulfilment `{ role: 'equipment', ... }` (a prepaid cover names `role: 'equipment'` too).
    // SDK 2.63.0 (specs/guest-app/guest-app-bath-session-access.md rules 3, 13) — the « Mon bain » app of an outside bath session, handed out as `ctx.core.outsideSessionApp()`; one per instance:
    //   urlOf(bookingId) → the guest link of the booking (created on first need), or '' while the app is off for its resource (the confirmation e-mails' `{{sessionAppUrl}}`);
    //   gateSessions({ from, to }) → [{ bookingId, resourceName, firstName, date, start, end }]: the sessions whose space shows the gate, which the gate keys list (rule 13).
    outsideSessionApp(provider) {
      OUTSIDE_SESSION_APP_MEMBERS.forEach((m) => {
        if (provider == null || typeof provider[m] !== 'function') throw new Error(`${prefix} outside session app lacks "${m}"`);
      });
      const other = registry.all().find((r) => r.id !== id && r.outsideSessionApp);
      if (other) throw new Error(`${prefix} an outside session app is already declared by ${other.id}`);
      record.outsideSessionApp = provider;
    },
    // SDK 2.94.0 (specs/platforms/airbnb-scheduled-messages.md §4.1) — the stay a platform's confirmation code names, handed out as `ctx.core.stayCodeResolver()`; one per instance:
    //   resolve(code) → the id of the non-cancelled stay that code names, else null; refresh() → a promise of one pass over the platform's mails (the plugin bounds its own frequency).
    stayCodeResolver(provider) {
      STAY_CODE_RESOLVER_MEMBERS.forEach((m) => {
        if (provider == null || typeof provider[m] !== 'function') throw new Error(`${prefix} stay code resolver lacks "${m}"`);
      });
      const other = registry.all().find((r) => r.id !== id && r.stayCodeResolver);
      if (other) throw new Error(`${prefix} a stay code resolver is already declared by ${other.id}`);
      record.stayCodeResolver = provider;
    },
    // SDK 2.94.0 — the guest's link carrying a confirmation code, handed out as `ctx.core.stayCodeLink()`; one per instance:
    //   urlFor(propertyId, code) → `https://<guest host>/a/<code>`, or '' while the guest host is not set or the property is not in the guest app.
    //   hasBedPlan?(propertyId) → whether the property has a bed plan the guest fills in the app (the platform messages then ask for the beds without a date); optional.
    stayCodeLink(provider) {
      STAY_CODE_LINK_MEMBERS.forEach((m) => {
        if (provider == null || typeof provider[m] !== 'function') throw new Error(`${prefix} stay code link lacks "${m}"`);
      });
      const other = registry.all().find((r) => r.id !== id && r.stayCodeLink);
      if (other) throw new Error(`${prefix} a stay code link is already declared by ${other.id}`);
      record.stayCodeLink = provider;
    },
    // SDK 2.75.0 (specs/accounting/accounting-receipts-connector.md rule 20) — the accounting journal a plugin keeps, handed out as `ctx.core.accountingJournal()`; one per instance:
    //   roleLinesOfMonth({ year, month }) → [{ reservationId, kind, installmentNumber, standaloneKey, paidDate, direction, lines }]: the entries booked on the month, each with the neutral role lines
    //   (`{ role, side, amountCents, vatRate?, vatCents? }`) the journal writes. Read-only.
    accountingJournal(provider) {
      ACCOUNTING_JOURNAL_MEMBERS.forEach((m) => {
        if (provider == null || typeof provider[m] !== 'function') throw new Error(`${prefix} accounting journal lacks "${m}"`);
      });
      const other = registry.all().find((r) => r.id !== id && r.accountingJournal);
      if (other) throw new Error(`${prefix} an accounting journal is already declared by ${other.id}`);
      record.accountingJournal = provider;
    },
    resourceBookingOffer(provider) {
      RESOURCE_BOOKING_OFFER_MEMBERS.forEach((m) => {
        if (provider == null || typeof provider[m] !== 'function') throw new Error(`${prefix} resource booking offer lacks "${m}"`);
      });
      const other = registry.all().find((r) => r.id !== id && r.resourceBookingOffer);
      if (other) throw new Error(`${prefix} a resource booking offer is already declared by ${other.id}`);
      record.resourceBookingOffer = provider;
    },
    // SDK 2.26.0 (specs/guest-app/guest-app.md rule 35) — ({ resourceId, from, to }) → [{ date, start, end, reservationId? }]:
    // slots a plugin holds on a resource before they reach the planning (an order awaiting payment). Read by
    // `ctx.core.resourceHolds(...)` as occupancy. Synchronous, one per plugin.
    resourceHolds(source) {
      if (typeof source !== 'function') throw new Error(`${prefix} resourceHolds needs a function`);
      if (record.resourceHolds) throw new Error(`${prefix} resourceHolds is already declared`);
      record.resourceHolds = source;
    },
    // SDK 2.26.0 (specs/guest-app/guest-app.md rules 35-36) — the baskets a plugin bills through a `complement` link
    // (`ctx.core.payments.basketLink(...)`): `paid({ reservationId, ref, amountCents, paidDate, paidAt, providerPaymentId })`
    // runs, synchronously, when such a link is paid — on time or late — and answers `{ effect }`; `refundOwed: true`
    // marks money the stay keeps nothing for. One plugin per `source`. A link minted with `core.payments.saleLink(...)` has no stay:
    // `reservationId` is then null and `ref` is the plugin's own.
    paymentBasket({ source, paid, labels } = {}) {
      if (!/^[a-z][a-zA-Z0-9-]{0,39}$/.test(String(source || ''))) throw new Error(`${prefix} a payment basket needs a source like "shopOrder"`);
      if (typeof paid !== 'function') throw new Error(`${prefix} payment basket "${source}" needs a paid function`);
      const other = registry.all().find((r) => (r.paymentBaskets || []).some((b) => b.source === source));
      if (other) throw new Error(`${prefix} the payment basket "${source}" is already declared by ${other.id}`);
      // The ledger's words for a payment of this basket the core must refund (« Commande client à rembourser »);
      // without them it reads « Paiement en ligne à rembourser ».
      if (labels !== undefined && (!labels || typeof labels !== 'object'
        || ['refundOne', 'refundMany'].some((k) => labels[k] !== undefined && (typeof labels[k] !== 'string' || !labels[k].trim())))) {
        throw new Error(`${prefix} payment basket "${source}" labels are { refundOne?, refundMany? } texts`);
      }
      record.paymentBaskets.push({ source, paid, labels: { ...(labels || {}) } });
    },
    // SDK 2.33.0 (specs/payments/mixed-method-payments.md rules 60-63) — a prepaid instrument the plugin keeps the balance of: an amount a guest
    // already paid elsewhere (a stored credit) and may use on a booking. `source` names it, and is the `kind` of the booking
    // request's opaque `prepaid` field; `label` is what the stay's payments call it. The core asks the live plugin, never names it:
    //   apply({ devisId, input, capCents, visitor, dryRun }) → { ok: true, heldCents, display } | { ok: false, status, code, message }
    //     holds what `input` is worth on a new quote (never above `capCents`), in the caller's transaction; `dryRun` only prices it;
    //   held(devisId) → { amountCents, display } | null;
    //   settle({ devisId, reservationId, amountCents, paidDate }) → { ref } | null  the quote became a stay and uses `amountCents`;
    //   release({ devisId, reason })  the quote was refused, deleted or lapsed unpaid.
    // One plugin per `source`. What it received on a stay is written with the core module `prepaidReceipts`.
    //   unused?({ ref, label, valueCents })  an element the source paid for was not taken (an option the operator marks « non pris »): the source traces it.
    // Optional words for the lines it paid on an outside visit: `includedTitle` (« Compris dans … »), `paidMark` (« Réglé par … »).
    prepaid({
      source, label, apply, held, settle, release, reclaim, unused, includedTitle, paidMark,
    } = {}) {
      if (!/^[a-z][a-zA-Z0-9-]{0,39}$/.test(String(source || ''))) throw new Error(`${prefix} a prepaid source needs a source like "storedCredit"`);
      if (typeof label !== 'string' || !label.trim()) throw new Error(`${prefix} prepaid source "${source}" needs a label`);
      if ([apply, held, settle, release].some((fn) => typeof fn !== 'function')) throw new Error(`${prefix} prepaid source "${source}" needs apply, held, settle and release`);
      const other = registry.all().find((r) => (r.prepaidSources || []).some((b) => b.source === source));
      if (other) throw new Error(`${prefix} the prepaid source "${source}" is already declared by ${other.id}`);
      if (unused !== undefined && typeof unused !== 'function') throw new Error(`${prefix} prepaid source "${source}" unused must be a function`);
      if (reclaim !== undefined && typeof reclaim !== 'function') throw new Error(`${prefix} prepaid source "${source}" reclaim must be a function`);
      [includedTitle, paidMark].forEach((text) => {
        if (text !== undefined && (typeof text !== 'string' || !text.trim())) throw new Error(`${prefix} prepaid source "${source}" wording must be texts`);
      });
      record.prepaidSources.push({
        source,
        label: label.trim(),
        apply,
        held,
        settle,
        release,
        reclaim: reclaim || null,
        unused: unused || null,
        includedTitle: includedTitle ? includedTitle.trim() : `Compris dans : ${label.trim()}`,
        paidMark: paidMark ? paidMark.trim() : `Réglé par : ${label.trim()}`,
      });
    },
    // SDK 2.78.0 (specs/site/promo-codes.md rule 19) — `{ kind, label, items() }`: a thing this seller plugin sells on the site and a promo code may discount.
    // `kind` names it (`lodging`, `session`…), `label` heads it in the code form, `items() → [{ id, label }]` reads the live catalogue (a new property or
    // resource appears in the form by itself). The seller asks the core module `promoCodes`, never the plugin that judges the codes.
    // `stillHeld(ref) → boolean` (optional): whether the seller's transaction `ref` still holds its use — a quote not deleted, an order not abandoned. A use whose
    // transaction says no is given back before the codes are counted (rule 9), so a use never stays held for a sale that is gone, even one lost while the plugin was off.
    promoTarget({
      kind, label, items, stillHeld,
    } = {}) {
      if (!/^[a-z][a-zA-Z0-9-]{0,39}$/.test(String(kind || ''))) throw new Error(`${prefix} a promo target needs a kind like "session"`);
      if (typeof label !== 'string' || !label.trim()) throw new Error(`${prefix} promo target "${kind}" needs a label`);
      if (typeof items !== 'function') throw new Error(`${prefix} promo target "${kind}" needs an items function`);
      if (stillHeld !== undefined && typeof stillHeld !== 'function') throw new Error(`${prefix} promo target "${kind}" stillHeld must be a function`);
      const other = registry.all().find((r) => r.id !== id && (r.promoTargets || []).some((t) => t.kind === kind));
      if (other) throw new Error(`${prefix} the promo target "${kind}" is already declared by ${other.id}`);
      if ((record.promoTargets || []).some((t) => t.kind === kind)) throw new Error(`${prefix} the promo target "${kind}" is already declared`);
      record.promoTargets.push({
        kind, label: label.trim(), items, stillHeld: stillHeld || null,
      });
    },
    // SDK 2.78.0 (specs/site/promo-codes.md rule 19) — the plugin that judges the promo codes, one per instance; the core module `promoCodes` calls it for the sellers:
    //   judge({ kind, itemIds, code, baseCents, visitor?, lang? }) → { ok: true, code, mode, value, discountCents, label, displayLabel } | { ok: false, status, code, message };
    //   hold({ kind, itemIds, code, baseCents, ref, subject?, visitor?, lang? }) → the same answer, with the use held inside the seller's transaction (a refusal never throws);
    //   confirm(ref, subject?, counted?) → 'counted' | 'gone' / release(ref, reason) — the held use of `ref` became real (counted again when it was given back meanwhile, while the code's `maxUses` allows it:
    //   'gone' otherwise, and the seller prices without the discount), or is given back;
    //   reclaim?(ref) → 'held' | 'gone' (optional): a transaction about to be paid asks for its given-back use again;
    //   activeKinds() → ['lodging', …]: the target kinds with at least one active code, for the public catalogue.
    promoCodes(provider) {
      PROMO_CODES_MEMBERS.forEach((m) => {
        if (provider == null || typeof provider[m] !== 'function') throw new Error(`${prefix} promo codes lack "${m}"`);
      });
      const other = registry.all().find((r) => r.id !== id && r.promoCodes);
      if (other) throw new Error(`${prefix} promo codes are already declared by ${other.id}`);
      record.promoCodes = provider;
    },
    // `{ key, label, seed? }` — an activity whose core terms (CGV) the plugin declares (core terms per activity, rule 37 of the campaigns spec, SDK 2.33.0): one draft, one
    // versioned publication and one tab of Réglages → Conditions générales, stored exactly like the lodging's. `seed: { fr, en }` is the first draft, written
    // once while the activity has none and never published. While the plugin is off the tab and the public text go; the versions and acceptances stay.
    termsActivity({ key, label, seed } = {}) {
      if (!/^[a-z][a-z0-9-]{0,39}$/.test(String(key || ''))) throw new Error(`${prefix} a terms activity needs a key like "resource"`);
      if (key === 'lodging') throw new Error(`${prefix} the "lodging" terms are the core's`);
      if (typeof label !== 'string' || !label.trim()) throw new Error(`${prefix} terms activity "${key}" needs a label`);
      if (seed !== undefined && (!seed || typeof seed.fr !== 'string' || typeof seed.en !== 'string')) throw new Error(`${prefix} terms activity "${key}": seed needs fr and en`);
      const other = registry.all().find((r) => r.id !== id && (r.termsActivities || []).some((a) => a.key === key));
      if (other) throw new Error(`${prefix} the terms activity "${key}" is already declared by ${other.id}`);
      record.termsActivities.push({ key, label: label.trim(), seed: seed || null });
    },
    // (resource, { properties }) → { lines?: [{ label, value }], footer?: string } | null — what the plugin
    // adds to a resource's card on Options & ressources while it is live (specs/options/options-resources-ux.md
    // rule 19). Synchronous, no I/O; a plugin declares one.
    resourceCatalogueLines(build) {
      if (typeof build !== 'function') throw new Error(`${prefix} resourceCatalogueLines needs a function`);
      if (record.resourceCatalogueLines) throw new Error(`${prefix} resourceCatalogueLines is already declared`);
      record.resourceCatalogueLines = build;
    },
    // (body, stored) → [{ field, message }] — the checks of the resource fields the plugin owns, run by the core's resource save while the plugin is live
    // (week-weekend-and-print spec rule 28, SDK 2.38.0). Synchronous; a plugin declares one.
    resourceValidator(validate) {
      if (typeof validate !== 'function') throw new Error(`${prefix} resourceValidator needs a function`);
      if (record.resourceValidator) throw new Error(`${prefix} resourceValidator is already declared`);
      record.resourceValidator = validate;
    },
    // The invoice issuer (specs/resources/resource-booking-pricing-and-invoicing.md rule 14): numbers and keeps the invoices a
    // plugin asks for, and joins their PDF to a bank transaction. One per instance, like the payment provider.
    invoiceIssuer(issuer) {
      ISSUER_MEMBERS.forEach((m) => {
        if (issuer == null || issuer[m] == null) throw new Error(`${prefix} invoice issuer lacks "${m}"`);
      });
      const other = registry.all().find((r) => r.id !== id && r.invoiceIssuer);
      if (other) throw new Error(`${prefix} an invoice issuer is already declared by ${other.id}`);
      record.invoiceIssuer = issuer;
    },
    // `{ kind, label, list, shownOnSite }` — a kind of sale context the generic « Options proposées » lists are kept for (the outside-visit spec rule 37, SDK 2.32.0): `kind` names it
    // (`resource`), `label` heads it in Réglages → Options et ressources, `list() → [{ id, label }]` says which contexts of that kind exist now. `shownOnSite(id) → boolean` (optional, SDK 2.36.0,
    // site-outside-resource-booking rule 35) says whether the website shows that context's list; absent, the list is shown at the arrival only. `property` is the core's own kind. While the
    // plugin is off its kind disappears from the settings page and from `suggestedArticles.resolve`; the stored lists stay.
    suggestionContexts({ kind, label, list, shownOnSite } = {}) {
      if (!/^[a-z][a-zA-Z0-9-]{0,39}$/.test(String(kind || ''))) throw new Error(`${prefix} a suggestion context needs a kind like "resource"`);
      if (kind === 'property') throw new Error(`${prefix} the "property" suggestion context is the core's`);
      if (typeof label !== 'string' || !label.trim()) throw new Error(`${prefix} suggestion context "${kind}" needs a label`);
      if (typeof list !== 'function') throw new Error(`${prefix} suggestion context "${kind}" needs a list function`);
      if (shownOnSite !== undefined && typeof shownOnSite !== 'function') throw new Error(`${prefix} suggestion context "${kind}" shownOnSite must be a function`);
      const other = registry.all().find((r) => r.id !== id && (r.suggestionContexts || []).some((c) => c.kind === kind));
      if (other) throw new Error(`${prefix} the suggestion context "${kind}" is already declared by ${other.id}`);
      record.suggestionContexts.push({ kind, label, list, shownOnSite });
    },
    // SDK 2.66.0 (specs/guest-app/guest-app-studio-subject-interface.md rules 1-2, 5) — declares a subject of the Studio: a kind of place (a lodging, a nordic bath, a sauna) or the shared settings, with the
    // modules it offers, its card sample, its facts, its sections and its store. The `type` is unique across plugins and the core (`STUDIO_SUBJECT_TAKEN`); the subject leaves the Studio with its plugin.
    studioSubject(declaration) {
      studioSubjects.declare(record, prefix, declaration);
    },
    // ({ from, to }) → [sale] — what the plugin sold outside any stay, for the journal and the card batch
    // (specs/resources/resource-booking-pricing-and-invoicing.md rules 20-21). Synchronous, reads the plugin's own tables.
    standaloneSales(list) {
      if (typeof list !== 'function') throw new Error(`${prefix} standaloneSales needs a function`);
      if (record.standaloneSales) throw new Error(`${prefix} standaloneSales is already declared`);
      record.standaloneSales = list;
    },
    // SDK 2.52.0 (specs/planning/dashboard-ical-new-reservations.md rule 11) — ({ since }) → [NewBookingRow]: what the plugin booked outside any stay
    // since `since` (UTC « YYYY-MM-DD HH:MM:SS »), already shaped for the dashboard's « Nouvelles réservations ». Synchronous, reads the plugin's own tables.
    newBookings(list) {
      if (typeof list !== 'function') throw new Error(`${prefix} newBookings needs a function`);
      if (record.newBookings) throw new Error(`${prefix} newBookings is already declared`);
      record.newBookings = list;
    },
    // SDK 2.53.0 — ({ date, reception }) → [{ kind, cardKey, time, ... }] — the arrivals of a day that are not a stay, for the home's « Arrivées du jour » — not read by the home since SDK 2.65.0, `dayEvents` replaced it
    // (specs/resources/outside-booking-fiche-page.md rules 19-21). Synchronous; `reception` asks for the finance-free projection; `kind` names the client slot row that draws it.
    dayArrivals(list) {
      if (typeof list !== 'function') throw new Error(`${prefix} dayArrivals needs a function`);
      if (record.dayArrivals) throw new Error(`${prefix} dayArrivals is already declared`);
      record.dayArrivals = list;
    },
    // SDK 2.65.0 (specs/planning/dashboard-upcoming-events.md rule 6) — ({ from, to, reception }) → [{ key, date, time, kind, done, place, slotKey?, item }]: the events of `[from, to]` (inclusive)
    // that happen to a guest and are not a stay's own departure or arrival, for the home's « Événements à venir ». `kind` is `departure` | `arrival` | `session` (it orders and labels the tile),
    // `done` greys it and sinks it to the end of its day, `place` names where, `item` is what the plugin's `dashboard.events` client slot (`slotKey`) draws. Synchronous; `reception` asks for the finance-free projection.
    dayEvents(source) {
      if (typeof source !== 'function') throw new Error(`${prefix} dayEvents needs a function`);
      if (record.dayEvents) throw new Error(`${prefix} dayEvents is already declared`);
      record.dayEvents = source;
    },
    // specs/platforms/mail-intake-on-ical-arrival.md rule 8 — (reservationId) → boolean: the plugin already speaks of
    // that fiche (a mail tied to it, a home line of its own), so « Réservations à compléter » leaves it out. Synchronous.
    staySpokenFor(fn) {
      if (typeof fn !== 'function') throw new Error(`${prefix} staySpokenFor needs a function`);
      if (record.staySpokenFor) throw new Error(`${prefix} staySpokenFor is already declared`);
      record.staySpokenFor = fn;
    },
    // specs/options/option-purchase-reminder.md rule 5 — ({ from, to }) → [{ key, optionId, quantity, date, client, place, url }]: the option lines of the
    // plugin's sessions dated in `[from, to]`, to be bought. `key` identifies the booking. Synchronous, reads the plugin's own tables.
    optionPurchases(source) {
      if (typeof source !== 'function') throw new Error(`${prefix} optionPurchases needs a function`);
      if (record.optionPurchases) throw new Error(`${prefix} optionPurchases is already declared`);
      record.optionPurchases = source;
    },
    // SDK 2.56.0 (specs/linen/bathrobe-stay-option.md rule 18) — ({ from, to }) → [{ date, units, optionId, reservationId }] — `reservationId` names the stay of a hosted session (null for an outside customer's) — the pieces of a per-person equipment article (the bathrobe) that the plugin's
    // live sessions hand out on each day of `[from, to]` (inclusive), whoever the customer is. Synchronous, reads the plugin's own tables; the laundry reads it and names no resource.
    equipmentHandouts(list) {
      if (typeof list !== 'function') throw new Error(`${prefix} equipmentHandouts needs a function`);
      if (record.equipmentHandouts) throw new Error(`${prefix} equipmentHandouts is already declared`);
      record.equipmentHandouts = list;
    },
    // SDK 2.28.0 (specs/guest-app/guest-app-home-automation.md §4.1) — the house's data as the Sowel connector stores it, and the
    // light commands it relays. One per instance; read as `ctx.core.homeData()`.
    homeData(provider) {
      HOME_DATA_MEMBERS.forEach((m) => {
        if (provider == null || typeof provider[m] !== 'function') throw new Error(`${prefix} home data provider lacks "${m}"`);
      });
      const other = registry.all().find((r) => r.id !== id && r.homeData);
      if (other) throw new Error(`${prefix} a home data provider is already declared by ${other.id}`);
      record.homeData = provider;
    },
    // SDK 2.28.0 (specs/guest-app/guest-app-home-automation.md rule 4) — () → [{ equipmentId, alias }]: the readings the lodgings
    // show, the only ones the house is asked to send. One per instance; read as `ctx.core.homeSelection()`.
    homeSelection(list) {
      if (typeof list !== 'function') throw new Error(`${prefix} homeSelection needs a function`);
      const other = registry.all().find((r) => r.id !== id && r.homeSelection);
      if (other) throw new Error(`${prefix} a home selection is already declared by ${other.id}`);
      record.homeSelection = list;
    },
    // SDK 2.29.0 (specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 18) — ({ reservationId }) →
    // { rows: { [ledgerKey]: [tranche] }, schedule: object | null } | null: the dated bank tranches of a paid row of the
    // payments ledger, and the one-line schedule of the money summary. Synchronous, reads the plugin's own tables.
    ledgerBankTranches(provider) {
      if (typeof provider !== 'function') throw new Error(`${prefix} ledgerBankTranches needs a function`);
      if (record.ledgerBankTranches) throw new Error(`${prefix} ledgerBankTranches is already declared`);
      record.ledgerBankTranches = provider;
    },
    // specs/payments/payment-row-status.md rule 17 — ({ reservationId }) → { rows: { [ledgerKey]: { state: 'awaited' | 'done' | 'gap', label?, tone? } } } | null: what the bank says of a paid row of the
    // payments ledger — « attendu en banque » (`awaited`), reconciled (`done`, `label` « Rapproché le 27/12 »), or a gap to resolve (`gap`, `label` its words, `tone` `gap` | `warning`). The core colours the row with it;
    // a row the plugin does not name is collected and stays green. Synchronous, reads the plugin's own tables.
    // `watches(dayIso) → boolean` (rule 9) says whether the plugin follows the money of that day on the bank (live, connected, from its start date): a collected payment of an unwatched day is green, never « attendu en banque ».
    ledgerBankStates(provider, { watches } = {}) {
      if (typeof provider !== 'function') throw new Error(`${prefix} ledgerBankStates needs a function`);
      if (watches !== undefined && typeof watches !== 'function') throw new Error(`${prefix} ledgerBankStates watches needs a function`);
      if (record.ledgerBankStates) throw new Error(`${prefix} ledgerBankStates is already declared`);
      record.ledgerBankStates = provider;
      record.ledgerBankWatches = watches || null;
    },
    // SDK 2.29.0 (rule 23) — ({ recent }) → [item]: the sums the plugin expects on the bank account (or, with `recent`,
    // received in the last 30 days), for « Versements à venir ». Synchronous.
    incomingPayments(provider) {
      if (typeof provider !== 'function') throw new Error(`${prefix} incomingPayments needs a function`);
      if (record.incomingPayments) throw new Error(`${prefix} incomingPayments is already declared`);
      record.incomingPayments = provider;
    },
    // SDK 2.60.0 (specs/accounting/finance-internal-cash-and-plugin-activity.md rule 8) — ({ from, to, today }) → [card]: the activity the plugin adds to the Suivi financier, a card per
    // revenue source (`key`, `name`, `order`, `entries[]` of dated money movements, `measure`, `caption`). Synchronous, reads the plugin's own tables; the core derives every total from `entries`
    // and the client renders the payload as it comes, so a plugin contributes data and never UI.
    financeActivity(provider) {
      if (typeof provider !== 'function') throw new Error(`${prefix} financeActivity needs a function`);
      if (record.financeActivity) throw new Error(`${prefix} financeActivity is already declared`);
      record.financeActivity = provider;
    },
    // specs/clients/client-purchases-and-merge.md rule 17 — ({ clientId, email, emails, keys }) → [entry]: what the client bought from the plugin, for the « Achats » list of the client sheet
    // (`key`, `kind`, `kindLabel`, `title`, `date`, `dateLabel`, `amountCents`, `status`, `href`, `parentRef`, `parentIncludes`, `includedLabel`, `note`). Synchronous, reads the plugin's own tables; a provider that throws costs its lines.
    // `keys` = the keys (`reservation:<id>`, `resource-booking:<id>`, …) of the lines the core and the providers declared without `afterOthers` collected: an entry hangs under one of them through `parentRef`,
    // and a provider that needs them passes `{ afterOthers: true }` so it runs once the others have answered, instead of reading another plugin's tables.
    clientPurchases(provider, { afterOthers = false } = {}) {
      if (typeof provider !== 'function') throw new Error(`${prefix} clientPurchases needs a function`);
      if (record.clientPurchases) throw new Error(`${prefix} clientPurchases is already declared`);
      record.clientPurchases = provider;
      record.clientPurchasesAfterOthers = afterOthers === true;
    },
    // Same spec, rule 17 — ({ fromId, toId }) → { moved: { label: count } }: moves the plugin's rows of the merged client to the kept one, inside the core's transaction (a throw aborts the merge). Synchronous.
    clientMerge(provider) {
      if (typeof provider !== 'function') throw new Error(`${prefix} clientMerge needs a function`);
      if (record.clientMerge) throw new Error(`${prefix} clientMerge is already declared`);
      record.clientMerge = provider;
    },
    // SDK 2.61.0 (specs/accounting/online-sale-invoices.md rule 15) — the payment provider's answer to « which bank credits carry this payment link's money, and where is
    // the invoice of the sale joined to them »: `{ creditsOf(paymentLinkId) → [{ part: 'immediate' | 'release' | 'whole', transactionId, settledOn }], attachmentView({ invoiceId, paymentLinkId, paidOn,
    // route }) → { state, creditLabel, parts, error }, attachToCredits({ invoiceId, paymentLinkId }), attachInvoice({ invoiceId, transactionId, part }) }`. One per instance.
    paymentCredits(provider) {
      ['creditsOf', 'attachmentView', 'attachToCredits', 'attachInvoice'].forEach((m) => {
        if (!provider || typeof provider[m] !== 'function') throw new Error(`${prefix} paymentCredits lacks "${m}"`);
      });
      // specs/accounting/stay-invoices.md rule 11 — optional: the credits a transfer reconciled to a stay (`attachToLedger`, `ledgerAttachmentView`).
      ['attachToLedger', 'ledgerAttachmentView'].forEach((m) => {
        if (provider[m] !== undefined && typeof provider[m] !== 'function') throw new Error(`${prefix} paymentCredits "${m}" must be a function`);
      });
      if (record.paymentCredits) throw new Error(`${prefix} paymentCredits is already declared`);
      record.paymentCredits = provider;
    },
    // SDK 2.61.0 (same spec, rule 14) — `({ paymentLinkId }) → { invoiceId } | null`, synchronous: the Qonto invoice of the sale a payment link paid, so the payment provider can join its PDF to the credit.
    saleInvoices(find) {
      if (typeof find !== 'function') throw new Error(`${prefix} saleInvoices needs a function`);
      if (record.saleInvoices) throw new Error(`${prefix} saleInvoices is already declared`);
      record.saleInvoices = find;
    },
    // SDK specs/accounting/stay-invoices.md rule 15 — `({ reservationId }) → { rows: { <ledgerKey>: invoice } }`: the invoice of each paid row of a stay's payments ledger, drawn under it. A provider that throws costs a log line.
    ledgerInvoices(provider) {
      if (typeof provider !== 'function') throw new Error(`${prefix} ledgerInvoices needs a function`);
      if (record.ledgerInvoices) throw new Error(`${prefix} ledgerInvoices is already declared`);
      record.ledgerInvoices = provider;
    },
    // specs/accounting/stay-invoices.md rule 12 — `async ({ reservationId, timeoutMs }) → { files: [{ filename, content, contentType }], commit() }`: the invoice the stay's confirmation e-mail carries, waited for at most `timeoutMs`; `commit()` is called once the confirmation really left.
    confirmationAttachments(provider) {
      if (typeof provider !== 'function') throw new Error(`${prefix} confirmationAttachments needs a function`);
      if (record.confirmationAttachments) throw new Error(`${prefix} confirmationAttachments is already declared`);
      record.confirmationAttachments = provider;
    },
    // SDK 2.29.0 (rule 28) — ({ from, to }) → { entries, unattached, clearing }: the entries of a provider's own
    // journal for the accounting export, the bank credits it could not attach, and its clearing account's balance.
    // `kinds`: the entry kinds the core may ask for alone (specs/accounting/finance-insurance-commission.md rule 6).
    journalEntries(provider, { kinds = [] } = {}) {
      if (typeof provider !== 'function') throw new Error(`${prefix} journalEntries needs a function`);
      if (record.journalEntries) throw new Error(`${prefix} journalEntries is already declared`);
      record.journalEntries = provider;
      record.journalKinds = kinds;
    },
    // A commit hook for one of the plugin's arrival SAS steps (rule 6).
    sasCommit(hook) {
      SAS_COMMIT_MEMBERS.forEach((m) => {
        if (hook == null || hook[m] == null) throw new Error(`${prefix} SAS commit hook lacks "${m}"`);
      });
      record.sasCommits.push(hook);
    },
    // (reservation) → a block added under `key` to the fiche payload while the plugin is live (rule 12).
    // The key is the plugin's id: the fiche hands each plugin's line component the block of its id.
    reservationBlock(key, build) {
      if (typeof build !== 'function') throw new Error(`${prefix} reservation block "${key}" needs a builder`);
      if (key !== id) throw new Error(`${prefix} a reservation block is keyed by the plugin id ("${id}"), not "${key}"`);
      record.reservationBlocks.push({ key, build });
    },
    // SDK 2.41.0 (specs/reservations/domain-privatization.md) — a stay that spans several properties. One declarer per seam and per instance.
    // `stayComposer({ compose, displayOf?, scheduleOf? })`: `compose({ db, input })` → the composed stay | null, asked before the pure pricing pipeline
    //   (the engine input names the fiche by `bookingId` and/or carries `stayComposition`); it replaces the nights, the extra-guest surcharge and the tourist tax
    //   of the quote. `displayOf(ids)` → Map(reservationId → { propertyLabel }) for the lists; `scheduleOf(db, reservationId)` → the payment-schedule settings;
    //   `composes(db, reservationId)` → whether a stored fiche is a stay it composes (its guests are placed per property, not judged against the lead property).
    stayComposer(provider) {
      STAY_COMPOSER_MEMBERS.forEach((m) => {
        if (provider == null || typeof provider[m] !== 'function') throw new Error(`${prefix} stay composer lacks "${m}"`);
      });
      const other = registry.all().find((r) => r.id !== id && r.stayComposer);
      if (other) throw new Error(`${prefix} a stay composer is already declared by ${other.id}`);
      record.stayComposer = provider;
    },
    // `({ propertyId | null, from, to }) → [{ propertyId, reservationId, startDate, endDate, checkInTime, checkOutTime, occupied, label, exemptReservationId? }]`:
    // the ranges a live reservation holds on properties other than the fiche's own. Synchronous.
    stayHolds(source) {
      if (typeof source !== 'function') throw new Error(`${prefix} stayHolds needs a function`);
      const other = registry.all().find((r) => r.id !== id && r.stayHolds);
      if (other) throw new Error(`${prefix} stay holds are already declared by ${other.id}`);
      record.stayHolds = source;
    },
    // `{ normalize(body, existing) → body, validate(body, existing) → [{ field, code, message }], persist(reservationId, body, quote, tx) }` run inside the
    // core fiche save when `body.stayComposition` names this plugin. Optional `availability(body, existing) → null | { status, code, error, details }`: the plugin's
    // judgement of the dates of a composed reservation, asked on its creation and whenever its dates or times move.
    // Optional `propertyIds(body, existing) → [propertyId]`: every property the composed stay holds, which the core's devis guard (devisModel) judges
    // instead of the fiche's lead property alone (SDK 2.70.0).
    staySave(hooks) {
      STAY_SAVE_MEMBERS.forEach((m) => {
        if (hooks == null || typeof hooks[m] !== 'function') throw new Error(`${prefix} stay save lacks "${m}"`);
      });
      if (hooks.availability != null && typeof hooks.availability !== 'function') throw new Error(`${prefix} stay save availability needs a function`);
      const other = registry.all().find((r) => r.id !== id && r.staySave);
      if (other) throw new Error(`${prefix} a stay save is already declared by ${other.id}`);
      record.staySave = hooks;
    },
    // `(reservationId) → [{ propertyId, propertyName, adults, children, teens, babies, share, declaredAt?, declared? }] | null`: the tourist tax of a stay split per property; `declared`
    // is what the property row's tick told (`{ shareCents, adults, children, babies, told, addedAt }`).
    // Optional `{ markDeclared(reservationId, propertyId, declared, { added?, toldCents? }) → declaredAt|null }`: « Déclaré » is then kept per property row, by the plugin.
    touristTaxSplit(split, hooks = {}) {
      if (typeof split !== 'function') throw new Error(`${prefix} touristTaxSplit needs a function`);
      if (hooks.markDeclared != null && typeof hooks.markDeclared !== 'function') throw new Error(`${prefix} touristTaxSplit markDeclared needs a function`);
      const other = registry.all().find((r) => r.id !== id && r.touristTaxSplit);
      if (other) throw new Error(`${prefix} a tourist-tax split is already declared by ${other.id}`);
      record.touristTaxSplit = split;
      record.touristTaxSplitMark = hooks.markDeclared || null;
    },
    // `{ refuse(devisRow) → null | { status, code, error, details }, carry(fromId, toId) }`: the devis conversion.
    devisConversion(hooks) {
      DEVIS_CONVERSION_MEMBERS.forEach((m) => {
        if (hooks == null || typeof hooks[m] !== 'function') throw new Error(`${prefix} devis conversion lacks "${m}"`);
      });
      const other = registry.all().find((r) => r.id !== id && r.devisConversion);
      if (other) throw new Error(`${prefix} a devis conversion is already declared by ${other.id}`);
      record.devisConversion = hooks;
    },
    // SDK 2.50.0 (specs/platforms/ical-date-change-auto-approval.md rules 7-8) — `provide(platformKey, (reservation) => url | null, { updatesAmountsItself })`:
    // how one stay of the platform opens on the platform (`https://…` or null), asked when a date change is applied and when
    // « Montants à mettre à jour » is listed. `updatesAmountsItself: true` — the platform follows its own date change: nothing to update.
    // `actionLabel` — the sentence ending the push when the link exists (« Ouvrir la réservation et relancer la saisie »).
    // One provider per platform key (`booking`, `airbnb`, `gitesdefrance`).
    platformLinks: Object.freeze({
      provide(platformKey, resolve, { updatesAmountsItself = false, actionLabel = '' } = {}) {
        if (typeof platformKey !== 'string' || !/^[a-z0-9]+$/.test(platformKey)) throw new Error(`${prefix} platformLinks.provide needs a lowercase platform key`);
        if (typeof resolve !== 'function') throw new Error(`${prefix} platformLinks.provide needs a function`);
        const other = registry.all().find((r) => (r.platformLinks || []).some((e) => e.platformKey === platformKey));
        if (other) throw new Error(`${prefix} the platform "${platformKey}" already has a link provider (${other.id})`);
        record.platformLinks.push({
          platformKey, resolve, updatesAmountsItself: updatesAmountsItself === true, actionLabel: String(actionLabel || '').slice(0, 80),
        });
      },
    }),
    // A subject of the home's « À traiter » (specs/planning/shell-and-home-day-first.md rule 9): `handler` is the
    // plugin's own handler of the card's list, `summarize(payload)` → { count, title, detail, severity }
    // or null. The key is the one of its client contribution to `dashboard.alerts(.urgent)`.
    attention({ key, rank, handler, summarize } = {}) {
      if (!key || typeof key !== 'string') throw new Error(`${prefix} an attention subject needs a key`);
      if (typeof handler !== 'function' || typeof summarize !== 'function') {
        throw new Error(`${prefix} attention subject "${key}" needs a handler and a summarize function`);
      }
      const other = registry.all().find((r) => (r.attention || []).some((s) => s.key === key));
      if (other) throw new Error(`${prefix} the attention subject "${key}" is already declared by ${other.id}`);
      record.attention.push({ key, rank, handler, summarize });
    },
    // () → null when the plugin has what it needs, else a short French label of what it lacks
    // (« à connecter », « identifiants manquants »). The Plugins page prints « Actif · <label> » and
    // offers « Configurer » (specs/plugins/plugins-phase-0-foundation.md rule 25). Read on every list: keep it
    // a cheap, synchronous look at the plugin's own settings — never a call to a remote service.
    setupStatus(check) {
      if (typeof check !== 'function') throw new Error(`${prefix} setupStatus needs a function`);
      record.setupStatus = check;
    },
    // (specs/plugins/plugins-list-detail.md rules 10, 16-17) — the identifier that ties one property to the platform
    // the plugin serves, stored in the plugin's own JSON-map setting `key` ({ "<propertyId>": entry }) and typed in the property
    // sheet. Mounts `GET`/`PUT <path>/:propertyId/identifier` on that entry: `read(entry)` → the body of the answer (its `value`),
    // `write(entry, value)` → the entry to store (nothing removes it; a thrown Error is the 400 message), `validate(json, body)` → the setting's own refusal
    // message or null (the same function the setting declares), `describe(entry, propertyId)` → the text of the plugin
    // page's « Logements rattachés » line, or '' while nothing ties the property.
    propertyIdentifier({ path, key, validate, read, write, describe } = {}) {
      if (!path || !key || [validate, read, write, describe].some((fn) => typeof fn !== 'function')) {
        throw new Error(`${prefix} propertyIdentifier needs a path, a key, validate, read, write and describe`);
      }
      if (!path.startsWith('/api/')) throw new Error(`${prefix} mounts must live under /api/`);
      const express = require('express');
      const parse = () => { try { return JSON.parse(settings.get(key) || '{}') || {}; } catch { return {}; } };
      const properties = () => db.prepare('SELECT id, name FROM read_properties ORDER BY sortOrder, name COLLATE NOCASE, id').all();
      const router = express.Router();
      const known = (req, res) => {
        const propertyId = String(req.params.propertyId);
        if (/^\d+$/.test(propertyId) && db.prepare('SELECT 1 FROM read_properties WHERE id = ?').get(Number(propertyId))) return propertyId;
        res.status(404).json({ error: 'Logement introuvable.' });
        return null;
      };
      router.get('/:propertyId/identifier', (req, res) => {
        const propertyId = known(req, res);
        if (propertyId) res.json(read(parse()[propertyId], propertyId));
      });
      router.put('/:propertyId/identifier', (req, res) => {
        const propertyId = known(req, res);
        if (!propertyId) return;
        const value = req.body ? req.body.value : undefined;
        if (value === undefined || value === null || (typeof value !== 'string' && (typeof value !== 'object' || Array.isArray(value)))) {
          res.status(400).json({ error: 'Valeur invalide.' });
          return;
        }
        const map = parse();
        let entry;
        try {
          entry = write(map[propertyId], value);
        } catch (err) {
          res.status(400).json({ error: err.message });
          return;
        }
        if (entry === undefined || entry === null || entry === '') delete map[propertyId]; else map[propertyId] = entry;
        const json = JSON.stringify(map);
        const message = validate(json, { [key]: json });
        if (message) {
          res.status(400).json({ error: message });
          return;
        }
        settings.set(key, json);
        res.json(read(map[propertyId], propertyId));
      });
      record.mounts.push({ path, router, public: false });
      record.propertyIdentifier = () => {
        const map = parse();
        return properties().map((p) => ({ propertyId: p.id, propertyName: p.name, value: describe(map[String(p.id)], String(p.id)) || null }));
      };
    },
    // A push notification toggle of « Notifications push » (specs/platforms/platform-settings-relay-and-review.md
    // rule 8, SDK 2.6.0): offered while the plugin is live, sent with `pushService.sendToPref(key, …)`.
    // `label` is French, as the toggle reads. SDK 2.35.0 (specs/site/site-outside-resource-booking.md rule 24): several plugins may
    // declare the same key when every declaration says `shared: true` with the same label; the toggle is then listed once, while any of them is live.
    pushChannel({ key, label, shared = false } = {}) {
      if (!PUSH_CHANNEL_KEY.test(String(key || ''))) throw new Error(`${prefix} a push channel needs a key like "my-channel"`);
      if (!label || typeof label !== 'string') throw new Error(`${prefix} push channel "${key}" needs a label`);
      const { CORE_PUSH_CHANNELS } = require('../../domains/emails/utils/pushChannels');
      if (CORE_PUSH_CHANNELS.some((c) => c.key === key)) throw new Error(`${prefix} the push channel "${key}" is already declared`);
      const declared = registry.all().flatMap((r) => (r.pushChannels || []).filter((c) => c.key === key));
      if (declared.length && !(shared === true && declared.every((c) => c.shared === true && c.label === label))) {
        throw new Error(`${prefix} the push channel "${key}" is already declared${shared === true ? ' with another label or not shared' : ''}`);
      }
      record.pushChannels.push({ key, label, shared: shared === true });
    },
    // SDK 2.58.0 (specs/plugins/plugins-phase-1-sdk.md rule 67): short labels of the plugin's own tables that the
    // translation catalogue collects, live or not. `kind` starts with `<pluginId>.`, `label` is the French « Type » of the CSV, and
    // `collect()` returns `[{ key, text }]` synchronously — each key starts with `<pluginId>:` (rule 2) and is spelled by the plugin
    // from the provenance of the text (never the text itself), so a renamed label keeps its translation.
    translationSource({ kind, label, collect } = {}) {
      if (CORE_TRANSLATION_PREFIXES.includes(record.id)) throw new Error(`${prefix} "${record.id}" is a core catalogue prefix: no translation source`);
      if (typeof kind !== 'string' || !kind.startsWith(`${record.id}.`) || kind.length === record.id.length + 1) {
        throw new Error(`${prefix} a translation source kind must start with "${record.id}."`);
      }
      if (!label || typeof label !== 'string') throw new Error(`${prefix} translation source "${kind}" needs a label`);
      if (typeof collect !== 'function') throw new Error(`${prefix} translation source "${kind}" needs a collect function`);
      if (record.translationSources.some((s) => s.kind === kind)) throw new Error(`${prefix} the translation source "${kind}" is already declared`);
      record.translationSources.push({ kind, label, collect });
    },
    // (rows) → rows: decorates the rows of the home's « Échéances » card while the plugin is live — a row may
    // gain a `bank` line or be dropped (specs/accounting/reconciliation-assisted-matching.md rule 22). At most one per plugin.
    paymentDeadlineDecorator(decorate) {
      if (typeof decorate !== 'function') throw new Error(`${prefix} the payment-deadline decorator must be a function`);
      if (record.paymentDeadlineDecorator) throw new Error(`${prefix} the payment-deadline decorator is already declared`);
      record.paymentDeadlineDecorator = decorate;
    },
    migrations(list) { record.migrations.push(...list); },
    settings,
    jobs: {
      every({ name, intervalMs, bootDelayMs, run }) {
        record.jobs.push({ name, intervalMs, bootDelayMs, run });
      },
    },
    events: {
      on(name, handler) {
        if (!EVENTS.includes(name)) throw new Error(`${prefix} unknown event ${name}`);
        if (!record.handlers.has(name)) record.handlers.set(name, []);
        record.handlers.get(name).push(handler);
      },
      // SDK 2.4.0 — only the events of PLUGIN_EMITTABLE; dispatched like the core's own emits.
      emit(name, payload) {
        if (!PLUGIN_EMITTABLE.includes(name)) throw new Error(`${prefix} may not emit ${name}`);
        eventBus.emit(name, payload);
      },
    },
    // { tokens: [{ name, label }], flags: [name], build(reservationId) → { tokens, flags } } (rule 10)
    emailContext(provider) { record.emailProviders.push(provider); },
    // (reservationId) → object merged into the SAS payload under pluginData[<id>] (rule 17). Sync:
    // the SAS read never waits on a plugin.
    sasData(provider) { record.sasProviders.push(provider); },
    // Runs after the migrations of an install (rules 18, 26).
    onInstall(fn) { record.onInstall.push(fn); },
    // Runs at every boot, only while the plugin is installed (rule 18).
    onBoot(fn) { record.onBoot.push(fn); },
    // SDK 2.11.0 — runs each time the plugin goes from off to live: activated, or installed (after its
    // install hooks). Events sent while it was off were dropped, so it recovers from its own data here
    // (specs/plugins/plugin-removal-resilience.md rule 17). Not awaited by the request that switched it on.
    onActivate(fn) { record.onActivate.push(fn); },
    // { tables: [name], describe(db) → [{ label, count }], purge?(db), refuse?(db) } (rule 12). SDK 2.33.0 — `refuse(db)` → a
    // French sentence when the erasure must not run now (money the plugin still holds), else null: the core answers 409 ERASE_REFUSED.
    data(declaration) { record.data = declaration; },
    isLive: () => registry.isLive(id),
    mail,
    // SDK 2.33.0 (core terms per activity, rules 37-38 of the campaigns spec) — the core terms of an activity a plugin declared with `termsActivity` (or `lodging`).
    // `current(activity)` → `{ id, version, publishedAt }` | null (nothing published: nothing to ask). `requireAccepted({ activity, versionId, subjectType, subjectRef })`
    // → `TERMS_NOT_ACCEPTED` | `TERMS_OUTDATED` | null (null also when the subject already accepted the current version). `accept({ activity, versionId, subjectType
    // (reservation | outsideBooking | a plugin's own order), subjectRef, reservationId?, channel (site | guest-app | payment-link | mon-bain), ip, userAgent, pluginVersion?, onAccepted? })`
    // records the acceptance (a reservation's history gets its line; `onAccepted(row)` is the owning plugin's hook for any other subject) and throws the refusal code
    // when `versionId` is not the current version.
    terms: Object.freeze({
      current(activity) {
        const v = require('../../domains/settings/models/termsModel').getCurrent(activity);
        return v ? { id: v.id, version: v.version, publishedAt: v.publishedAt } : null;
      },
      requireAccepted: (input) => require('../../domains/settings/utils/termsAcceptance').requireAccepted(input),
      accept: (input) => require('../../domains/settings/utils/termsAcceptance').accept({ ...input, pluginId: id }),
    }),
    // specs/plugins/plugins-phase-4-registry.md rule 15 — the plugin's own directory, kept across updates,
    // removed only by « Effacer aussi ses données ». Created on first read.
    get dataDir() {
      if (!dataDir) return null;
      const dir = dataDir();
      require('fs').mkdirSync(dir, { recursive: true });
      return dir;
    },
    core: coreServices,
    db,
    log: {
      info: (...args) => console.log(prefix, ...args), // eslint-disable-line no-console
      warn: (...args) => console.warn(prefix, ...args), // eslint-disable-line no-console
      error: (...args) => console.error(prefix, ...args), // eslint-disable-line no-console
    },
  });
}

module.exports = { createContext };
