/**
 * The visit of an outside client — the mini SAS of a booking with no stay (specs/sas/outside-booking-sas.md rules 1-34).
 *
 * The plugin owns the screen, the session line and the slot; the money is the core's external sale (`standaloneSale`): one document per visit, named on the
 * booking by `saleRef = standalone:<id>`. This model only builds what the core is asked — the session line priced by the plugin's hourly pricing (a
 * `fulfilment` line, `fulfilmentRef = hourly-slot:<bookingId>`), the session already paid on the booking (rule 34, a `paidElsewhere` line), the client of
 * the visit — and reads the document back as the visit payload. It adds, subtracts and allocates nothing: totals, remaining amount, statuses and VAT
 * come from SETTLEMENT and the VAT component through `standaloneSale` (rule 4).
 *
 * When the document is born (C37 reading of rule 34): at the visit's first write — « Valider l'arrivée », a payment or a link asked from the mini SAS, or a
 * payment of the booking dialog once a document exists. A booking paid on its own columns before (legacy) keeps that money there: its session reads
 * « Payée » from those columns and the document holds only the extras sold from then on.
 *
 *   view(row, { reception, draft })     → the payload of GET /:id/visit and of the quote (§4.3); `draft` = the quote body
 *   commit(row, body, { actor })         « Valider l'arrivée » / « Enregistrer »: session, extras, payment and arrival in one transaction (rule 21)
 *   departureView(row, { reception, draft })   the payload of GET /:id/departure and of its quote (rules 39-40)
 *   commitDeparture(row, body, { actor })      « Valider et terminer » of the departure SAS: end-of-session lines, payment, `departedAt`, journal (rule 39)
 *   pay(row, body, { actor })            a payment on the reste (rules 16-19)
 *   patchLine(row, lineId, body)         « Offrir » / « Retirer » on a stored line (rules 13, 25)
 *   noShow(row)                          « Client absent » (rule 27)
 *   ensureDocument(row, { actor })       the document of the visit, created with its session line when it has none
 *   documentOf(row)                      the document payload with the legacy session, or null
 *   moneyOf(row)                         `{ totalCents, paidCents, remainingCents, payments }` of a booking whose money is on a document, else null
 *   draftMoneyOf(row, draft)             the same for the visit as a commit of `draft` would find it, nothing written (loop t2 B2-7)
 *   repriceSession(row)                  the session lines of an unpaid visit follow its booking's new slot (retired lines and a new one, journaled)
 *   movedSessionRefusal(row)             the save's BOOKING_PAID refusal when the session line is already paid (what the preview of a move answers), else null
 *   offeredSessionFigure(row)            0 € when the booking's session was offered at the visit (what a move keeps), else null
 *   sessionFigureOf(row)                 what the document charges for the booking's session `{ totalCents, lines }`, the one figure every reader of the booking gives; null while it is on no document
 *   notTaken(row, lineId, { actor })     an element a prepaid instrument paid that the client did not take (rules 15, 36 of the campaigns spec): marked, journaled,
 *                                        and the instrument told through its generic `unused` call
 *   history(row, text, actor)            one line of the visit's journal (rule 53), when the booking has a document
 */

const sdk = require('../sdk');
const { createLineMarksModel } = require('./lineMarksModel');
const arrivalSas = require('./arrivalSas');
const departureSas = require('./departureSas');
const sessionAdjust = require('./sessionAdjust');
const buckets = require('./visitBuckets');
const { createEquipment, billedUnits, EXTRA_PERSON_LABEL } = require('./equipment');
const { momentOfSession } = require('./momentClock');

const SALE_REF = /^standalone:([1-9]\d*)$/;
const sessionRefOf = (bookingId) => `hourly-slot:${Number(bookingId)}`;
const originRefOf = (bookingId) => `resource-booking:${Number(bookingId)}`;
const equipmentRefOf = (bookingId) => `${sessionRefOf(bookingId)}:equipment`;
const saleIdOf = (row) => {
  const match = SALE_REF.exec(String((row && row.saleRef) || ''));
  return match ? Number(match[1]) : null;
};
// Rule 37 of the invoicing spec — `paid` is the truth of a payment taken on the booking's own columns.
const paidOnBooking = (row) => Number(row && row.paid) === 1;

const refuse = (status, code, error, extra = {}) => ({ status, code, error, ...extra });
const core = () => sdk.coreModule('standaloneSale');
const prepaid = () => sdk.coreModule('prepaidSources');
const links = () => sdk.coreModule('standaloneSaleLinks');
const { toCents } = sdk.coreModule('money');

function createVisitModel({
  db, bookings, marks = () => createLineMarksModel(db), now = () => new Date(), equipment = () => createEquipment({ db }),
}) {
  const resourceName = (row) => (db.prepare('SELECT name FROM read_resources WHERE id = ?').get(row.resourceId) || {}).name || 'Ressource';

  // The parts of a session as the hourly pricing wrote them: « Jour · 18:00–19:00 » « 1 h × 50,00 € », the free minutes, the offered time.
  const partsOf = (breakdown) => breakdown.lines.map((line) => ({
    key: line.key, label: line.label, detail: line.detail || '', amountCents: toCents(line.amount),
  }));

  /** The session line of the visit, priced by the plugin (rule 10) — or the refusal of its offered time (rule 13, invoicing rule 9). */
  function sessionDraft(row, { offeredMinutes, offered = false } = {}) {
    const minutes = offeredMinutes === undefined || offeredMinutes === null ? Number(row.offeredMinutes) || 0 : offeredMinutes;
    const priced = bookings().priceBooking({
      resourceId: row.resourceId, bookingId: row.id, date: row.date, startTime: row.startTime, endTime: row.endTime, propertyId: row.propertyId, offeredMinutes: minutes,
    }, { fresh: true });
    if (priced.error) return { refusal: refuse(priced.status || 400, 'SESSION_REFUSED', priced.error, { field: 'offeredMinutes' }) };
    const brutCents = toCents(priced.total);
    // Rule 27 of specs/resources/outside-booking-fiche-page.md — the operator's adjusted price or reduction; an offered session is not adjusted, it is free.
    const totalCents = offered === true ? brutCents : sessionAdjust.targetCents({ brutCents, adjustCents: row.sessionAdjustCents, reductionPercent: row.sessionReductionPercent });
    const parts = partsOf(priced);
    return {
      line: {
        articleRef: `resource:${Number(row.resourceId)}`,
        family: 'hourly',
        label: resourceName(row),
        detail: parts.map((part) => [part.label, part.detail].filter(Boolean).join(' · ')).join(' ; ') || null,
        quantity: 1,
        unitCents: totalCents,
        totalCents,
        catalogueCents: brutCents,
        offered: offered === true,
        vatClass: 'resources',
        components: parts,
        fulfilmentRef: sessionRefOf(row.id),
      },
      offeredMinutes: Number(minutes) || 0,
    };
  }

  // Rule 34 — the session paid on the booking before its document: « Payée », at the rate frozen with that payment.
  function legacySession(row) {
    if (!paidOnBooking(row)) return [];
    const basis = bookings().invoiceBasis(row.id);
    const breakdown = basis ? basis.breakdown : { lines: [], vat: null };
    return [{
      ref: originRefOf(row.id),
      articleRef: `resource:${Number(row.resourceId)}`,
      family: 'hourly',
      label: resourceName(row),
      quantity: 1,
      totalCents: toCents(row.totalPrice),
      vatClass: 'resources',
      vatRate: breakdown.vat ? Number(breakdown.vat.rate) : 0,
      components: partsOf(breakdown),
      fulfilmentRef: sessionRefOf(row.id),
    }];
  }

  const documentOf = (row) => {
    const saleId = saleIdOf(row);
    return saleId ? core().documentOf(saleId, { paidElsewhere: legacySession(row) }) : null;
  };

  // Is the session a line of the document already (not retired)?
  const storedSession = (document, row) => (document
    ? document.lines.find((line) => line.fulfilmentRef === sessionRefOf(row.id) && line.status !== 'cancelled' && line.id != null) || null
    : null);

  // Every line of the document that sells the booking's session: the session itself and, when a voucher use made the booking, its added time and its offered hour.
  const isSessionLine = (line, row) => line.id != null && line.status !== 'cancelled'
    && [sessionRefOf(row.id), `${sessionRefOf(row.id)}:extra`, `${sessionRefOf(row.id)}:offered`].includes(line.fulfilmentRef);
  const sessionLinesOf = (document, row) => (document ? document.lines.filter((line) => isSessionLine(line, row)) : []);

  // The hours a guest bought on top of the session (`…:extend:HH:MM`) stay in the end-of-session bucket, outside the session's own figure, yet the stored end already includes them:
  // a re-pricing of the session covers them again, so it retires them with the session lines instead of billing the extension hour twice.
  const isExtensionLine = (line, row) => line.id != null && line.status !== 'cancelled' && String(line.fulfilmentRef || '').startsWith(`${sessionRefOf(row.id)}:extend:`);
  const repricedLinesOf = (document, row) => (document ? document.lines.filter((line) => isSessionLine(line, row) || isExtensionLine(line, row)) : []);

  /**
   * What the document charges for the booking's session, as the figure every reader of the booking gives (`totalCents`) and the lines that make it up — null while the session is not on a
   * document. A session paid on the booking before its document is the booking's own figure (rule 37), so it has none here.
   */
  function sessionFigureOf(row) {
    if (!row || paidOnBooking(row)) return null;
    const lines = sessionLinesOf(documentOf(row), row);
    if (!lines.length) return null;
    return {
      totalCents: lines.reduce((sum, line) => sum + line.totalCents, 0),
      lines: lines.flatMap((line) => {
        const parts = Array.isArray(line.components) ? line.components : [];
        const whole = parts.length > 0 && parts.reduce((sum, part) => sum + Number(part.amountCents || 0), 0) === line.totalCents;
        return whole
          ? parts.map((part) => ({ key: part.key, label: part.label, detail: part.detail || '', amount: Number(part.amountCents) / 100 }))
          : [{ key: line.fulfilmentRef, label: line.label, detail: line.detail || '', amount: line.totalCents / 100 }];
      }),
    };
  }

  // The figure of a session the operator offered at the visit: 0 € (a move re-prices its line as offered, so it stays at 0 €); null when it is not offered or not on a document.
  function offeredSessionFigure(row) {
    if (!row || paidOnBooking(row)) return null;
    const own = sessionLinesOf(documentOf(row), row).filter((line) => line.fulfilmentRef === sessionRefOf(row.id));
    return own.length && own.some((line) => line.offered)
      ? { totalCents: 0, lines: [{ key: sessionRefOf(row.id), label: resourceName(row), detail: '', amount: 0 }] }
      : null;
  }

  // The session the visit still has to sell: none when it is paid on the booking, already on the document (even retired: a no-show, a re-priced slot), or
  // the client did not come.
  function pendingSession(row, document, draft) {
    const sold = document && document.lines.some((line) => line.fulfilmentRef === sessionRefOf(row.id) && line.id != null);
    if (paidOnBooking(row) || sold || row.noShowAt) return { line: null };
    return sessionDraft(row, { offeredMinutes: draft && draft.offeredMinutes, offered: draft && draft.sessionOffered === true });
  }

  // ── the equipment per person (specs/resources/per-person-equipment.md rules 5, 7, 9, 24) ────────────────────────────────────────────────────

  const resourceRow = (row) => db.prepare('SELECT * FROM read_resources WHERE id = ?').get(row.resourceId) || null;

  /** The units of equipment the booking's people owe, with the article's own words; null when the resource has no equipment (rule 2). */
  function equipmentOwed(row) {
    const resource = resourceRow(row);
    const found = resource ? equipment().of(resource) : null;
    if (!found) return null;
    const units = Number(row.people) > 0 ? billedUnits({ customer: 'external', people: Number(row.people), included: found.included }) : 0;
    return { resource, found, units };
  }

  const equipmentLinesOf = (document, row) => (document
    ? document.lines.filter((line) => line.id != null && line.status !== 'cancelled' && line.fulfilmentRef === equipmentRefOf(row.id)) : []);

  /** The equipment line a first write of the document adds (the people were declared before it existed); none once the document exists — a visit booked before the article was configured is never billed retroactively, later changes of its people go through `syncEquipment`. */
  function pendingEquipment(row, document) {
    if (row.noShowAt) return null;
    if (document) return null;
    const owed = equipmentOwed(row);
    if (!owed || owed.units === 0) return null;
    const priced = equipment().line(owed.resource, owed.units, equipmentRefOf(row.id), EXTRA_PERSON_LABEL);
    return priced.line || null;
  }

  /**
   * Rule 24 — the visit's equipment follows its people. Paid units are kept (the people never go below what was paid for: 409 `PEOPLE_PAID`), the unpaid lines are retired and
   * the remainder is appended, journaled on the document like a moved session. A visit with no document yet takes the line at its first write (`pendingEquipment`).
   */
  function syncEquipment(row, { actor = null } = {}) {
    const owed = equipmentOwed(row);
    const saleId = saleIdOf(row);
    if (!owed || !saleId) return { ok: true };
    const lines = equipmentLinesOf(documentOf(row), row);
    const paidUnits = lines.filter((line) => line.settledCents > 0).reduce((sum, line) => sum + Number(line.quantity), 0);
    if (owed.units < paidUnits) {
      return refuse(409, 'PEOPLE_PAID', `Déjà réglé pour ${paidUnits + owed.found.included} personnes.`, { field: 'people' });
    }
    const open = lines.filter((line) => !(line.settledCents > 0));
    const missing = owed.units - paidUnits;
    if (open.reduce((sum, line) => sum + Number(line.quantity), 0) === missing && open.length <= 1) return { ok: true };
    const offered = open.some((line) => line.offered);
    for (const line of open) {
      const removed = core().removeLine(saleId, line.id, {});
      if (removed.status !== 200) return fromCore(removed);
    }
    if (missing === 0) return { ok: true };
    const priced = equipment().line(owed.resource, missing, equipmentRefOf(row.id), EXTRA_PERSON_LABEL);
    if (priced.refusal) return refuse(409, priced.refusal.code, priced.refusal.message);
    const line = offered ? {
      ...priced.line, offered: true, unitCents: 0, totalCents: 0, catalogueCents: priced.line.totalCents,
    } : priced.line;
    const sold = core().sell({ saleId, lines: [], fulfilments: [line], originRef: originRefOf(row.id), source: buckets.SOURCES.seance }, { actor, now: now() });
    return sold.status === 200 ? { ok: true } : fromCore(sold);
  }

  /** Rule 24 — the people of a booking changed on its fiche, in one transaction with the equipment they owe. `locked`: a voucher fixed them (rule 16, `PEOPLE_LOCKED`). */
  function applyPeople(row, people, { actor = null } = {}) {
    if (Number(row.peopleLocked) === 1 && Number(row.people) > 0 && Number(people) !== Number(row.people)) {
      return refuse(409, 'PEOPLE_LOCKED', `Fixé par le bon : ${row.people} personne${Number(row.people) > 1 ? 's' : ''}.`, { field: 'people' });
    }
    return inTransaction((stop) => {
      db.prepare("UPDATE resource_bookings SET people = ?, updatedAt = datetime('now') WHERE id = ?").run(people, row.id);
      const synced = syncEquipment({ ...row, people }, { actor });
      if (!synced.ok && synced.status) stop(synced);
      // Rule 37 — a frozen « Séance » absorbs the equipment its people now owe.
      const priced = applyPricing(row, { actor });
      if (priced.error) stop(priced);
      return { ok: true, people };
    });
  }

  // Rule 8 — the client of the visit is the booking's client record (specs/resources/outside-booking-client-record.md rules 1, 20): nothing typed at the SAS.
  function customerOf(row) {
    return { clientId: row.clientId };
  }

  // Rule 5 — the day window of the stay SAS: D 00:00 → D+1 04:00 (Europe/Paris), through the core's clock.
  function windowOf(row) {
    const reason = sdk.coreModule('sasEditWindow').sasLockReason({ stay: { startDate: row.date, endDate: row.date }, side: 'arrival', doneAt: null, now: now() });
    if (row.noShowAt) return { open: false, reason: 'noShow' };
    return { open: reason === null, reason };
  }

  // Rules 15-17 of specs/resources/outside-booking-fiche-page.md — why the reception cannot work on this visit now (`null`: it can), on the model's clock.
  const lockOf = (row) => arrivalSas.lockOf(row, now());
  const departureLockOf = (row) => departureSas.lockOf(row, now());

  // Rule 5 of specs/options/option-day-evening-prices.md — what is sold on a visit is priced at the moment of its session: the band of its start, the period of the window it was booked with.
  function stampMoment(row, lines) {
    const resource = row && db.prepare('SELECT * FROM read_resources WHERE id = ?').get(row.resourceId);
    const moment = resource ? momentOfSession(resource, { date: row.date, time: row.startTime, weekendWindow: row.weekendWindow }) : null;
    return moment ? lines.map((line) => ({ ...line, moment })) : lines;
  }

  const extrasOf = (draft, row = null) => stampMoment(row, (draft && Array.isArray(draft.extras) ? draft.extras : []).map((extra) => ({
    articleRef: extra && extra.articleRef, quantity: extra && extra.quantity, offered: Boolean(extra && extra.offered === true),
  })));

  function suggestionsOf(row) {
    try {
      return sdk.coreModule('suggestedArticles').resolve({ context: { kind: 'resource', id: String(row.resourceId) }, customerContext: 'external' });
    } catch { return []; }
  }

  // Rules 39-42 — the link block, read from the server: on the document once it exists, else what minting would answer.
  function linkOf(row, document) {
    const saleId = saleIdOf(row);
    if (saleId) return links().linkOf(saleId, { now: now() });
    const email = row.clientId ? (db.prepare('SELECT email FROM read_clients WHERE id = ?').get(row.clientId) || {}).email : '';
    return links().draftLinkOf({ remainingCents: document ? document.totals.remainingCents : 0, email });
  }

  // Rule 36 — the lines a prepaid instrument paid, by line ref: the instrument's own words (never named here), what it paid and whether the element was not taken.
  function prepaidByRef(saleId, row) {
    const byRef = new Map();
    if (!saleId) return byRef;
    const marked = new Set(marks().marksOf(row.id).map((m) => m.lineRef));
    core().paidByOf(saleId).filter((paid) => paid.kind === 'prepaid').forEach((paid) => {
      const words = prepaid().wordingOf(paid.source, paid.label);
      const known = byRef.get(paid.lineRef);
      byRef.set(paid.lineRef, {
        source: paid.source,
        ref: paid.ref,
        label: paid.label,
        title: words.includedTitle,
        mark: words.paidMark,
        paidCents: (known ? known.paidCents : 0) + paid.amountCents,
        notTaken: marked.has(paid.lineRef),
      });
    });
    return byRef;
  }

  // The section a source's lines are shown in, titled by the source: `[{ source, title, mark, refs, paidCents }]`.
  function prepaidSectionsOf(lines) {
    const sections = new Map();
    lines.filter((line) => line.prepaid).forEach((line) => {
      const section = sections.get(line.prepaid.source) || {
        source: line.prepaid.source, title: line.prepaid.title, mark: line.prepaid.mark, refs: [], paidCents: 0,
      };
      section.refs.push(line.ref);
      section.paidCents += line.prepaid.paidCents;
      sections.set(line.prepaid.source, section);
    });
    return [...sections.values()];
  }

  /** The visit payload (§4.3). `draft` (the quote body) adds the extras and the session's offered time; nothing is written. */
  // The core's quote of the visit for `draft` (nothing written): the stored document, the session still to sell, the extras typed.
  function quoteOf(row, draft) {
    const saleId = saleIdOf(row);
    const stored = documentOf(row);
    const session = pendingSession(row, stored, draft);
    const equipmentLine = pendingEquipment(row, stored);
    const quoted = core().quote({
      saleId: saleId || undefined,
      lines: extrasOf(draft, row),
      fulfilments: [...(session.line ? [session.line] : []), ...(equipmentLine ? [equipmentLine] : [])],
      paidElsewhere: legacySession(row),
      customer: saleId ? undefined : customerOf(row),
    });
    return { saleId, session, quoted };
  }

  /**
   * The lines of a document as the payloads show them, each with the bucket of its moment (rule 36). A line being sold (no id yet) is filed by `draftSource`: the arrival SAS's extras
   * are arrival lines, the departure SAS's are end lines; the session and the equipment of the booking are always « Séance ».
   */
  function shapeLines(row, saleId, document, { deferred, draftSource }) {
    const prepaidLines = prepaidByRef(saleId, row);
    const sourceOf = (line) => (line.id == null && line.source !== 'paidElsewhere' ? (line.fulfilmentRef && !line.fulfilmentRef.includes(':missing:') ? buckets.SOURCES.seance : draftSource) : line.source);
    return document.lines.map((line) => ({
      id: line.id,
      ref: line.ref,
      kind: line.kind,
      articleKey: line.articleKey,
      fulfilmentRef: line.fulfilmentRef,
      label: line.label,
      detail: line.detail,
      components: line.components,
      quantity: line.quantity,
      unitCents: line.unitCents,
      totalCents: line.totalCents,
      catalogueCents: line.catalogueCents,
      offered: line.offered,
      status: line.status,
      statusLabel: line.statusLabel,
      settledCents: line.settledCents,
      vatRate: line.vatRate,
      legacy: line.source === 'paidElsewhere',
      draft: line.id == null && line.source !== 'paidElsewhere',
      source: sourceOf(line),
      bucket: buckets.keyOf({ source: sourceOf(line) }, deferred),
      ...(prepaidLines.has(line.ref) ? { prepaid: prepaidLines.get(line.ref) } : {}),
    }));
  }

  /**
   * Rule 37 — a quote shows the frozen figure: in each frozen bucket the line that would absorb the freeze (the last priced one, a line being added included) takes what the bucket's other
   * lines leave, as `applyPricing` will write it. Mutates the shaped `lines` and moves `totals` by the difference; a freeze the others exceed is left to the write's refusal.
   */
  function freezeQuoted(row, lines, totals) {
    const sessionRef = sessionRefOf(row.id);
    const byKey = buckets.filed(lines.filter((line) => line.status !== 'cancelled'), Number(row.arrivalDeferred) === 1);
    for (const key of buckets.ORDER) {
      const frozen = row[buckets.OVERRIDE_COLUMNS[key]];
      if (!Number.isInteger(frozen) || !byKey[key].length) continue;
      const absorber = buckets.absorberOf(key, byKey[key], sessionRef);
      if (!absorber) continue;
      const others = byKey[key].filter((line) => line !== absorber).reduce((sum, line) => sum + line.totalCents, 0);
      const target = sessionAdjust.absorbedCents({ ledgerTotalCents: frozen, othersCents: others });
      if (target === null || target === absorber.totalCents) continue;
      const delta = target - absorber.totalCents;
      absorber.totalCents = target;
      if (totals) { totals.totalCents += delta; totals.remainingCents = Math.max(0, totals.remainingCents + delta); }
    }
  }

  function view(row, { reception = false, draft = null } = {}) {
    const { saleId, session, quoted } = quoteOf(row, draft);
    const refusals = session.refusal ? [{ field: session.refusal.field, code: session.refusal.code, error: session.refusal.error }] : [];
    if (quoted.status !== 200) return { status: quoted.status, body: quoted.body };
    refusals.push(...quoted.refusals.map((r) => ({ field: r.articleRef, code: r.code, error: r.message })));
    const document = quoted.document;
    const sale = saleId ? document.document : null;
    const totals = { ...document.totals };
    // Rule 38 — the arrival SAS's own choice (`deferComplementToEnd`) when the draft carries it, else the stored one.
    const deferred = draft && typeof draft.deferComplementToEnd === 'boolean' ? draft.deferComplementToEnd : Number(row.arrivalDeferred) === 1;
    const lines = shapeLines(row, saleId, document, { deferred, draftSource: buckets.SOURCES.arrival });
    if (draft) freezeQuoted(row, lines, totals);
    // Rule 31 of the fiche spec — « Total options » of the SAS's Options step: what the extras on the visit amount to (stored and being added), the instrument-prepaid ones left out.
    totals.optionsCents = lines.filter((line) => line.kind === 'extra' && !line.prepaid && line.status !== 'cancelled').reduce((sum, line) => sum + (Number(line.totalCents) || 0), 0);
    // Rule 7 — the reception sees the door money only: never a refund amount (reception-role-checkin-only rule 12bis).
    if (reception) { delete totals.refundOwedCents; delete totals.refundUnheldCents; delete totals.internalHeldCents; }
    const payload = {
      booking: bookingView(row, { reception }),
      document: {
        ref: sale ? sale.ref : null,
        id: sale ? sale.id : null,
        status: sale ? sale.status : null,
        version: sale ? sale.version : 0,
        client: document.document.client,
      },
      lines,
      buckets: bucketsOfRow(row, lines, deferred),
      deferComplementToEnd: deferred,
      groups: document.groups,
      prepaidSections: prepaidSectionsOf(lines),
      totals,
      vatByRate: document.vatByRate,
      suggestions: suggestionsOf(row),
      paymentLink: linkOf(row, document),
      window: windowOf(row),
      invoice: row.qontoInvoiceId ? { number: row.invoiceNumber || null, cancelled: Boolean(row.invoiceCancelledAt) } : null,
      // Whether an invoice can be made now (invoicing rule 2): the server's answer, never guessed by the screen.
      invoiceReady: sdk.coreModule('invoiceIssuers').ready(),
      history: reception ? [] : (document.history || []),
      // Rule 41 — the money owed back that no line holds (a link paid after the reste moved): the administrator's, never the reception's.
      refundObligations: reception ? [] : (document.refundObligations || []),
      session: { offeredMinutes: session.line ? session.offeredMinutes : Number(row.offeredMinutes) || 0, editable: Boolean(session.line) },
    };
    if (draft) { payload.quoted = true; payload.refusals = refusals; }
    return { status: 200, body: payload };
  }

  // What the mini SAS shows of the booking. The reception gets the door fields only, no phone, no notes (AUTH-4).
  function bookingView(row, { reception }) {
    const booking = bookings().findById(row.id);
    if (!reception) return booking;
    const keep = ['id', 'resourceId', 'resourceName', 'date', 'startTime', 'endTime', 'displayName', 'offeredMinutes', 'arrived', 'external', 'frozen', 'noShowAt', 'cardState'];
    return Object.fromEntries(keep.filter((key) => key in booking).map((key) => [key, booking[key]]));
  }

  const setSaleRef = (row, saleId) => db.prepare("UPDATE resource_bookings SET saleRef = ?, updatedAt = datetime('now') WHERE id = ?").run(`standalone:${Number(saleId)}`, row.id);

  // Runs `work` in one transaction; a refusal thrown inside rolls every write back and is returned.
  function inTransaction(work) {
    const stop = (refusal) => { const err = new Error('refused'); err.refusal = refusal; throw err; };
    try {
      let out = null;
      db.transaction(() => { out = work(stop); })();
      return out;
    } catch (err) {
      if (err && err.refusal) return err.refusal;
      throw err;
    }
  }

  const fromCore = (result) => ({ status: result.status, code: result.body.code, error: result.body.error, ...(result.body.refusals ? { refusals: result.body.refusals } : {}), ...(result.body.field ? { field: result.body.field } : {}), ...(result.body.refundCents ? { refundCents: result.body.refundCents } : {}) });

  // The document of the visit, created with its session line when the booking has none (and its session is not paid on the booking).
  function ensureDocument(row, { actor = null, stop, draft = {} } = {}) {
    const existing = saleIdOf(row);
    if (existing) return existing;
    if (paidOnBooking(row)) return null;
    const session = sessionDraft(row, { offeredMinutes: draft.offeredMinutes, offered: draft.sessionOffered === true });
    if (session.refusal) return stop(session.refusal);
    const equipmentLine = pendingEquipment(row, null);
    const sold = core().sell({
      fulfilments: [session.line, ...(equipmentLine ? [equipmentLine] : [])], customer: customerOf(row), originRef: originRefOf(row.id), source: buckets.SOURCES.seance,
    }, { actor, now: now() });
    if (sold.status !== 200) return stop(fromCore(sold));
    setSaleRef(row, sold.document.document.id);
    return sold.document.document.id;
  }

  // Rule 22 — once arrived, the version of the document guards two devices on the same visit.
  function versionRefusal(row, version) {
    const saleId = saleIdOf(row);
    if (!saleId || version === undefined || version === null) return null;
    const document = core().documentOf(saleId);
    return document && Number(document.document.version) !== Number(version)
      ? refuse(409, 'PRICE_CHANGED', 'Prix modifié — relire le panier')
      : null;
  }

  // The booking's own offered minutes follow the session line sold (the slot never moves here, invoicing Q10).
  function keepOfferedMinutes(row, minutes) {
    if (Number(row.offeredMinutes || 0) === Number(minutes || 0)) return null;
    const moved = bookings().update(row.id, { offeredMinutes: minutes });
    return moved.error ? refuse(moved.status, moved.code || 'SESSION_REFUSED', moved.error, { field: 'offeredMinutes' }) : null;
  }

  /**
   * Rule 38 — the arrival complement deferred to the end of the session (the stay's « En fin de séjour »): every view then files the arrival lines under « Complément de fin de séance ».
   * Moving the lines of a bucket changes what a freeze of the arrival or end bucket covered, so both freezes are given back to the engine when the choice changes.
   */
  function setDeferral(row, deferred, actor = null) {
    const fresh = db.prepare('SELECT arrivalDeferred FROM resource_bookings WHERE id = ?').get(row.id);
    if (Boolean(Number(fresh.arrivalDeferred)) === deferred) return;
    db.prepare("UPDATE resource_bookings SET arrivalDeferred = ?, ledgerArrivalCents = NULL, ledgerEndCents = NULL, updatedAt = datetime('now') WHERE id = ?").run(deferred ? 1 : 0, row.id);
    history(row, deferred ? 'Complément d’arrivée reporté en fin de séance' : 'Complément d’arrivée perçu à l’arrivée', actor);
  }

  /**
   * Rule 21 — « Valider l'arrivée » (first commit) or « Enregistrer » (reopened): the session line when it is not sold yet, the extras (appended,
   * rule 12), the payment and its allocations, the arrival mark — one transaction, the quote re-run inside it (`acceptedTotalCents`, `version`).
   */
  function commit(row, body = {}, { actor = null } = {}) {
    const stale = versionRefusal(row, body.version);
    if (stale) return stale;
    return inTransaction((stop) => {
      const saleId = saleIdOf(row);
      const stored = documentOf(row);
      const session = pendingSession(row, stored, body);
      if (session.refusal) stop(session.refusal);
      if (session.line) {
        const kept = keepOfferedMinutes(row, session.offeredMinutes);
        if (kept) stop(kept);
      } else if (body.offeredMinutes !== undefined && body.offeredMinutes !== null && Number(body.offeredMinutes) !== Number(row.offeredMinutes || 0)) {
        stop(refuse(409, 'SESSION_SOLD', 'Séance déjà enregistrée : l’offrir en entier si besoin.', { field: 'offeredMinutes' }));
      }
      const extras = extrasOf(body, row);
      const equipmentLine = pendingEquipment(row, stored);
      if (body.payment && !saleId && !session.line && !extras.length && !equipmentLine) stop(refuse(409, 'NOTHING_DUE', 'Rien à encaisser.'));
      // Rule 36 — the booking's own lines (the session, the equipment of its people) are « Séance »; what the arrival SAS adds is « Complément d'arrivée »: two sells, one transaction, the
      // payment and the accepted total on the last.
      const bookingLines = [...(session.line ? [session.line] : []), ...(equipmentLine ? [equipmentLine] : [])];
      let target = saleId;
      const sellInto = (request) => {
        const sold = core().sell({
          saleId: target || undefined,
          paidElsewhere: legacySession(row),
          customer: target ? undefined : customerOf(row),
          originRef: originRefOf(row.id),
          ...request,
        }, { actor, now: now() });
        if (sold.status !== 200) stop(fromCore(sold));
        if (!target) { target = sold.document.document.id; setSaleRef(row, target); }
      };
      if (bookingLines.length) sellInto({ lines: [], fulfilments: bookingLines, source: buckets.SOURCES.seance });
      if (extras.length || (target && !bookingLines.length)) sellInto({ lines: extras, fulfilments: [], source: buckets.SOURCES.arrival });
      if (typeof body.deferComplementToEnd === 'boolean') setDeferral(row, body.deferComplementToEnd, actor);
      const priced = applyPricing(row, { actor });
      if (priced.error) stop(priced);
      settleAfterPricing(row, body, target, { actor, stop });
      db.prepare("UPDATE resource_bookings SET arrivedAt = COALESCE(arrivedAt, datetime('now')), updatedAt = datetime('now') WHERE id = ?").run(row.id);
      if (!row.arrivedAt) history(row, 'Arrivée enregistrée', actor);
      return { ok: true };
    });
  }

  /**
   * Rule 37 — what the screen accepted and what the client paid are judged against the prices as they are once the freezes are applied, and the payment is taken last: a paid line is
   * never lowered by the commit that paid it. `acceptedTotalCents` mismatch → 409 `PRICE_CHANGED`; the payment goes through the core's `pay` (SETTLEMENT allocates it).
   */
  function settleAfterPricing(row, body, saleId, { actor, stop }) {
    if (!saleId) return;
    if (body.acceptedTotalCents != null) {
      const total = core().documentOf(saleId, { paidElsewhere: legacySession(row) }).totals.totalCents;
      if (Number(body.acceptedTotalCents) !== total) stop(refuse(409, 'PRICE_CHANGED', 'Prix modifié — relire le panier', { totalCents: total }));
    }
    if (!body.payment) return;
    const paid = core().pay(saleId, {
      tenders: body.payment.tenders, shortfall: body.payment.shortfall || null, paidAt: body.payment.paidAt, actor,
    });
    if (paid.status !== 200) stop(fromCore(paid));
  }

  // ── the departure SAS (specs/resources/outside-booking-fiche-page.md rules 39-40) ───────────────────────────────────────────────────────────────

  const linenItems = () => sdk.coreModule('linenItemsModel');

  /** Rule 39 — the stay's missing-items list (rule 14.ter of the arrival-departure SAS): the Blanchisserie's priced towels and bathrobes, `{ id, label, unitCents }`. */
  const missingItemsOf = () => linenItems().list().filter((item) => item.category === 'towel').map((item) => ({ id: item.id, label: item.label, unitCents: toCents(item.price) }));

  // What the departure sells, priced by the same pipeline as the arrival's extras: the options as sale lines, the missing items as lines of their own (`hourly-slot:<id>:missing:<itemId>`).
  function departureInputs(row, body = {}) {
    const known = missingItemsOf();
    const stored = documentOf(row);
    const missing = [];
    for (const wanted of Array.isArray(body.missing) ? body.missing : []) {
      const item = known.find((candidate) => candidate.id === wanted.itemId);
      if (!item) return { refusal: refuse(400, 'MISSING_ITEM_UNKNOWN', 'Élément manquant inconnu.', { field: 'missing' }) };
      const base = `${sessionRefOf(row.id)}:missing:${item.id}`;
      const again = stored ? stored.lines.filter((line) => line.fulfilmentRef && (line.fulfilmentRef === base || line.fulfilmentRef.startsWith(`${base}:`))).length : 0;
      const quantity = Number(wanted.quantity);
      missing.push({
        articleRef: `linen:${item.id}`,
        family: 'fixed',
        label: item.label,
        quantity,
        unitCents: item.unitCents,
        totalCents: item.unitCents * quantity,
        catalogueCents: item.unitCents * quantity,
        offered: false,
        vatClass: 'options',
        components: [],
        fulfilmentRef: again ? `${base}:${again + 1}` : base,
      });
    }
    return { options: extrasOf({ extras: body.options }, row), missing };
  }

  const EMPTY_TOTALS = Object.freeze({ totalCents: 0, paidCents: 0, remainingCents: 0 });

  /**
   * Rules 39-40 — the departure SAS's payload (`draft` = the quote body `{ options, missing }`, nothing written): the booking, the lines with their bucket, the buckets, the resource's
   * « Options proposées », the priced missing items, and what the departure collects — the session still owed, the arrival complement still owed and the end of the session
   * (`collect.sessionCents` + `arrivalCents` + `endCents` = `totalCents`; `sessionOwedCents` repeats the first for the recap's recall).
   */
  function departureView(row, { reception = false, draft = null } = {}) {
    const inputs = departureInputs(row, draft || {});
    if (inputs.refusal) return { status: inputs.refusal.status, body: inputs.refusal };
    const saleId = saleIdOf(row);
    const selling = inputs.options.length > 0 || inputs.missing.length > 0;
    let document = null;
    const refusals = [];
    if (saleId || selling) {
      const quoted = core().quote({
        saleId: saleId || undefined, lines: inputs.options, fulfilments: inputs.missing, paidElsewhere: legacySession(row), customer: saleId ? undefined : customerOf(row),
      });
      if (quoted.status !== 200) return { status: quoted.status, body: quoted.body };
      refusals.push(...quoted.refusals.map((r) => ({ field: r.articleRef, code: r.code, error: r.message })));
      document = quoted.document;
    }
    const deferred = Number(row.arrivalDeferred) === 1;
    const lines = document ? shapeLines(row, saleId, document, { deferred, draftSource: buckets.SOURCES.end }) : [];
    const totals = document ? { ...document.totals } : { ...EMPTY_TOTALS };
    if (draft) freezeQuoted(row, lines, totals);
    if (reception) { delete totals.refundOwedCents; delete totals.refundUnheldCents; delete totals.internalHeldCents; }
    const byBucket = bucketsOfRow(row, lines, deferred);
    const remainingOf = (key) => (byBucket.find((bucket) => bucket.key === key) || { remainingCents: 0 }).remainingCents;
    const payload = {
      booking: bookingView(row, { reception }),
      departure: {
        done: Boolean(row.departedAt), departedAt: row.departedAt || null, arrived: Boolean(row.arrivedAt), due: departureSas.departureDue(row, now()), ...(reception ? { lock: departureSas.lockOf(row, now()) } : {}),
      },
      document: document ? { version: document.document.version || 0, id: document.document.id || null } : { version: 0, id: null },
      lines,
      buckets: byBucket,
      deferComplementToEnd: deferred,
      totals,
      options: suggestionsOf(row),
      missingItems: missingItemsOf(),
      sessionOwedCents: remainingOf('seance'),
      // What the departure collects, in sale order: the session left unpaid, the arrival complement left unpaid (recalled), then the end — one figure when the arrival is deferred.
      collect: {
        sessionCents: remainingOf('seance'), arrivalCents: remainingOf('arrival'), endCents: remainingOf('end'), totalCents: remainingOf('seance') + remainingOf('arrival') + remainingOf('end'),
      },
      paymentLink: linkOf(row, document),
      invoice: row.qontoInvoiceId ? { number: row.invoiceNumber || null, cancelled: Boolean(row.invoiceCancelledAt) } : null,
      history: reception || !document ? [] : (document.history || []),
    };
    if (draft) { payload.quoted = true; payload.refusals = refusals; }
    return { status: 200, body: payload };
  }

  /**
   * Rule 39 — « Valider et terminer » of the departure SAS: the end-of-session options and the missing items sold as « Complément de fin de séance », the payment of what the departure
   * collects (the session and the arrival complement still owed, then the end — SETTLEMENT files money in sale order), the departure mark and its journal line, in one transaction. `body`:
   * `{ options?: [{ articleRef, quantity, offered? }], missing?: [{ itemId, quantity }], payment?, acceptedTotalCents?, version? }`.
   */
  function commitDeparture(row, body = {}, { actor = null } = {}) {
    if (!row.arrivedAt) return refuse(409, 'NOT_ARRIVED', 'Accueil non enregistré : le départ vient après l’arrivée.');
    const stale = versionRefusal(row, body.version);
    if (stale) return stale;
    const inputs = departureInputs(row, body);
    if (inputs.refusal) return inputs.refusal;
    return inTransaction((stop) => {
      let saleId = saleIdOf(row);
      const selling = inputs.options.length > 0 || inputs.missing.length > 0;
      if (body.payment) {
        if (!saleId && !selling) stop(refuse(409, 'NOTHING_DUE', 'Rien à encaisser.'));
      }
      if (selling) {
        const sold = core().sell({
          saleId: saleId || undefined,
          lines: inputs.options,
          fulfilments: inputs.missing,
          paidElsewhere: legacySession(row),
          customer: saleId ? undefined : customerOf(row),
          originRef: originRefOf(row.id),
          source: buckets.SOURCES.end,
        }, { actor, now: now() });
        if (sold.status !== 200) stop(fromCore(sold));
        if (!saleId) { saleId = sold.document.document.id; setSaleRef(row, saleId); }
      }
      // `stamp: false` (rule 39): the lines and the pricing are written, the departure is not — the payment link of the departure SAS needs the lines on the document first.
      if (body.stamp !== false) {
        db.prepare("UPDATE resource_bookings SET departedAt = COALESCE(departedAt, ?), updatedAt = datetime('now') WHERE id = ?").run(now().toISOString(), row.id);
        if (!row.departedAt) history(row, 'Départ enregistré', actor);
      }
      const priced = applyPricing(row, { actor });
      if (priced.error) stop(priced);
      settleAfterPricing(row, body, saleId, { actor, stop });
      return { ok: true };
    });
  }

  // Rule 27 of specs/resources/outside-booking-fiche-page.md, the ledger's rule 9 — a payment is dated a real day, not in the future, not before today − 5 years; absent, it is today's.
  function paidAtRefusal(paidAt) {
    if (paidAt === undefined || paidAt === null || paidAt === '') return null;
    const real = typeof paidAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(paidAt) && new Date(`${paidAt}T00:00:00Z`).toISOString().slice(0, 10) === paidAt;
    if (!real) return refuse(400, 'PAID_AT_INVALID', 'Date de paiement invalide.', { field: 'paidAt' });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(now());
    if (paidAt > today) return refuse(400, 'PAID_AT_FUTURE', 'Un encaissement ne peut pas être daté dans le futur.', { field: 'paidAt' });
    if (paidAt < `${Number(today.slice(0, 4)) - 5}${today.slice(4)}`) return refuse(400, 'PAID_AT_TOO_OLD', 'Date trop ancienne : 5 ans au plus.', { field: 'paidAt' });
    return null;
  }

  /** Rules 16-19, 22 — a payment on the reste after the visit was opened: SETTLEMENT allocates it, a shortfall stays « à percevoir ». */
  function pay(row, body = {}, { actor = null } = {}) {
    const dated = paidAtRefusal(body.paidAt);
    if (dated) return dated;
    return inTransaction((stop) => {
      const saleId = ensureDocument(row, { actor, stop });
      if (!saleId) stop(refuse(409, 'NOTHING_DUE', 'Rien à encaisser.'));
      const paid = core().pay(saleId, {
        tenders: body.tenders, shortfall: body.shortfall || null, paidAt: body.paidAt, version: body.version, actor,
      });
      if (paid.status !== 200) stop(fromCore(paid));
      return { ok: true };
    });
  }

  /**
   * Rules 13, 25 — « Offrir » / « Offert » or « Retirer » on a stored line of the document. A line already paid answers 409 `LINE_PAID` until the
   * administrator confirms the refund it owes (`confirmRefund`); the reception never gets that far (the controller's 403).
   */
  function patchLine(row, lineId, body = {}, { settle = true } = {}) {
    return inTransaction((stop) => {
      const patched = patchStoredLine(row, lineId, body);
      if (patched.error) stop(patched);
      // Rule 37 — a frozen bucket takes the line offered or retired. `{ settle: false }`: the fiche's own sale write re-applies the prices once, after all its options.
      if (settle) {
        const priced = applyPricing(row, { confirmRefund: body.confirmRefund === true });
        if (priced.error) stop(priced);
      }
      return patched;
    });
  }

  function patchStoredLine(row, lineId, body) {
    const saleId = saleIdOf(row);
    if (!saleId) return refuse(404, 'LINE_NOT_FOUND', 'Ligne introuvable.');
    // The session is the booking's: it is offered, or the booking deleted (rule 26) — never retired alone from the visit.
    const session = storedSession(documentOf(row), row);
    if (body.remove === true && session && Number(session.id) === Number(lineId)) {
      return refuse(409, 'SESSION_LINE', 'La séance se retire en supprimant la réservation.');
    }
    // A line a prepaid instrument paid is never given back in money (mixed-method-payments rule 64): the element not used is marked « non pris » instead.
    const target = documentOf(row).lines.find((line) => Number(line.id) === Number(lineId));
    if (target && core().paidByOf(saleId).some((paid) => paid.kind === 'prepaid' && paid.lineRef === target.ref)) {
      return refuse(409, 'LINE_PREPAID', 'Ligne réglée d’avance : la marquer « non pris » plutôt que l’offrir ou la retirer.');
    }
    const options = { confirmRefund: body.confirmRefund === true, version: body.version };
    const result = body.remove === true
      ? core().removeLine(saleId, lineId, options)
      : core().offerLine(saleId, lineId, { ...options, offered: body.offered !== false });
    if (result.status !== 200) return fromCore(result);
    return { ok: true };
  }

  // The booking's stored total is the document's session figure while the session is on a document: offering the session (or taking the offer back) moves both together.
  function keepStoredFigure(row) {
    const figure = sessionFigureOf(db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(row.id));
    if (figure) db.prepare('UPDATE resource_bookings SET totalPrice = ? WHERE id = ?').run(figure.totalCents / 100, row.id);
  }

  /** Is the line paid, even in part? The reception may not touch it (rule 7). */
  function linePaid(row, lineId) {
    const document = documentOf(row);
    const line = document && document.lines.find((l) => Number(l.id) === Number(lineId));
    return Boolean(line && line.settledCents > 0);
  }

  /**
   * Rule 27 — « Client absent »: the visit closes without arrival. The unpaid lines are retired (a line partly paid stays as it is, its money too), the
   * open link withdrawn, the slot kept on the planning marked « Absent ». A refund of money taken is an explicit admin action (rule 25).
   */
  async function noShow(row) {
    if (row.arrivedAt) return refuse(409, 'BOOKING_ARRIVED', 'Arrivée déjà enregistrée.');
    if (row.noShowAt) return { ok: true };
    if (sdk.coreModule('sasEditWindow').sasLockReason({ stay: { startDate: row.date, endDate: row.date }, side: 'arrival', doneAt: null, now: now() }) === 'future') {
      return refuse(409, 'NO_SHOW_TOO_EARLY', 'Client absent : à partir du jour de la séance.');
    }
    const saleId = saleIdOf(row);
    if (saleId) {
      const open = links().linkOf(saleId, { now: now() });
      if (open && open.open) await links().withdraw(saleId, open.open.id, { now: now() });
    }
    return inTransaction((stop) => {
      if (saleId) {
        const document = core().documentOf(saleId);
        for (const line of document.lines) {
          if (line.status !== 'due' || line.settledCents > 0) continue;
          const removed = core().removeLine(saleId, line.id, {});
          if (removed.status !== 200) stop(fromCore(removed));
        }
      }
      db.prepare("UPDATE resource_bookings SET noShowAt = ?, updatedAt = datetime('now') WHERE id = ?").run(now().toISOString(), row.id);
      history(row, 'Client absent');
      return { ok: true };
    });
  }

  /** The money of a booking whose session or extras live on a document (rule 34), for the planning card, the booking dialog and the invoice. */
  function moneyOf(row) {
    const saleId = saleIdOf(row);
    if (!saleId) return null;
    const document = documentOf(row);
    if (!document) return null;
    return {
      saleId,
      totalCents: document.totals.totalCents,
      paidCents: document.totals.paidCents,
      remainingCents: document.totals.remainingCents,
      sessionOnDocument: Boolean(storedSession(document, row)),
      payments: core().paymentsOf(saleId),
      document,
    };
  }

  /** Loop t2 B2-7 — `moneyOf` of the visit as the commit of `draft` would find it (the quoted document, the stored payments), or null; nothing written. */
  function draftMoneyOf(row, draft) {
    const { saleId, quoted } = quoteOf(row, draft);
    if (quoted.status !== 200) return null;
    const { document } = quoted;
    return {
      saleId,
      totalCents: document.totals.totalCents,
      paidCents: document.totals.paidCents,
      remainingCents: document.totals.remainingCents,
      payments: saleId ? core().paymentsOf(saleId) : [],
      document,
    };
  }

  /** Rule 53 — one line of the visit's journal, when the booking has a document. */
  function history(row, text, actor = null) {
    const fresh = db.prepare('SELECT saleRef FROM resource_bookings WHERE id = ?').get(row.id);
    const saleId = saleIdOf(fresh);
    if (saleId) core().recordHistory(saleId, text, actor);
  }

  /**
   * Rules 15, 36 — an element the client did not take, paid in advance by an instrument: marked on the visit, journaled, and the instrument told so it traces the
   * unused value. Never a refund, and never the session itself.
   */
  function notTaken(row, lineId, { actor = null } = {}) {
    const saleId = saleIdOf(row);
    const line = saleId ? documentOf(row).lines.find((l) => Number(l.id) === Number(lineId)) : null;
    if (!line) return refuse(404, 'LINE_NOT_FOUND', 'Ligne introuvable.');
    if (line.fulfilmentRef) return refuse(409, 'SESSION_LINE', 'La séance ne se marque pas « non pris ».');
    const paidIn = core().paidByOf(saleId).filter((paid) => paid.kind === 'prepaid' && paid.lineRef === line.ref);
    if (!paidIn.length) return refuse(409, 'LINE_NOT_PREPAID', 'Seule une ligne réglée d’avance se marque « non pris ».');
    const valueCents = paidIn.reduce((sum, paid) => sum + paid.amountCents, 0);
    const marked = marks().mark({
      bookingId: row.id, lineRef: line.ref, label: line.label, valueCents, source: paidIn[0].source, ref: paidIn[0].ref, by: actor,
    });
    if (!marked) return refuse(409, 'ALREADY_MARKED', 'Ligne déjà marquée « non pris ».');
    core().recordHistory(saleId, `« ${line.label} » non pris (${sdk.coreModule('money').eurosWithSpaces(valueCents)} réglés d’avance)`, actor);
    prepaid().unusedFor(paidIn[0].source, { ref: paidIn[0].ref, label: line.label, valueCents });
    return { ok: true, valueCents };
  }

  /**
   * Edge case of §3 — a booking moved after its session was sold is re-priced only while the session line is unpaid: the line is retired and the new
   * price appended, both journaled on the document (rule 23: explicit actions, never a rewrite). A paid session answers 409 `BOOKING_PAID`.
   */
  const settledRefusal = (lines) => (lines.some((line) => line.settledCents > 0) ? refuse(409, 'BOOKING_PAID', 'Le prix change : la séance est déjà payée.') : null);

  /** What the preview of a move answers when the save would refuse it: a session line already paid (the save's sentence), else null. */
  function movedSessionRefusal(row) {
    if (!row || paidOnBooking(row)) return null;
    return settledRefusal(repricedLinesOf(documentOf(row), row));
  }

  function repriceSession(row, { actor = null } = {}) {
    const saleId = saleIdOf(row);
    const document = documentOf(row);
    if (!sessionLinesOf(document, row).length) return { ok: true };
    const lines = repricedLinesOf(document, row);
    const settled = settledRefusal(lines);
    if (settled) return settled;
    const fresh = sessionDraft(row, { offered: lines.some((line) => line.offered) });
    if (fresh.refusal) return fresh.refusal;
    if (fresh.line.catalogueCents === lines.reduce((sum, line) => sum + line.catalogueCents, 0)) return { ok: true };
    for (const line of lines) {
      const removed = core().removeLine(saleId, line.id, {});
      if (removed.status !== 200) return fromCore(removed);
    }
    const sold = core().sell({ saleId, lines: [], fulfilments: [fresh.line], originRef: originRefOf(row.id), source: buckets.SOURCES.seance }, { actor, now: now() });
    if (sold.status !== 200) return fromCore(sold);
    return applyPricing(row, { actor });
  }

  // ── the fiche's sale (specs/resources/outside-booking-fiche-page.md rules 26-27) ─────────────────────────────────────────────────────────────

  const optionLinesOf = (document, articleRef) => (document
    ? document.lines.filter((line) => line.id != null && line.status !== 'cancelled' && !line.fulfilmentRef && line.source !== 'paidElsewhere' && line.articleKey === articleRef) : []);

  /** The buckets of a visit (rule 36) with the freezes the row carries and the session's own price as the engine would ask it (rule 37). */
  function bucketsOfRow(row, lines, deferred) {
    const sessionRef = sessionRefOf(row.id);
    const session = lines.find((line) => line.fulfilmentRef === sessionRef && line.status !== 'cancelled');
    return buckets.bucketsOf(lines, {
      deferred,
      overrides: overridesOf(row),
      sessionRef,
      sessionAutoCents: session && !session.offered ? sessionAdjust.targetCents({ brutCents: session.catalogueCents, adjustCents: row.sessionAdjustCents, reductionPercent: row.sessionReductionPercent }) : null,
    });
  }

  const overridesOf = (row) => Object.fromEntries(buckets.ORDER.map((key) => [key, row[buckets.OVERRIDE_COLUMNS[key]]]));

  /**
   * The prices of the document follow what the operator typed (rules 27, 37). The session line: the adjusted price, else the reduction of the gross, else the gross. A frozen bucket
   * (« Montant ajusté » of the ledger row, `ledgerSeanceCents` / `ledgerArrivalCents` / `ledgerEndCents`) keeps its total: the line that absorbs it — the session for « Séance », the last priced
   * line sold into the bucket otherwise — takes what the bucket's other lines leave of it. A frozen bucket absorbs only its own lines: what is sold later belongs to the bucket of its moment
   * (`visitBuckets`), so it never moves a frozen total. A freeze on a bucket with no line is given back to the engine. A paid line lowered owes the difference back (`confirmRefund`, the
   * core's 409 `LINE_PAID`). No document: nothing to do.
   */
  function applyPricing(row, { actor = null, confirmRefund = false } = {}) {
    const fresh = db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(row.id);
    const saleId = saleIdOf(fresh);
    if (!saleId) return { ok: true };
    const document = documentOf(fresh);
    const stored = document.lines.filter((line) => line.id != null && line.status !== 'cancelled' && line.source !== 'paidElsewhere');
    const sessionRef = sessionRefOf(fresh.id);
    const session = !paidOnBooking(fresh) ? stored.find((line) => line.fulfilmentRef === sessionRef) : null;
    const targets = new Map();
    if (session && !session.offered) targets.set(session.id, sessionAdjust.targetCents({ brutCents: session.catalogueCents, adjustCents: fresh.sessionAdjustCents, reductionPercent: fresh.sessionReductionPercent }));
    const byKey = buckets.filed(document.lines.filter((line) => line.id != null || line.source === 'paidElsewhere'), Number(fresh.arrivalDeferred) === 1);
    const frozen = buckets.ORDER.filter((key) => Number.isInteger(fresh[buckets.OVERRIDE_COLUMNS[key]]) && byKey[key].length);
    const inFrozen = new Set(frozen.flatMap((key) => byKey[key].map((line) => line.id)));
    // A line the freeze of its bucket lowered or raised goes back to its own price once the freeze is cleared (an option's total is its catalogue figure, an offered line is 0 €). The lines of a
    // bucket that is still frozen keep the figure they hold: the bucket's total stays, and the line that absorbs it takes what they leave.
    stored.filter((line) => line !== session && !line.offered && line.totalCents !== line.catalogueCents && !inFrozen.has(line.id)).forEach((line) => targets.set(line.id, line.catalogueCents));
    for (const key of buckets.ORDER) {
      const column = buckets.OVERRIDE_COLUMNS[key];
      if (!Number.isInteger(fresh[column])) continue;
      if (!byKey[key].length) {
        db.prepare(`UPDATE resource_bookings SET ${column} = NULL WHERE id = ?`).run(fresh.id);
        continue;
      }
      const absorber = buckets.absorberOf(key, byKey[key], sessionRef);
      if (!absorber) continue;
      const others = byKey[key].filter((line) => line.id !== absorber.id).reduce((sum, line) => sum + (targets.has(line.id) ? targets.get(line.id) : line.totalCents), 0);
      const target = sessionAdjust.absorbedCents({ ledgerTotalCents: fresh[column], othersCents: others });
      if (target === null) return refuse(409, 'LEDGER_AMOUNT_TOO_LOW', 'Montant ajusté inférieur aux autres lignes : le relever ou offrir une ligne.', { field: `ledger.${key}` });
      targets.set(absorber.id, target);
    }
    for (const [lineId, target] of targets) {
      const line = stored.find((l) => l.id === lineId);
      if (line.totalCents === target) continue;
      const set = core().setLineTotal(saleId, lineId, { totalCents: target, confirmRefund });
      if (set.status !== 200) return fromCore(set);
    }
    keepStoredFigure(fresh);
    return { ok: true };
  }

  /** The options of the fiche (rule 26): for each of the resource's « Options proposées » in `wanted` — `{ articleRef, quantity, offered }` — the sale's line is added, re-quantified, offered or taken off. */
  function syncOptions(row, wanted, { actor = null, confirmRefund = false } = {}) {
    let saleId = saleIdOf(db.prepare('SELECT saleRef FROM resource_bookings WHERE id = ?').get(row.id));
    // Rule 36 — an option added from the fiche belongs to the moment it is sold: the booking's « Séance » until the arrival, « Complément de fin de séance » after it.
    const arrived = Boolean(db.prepare('SELECT arrivedAt FROM resource_bookings WHERE id = ?').get(row.id).arrivedAt);
    const momentSource = arrived ? buckets.SOURCES.end : buckets.SOURCES.seance;
    const known = new Set(suggestionsOf(row).map((suggestion) => suggestion.articleRef));
    for (const option of wanted) {
      // An option bought on the site stays a line of the sale the operator can change, even when « Options proposées » no longer lists it.
      if (!known.has(option.articleRef) && !optionLinesOf(saleId ? documentOf(row) : null, option.articleRef).length) return refuse(400, 'OPTION_UNKNOWN', 'Option inconnue pour cette ressource.', { field: option.articleRef });
      const document = saleId ? documentOf(row) : null;
      const [line] = optionLinesOf(document, option.articleRef);
      if (!line && option.quantity === 0) continue;
      if (line && option.quantity === 0) {
        const out = patchLine(row, line.id, { remove: true, confirmRefund }, { settle: false });
        if (out.error) return out;
        continue;
      }
      if (line && Number(line.quantity) !== option.quantity) {
        if (line.settledCents > 0) return refuse(409, 'OPTION_PAID', 'Option déjà réglée : une quantité plus basse se règle depuis le mini SAS (remboursement), pas depuis la fiche.', { field: option.articleRef });
        const removed = patchLine(row, line.id, { remove: true }, { settle: false });
        if (removed.error) return removed;
        // A re-quantified line stays in the bucket it was sold into.
        const sold = core().sell({ saleId, lines: stampMoment(row, [{ articleRef: option.articleRef, quantity: option.quantity, offered: option.offered }]), paidElsewhere: legacySession(row), originRef: originRefOf(row.id), source: line.source || momentSource }, { actor, now: now() });
        if (sold.status !== 200) return fromCore(sold);
        continue;
      }
      if (line) {
        if (Boolean(line.offered) !== option.offered) {
          const out = patchLine(row, line.id, { offered: option.offered, confirmRefund }, { settle: false });
          if (out.error) return out;
        }
        continue;
      }
      const sold = core().sell({
        saleId: saleId || undefined,
        lines: stampMoment(row, [{ articleRef: option.articleRef, quantity: option.quantity, offered: option.offered }]),
        paidElsewhere: legacySession(row),
        customer: saleId ? undefined : customerOf(row),
        originRef: originRefOf(row.id),
        source: momentSource,
      }, { actor, now: now() });
      if (sold.status !== 200) return fromCore(sold);
      if (!saleId) {
        saleId = sold.document.document.id;
        setSaleRef(row, saleId);
      }
    }
    return { ok: true };
  }

  /**
   * Rules 26-27 — the fiche's whole sale write, in one transaction: the typed price columns, the document (born with its session at the adjusted price), the options, then the session's price
   * re-applied over the lines now sold. `body` is `{ options?, session?: { adjustedCents, reductionPercent }, ledger?: { seance?, arrival?, end? }, deferComplementToEnd?, confirmRefund? }`; each
   * `ledger` value is the total of its bucket (rule 37).
   */
  function writeSale(row, body = {}, { actor = null } = {}) {
    return inTransaction((stop) => {
      if (typeof body.deferComplementToEnd === 'boolean') setDeferral(row, body.deferComplementToEnd, actor);
      if (body.ledger && 'arrival' in body.ledger && Number(db.prepare('SELECT arrivalDeferred FROM resource_bookings WHERE id = ?').get(row.id).arrivalDeferred) === 1) {
        stop(refuse(409, 'ARRIVAL_DEFERRED', 'Complément d’arrivée reporté : ajuster le complément de fin de séance.', { field: 'ledger.arrival' }));
      }
      const typed = body.session || {};
      const columns = [];
      const values = [];
      if ('adjustedCents' in typed) { columns.push('sessionAdjustCents'); values.push(typed.adjustedCents === undefined ? null : typed.adjustedCents); }
      if ('reductionPercent' in typed) { columns.push('sessionReductionPercent'); values.push(typed.reductionPercent === undefined ? null : typed.reductionPercent); }
      if ('adjustedCents' in typed && typed.adjustedCents !== null) { columns.push('sessionReductionPercent'); values.push(null); }
      // Rule 37 — each key of `ledger` is the TOTAL of its bucket (paid part included), or null to give the row back to the engine.
      for (const key of buckets.ORDER) {
        if (!body.ledger || !(key in body.ledger)) continue;
        columns.push(buckets.OVERRIDE_COLUMNS[key]);
        values.push(body.ledger[key] === null || body.ledger[key] === undefined ? null : body.ledger[key]);
      }
      if (columns.length) db.prepare(`UPDATE resource_bookings SET ${columns.map((c) => `${c} = ?`).join(', ')}, updatedAt = datetime('now') WHERE id = ?`).run(...values, row.id);
      const current = db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(row.id);
      const wanted = Array.isArray(body.options) ? body.options : [];
      const frozen = body.ledger && Object.values(body.ledger).some((value) => Number.isInteger(value));
      if (saleIdOf(current) || frozen || wanted.some((option) => option.quantity > 0)) {
        ensureDocument(current, { actor, stop });
        const synced = syncOptions(current, wanted, { actor, confirmRefund: body.confirmRefund === true });
        if (synced.error) stop(synced);
      }
      const priced = applyPricing(current, { actor, confirmRefund: body.confirmRefund === true });
      if (priced.error) stop(priced);
      keepStoredFigure(current);
      return { ok: true };
    });
  }

  /** Rule 27, « Modifier » — a payment of the counter corrected; the core re-validates it against the reste it would leave. */
  function amendPayment(row, paymentId, body = {}, { actor = null } = {}) {
    const saleId = saleIdOf(row);
    if (!saleId) return refuse(404, 'PAYMENT_NOT_FOUND', 'Paiement introuvable.');
    const dated = paidAtRefusal(body.paidAt);
    if (dated) return dated;
    const out = core().amendPayment(saleId, paymentId, {
      tenders: body.tenders, shortfall: body.shortfall || null, paidAt: body.paidAt, version: body.version, actor,
    });
    return out.status === 200 ? { ok: true } : fromCore(out);
  }

  /**
   * specs/guest-app/guest-app-bath-session-access.md rules 18-19 — what a guest of « Mon bain » adds to the booking: the options they ordered and the priced hour
   * they extended by, all filed under « En fin de séance » (`visit-end`), whatever the moment. `paid` is a card payment the guest already made (a payment link),
   * received on the document and filed by the core in sale order. → `{ ok, saleId }` or a refusal; nothing is written on a refusal.
   */
  function sellGuest(row, {
    lines = [], fulfilments = [], paid = null, actor = null, history = null,
  } = {}) {
    return inTransaction((stop) => {
      const fresh = db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(row.id);
      let saleId = ensureDocument(fresh, { actor, stop });
      const sold = core().sell({
        saleId: saleId || undefined,
        lines: stampMoment(fresh, lines),
        fulfilments,
        paidElsewhere: saleId ? undefined : legacySession(fresh),
        customer: saleId ? undefined : customerOf(fresh),
        originRef: originRefOf(row.id),
        source: buckets.SOURCES.end,
      }, { actor, now: now() });
      if (sold.status !== 200) return stop(fromCore(sold));
      if (!saleId) {
        saleId = sold.document.document.id;
        setSaleRef(fresh, saleId);
      }
      if (history) core().recordHistory(saleId, history, actor);
      if (paid && paid.amountCents > 0) {
        core().receive(saleId, {
          method: 'card', amountCents: paid.amountCents, paidAt: paid.paidAt, source: paid.source, surplus: { paymentLinkId: paid.paymentLinkId || null, reason: 'Paiement en ligne supérieur au reste' },
        });
      }
      return { ok: true, saleId: Number(saleId) };
    });
  }

  /** Rule 26 — the booking of an unpaid visit is deleted with its document cancelled; a visit holding money is never deleted. */
  function cancelDocument(row) {
    const saleId = saleIdOf(row);
    if (!saleId) return { ok: true };
    // What the document itself collected (a session paid on the booking is not the document's money).
    if (core().documentOf(saleId).totals.paidCents > 0) {
      return refuse(409, 'BOOKING_PAID', 'Payée : un remboursement par l’administrateur avant de supprimer.');
    }
    const cancelled = core().cancel(saleId);
    return cancelled.status === 200 ? { ok: true } : fromCore(cancelled);
  }

  return {
    view, commit, departureView, commitDeparture, pay, patchLine, linePaid, noShow, notTaken, history, ensureDocument, documentOf, moneyOf, draftMoneyOf, repriceSession, applyPricing, syncOptions, writeSale, amendPayment, applyPeople, syncEquipment, equipmentOwed, sessionFigureOf, offeredSessionFigure, movedSessionRefusal, cancelDocument, windowOf, lockOf, departureLockOf, inTransaction, saleIdOf, paidOnBooking, sellGuest,
  };
}

module.exports = {
  createVisitModel, saleIdOf, sessionRefOf, originRefOf, equipmentRefOf,
};
