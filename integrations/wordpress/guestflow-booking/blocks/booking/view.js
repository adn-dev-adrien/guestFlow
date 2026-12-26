/**
 * Booking wizard frontend (build-free, plain ES) — unified widget (specs/site/wp-booking-widget-redesign.md).
 * Embeds the availability calendar (the ONLY way to pick dates — the date fields are read-only),
 * stepper controls for the party and every quantity, and one uniform list of options + resources.
 * Loads property detail + options + resources, shows a LIVE quote (computed server-side via the
 * plugin proxy → GuestFlow pricing engine), then submits a booking request (a draft devis, never a
 * confirmed reservation).
 *
 * No pricing/availability logic lives here: the quote and the availability flag come from the server.
 * The client-side blocked-range guard is a UX convenience; `/quote`'s `available` stays authoritative.
 */
(function () {
  var GF = window.GFBooking;
  if (!GF) return;

  // Month and weekday names come from the locale the SERVER resolved for this page, not from a
  // list frozen in French. They were the last French left in an otherwise English drawer: every
  // label here already goes through GF.t(), and the runtime already publishes GF.locale — only
  // the calendar's own headings had been missed (specs/site/site-english-version.md rule 43).
  //
  // Built once, from a week that really starts on a Monday (2024-01-01 was one), so the order
  // matches the grid below rather than the locale's own first day.
  var MONTHS = (function () {
    var fallback = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
    try {
      var f = new Intl.DateTimeFormat(GF.locale || 'fr-FR', { month: 'long' });
      var out = [];
      for (var m = 0; m < 12; m++) { out.push(f.format(new Date(2024, m, 1))); }
      return out;
    } catch (e) { return fallback; }
  })();

  // The same, abbreviated, for the month chips (« janv. », « févr. »).
  var MONTHS_SHORT = (function () {
    try {
      var f = new Intl.DateTimeFormat(GF.locale || 'fr-FR', { month: 'short' });
      var out = [];
      for (var m = 0; m < 12; m++) { out.push(f.format(new Date(2024, m, 1))); }
      return out;
    } catch (e) { return MONTHS; }
  })();


  var pad = GF.pad, isoOf = GF.isoOf, addMonths = GF.addMonths, queryParam = GF.query;
  // The form, kept in this tab while the visitor fills it (specs/site/payment-failure-fallback.md rules 1-5, 15).
  var keep = GF.keepForm('booking');
  function todayIso() { return isoOf(new Date()); }
  function addDaysIso(s, n) { var d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return isoOf(d); }
  function firstOfMonth(d) { return addMonths(d, 0); }
  // Numeric month on purpose: the read-only date fields sit two-per-row in a narrow drawer, and
  // « 28 septembre 2026 » was clipped mid-word where « 28/09/2026 » fits whole. Day/month/year is
  // read the same way in French and in British English, so this one format serves both.
  function shortDate(s) { var d = new Date(s + 'T00:00:00'); return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear(); }

  // GuestFlow specs/site/google-vacation-rentals-feed.md rule 19 — the landing link Google builds carries
  // the stay: ?checkin=DD/MM/YYYY&checkout=DD/MM/YYYY&guests=N. A malformed, impossible or past value
  // is ignored silently and the block opens empty, as without the link.
  function frDateParam(name) {
    var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(queryParam(name) || '');
    if (!m) return null;
    var iso = m[3] + '-' + m[2] + '-' + m[1];
    var d = new Date(iso + 'T00:00:00');
    return isNaN(d.getTime()) || isoOf(d) !== iso ? null : iso;
  }
  function stayFromUrl() {
    var start = frDateParam('checkin');
    var end = frDateParam('checkout');
    var datesOk = !!(start && end && start >= todayIso() && end > start);
    var rawGuests = queryParam('guests') || '';
    var guests = /^\d{1,2}$/.test(rawGuests) ? parseInt(rawGuests, 10) : 0;
    return { start: datesOk ? start : null, end: datesOk ? end : null, guests: guests >= 1 ? guests : null };
  }

  function init(container) {
    var propertyId = parseInt(container.dataset.propertyId, 10) || 0;
    var showOptions = container.dataset.showOptions !== '0';
    var payOnline = container.dataset.payOnline === '1';
    // « Proposer aussi une demande sans paiement » (specs/site/booking-drawer-friction.md rule 1) only means
    // something next to an online payment: a request-only block already sends nothing but a request.
    var offerRequest = payOnline && container.dataset.offerRequest === '1';

    // Returning from the Qonto payment page → show the live confirmation status instead of the wizard.
    // The per-devis capability token travels in the return URL so the status poll can authorise itself.
    var returnedDevisId = parseInt(queryParam('gf_payment'), 10) || 0;
    if (returnedDevisId) {
      renderStatus(container, returnedDevisId, queryParam('gf_token') || '');
      return;
    }

    if (!GF.configured || !propertyId) {
      container.innerHTML = '';
      container.appendChild(GF.el('div', { class: 'gf-error' }, GF.t('unavailable')));
      return;
    }
    container.innerHTML = '';
    container.appendChild(GF.el('div', { class: 'gf-loading' }, GF.t('loading')));

    Promise.all([
      GF.api('GET', '/properties/' + propertyId),
      showOptions ? GF.api('GET', '/properties/' + propertyId + '/options') : Promise.resolve({ status: 200, body: { data: { ungrouped: [], groups: [] } } }),
      showOptions ? GF.api('GET', '/properties/' + propertyId + '/resources') : Promise.resolve({ status: 200, body: { data: [] } }),
      // The CGV version the guest will accept (specs/reservations/terms-acceptance-record.md rule 10). Absent when
      // nothing is published: GuestFlow then refuses the request itself, with its own message.
      GF.api('GET', '/terms'),
    ]).then(function (r) {
      if (r[0].status < 200 || r[0].status >= 300 || !r[0].body || !r[0].body.data) {
        container.innerHTML = '';
        container.appendChild(GF.el('div', { class: 'gf-error' }, GF.errorMessage(r[0])));
        return;
      }
      // No CGV published while GuestFlow requires them: every request would be refused at the end,
      // so the form is not offered at all (specs/site/wordpress-plugin.md rule 21).
      var termsError = r[3].body && r[3].body.error;
      if (termsError && termsError.code === 'TERMS_NOT_CONFIGURED' && termsError.details && termsError.details[0]
        && termsError.details[0].bookingClosed === true) {
        container.innerHTML = '';
        container.appendChild(GF.el('div', { class: 'gf-error', role: 'status' }, GF.t('bookingClosed')));
        return;
      }
      var termsData = GF.ok(r[3]);
      build(container, propertyId, r[0].body.data, (r[1].body && r[1].body.data) || {}, (r[2].body && r[2].body.data) || [], payOnline, termsData, offerRequest);
    });
  }

  // Success-page view: poll the booking-request status until the payment confirms (the webhook/poll on
  // the GuestFlow side converts the devis → reservation + sends the confirmation email). Read-only.
  function renderStatus(container, devisId, token) {
    container.innerHTML = '';
    var box = GF.el('div', { class: 'gf-booking' });
    container.appendChild(box);
    function waiting() {
      box.innerHTML = '';
      box.appendChild(GF.el('div', { class: 'gf-loading' }, GF.t('confirmingPayment')));
    }

    function recap(d) {
      box.innerHTML = '';
      box.appendChild(GF.el('div', { class: 'gf-success' }, GF.t(d.status === 'conflict' ? 'paymentConflict' : 'paymentConfirmed')));
      if (d.propertyName || d.startDate) {
        var lines = GF.el('div', { class: 'gf-summary' });
        lines.appendChild(GF.el('div', { class: 'gf-summary-line' }, GF.el('strong', {}, GF.t('stayRecap')), GF.el('span', {}, d.propertyName || '')));
        if (d.startDate) lines.appendChild(GF.el('div', { class: 'gf-summary-line' }, GF.el('span', {}, GF.t('startDate') + ' → ' + GF.t('endDate')), GF.el('span', {}, d.startDate + ' → ' + d.endDate)));
        var recapTotal = d.totalStayPrice != null ? d.totalStayPrice : d.finalPrice; // tax-inclusive when the server provides it
        if (recapTotal != null) lines.appendChild(GF.el('div', { class: 'gf-summary-line gf-summary-total' }, GF.el('span', {}, GF.t('total')), GF.el('span', {}, GF.euro(recapTotal))));
        // Online-deposit flow: only the acompte was collected — surface the solde still due. The server
        // includes this block only when the balance is unpaid.
        var depositFlow = d.payment && d.payment.mode === 'deposit' && d.payment.balanceAmount;
        if (depositFlow) {
          if (d.payment.depositAmount != null) lines.appendChild(GF.el('div', { class: 'gf-summary-line' }, GF.el('span', {}, GF.t('depositPaid')), GF.el('span', {}, GF.euro(d.payment.depositAmount))));
          var solLabel = d.payment.balanceDueDate ? GF.t('balanceDueBefore', d.payment.balanceDueDate) : GF.t('balance');
          lines.appendChild(GF.el('div', { class: 'gf-summary-line' }, GF.el('span', {}, solLabel), GF.el('span', {}, GF.euro(d.payment.balanceAmount))));
        }
        box.appendChild(lines);
        if (depositFlow) box.appendChild(GF.el('div', { class: 'gf-inline-info' }, GF.t('balanceEmailFollows')));
      }
    }

    // A reload of the return page must not count the payment twice (specs/site/site-traffic-analytics.md rule 10).
    function trackPaidOnce(d) {
      try {
        var key = 'gf_paid_' + devisId;
        if (window.sessionStorage.getItem(key)) return;
        window.sessionStorage.setItem(key, '1');
      } catch (e) { /* no storage: count it */ }
      GF.track('booking-paid', { lodging: GF.slug(d.propertyName) });
    }

    function poll() {
      var qs = token ? ('?token=' + encodeURIComponent(token)) : '';
      GF.poll(function () {
        return GF.api('GET', '/booking-requests/' + devisId + '/status' + qs).then(function (res) {
          var d = (res.body && res.body.data) || {};
          if (d.status === 'confirmed' || d.status === 'conflict') {
            keep.clear();
            if (d.status === 'confirmed') trackPaidOnce(d);
            recap(d);
            return true;
          }
          // The stay was cancelled after the request: nothing more will confirm, so the polling stops.
          if (d.status === 'cancelled') {
            box.innerHTML = '';
            box.appendChild(GF.el('div', { class: 'gf-inline-warn' }, GF.t('paymentCancelled')));
            return true;
          }
          // The link lapsed unpaid and none replaced it: nothing more will confirm, so the polling stops.
          if (d.status === 'expired') {
            box.innerHTML = '';
            box.appendChild(GF.el('div', { class: 'gf-inline-warn' }, GF.t('paymentExpired')));
            // Rule 15 — the same page without the return address: the form comes back as it was kept, with « Payer » and « Envoyer une demande sans payer ».
            var resume = GF.el('button', { type: 'button', class: 'gf-btn gf-btn-alt' }, GF.t('bkResume'));
            resume.addEventListener('click', function () {
              var url = new URL(window.location.href);
              url.searchParams.delete('gf_payment');
              url.searchParams.delete('gf_token');
              window.location.assign(url.toString());
            });
            box.appendChild(resume);
            return true;
          }
          waiting();
          return false;
        });
      }, {
        every: 3000, tries: 20,
        onGiveUp: function () {
          box.innerHTML = '';
          box.appendChild(GF.el('div', { class: 'gf-inline-warn' }, GF.t('paymentPending')));
        },
      });
    }

    waiting();
    poll();
  }

  function build(container, propertyId, detail, options, resources, payOnline, termsData, offerRequest) {
    var f = {}; // field refs
    var debounceTimer = null;
    var lastQuote = null;
    // Funnel events (specs/site/site-traffic-analytics.md rule 10) fire once per step change: the quote
    // recomputes on every stepper click, the funnel must not count those.
    var lodging = GF.slug(detail.name);
    var tracked = {};
    function trackOnce(name, key, props) {
      if (tracked[name] === key) return;
      tracked[name] = key;
      GF.track(name, Object.assign({ lodging: lodging }, props || {}));
    }
    // Rule 4 of specs/site/site-analytics-finer-measurement.md: the month asked and how far ahead, from the visitor's own date; never a date.
    function whenOf(startIso) {
      try {
        var F = GF.funnel;
        if (!F) return {};
        var d = new Date();
        var pad = function (n) { return (n < 10 ? '0' : '') + n; };
        return { month: F.monthOf(startIso), lead: F.leadBucket(d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()), startIso) };
      } catch (e) { return {}; }
    }
    function nightsOf(a, b) { return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000); }

    // ---- state (steppers render FROM this, never from input values) ----
    var state = {
      start: null, end: null,
      checkInTime: detail.defaultCheckIn || '16:00',
      checkOutTime: detail.defaultCheckOut || '10:00',
      adults: 2, teens: 0, children: 0, babies: 0, babyBeds: 0,
      opt: {}, res: {}, cnt: {},
      // Cancellation insurance (specs/payments/cancellation-insurance.md §3.4): null = not answered yet.
      // Never pre-set — the visitor must choose, and the submit stays locked until they do.
      insurance: null,
    };

    // The cot resource is couchage, not a supplement line: it feeds the devis `babyBeds` field via
    // the conditional baby-beds stepper (spec rule 12), exactly like the previous popup.
    //
    // Recognised by the API's `isBabyBed` flag, never by its title. Matching « Lit bébé » worked only
    // while the API answered in French: once the catalogue translated the resource, an English page
    // received « Baby bed », the test missed, and the cot was offered in the extras to every visitor —
    // babies or none. The name test survives as the fallback for a GuestFlow older than the flag: the
    // plugin updates itself from its own manifest, so it can run ahead of the server.
    var babyRes = null;
    var supplements = (resources || []).filter(function (x) {
      var n = ((x.name || '') + ' ' + (x.nameEn || '')).toLowerCase();
      var isCot = x.isBabyBed === true
        || (x.isBabyBed === undefined && (n.indexOf('lit bébé') >= 0 || n.indexOf('lit bebe') >= 0 || n.indexOf('baby bed') >= 0));
      if (isCot) { babyRes = x; return false; }
      return true;
    });

    // Hide ONLY the time-derived auto-options (arrival/departure are driven by the date/time
    // fields, not a quantity). Paid add-ons (bed/bathroom linen, breakfast, …) stay selectable.
    // See specs/site/wordpress-plugin.md.
    // `baby_bed` joins them (specs/options/baby-bed-supplement.md §3.5 rule 18): the cot supplement is
    // derived from the baby-beds stepper below, so offering it as a tickable line would let the
    // visitor order it twice.
    var HIDDEN_AUTO = { early_check_in: 1, late_check_out: 1, baby_bed: 1 };
    function selectable(list) {
      return (list || []).filter(function (o) { return !HIDDEN_AUTO[o.autoOptionType]; });
    }
    // The options payload is grouped server-side (specs/options/option-categories.md §4.4):
    // `{ ungrouped, groups: [{ category, options }] }`. Tolerate a bare array so a stale proxy
    // cache from before the change still renders (everything then lands in the flat list).
    var pickable = selectable(Array.isArray(options) ? options : (options && options.ungrouped));
    var optionGroups = (!Array.isArray(options) && options && options.groups ? options.groups : [])
      .map(function (g) { return { category: g.category, options: selectable(g.options) }; })
      .filter(function (g) { return g.options.length > 0; });
    // The insurance travels in its own key, already excluded from ungrouped/groups server-side
    // (specs/payments/cancellation-insurance.md §3.3 rule 18). Absent (unconfigured, or a stale proxy cache
    // from before the change) → no block and no mandatory question, the funnel behaves as before.
    var insurance = (!Array.isArray(options) && options && options.cancellationInsurance) || null;
    // Which categories the visitor has unfolded. Collapsed by default (rule 15).
    var openGroups = {};

    function persons() { return (state.adults || 0) + (state.teens || 0) + (state.children || 0); }

    // ---- availability (blocked nights), loaded forward as the visitor navigates ----
    var blocked = {};
    var loadedTo = null; // ISO date up to which blockedDates are known
    // Per bookable arrival, its minimum stay and earliest departure; per free night, its price — both
    // computed by GuestFlow (specs/site/booking-drawer-friction.md rules 10 + 13). `hasWindows` stays false
    // against a GuestFlow older than that: the calendar then behaves exactly as before.
    var arrivals = {};
    var nightPrices = {};
    var hasWindows = false;
    function isBlocked(d) { return !!blocked[d]; }
    function arrivalOf(d) { return hasWindows ? arrivals[d] || null : null; }
    function isShortDeparture(d) {
      var a = state.start && arrivalOf(state.start);
      return !!(a && d > state.start && d < a.earliestDeparture);
    }
    function longDate(iso) { return GF.date(iso + 'T00:00:00', { day: 'numeric', month: 'long' }); }
    function rangeHasBlocked(a, b) { var c = a; while (c < b) { if (isBlocked(c)) return true; c = addDaysIso(c, 1); } return false; }

    // The first bookable arrival on or after each window the server was asked about
    // (`nextAvailableDate`, specs/site/wp-booking-widget-redesign.md rule 30): [{ from, next }], `next`
    // null when there is none within a year. A GuestFlow older than the field answers without it:
    // nothing is recorded, and the calendar simply shows no way out, as before.
    var nextReplies = [];
    function recordNext(from, data) {
      if (data && Object.prototype.hasOwnProperty.call(data, 'nextAvailableDate')) nextReplies.push({ from: from, next: data.nextAvailableDate || null });
    }
    // What the answers already received say about « the first bookable arrival on or after `day` »:
    // an answer from an earlier day settles it unless its arrival lies before `day`. undefined = unknown.
    function knownNextFrom(day) {
      for (var i = 0; i < nextReplies.length; i++) {
        var r = nextReplies[i];
        if (r.from <= day && (r.next === null || r.next >= day)) return r.next;
      }
      return undefined;
    }
    function nextFreeFrom(startIso, untilIso) {
      var known = knownNextFrom(startIso);
      if (known !== undefined) return Promise.resolve(known);
      return GF.api('GET', '/properties/' + propertyId + '/availability?from=' + startIso + '&to=' + untilIso).then(function (res) {
        var data = GF.ok(res);
        recordHorizon(data);
        recordNext(startIso, data);
        return (data && data.nextAvailableDate) || null;
      });
    }

    // The last day the server lets the public book (rule 51 of the gift-voucher campaigns spec): it comes with
    // every availability answer, and the calendar only greys out and stops at what it says.
    var horizonUntil = null;
    function recordHorizon(data) {
      if (data && typeof data.horizonUntil === 'string') horizonUntil = data.horizonUntil;
    }

    function forgetAvailability() {
      blocked = {};
      arrivals = {};
      nightPrices = {};
      nextReplies = [];
      loadedTo = null;
    }

    function ensureAvailability(untilIso) {
      if (loadedTo && untilIso <= loadedTo) return Promise.resolve();
      var from = loadedTo || todayIso();
      if (horizonUntil && from >= horizonUntil) return Promise.resolve();
      return GF.api('GET', '/properties/' + propertyId + '/availability?from=' + from + '&to=' + untilIso).then(function (res) {
        var data = GF.ok(res);
        if (data) {
          recordHorizon(data);
          (data.blockedDates || []).forEach(function (x) { blocked[x] = true; });
          recordNext(from, data);
          if (Array.isArray(data.arrivals)) {
            hasWindows = true;
            data.arrivals.forEach(function (a) { arrivals[a.date] = a; });
            (data.nightPrices || []).forEach(function (n) { nightPrices[n.date] = n.price; });
          }
          loadedTo = untilIso;
        }
      });
    }

    // ---- calendar (range select — the ONLY way to set the dates, spec §3.1-4) ----
    var calBase = firstOfMonth(new Date());
    var calMonths = GF.el('div', { class: 'gf-cal-wrap' });
    // Spoken as it changes: the hint is where a refused date explains itself (rule 15).
    var calHint = GF.el('div', { class: 'gf-cal-hint', role: 'status', 'aria-live': 'polite' });
    // « Prochaine disponibilité » — shown only when the two visible months hold no bookable arrival (rule 30).
    var calNext = GF.el('div', { class: 'gf-cal-next', 'aria-live': 'polite' });
    // What the day states mean (rule 31): free, taken, and the stay being chosen.
    var calLegend = GF.el('div', { class: 'gf-cal-legend', 'aria-hidden': 'true' },
      GF.el('span', {}, GF.el('i', { class: 'gf-sw-free' }), GF.t('legendFree')),
      GF.el('span', {}, GF.el('i', { class: 'gf-sw-taken' }), GF.t('legendTaken')),
      GF.el('span', {}, GF.el('i', { class: 'gf-sw-stay' }), GF.t('stayRecap'))
    );
    var calPrev = GF.el('button', { class: 'gf-cal-nav', type: 'button', 'aria-label': GF.t('calPrevMonth'), onClick: function () { navCal(-1); } }, '‹');
    var calNextBtn = GF.el('button', { class: 'gf-cal-nav', type: 'button', 'aria-label': GF.t('calNextMonth'), onClick: function () { navCal(1); } }, '›');
    // A row of month chips to jump straight to a month, from this one to the horizon's (drawn once the server has said where it is).
    var calChips = GF.el('div', { class: 'gf-cal-chips', role: 'group', 'aria-label': GF.t('calJumpToMonth') });
    var calBox = GF.el('div', { class: 'gf-cal-box' },
      GF.el('div', { class: 'gf-cal-topbar' },
        calPrev,
        GF.el('strong', {}, GF.t('selectDates')),
        calNextBtn
      ),
      calChips, calNext, calMonths, calHint, calLegend
    );

    // The month strip slides the way the visitor asked to go (CSS handles reduced motion).
    var slideDir = 0;
    // The two panes end on the horizon's month: going further would only show closed days.
    function lastBase() {
      var current = firstOfMonth(new Date());
      if (!horizonUntil) return null;
      var before = addMonths(firstOfMonth(new Date(horizonUntil + 'T00:00:00')), -1);
      return before < current ? current : before;
    }
    function goToMonth(target) {
      var last = lastBase();
      var first = firstOfMonth(new Date());
      if (target < first) target = first;
      if (last && target > last) target = last;
      if (target.getTime() === calBase.getTime()) return;
      slideDir = target > calBase ? 1 : -1;
      calBase = target;
      renderCal();
    }
    function navCal(dir) {
      goToMonth(addMonths(calBase, dir));
    }
    function renderChips() {
      calChips.innerHTML = '';
      if (!horizonUntil) return;
      var last = firstOfMonth(new Date(horizonUntil + 'T00:00:00'));
      var year = null;
      for (var m = firstOfMonth(new Date()); m <= last; m = addMonths(m, 1)) {
        var withYear = m.getFullYear() !== year;
        year = m.getFullYear();
        var label = MONTHS_SHORT[m.getMonth()] + (withYear ? ' ' + year : '');
        var shown = m.getTime() === calBase.getTime() || m.getTime() === addMonths(calBase, 1).getTime();
        calChips.appendChild(GF.el('button', {
          type: 'button', class: 'gf-cal-chip' + (shown ? ' gf-on' : ''), 'aria-pressed': shown ? 'true' : 'false',
          'aria-label': MONTHS[m.getMonth()] + ' ' + year,
          onClick: (function (target) { return function () { goToMonth(target); }; })(m),
        }, label));
      }
      var on = calChips.querySelector('.gf-on');
      // The strip scrolls itself: an element scroll call would also scroll the closed drawer's overflow:hidden body (wp-booking-widget-redesign rule 34).
      if (on && calChips.scrollWidth > calChips.clientWidth) calChips.scrollLeft = on.offsetLeft - (calChips.clientWidth - on.offsetWidth) / 2;
    }
    // « Voir » rebuilds the grid under the button that held the focus: the focus moves to the day
    // the box announced, so a keyboard or screen-reader user lands where the eye does.
    var focusDay = null;
    function jumpTo(iso) {
      var target = firstOfMonth(new Date(iso + 'T00:00:00'));
      var last = lastBase();
      if (last && target > last) target = last;
      slideDir = target > calBase ? 1 : -1;
      calBase = target;
      focusDay = iso;
      renderCal();
    }

    // `hint` overrides the default « pick a date » nudge. It is NOT optional sugar: availability
    // resolves asynchronously, so a caller that set an error message before calling renderCal saw it
    // wiped one microtask later by the default — which is how a refused stay ended up greying the
    // next button while saying only « Sélectionnez votre date de départ ».
    var renderSeq = 0;
    function renderCal(hint) {
      var windowStart = isoOf(calBase);
      var seq = ++renderSeq;
      var windowEnd = isoOf(addMonths(calBase, 2));
      if (horizonUntil && horizonUntil < windowEnd) windowEnd = horizonUntil;
      ensureAvailability(windowEnd).then(function () {
        if (seq !== renderSeq) return;
        // The first answer says where the horizon is: the window ends there, and the chips can be drawn.
        if (horizonUntil && horizonUntil < windowEnd) windowEnd = horizonUntil;
        renderChips();
        // A re-render rebuilds every day: the one that held the focus gets it back.
        var focused = focusDay || (document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.gfDay : null);
        focusDay = null;
        calMonths.innerHTML = '';
        for (var i = 0; i < 2; i++) calMonths.appendChild(monthGrid(addMonths(calBase, i)));
        if (focused) {
          var again = calMonths.querySelector('[data-gf-day="' + focused + '"]');
          if (again) again.focus({ preventScroll: true });
        }
        if (slideDir) {
          calMonths.classList.remove('gf-slide-next', 'gf-slide-prev');
          void calMonths.offsetWidth; // restart the animation on a quick second click
          calMonths.classList.add(slideDir > 0 ? 'gf-slide-next' : 'gf-slide-prev');
          slideDir = 0;
        }
        calPrev.disabled = calBase <= firstOfMonth(new Date());
        var last = lastBase();
        calNextBtn.disabled = Boolean(last && calBase >= last);
        renderNextFree(seq, windowStart, windowEnd, hint);
        if (hint) { setHint(hint.msg, hint.isError); return; }
        setHint(defaultHint());
      });
    }

    // Nothing to book in the two months on screen: say when the first bookable arrival is, and offer
    // to go there. The date is the server's — it knows the minimum stay and the arrival days, which a
    // free cell does not show. The answers already received are reused; a window with no free cell
    // and no answer about it asks once more.
    function renderNextFree(seq, windowStart, windowEnd, hint) {
      calNext.innerHTML = '';
      var today = todayIso();
      var from = windowStart > today ? windowStart : today;
      if (knownNextFrom(from) === undefined) {
        for (var d = from; d < windowEnd; d = addDaysIso(d, 1)) { if (!isBlocked(d)) return; }
      }
      nextFreeFrom(from, windowEnd).then(function (next) {
        if (seq !== renderSeq || !next || next < windowEnd) return;
        var label = GF.date(new Date(next + 'T00:00:00'), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        calNext.appendChild(GF.el('span', {}, GF.t('nextAvailable', label)));
        calNext.appendChild(GF.el('button', { type: 'button', class: 'gf-cal-next-go', onClick: function () { jumpTo(next); } }, GF.t('nextAvailableGo')));
        // The prompt to pick an arrival would contradict the box: nothing here can be picked.
        if (!hint) setHint('');
      });
    }

    // What the next click will do, spelled out. A complete range is still editable — nothing else
    // on screen says so, and a visitor who had to guess ended up rebuilding the whole selection.
    function defaultHint() {
      if (!state.start) return GF.t('pickArrival');
      if (!state.end) return GF.t('pickDeparture');
      return GF.t('changeDeparture');
    }

    function setHint(msg, isError) {
      calHint.textContent = msg || '';
      calHint.className = 'gf-cal-hint' + (isError ? ' gf-cal-hint-error' : '');
      // A refusal the visitor never scrolls to explains nothing. The calendar is two months tall on
      // a phone, so a date picked low in the grid can leave the message off-screen.
      if (isError && calHint.scrollIntoView) calHint.scrollIntoView({ block: 'nearest' });
    }

    function monthGrid(monthDate) {
      var year = monthDate.getFullYear();
      var month = monthDate.getMonth();
      var today = todayIso();
      var grid = GF.monthGrid(year, month, function (ds, d) {
        // Only a night that is actually taken is closed. A date sitting before the arrival, or one
        // whose range would cross a taken night, stays clickable and lands a new arrival: closing
        // them killed half the calendar as soon as an arrival was picked.
        var past = ds < today || Boolean(horizonUntil && ds > horizonUntil);
        var taken = !past && isBlocked(ds);
        // With the server's windows, a date that can neither start a stay nor end the current one
        // is closed like a taken night (specs/site/booking-drawer-friction.md rule 10, first edge case).
        var asDeparture = state.start && ds > state.start && !rangeHasBlocked(state.start, ds);
        if (!past && !taken && hasWindows && !asDeparture && ds !== state.start && !arrivalOf(ds)) taken = true;
        var disabled = past || taken;
        var short = !disabled && isShortDeparture(ds);
        // Past and taken never look alike (rule 31): a past day is noise, a taken night is news.
        var cls = 'gf-cal-day' + (past ? ' gf-past' : (taken ? ' gf-taken' : ''));
        if (state.start && ds === state.start) cls += ' gf-edge';
        if (state.end && ds === state.end) cls += ' gf-edge';
        if (state.start && state.end && ds > state.start && ds < state.end) cls += ' gf-range';
        if (short) cls += ' gf-short';
        // Under the day: the minimum a too-short departure misses, or the night's price (rules 11, 13).
        var under = null;
        if (short) under = GF.el('small', { class: 'gf-cal-price', 'aria-hidden': 'true' }, GF.t('minShort', arrivalOf(state.start).minNights));
        else if (!disabled && nightPrices[ds] != null) under = GF.el('small', { class: 'gf-cal-price', 'aria-hidden': 'true' }, String(Math.round(nightPrices[ds])));
        // Read in full, with its state (rule 15): « vendredi 6 novembre 2026, indisponible ».
        var isEdge = (state.start && ds === state.start) || (state.end && ds === state.end);
        var btn = GF.el('button', {
          type: 'button', class: cls, disabled: disabled ? 'disabled' : null,
          'aria-label': GF.dayLabel(year, month, d, taken),
          'aria-pressed': isEdge ? 'true' : 'false',
          'aria-disabled': short ? 'true' : null,
          'data-gf-day': ds,
          onClick: (function (iso) { return function (ev) { onPick(iso, ev && ev.currentTarget); }; })(ds),
        }, String(d), under);
        return btn;
      });
      var label = MONTHS[month] + ' ' + year;
      return GF.el('div', { class: 'gf-cal-month' }, GF.el('div', { class: 'gf-cal-title' }, label), grid);
    }

    // The arrival anchors the selection (spec §3.4): once it is set, every later date is a
    // departure — whether one was already chosen or not — so a stay is lengthened or shortened in
    // one click. Clicking the arrival itself is the way out: it starts the choice over.
    function onPick(ds, btn) {
      if (state.start && ds === state.start) { clearDates(); return; }
      // A departure under the minimum is refused where it is tapped, and the earliest valid one is
      // named (specs/site/booking-drawer-friction.md rule 11) — the visitor no longer learns the rule from
      // a refused quote.
      if (isShortDeparture(ds)) {
        if (btn) { btn.classList.remove('gf-shake'); void btn.offsetWidth; btn.classList.add('gf-shake'); }
        setHint(GF.t('minNightsPick', arrivalOf(state.start).minNights, longDate(arrivalOf(state.start).earliestDeparture)), true);
        GF.track('booking-unavailable', Object.assign({ lodging: lodging, reason: 'min-nights-tap' }, whenOf(state.start)));
        return;
      }
      if (!state.start || ds < state.start) { state.start = ds; state.end = null; afterDatesChange(arrivalHint(ds)); return; }
      if (rangeHasBlocked(state.start, ds)) { state.start = ds; state.end = null; afterDatesChange({ msg: GF.t('rangeBlocked'), isError: true }); return; }
      state.end = ds;
      afterDatesChange();
    }

    // Rule 12: right after the arrival, say how far the stay must go.
    function arrivalHint(ds) {
      var a = arrivalOf(ds);
      return a && a.minNights > 1 ? { msg: GF.t('minNightsFrom', longDate(a.earliestDeparture), a.minNights) } : undefined;
    }

    function clearDates() {
      state.start = null;
      state.end = null;
      afterDatesChange();
    }

    function afterDatesChange(hint) {
      if (state.start && state.end) trackOnce('booking-dates', state.start + '|' + state.end, { nights: nightsOf(state.start, state.end) });
      f.startDisplay.value = state.start ? shortDate(state.start) : '—';
      f.endDisplay.value = state.end ? shortDate(state.end) : '—';
      f.clearDates.disabled = !state.start && !state.end;
      renderCal(hint);
      scheduleQuote();
    }

    // A field and its label, tied by `for` so a screen reader names the input (rule 15).
    function field(labelText, input, extraClass) {
      var id = GF.uid('gf-field');
      input.setAttribute('id', id);
      return GF.el('div', { class: 'gf-field' + (extraClass ? ' ' + extraClass : '') }, GF.el('label', { for: id }, labelText), input);
    }

    // ---- read-only date recap + time selects (spec §3.3, §3.5) ----
    f.startDisplay = GF.el('input', { type: 'text', class: 'gf-ro', readonly: 'readonly', tabindex: '-1', 'aria-readonly': 'true', value: '—' });
    f.endDisplay = GF.el('input', { type: 'text', class: 'gf-ro', readonly: 'readonly', tabindex: '-1', 'aria-readonly': 'true', value: '—' });
    f.checkInTime = GF.el('input', { type: 'time', value: state.checkInTime, onInput: function () { state.checkInTime = f.checkInTime.value; scheduleQuote(); } });
    f.checkOutTime = GF.el('input', { type: 'time', value: state.checkOutTime, onInput: function () { state.checkOutTime = f.checkOutTime.value; scheduleQuote(); } });

    // Second way out of a selection, sitting next to the values it clears (the first is clicking
    // the arrival in the grid). Disabled while there is nothing to clear.
    f.clearDates = GF.el('button', {
      type: 'button', class: 'gf-dates-clear', disabled: 'disabled',
      title: GF.t('clearDates'), 'aria-label': GF.t('clearDates'),
      onClick: function () { clearDates(); },
    }, '✕', GF.el('span', {}, GF.t('clearDatesShort')));

    // The dates, then the two times on a row of their own: sharing one row, « Heure de départ »
    // wrapped alone onto a second line (specs/site/wp-booking-widget-redesign.md rule 32).
    var datesRow = GF.el('div', { class: 'gf-row' },
      field(GF.t('startDate'), f.startDisplay),
      field(GF.t('endDate'), f.endDisplay),
      GF.el('div', { class: 'gf-field gf-field-clear' }, f.clearDates)
    );
    var timesRow = GF.el('div', { class: 'gf-row gf-row-times' },
      field(GF.t('checkInTime'), f.checkInTime, 'gf-field-time'),
      field(GF.t('checkOutTime'), f.checkOutTime, 'gf-field-time')
    );

    // ---- stepper (− n +), the single quantity control of the widget (spec §3.6-7, ≥44px) ----
    // `name` is the line the stepper counts: its buttons read « Ajouter : Adultes » (rule 15).
    function stepper(get, set, min, max, name) {
      var val = GF.el('span', { class: 'gf-step-val' }, String(get()));
      function ceiling() { return (typeof max === 'function') ? max() : (max == null ? 99 : max); }
      function floor() { return (typeof min === 'function') ? min() : min; }
      // Repaint WITHOUT asking for a new quote: the quote itself is what tells us the number moved
      // (a cap lowered it), and re-quoting from here would loop.
      function repaint() {
        val.textContent = String(get());
        paintTravelers();
        inc.disabled = get() >= ceiling();
        if (typeof min === 'function') dec.disabled = get() <= floor();
      }
      function apply(v) { set(v); repaint(); scheduleQuote(); }
      var dec = GF.el('button', { type: 'button', class: 'gf-step-btn', 'aria-label': GF.t('stepRemove', name || ''), onClick: function () { apply(Math.max(floor(), get() - 1)); } }, '−');
      var inc = GF.el('button', {
        type: 'button', class: 'gf-step-btn', 'aria-label': GF.t('stepAdd', name || ''),
        onClick: function () { apply(Math.min(ceiling(), get() + 1)); },
      }, '+');
      val.setAttribute('aria-live', 'polite');
      var node = GF.el('span', { class: 'gf-step', role: 'group', 'aria-label': name || null }, dec, val, inc);
      node.gfRepaint = repaint;
      repaint();
      return node;
    }

    // Uniform row: [title + subtitle] … [price italic] [stepper] — one layout for guests, options
    // and resources (spec §3.7). `note`/`desc` render under the row when provided.
    function line(title, subtitle, priceText, control, extras) {
      var main = GF.el('div', { class: 'gf-line-main' },
        GF.el('div', { class: 'gf-line-title' }, title),
        subtitle ? GF.el('div', { class: 'gf-line-sub' }, subtitle) : null
      );
      var head = GF.el('div', { class: 'gf-line-head' },
        main,
        priceText ? GF.el('span', { class: 'gf-line-price' }, priceText) : null,
        control
      );
      var wrap = GF.el('div', { class: 'gf-line' }, head);
      (extras || []).forEach(function (x) { if (x) wrap.appendChild(x); });
      return wrap;
    }

    // ---- Voyageurs (spec §3.6) ----
    // The cot supplement's unit price, straight from the catalogue the API serves — the plugin never
    // hardcodes an amount (specs/options/baby-bed-supplement.md §3.5 rule 17). 0 / absent = this logement
    // does not charge for cots, and the row keeps its « selon disponibilité » wording.
    var babyBedPrice = (function () {
      var all = Array.isArray(options) ? options : [].concat(
        (options && options.ungrouped) || [],
        ((options && options.groups) || []).reduce(function (acc, g) { return acc.concat(g.options || []); }, [])
      );
      for (var i = 0; i < all.length; i++) {
        if (all[i] && all[i].autoOptionType === 'baby_bed') return Number(all[i].price || 0);
      }
      return 0;
    })();
    var babyBedsSub = babyBedPrice > 0
      ? GF.t('babyBedsSubPriced', GF.euro(babyBedPrice))
      : GF.t('babyBedsSub');

    // specs/options/baby-bed-count-independent.md rule 6 — the count is bounded by the cots free for the stay and nothing else: the last quote's
    // `babyBeds.available`, else the cot's `stock` (before any date is chosen), else — a GuestFlow older than both — the babies.
    var cotsFree = null;
    function cotCeiling() {
      if (cotsFree !== null) return cotsFree;
      return babyRes && typeof babyRes.stock === 'number' ? babyRes.stock : state.babies;
    }
    var babyBedsHolder = GF.el('div', {});
    // Rule 1: a property that accepts no baby takes no cot. A GuestFlow older than `stock` still bounds the cots by the babies,
    // so it keeps its old gate rather than draw a stepper stuck at 0 for a party of children.
    function cotsOffered() {
      if (!babyRes || !(Number(detail.maxBabies || 0) > 0)) return false;
      if (typeof babyRes.stock !== 'number') return state.babies > 0;
      return state.babies + state.children > 0;
    }
    function renderBabyBeds() {
      babyBedsHolder.innerHTML = '';
      if (cotsOffered()) {
        state.babyBeds = Math.min(state.babyBeds, cotCeiling());
        babyBedsHolder.appendChild(line(GF.t('babyBedsLabel'), babyBedsSub, null,
          stepper(function () { return state.babyBeds; }, function (v) { state.babyBeds = Math.min(v, cotCeiling()); }, 0, cotCeiling, GF.t('babyBedsLabel'))));
      } else {
        state.babyBeds = 0;
      }
    }

    // Capacity — ONE total for everyone over 2, babies apart (GuestFlow
    // specs/reservations/property-capacity-single-total.md §3 rule 13). Capping the steppers here is what stops a
    // visitor composing an occupancy the API would reject with 409 OVER_CAPACITY at submit time.
    // The server never advertises 0 any more (it falls back to the included guests, then 2 —
    // specs/site/site-extra-guest-line.md rule 6); `|| 2` only covers an older server, with the same floor.
    var maxGuests = Number(detail.maxGuests || detail.maxAdults || 0) || 2;
    var maxBabies = Number(detail.maxBabies || 0);
    // The widget opens on 2 adults — a 1-guest property would start over capacity.
    if (state.adults > maxGuests) state.adults = maxGuests;
    // Rule 19 — the party size of the link, when the property can host it.
    var stayInUrl = stayFromUrl();
    if (stayInUrl.guests && stayInUrl.guests <= maxGuests) state.adults = stayInUrl.guests;
    // Rules 2-3 — the party kept for this property, cut to what it can host today; the link's own party wins.
    var kept = keep.read();
    if (kept && kept.property !== propertyId) kept = null;
    function keptInt(value, max) {
      var n = Math.floor(Number(value));
      return n >= 0 ? Math.min(n, Math.max(0, max)) : 0;
    }
    // The link's party is the whole party: none of the kept composition is added to it.
    if (kept && !(stayInUrl.guests && stayInUrl.guests <= maxGuests)) {
      state.adults = Math.max(1, keptInt(kept.adults, maxGuests));
      state.teens = keptInt(kept.teens, maxGuests - persons());
      state.children = keptInt(kept.children, maxGuests - persons());
      state.babies = keptInt(kept.babies, maxBabies);
      state.babyBeds = keptInt(kept.babyBeds, state.babies);
    }
    function guestCap(get) {
      return function () {
        return get() + Math.max(0, maxGuests - persons());
      };
    }
    var capacityNote = GF.t('capacity') + ' : ' + maxGuests + ' ' + GF.t('guestsUnit')
      + (maxBabies ? ' · ' + maxBabies + ' ' + GF.t('babiesUnit') : '');
    // The base price covers a number of guests; every one beyond pays a supplement the live summary
    // prices (specs/site/site-extra-guest-line.md rule 4). No amount here: it depends on season and tiers.
    var includedGuests = Number(detail.basePriceIncludedGuests || 0);
    var includedNote = (includedGuests > 0 && maxGuests > includedGuests)
      ? GF.t('includedGuestsNote', includedGuests)
      : null;

    // Folded on one line (« 2 adultes · 0 enfant ▾ ») so the calendar and the first price stay on the
    // first screen; the steppers open on tap (specs/site/booking-drawer-friction.md rule 23).
    var travelersToggle = GF.el('button', {
      type: 'button', class: 'gf-travelers-toggle', 'aria-expanded': 'false',
      onClick: function () {
        var open = travelersToggle.getAttribute('aria-expanded') !== 'true';
        travelersToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        travelersBody.hidden = !open;
      },
    });
    var travelersBody = GF.el('div', { class: 'gf-travelers-body' },
      GF.el('div', { class: 'gf-line-sub' }, capacityNote),
      includedNote ? GF.el('div', { class: 'gf-line-sub' }, includedNote) : null,
      GF.el('div', { class: 'gf-lines' },
        line(GF.t('adults'), null, null, stepper(function () { return state.adults; }, function (v) { state.adults = v; renderSupplements(); }, 1, guestCap(function () { return state.adults; }), GF.t('adults'))),
        line(GF.t('teens'), GF.t('teensAges'), null, stepper(function () { return state.teens; }, function (v) { state.teens = v; renderSupplements(); }, 0, guestCap(function () { return state.teens; }), GF.t('teens'))),
        line(GF.t('children'), GF.t('childrenAges'), null, stepper(function () { return state.children; }, function (v) { state.children = v; renderBabyBeds(); renderSupplements(); }, 0, guestCap(function () { return state.children; }), GF.t('children'))),
        line(GF.t('babies'), GF.t('babiesAges'), null, stepper(function () { return state.babies; }, function (v) { state.babies = v; renderBabyBeds(); }, 0, function () { return maxBabies; }, GF.t('babies'))),
        babyBedsHolder
      )
    );
    travelersBody.hidden = true;
    var guestsBox = GF.el('div', { class: 'gf-section gf-travelers' }, travelersToggle, travelersBody);
    // Counting words, not figures: « 0 enfant » in French, « 0 children » in English.
    function plural(n, one, many) { return n + ' ' + GF.t(n === 1 || (n === 0 && /^fr/.test(GF.locale)) ? one : many); }
    function paintTravelers() {
      if (!travelersToggle) return;
      var kids = (state.teens || 0) + (state.children || 0);
      var text = plural(state.adults || 0, 'adultOne', 'adultMany') + ' · ' + plural(kids, 'childOne', 'childMany')
        + (state.babies ? ' · ' + plural(state.babies, 'babyOne', 'babyMany') : '');
      travelersToggle.textContent = '';
      travelersToggle.appendChild(GF.el('span', {}, text));
      travelersToggle.appendChild(GF.el('span', { class: 'gf-travelers-caret', 'aria-hidden': 'true' }, '▾'));
    }
    paintTravelers();

    // Per-option server caps and the nodes that render them. Filled by each quote, read by the
    // steppers: a cap is a stay's property, not the catalogue's (specs/site/site-meal-portions.md).
    var optionCaps = {};
    var optionNodes = {};
    // `optionCounts` of the last quote, by option: absent against an older GuestFlow, and then no count shows.
    var optionCounts = {};
    var optionTitles = {};

    function paintCount(id) {
      var node = optionNodes[id];
      var info = optionCounts[id];
      if (!node) return;
      var shown = Boolean(info) && info.selected != null && (state.opt[id] || 0) > 0;
      node.countRow.style.display = shown ? '' : 'none';
      if (!shown) return;
      node.countLabel.textContent = GF.t(info.kind === 'bathrobes' ? 'countBathrobes' : 'countPersons');
      // Told apart from the row's own − / + for a screen reader.
      var name = (optionTitles[id] || '') + ' — ' + node.countLabel.textContent;
      var btns = node.countStep.querySelectorAll('.gf-step-btn');
      btns[0].setAttribute('aria-label', GF.t('stepRemove', name));
      btns[1].setAttribute('aria-label', GF.t('stepAdd', name));
      node.countStep.gfRepaint();
    }

    // ---- Options & suppléments — ONE uniform list (spec §3.7-14) ----
    var supplementsList = GF.el('div', { class: 'gf-lines' });
    var groupsHolder = GF.el('div', {});
    var supplementsBox = (pickable.length || supplements.length || optionGroups.length)
      ? GF.el('div', { class: 'gf-section' }, GF.el('div', { class: 'gf-section-title' }, GF.t('supplements')), supplementsList, groupsHolder)
      : null;

    function priceText(item) {
      if (!item.price) return null;
      return GF.euro(item.price) + (item.priceUnitLabel ? ' · ' + item.priceUnitLabel : '');
    }

    // One selectable option row. `onChange` lets a category refresh its picked count without
    // re-rendering the whole list (which would steal focus mid-click).
    function optionLine(o, onChange) {
      if (!(o.id in state.opt)) state.opt[o.id] = 0;
      var progressive = o.priceType === 'per_participant_progressive';
      if (progressive && state.opt[o.id] > Math.max(1, persons())) state.opt[o.id] = Math.max(1, persons());
      var titleGroup = [o.title || ''];
      var extras = [];
      if (o.description) {
        var descBox = GF.el('div', { class: 'gf-line-desc', style: 'display:none' }, o.description);
        extras.push(descBox);
        titleGroup.push(GF.el('button', {
          type: 'button', class: 'gf-info-btn', title: o.description, 'aria-label': GF.t('moreInfo'),
          onClick: (function (box) { return function () { box.style.display = box.style.display === 'none' ? 'block' : 'none'; }; })(descBox),
        }, 'ⓘ'));
      }
      // No « à planifier » note on options — it belongs to host-scheduled resources only (spec §3.9).
      // The cap of a per-person card option (« 12 petits déjeuners au maximum ») is the server's to
      // decide and arrives with each quote, so it is read at click time from `optionCaps`
      // (specs/site/site-meal-portions.md rules 7-8).
      var max = function () {
        var server = optionCaps[o.id];
        if (progressive) return Math.max(1, persons());
        // Taken or not: the count the quote announces says how many (specs/linen/bathrobe-stay-option.md rules 6-7).
        if (optionCounts[o.id]) return 1;
        return server == null ? 99 : server;
      };
      // Where that cap explains itself, once the stay has dates and guests.
      var hint = GF.el('div', { class: 'gf-line-note', style: 'display:none' }, '');
      extras.push(hint);
      // The count of bath linen (people served) and of the bathrobe, with the bounds each quote announces.
      // Untouched = nothing is sent and the server follows the party.
      optionTitles[o.id] = o.title || '';
      var countLabel = GF.el('span', { class: 'gf-count-label' }, '');
      var countStep = stepper(
        function () { return state.cnt[o.id] !== undefined ? state.cnt[o.id] : (optionCounts[o.id] ? optionCounts[o.id].selected : 1); },
        function (v) { state.cnt[o.id] = v; },
        function () { return optionCounts[o.id] ? optionCounts[o.id].min : 1; },
        function () { return optionCounts[o.id] ? optionCounts[o.id].max : 99; },
        o.title || ''
      );
      var countRow = GF.el('div', { class: 'gf-line-count', style: 'display:none' }, countLabel, countStep);
      extras.push(countRow);
      var step = stepper(
        function () { return state.opt[o.id]; },
        function (v) {
          state.opt[o.id] = v;
          if (!v) delete state.cnt[o.id];
          paintCount(o.id);
          if (onChange) onChange();
        },
        0,
        max,
        o.title || ''
      );
      optionNodes[o.id] = { step: step, hint: hint, onChange: onChange, countRow: countRow, countLabel: countLabel, countStep: countStep };
      return line(
        GF.el('span', {}, titleGroup),
        o.quantityLabel || null,
        priceText(o),
        step,
        extras
      );
    }

    // A collapsible category (specs/options/option-categories.md §3 rules 15-16). Options the visitor has
    // already picked render ABOVE the fold and stay visible when the section is closed — a folded
    // section must never hide a charge.
    function renderGroup(group) {
      // Pinned = picked by the visitor, OR flagged `alwaysVisible` in the catalogue (rule 9bis) —
      // that's how « Petit déjeuner » keeps showing even though it now sits inside a category.
      function isPinned(o) { return o.alwaysVisible === true || (state.opt[o.id] || 0) > 0; }
      var open = Boolean(openGroups[group.category]);

      // The count is what's actually SELECTED — an always-visible line nobody picked must not
      // inflate it.
      function selectedCount() {
        return group.options.filter(function (o) { return (state.opt[o.id] || 0) > 0; }).length;
      }
      var countNode = GF.el('span', { class: 'gf-group-count' }, selectedCount() ? String(selectedCount()) : '');
      var head = GF.el('button', {
        type: 'button',
        class: 'gf-group-head',
        'aria-expanded': open ? 'true' : 'false',
        'aria-label': GF.t('categoryAria', group.category),
      },
        GF.el('span', { class: 'gf-group-title' }, group.category),
        countNode,
        GF.el('span', { class: 'gf-group-chevron' })
      );

      var pinnedBox = GF.el('div', { class: 'gf-lines' });
      var bodyLines = GF.el('div', { class: 'gf-lines' });
      var body = GF.el('div', { class: 'gf-group-body' + (open ? ' is-open' : '') }, bodyLines);
      var toggle = GF.el('button', { type: 'button', class: 'gf-group-toggle' }, '');

      // One node per option, built once. Picking a line MOVES its node between the pinned box and
      // the folded body instead of re-rendering the group — a re-render would rebuild the stepper
      // the visitor is clicking and steal its focus.
      var nodes = {};
      group.options.forEach(function (o) { nodes[o.id] = optionLine(o, sync); });

      // Re-home the lines in the category's own order, so one that becomes pinned lands in its
      // right place rather than at the end. Only nodes actually out of position are touched —
      // re-inserting a node that is already correct would blur whatever is focused inside it.
      function place(container, list) {
        list.forEach(function (o, i) {
          var node = nodes[o.id];
          if (container.children[i] !== node) container.insertBefore(node, container.children[i] || null);
        });
      }
      function sync() {
        // Moving a node across parents blurs whatever is focused inside it — which is exactly what
        // happens to the « + » button on the click that takes a line from 0 to 1. Restore it, or a
        // keyboard user loses their place mid-interaction.
        var active = document.activeElement;
        var refocus = active && pinnedBox.parentNode && pinnedBox.parentNode.contains(active) ? active : null;
        place(pinnedBox, group.options.filter(isPinned));
        place(bodyLines, group.options.filter(function (o) { return !isPinned(o); }));
        if (refocus && document.activeElement !== refocus) refocus.focus();
        var n = selectedCount();
        countNode.textContent = n ? String(n) : '';
        syncToggle();
      }

      function syncToggle() {
        var pinnedCount = group.options.filter(isPinned).length;
        var restCount = group.options.length - pinnedCount;
        // Nothing left to reveal → no affordance, rather than a button opening an empty box.
        if (restCount === 0) { toggle.style.display = 'none'; return; }
        toggle.style.display = '';
        toggle.textContent = openGroups[group.category]
          ? GF.t('collapse')
          : (pinnedCount ? GF.t('showOthers', restCount) : GF.t('showCategory', restCount));
      }
      function flip() {
        openGroups[group.category] = !openGroups[group.category];
        var nowOpen = Boolean(openGroups[group.category]);
        head.setAttribute('aria-expanded', nowOpen ? 'true' : 'false');
        body.className = 'gf-group-body' + (nowOpen ? ' is-open' : '');
        syncToggle();
      }
      head.addEventListener('click', flip);
      toggle.addEventListener('click', flip);
      sync();

      return GF.el('div', { class: 'gf-group' }, head, pinnedBox, body, toggle);
    }

    function renderSupplements() {
      supplementsList.innerHTML = '';
      // The rows are rebuilt from scratch here, so the registry must not keep pointing at the old
      // nodes (this runs when the party changes, which is also when the caps move).
      optionNodes = {};
      pickable.forEach(function (o) { supplementsList.appendChild(optionLine(o)); });
      supplements.forEach(function (r) {
        if (!(r.id in state.res)) state.res[r.id] = 0;
        var extras = [];
        // The offered allowance, worded by the server (« 1 h offerte par séjour »). It belongs on the
        // row, not only in the summary: the visitor decides here, and a price alone read as « every
        // hour costs 30 € ».
        if (r.freeLabel) extras.push(GF.el('div', { class: 'gf-line-free' }, r.freeLabel));
        if (r.showsSchedulingNote) extras.push(GF.el('div', { class: 'gf-line-note' }, GF.t('toBeScheduled')));
        supplementsList.appendChild(line(
          r.name || '',
          r.quantityLabel || null,
          priceText(r),
          stepper(function () { return state.res[r.id]; }, function (v) { state.res[r.id] = v; }, 0, null, r.name || ''),
          extras
        ));
      });
      groupsHolder.innerHTML = '';
      optionGroups.forEach(function (g) { groupsHolder.appendChild(renderGroup(g)); });
    }

    // ---- Assurance annulation — its own block, with a mandatory Oui/Non choice (spec §3.4) ----
    // Rendered between the supplements and the price summary: the visitor sees what the stay costs
    // to insure just before committing, and cannot submit without answering.
    var insuranceAmount = GF.el('span', { class: 'gf-line-price' }, insurance ? insurance.priceLabel : '');
    var insuranceNotice = GF.el('div', { 'aria-live': 'polite' });
    var insuranceYes = null;
    var insuranceNo = null;
    var insuranceBox = null;
    if (insurance) {
      var paintInsurance = function () {
        insuranceYes.className = 'gf-choice' + (state.insurance === true ? ' gf-choice-on' : '');
        insuranceNo.className = 'gf-choice' + (state.insurance === false ? ' gf-choice-on' : '');
        insuranceYes.setAttribute('aria-pressed', state.insurance === true ? 'true' : 'false');
        insuranceNo.setAttribute('aria-pressed', state.insurance === false ? 'true' : 'false');
      };
      var answer = function (value) {
        return function () {
          if (state.insurance === value) return;
          state.insurance = value;
          insuranceNotice.innerHTML = '';
          paintInsurance();
          recompute();
        };
      };
      insuranceYes = GF.el('button', { 'data-gf-field': 'insurance', type: 'button', class: 'gf-choice', onClick: answer(true) }, GF.t('insuranceYes'));
      insuranceNo = GF.el('button', { 'data-gf-field': 'insurance', type: 'button', class: 'gf-choice', onClick: answer(false) }, GF.t('insuranceNo'));
      insuranceBox = GF.el('div', { class: 'gf-section gf-insurance' },
        GF.el('div', { class: 'gf-section-title' }, insurance.title || GF.t('insuranceTitle')),
        insurance.description ? GF.el('div', { class: 'gf-line-sub' }, insurance.description) : null,
        // The information notice of the insurer, when the server gives one (specs/plugins/meetch-cancellation-insurance.md rule 12).
        /^https:\/\//i.test(insurance.documentsUrl || '')
          ? GF.el('a', { class: 'gf-line-sub gf-insurance-notice', href: insurance.documentsUrl, target: '_blank', rel: 'noopener' }, GF.t('insuranceNotice'))
          : null,
        GF.el('div', { class: 'gf-insurance-price' }, insuranceAmount),
        GF.el('div', { class: 'gf-choices' }, insuranceYes, insuranceNo),
        insuranceNotice
      );
      paintInsurance();
    }

    // The quote and its refusals are spoken as they arrive (rule 15).
    var summary = GF.el('div', { class: 'gf-summary', 'aria-live': 'polite' });
    var warn = GF.el('div', { 'aria-live': 'polite' });

    // ---- « Bon cadeau » (GuestFlow specs/gift-vouchers/gift-vouchers.md rules 36-38) ----
    // A means of payment beside the card, offered only while the quote says a GuestFlow plugin takes one
    // (`payment.prepaidKinds`). The code is normalised and its check character verified here, so a mistyped
    // code never costs a call; GuestFlow re-checks it and prices what it is worth — the amounts shown are its.
    var VC = GF.voucherCode;
    var voucher = { kind: null, code: '', label: '' };
    var voucherInput = null;
    var voucherNotice = GF.el('div', { 'aria-live': 'polite' });
    var voucherBox = GF.el('div', { class: 'gf-voucher', hidden: 'hidden' });
    // The QR of a voucher PDF carries the code in the URL fragment, which browsers never send to a server.
    var voucherFromUrl = (/[#&]bon=([^&]+)/.exec(window.location.hash || '') || [])[1] || '';
    function voucherPrepaid() {
      return voucher.kind && voucher.code ? { kind: voucher.kind, code: voucher.code } : null;
    }
    function voucherMessage(key, arg) {
      voucherNotice.innerHTML = '';
      if (key) voucherNotice.appendChild(GF.el('div', { class: 'gf-inline-warn gf-voucher-msg' }, GF.t(key, arg)));
    }
    function applyVoucher() {
      var normalised = VC.normalise(voucherInput.value);
      if (!normalised) { clearVoucher(); return; }
      if (normalised.length !== VC.CODE_LENGTH) { voucherMessage('voucherLength', VC.CODE_LENGTH); return; }
      if (!VC.hasValidCheck(normalised)) { voucherMessage('voucherMistyped'); return; }
      voucherMessage(null);
      voucher.code = normalised;
      recompute();
    }
    function clearVoucher() {
      voucher.code = '';
      voucherInput.value = '';
      voucherMessage(null);
      recompute();
    }
    function paintVoucher(kinds) {
      if (voucher.kind || !kinds || !kinds.length) return;
      voucher.kind = kinds[0].kind;
      voucher.label = kinds[0].label;
      voucherInput = GF.el('input', {
        type: 'text', class: 'gf-voucher-input', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '24', id: 'gf-voucher-code',
        onInput: function () { voucherInput.value = VC.format(VC.normalise(voucherInput.value)); },
        onKeydown: function (e) { if (e.key === 'Enter') { e.preventDefault(); applyVoucher(); } },
      });
      voucherBox.hidden = false;
      voucherBox.appendChild(GF.el('label', { for: 'gf-voucher-code', class: 'gf-label' }, voucher.label));
      voucherBox.appendChild(GF.el('div', { class: 'gf-voucher-row' },
        voucherInput,
        // Never `.gf-btn`: the drawer hides it and reads `.gf-btn-alt` as « send a request without paying ».
        GF.el('button', { type: 'button', class: 'gf-voucher-apply', onClick: applyVoucher }, GF.t('voucherApply')),
        GF.el('button', { type: 'button', class: 'gf-link gf-voucher-remove', hidden: 'hidden', onClick: clearVoucher }, GF.t('voucherRemove'))));
      voucherBox.appendChild(voucherNotice);
      if (voucherFromUrl) {
        voucherInput.value = VC.format(VC.normalise(decodeURIComponent(voucherFromUrl)));
        voucherFromUrl = '';
        applyVoucher();
      }
    }
    // What GuestFlow said of the typed code: its refusal on the field, or the amounts on the summary.
    function voucherOutcome(q) {
      var prepaid = q.payment && q.payment.prepaid;
      var remove = voucherBox.querySelector('.gf-voucher-remove');
      if (remove) remove.hidden = !(prepaid && !prepaid.refused);
      if (!prepaid || !prepaid.refused) { voucherMessage(null); return; }
      var r = prepaid.refused;
      voucher.code = '';
      var texts = {
        VOUCHER_UNKNOWN: ['voucherUnknown', r.triesLeft != null ? r.triesLeft : 0],
        VOUCHER_EXPIRED: ['voucherExpired', r.expiresOn ? GF.date(r.expiresOn + 'T00:00:00') : ''],
        VOUCHER_EXHAUSTED: ['voucherExhausted'],
        VOUCHER_CHECKS_EXCEEDED: ['voucherTooMany'],
        VOUCHER_CHECKS_PAUSED: ['voucherTooMany'],
        VOUCHER_CODE_MISTYPED: ['voucherMistyped'],
      };
      var known = texts[r.code];
      voucherMessage(known ? known[0] : null, known ? known[1] : undefined);
      if (!known) voucherNotice.appendChild(GF.el('div', { class: 'gf-inline-warn gf-voucher-msg' }, r.message || GF.t('genericError')));
    }

    // ---- « Code promo » (GuestFlow specs/site/promo-codes.md rules 5-10) ----
    // Offered only while the quote says a code is active for a stay (`promoCodeTargets`); GuestFlow judges it, prices the discount and says every refusal.
    var promo = GF.promoField({ kind: 'lodging', onChange: function () { recompute(); } });

    // Contact + message + honeypot. The keyboard each field opens, and what autofill puts in it.
    f.firstName = GF.el('input', { 'data-gf-field': 'firstName', type: 'text', autocomplete: 'given-name', enterkeyhint: 'next', maxlength: '100' });
    f.lastName = GF.el('input', { 'data-gf-field': 'lastName', type: 'text', autocomplete: 'family-name', enterkeyhint: 'next', maxlength: '100' });
    f.email = GF.el('input', { 'data-gf-field': 'email', type: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'none', enterkeyhint: 'next', maxlength: '254' });
    f.phone = GF.el('input', { 'data-gf-field': 'phone', type: 'tel', autocomplete: 'tel', inputmode: 'tel', enterkeyhint: 'next', maxlength: '40' });
    // GuestFlow refuses a message over 2 000 characters (specs/site/public-request-abuse-and-grouping.md rule 22).
    f.message = GF.el('textarea', { rows: '3', maxlength: '2000' });
    f.message.setAttribute('data-gf-field', 'message');
    f.hp = GF.el('input', { type: 'text', tabindex: '-1', autocomplete: 'off' });

    // Refused on the field (specs/site/wordpress-plugin.md rule 28): each required input has its own line
    // under it, filled by the local presence/format check or by the server's `details[].message`.
    var CONTACT = ['firstName', 'lastName', 'email', 'phone'];
    var fieldBox = {};
    var fieldError = {};
    var refusedOnce = false;
    function contactField(key, labelText, extraClass) {
      var input = f[key];
      var errId = GF.uid('gf-err');
      // Named by `aria-describedby` and reached with the focus: no live region per field, which
      // would read every refusal of the form at once.
      fieldError[key] = GF.el('div', { class: 'gf-field-error', id: errId });
      input.setAttribute('aria-required', 'true');
      input.setAttribute('aria-describedby', errId);
      // Live only once a submit was refused: no red while the visitor is still typing.
      input.addEventListener('input', function () { if (refusedOnce) showFieldError(key, localFieldError(key)); });
      fieldBox[key] = field(labelText, input, extraClass);
      fieldBox[key].appendChild(fieldError[key]);
      return fieldBox[key];
    }
    function showFieldError(key, msg) {
      fieldBox[key].classList.toggle('is-invalid', !!msg);
      f[key].setAttribute('aria-invalid', msg ? 'true' : 'false');
      fieldError[key].textContent = msg || '';
    }
    // UX only: presence, and the browser's own e-mail format check. The server decides.
    function localFieldError(key) {
      if (!f[key].value.trim()) return GF.t('fieldRequired');
      // The browser's check accepts « nom@domaine »; a domain without its extension is refused too.
      if (key === 'email' && ((f.email.validity && !f.email.validity.valid)
        || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.value.trim()))) return GF.t('emailInvalid');
      return '';
    }

    // `gf-field-email` takes a row of its own in a narrow layout: an address cut in half cannot be
    // checked by the visitor who typed it (rule 23).
    var contact = GF.el('div', {},
      GF.el('div', { class: 'gf-row' },
        contactField('firstName', GF.t('firstName') + ' *'),
        contactField('lastName', GF.t('lastName') + ' *')
      ),
      GF.el('div', { class: 'gf-row' },
        contactField('email', GF.t('email') + ' *', 'gf-field-email'),
        contactField('phone', GF.t('phone') + ' *')
      ),
      GF.el('div', { class: 'gf-row' }, field(GF.t('message'), f.message)),
      GF.el('div', { class: 'gf-hp', 'aria-hidden': 'true' }, GF.el('label', {}, GF.t('honeypot'), f.hp))
    );

    // CGV acceptance (specs/reservations/terms-acceptance-record.md rules 10-13): never pre-ticked; the version
    // travels with the request and GuestFlow records it. Rebuilt when GuestFlow answers that a newer
    // version was published meanwhile.
    var terms = termsData ? { version: termsData.version } : null;
    var cgvBox = GF.el('div', {});
    var cgvNotice = GF.el('div', { 'aria-live': 'polite' });
    function paintCgv() {
      cgvBox.innerHTML = '';
      if (!terms) return;
      var link = GF.cgvPageUrl + (GF.cgvPageUrl.indexOf('?') >= 0 ? '&' : '?') + 'v=' + terms.version;
      f.cgv = GF.el('input', { 'data-gf-field': 'terms', type: 'checkbox', onChange: function () { cgvNotice.innerHTML = ''; } });
      cgvBox.appendChild(GF.el('label', { class: 'gf-cgv-accept' },
        f.cgv,
        GF.el('span', {},
          GF.t('cgvAcceptBefore'),
          GF.el('a', { href: link, target: '_blank', rel: 'noopener', class: 'gf-link' }, GF.t('cgvAcceptLink')),
          '.'
        )
      ));
      cgvBox.appendChild(cgvNotice);
    }
    paintCgv();

    // Online payment is asked for by the block, and possible only while GuestFlow has a payment provider
    // connected (specs/site/public-online-payment.md rule 12): until then the button sends a plain request
    // rather than a devis the payment would fail on. A GuestFlow older than the flag keeps the block's
    // choice.
    function paysNow() {
      return payOnline && !(lastQuote && lastQuote.payment && lastQuote.payment.onlineReady === false);
    }
    function submitLabel() {
      if (!paysNow()) return GF.t('sendRequest');
      return payLabel(lastQuote);
    }
    // With two actions the primary says what is paid now (specs/site/booking-drawer-friction.md rule 2):
    // « Payer 642,80 € », or the acompte.
    function payLabel(q) {
      var prepaid = q && q.payment && q.payment.prepaid && !q.payment.prepaid.refused ? q.payment.prepaid : null;
      if (prepaid && prepaid.dueTodayCents === 0) return GF.t('confirmBooking');
      if (prepaid) return GF.t('payAmount', GF.euro(prepaid.dueTodayCents / 100));
      var depositMode = q && q.payment && q.payment.mode === 'deposit' && q.deposit && q.deposit.amount;
      if (!offerRequest) return depositMode ? GF.t('payDeposit') : GF.t('payOnline');
      if (depositMode) return GF.t('payDepositAmount', GF.euro(q.deposit.amount));
      if (!q) return GF.t('payOnline');
      return GF.t('payAmount', GF.euro(q.totalStayPrice != null ? q.totalStayPrice : q.finalPrice));
    }
    // The request a failed payment left behind (rule 16): retrying the same stay pays for that devis
    // instead of creating another one. { key, requestId, token, reference }
    var pendingRequest = null;
    f.submit = GF.el('button', { class: 'gf-btn', type: 'button', disabled: 'disabled', onClick: submit }, submitLabel());
    // Rules 2-4: beside the payment, the same request without paying — no payment link is created. It
    // keeps `gf-btn-alt`: the Solio drawer finds the engine's submit as `.gf-btn:not(.gf-btn-alt)`.
    f.submitAlt = offerRequest
      ? GF.el('button', { class: 'gf-btn gf-btn-alt', type: 'button', disabled: 'disabled', onClick: function () { submit('request'); } }, GF.t('sendRequestNoPay'))
      : null;
    var altHint = offerRequest ? GF.el('div', { class: 'gf-request-hint' }, GF.t('requestNoPayHint')) : null;
    var feedback = GF.el('div', { 'aria-live': 'polite' });

    // The submit button's state, in one place: the copies of it (the sticky bar, the summary card)
    // follow every change — and so does the Solio drawer, which watches this very button.
    var summaryCta = null;
    function setSubmit(disabled, text) {
      f.submit.disabled = !!disabled;
      if (text != null) f.submit.textContent = text;
      if (summaryCta) { summaryCta.disabled = f.submit.disabled; summaryCta.textContent = f.submit.textContent; }
      if (f.submitAlt) {
        f.submitAlt.disabled = f.submit.disabled;
        if (!disabled) f.submitAlt.textContent = GF.t('sendRequestNoPay');
        // Without a payment possible right now the primary already sends a plain request.
        f.submitAlt.hidden = !paysNow();
        if (altHint) altHint.hidden = !paysNow();
      }
      syncBar();
    }

    // ---- Sticky bar (specs/site/wp-booking-widget-redesign.md rule 32) ----
    // The server's total and one button that follows the step: pick the dates, reach the contact
    // form, send. Shown by CSS only below 900 px of block width, and only while it is a direct child
    // of the block (the Solio drawer has a bar of its own).
    var barAmount = GF.el('b', {});
    var barNote = GF.el('small', {}, GF.t('pickArrival'));
    var barCta = GF.el('button', { type: 'button', class: 'gfb-cta', onClick: onBarCta }, GF.t('barPickDates'));
    var bar = GF.el('div', { class: 'gf-bar' }, GF.el('div', { class: 'gf-bar-amt', 'aria-live': 'polite' }, barAmount, barNote), barCta);
    var contactInView = false;
    function barMode() {
      if (!lastQuote || lastQuote.available === false) return 'dates';
      return contactInView ? 'send' : 'next';
    }
    function syncBar() {
      var mode = barMode();
      if (mode === 'send') { barCta.textContent = f.submit.textContent; barCta.disabled = f.submit.disabled; return; }
      barCta.disabled = false;
      barCta.textContent = GF.t(mode === 'dates' ? 'barPickDates' : 'barContinue');
    }
    function onBarCta() {
      var mode = barMode();
      if (mode === 'send') { submit(); return; }
      var target = mode === 'dates' ? calBox : contact;
      if (target.scrollIntoView) target.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
    function reducedMotion() {
      try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
    }
    // The amount cross-fades in place — no counting animation, no layout move (tabular figures).
    function setBarAmount(text, note) {
      barNote.textContent = note || '';
      if (barAmount.textContent === text) return;
      if (!text || !barAmount.textContent || reducedMotion()) { barAmount.textContent = text; return; }
      barAmount.classList.add('is-changing');
      setTimeout(function () { barAmount.textContent = text; barAmount.classList.remove('is-changing'); }, 90);
    }
    if (window.IntersectionObserver) {
      new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { contactInView = en.isIntersecting; });
        syncBar();
      }, { threshold: 0.35 }).observe(contact);
    }

    // Holds the bar's place in the flow while it floats (below).
    var barAnchor = GF.el('div', { class: 'gf-bar-anchor', 'aria-hidden': 'true' });
    var form = GF.el('div', { class: 'gf-booking' },
      GF.el('h3', { class: 'gf-booking-name' }, detail.name || ''),
      // The party decides the price and the capacity, so it is asked before the dates
      // (specs/site/booking-drawer-friction.md rule 7).
      guestsBox, calBox, datesRow, timesRow, supplementsBox, insuranceBox, summary, voucherBox, promo.el, warn, contact, cgvBox, altHint, f.submit, f.submitAlt, feedback, barAnchor, bar
    );
    // Every direct child is an engine element (specs/site/wordpress-plugin.md rule 29): it carries the
    // colour tokens wherever the Solio drawer moves it, and the stylesheet never reaches the site's
    // own `gf-*` elements.
    Array.prototype.forEach.call(form.children, function (child) { child.classList.add('gf-engine'); });
    // How many rows the left column holds on a wide block, where the summary spans them all (rule 33).
    form.style.setProperty('--gf-rows', String(form.children.length - 1));
    container.innerHTML = '';
    container.appendChild(form);

    // ---- The bar when `position: sticky` cannot work (rule 32) ----
    // A theme ancestor with `overflow: hidden` (common: `overflow-x: hidden` on a page wrapper)
    // becomes the bar's scroll box, and a sticky bar then never leaves the bottom of the block. In
    // that case the bar is pinned to the viewport while the block is on screen and its own place
    // in the flow is still below, and the anchor keeps that place so nothing jumps when it lands.
    function stickyDefeated() {
      var root = document.documentElement;
      var rootClips = /(hidden|auto|scroll)/.test(getComputedStyle(root).overflowX + getComputedStyle(root).overflowY);
      for (var n = form.parentElement; n && n !== root; n = n.parentElement) {
        var cs = getComputedStyle(n);
        if (!/(hidden|auto|scroll)/.test(cs.overflowX + cs.overflowY)) continue;
        // The body's overflow belongs to the viewport unless the root clips too.
        if (n === document.body && !rootClips) continue;
        // A box that really scrolls is where sticky works, as intended.
        if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) return false;
        return true;
      }
      return false;
    }
    var floatMode = false;
    var formOnScreen = false;
    var anchorState = { below: true, whole: false };
    function placeBar() {
      var shown = getComputedStyle(bar).display !== 'none';
      var float = floatMode && shown && formOnScreen && anchorState.below && !anchorState.whole;
      if (float && !bar.classList.contains('is-floating')) barAnchor.style.height = bar.getBoundingClientRect().height + 'px';
      if (!float) barAnchor.style.height = '';
      bar.classList.toggle('is-floating', float);
    }
    if (window.IntersectionObserver) {
      floatMode = stickyDefeated();
      new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { formOnScreen = en.isIntersecting; });
        placeBar();
      }, { threshold: [0, 1] }).observe(form);
      new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { anchorState = { below: en.boundingClientRect.top > 0, whole: en.isIntersecting && en.intersectionRatio >= 0.99 }; });
        placeBar();
      }, { threshold: [0, 0.99, 1] }).observe(barAnchor);
      window.addEventListener('resize', function () { floatMode = stickyDefeated(); placeBar(); });
    }

    function gatherStay() {
      var opts = [];
      Object.keys(state.opt).forEach(function (id) {
        if (state.opt[id] > 0) {
          var line = { optionId: parseInt(id, 10), quantity: state.opt[id] };
          if (state.cnt[id] !== undefined && optionCounts[id]) line.persons = state.cnt[id];
          opts.push(line);
        }
      });
      // « Oui » = one insurance line. The server prices it; the site never computes an amount.
      if (insurance && state.insurance === true) {
        opts.push({ optionId: insurance.optionId, quantity: 1 });
      }
      var ress = [];
      Object.keys(state.res).forEach(function (id) {
        if (state.res[id] > 0) ress.push({ resourceId: parseInt(id, 10), quantity: state.res[id] });
      });
      return {
        propertyId: propertyId,
        startDate: state.start,
        endDate: state.end,
        checkInTime: state.checkInTime,
        checkOutTime: state.checkOutTime,
        adults: state.adults,
        children: state.children,
        teens: state.teens,
        babies: state.babies,
        babyBeds: state.babyBeds,
        options: opts,
        resources: ress,
      };
    }

    function scheduleQuote() {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(recompute, 400);
    }

    // Only the latest recompute() may draw its answer (a late older /quote would show a stale price).
    var quoteSeq = 0;

    function recompute() {
      clearTimeout(debounceTimer);
      var seq = ++quoteSeq;
      var stay = gatherStay();
      if (!stay.startDate || !stay.endDate) {
        summary.innerHTML = '';
        // What the next click does, as under the calendar: once the arrival is set, the departure.
        summary.appendChild(GF.el('div', { class: 'gf-empty' }, defaultHint()));
        warn.innerHTML = '';
        lastQuote = null;
        cotsFree = null;
        setBarAmount('', defaultHint());
        setSubmit(true);
        return;
      }
      summary.innerHTML = '';
      summary.appendChild(GF.el('div', { class: 'gf-loading' }, GF.t('loading')));
      var asked = Object.assign({}, stay, voucherPrepaid() ? { prepaid: voucherPrepaid() } : {}, promo.code() ? { promoCode: promo.code() } : {},
        // The token of the quote this drawer created: its holder keeps a code at its cap (promo-codes rule 9).
        pendingRequest && pendingRequest.token ? { publicToken: pendingRequest.token } : {});
      GF.api('POST', '/quote', asked).then(function (res) {
        if (seq !== quoteSeq) return;
        var datesKey = stay.startDate + '|' + stay.endDate;
        if (res.status < 200 || res.status >= 300 || !res.body || !res.body.data) {
          trackOnce('booking-unavailable', datesKey + '|error', Object.assign({ reason: 'error' }, whenOf(stay.startDate)));
          // A 409 refuses the stay itself (times the neighbouring stays cannot take, capacity): said
          // in the calendar too, where a host's « Suivant » reads it (rule 36).
          if (res.status === 409) renderCal({ msg: GF.errorMessage(res), isError: true });
          summary.innerHTML = '';
          summary.appendChild(GF.el('div', { class: 'gf-error' }, GF.errorMessage(res)));
          lastQuote = null;
          setBarAmount('', GF.errorMessage(res));
          setSubmit(true);
          return;
        }
        var q = res.body.data;
        // Min-nights breach: the chosen period stays on screen (spec §3.4). Clearing the departure
        // moved the page under the visitor 400 ms after their click, and the next click then had to
        // rebuild what they had just chosen; now that same click simply pushes the departure later.
        if (q.minNightsBreached) {
          trackOnce('booking-unavailable', datesKey + '|min-nights', Object.assign({ reason: 'min-nights' }, whenOf(stay.startDate)));
          renderCal({ msg: GF.t('minNights', q.minNights) + ' ' + GF.t('minNightsExtend'), isError: true });
          summary.innerHTML = '';
          summary.appendChild(GF.el('div', { class: 'gf-empty' }, GF.t('minNights', q.minNights)));
          warn.innerHTML = '';
          lastQuote = null;
          setBarAmount('', GF.t('minNights', q.minNights));
          setSubmit(true);
          return;
        }
        // Maximum stay or changeover days (plugin 1.17.1): GuestFlow writes the sentence, in the
        // page's language; the period stays on screen like a minimum-stay breach.
        if (q.stayRefusal) {
          trackOnce('booking-unavailable', datesKey + '|stay-rules', Object.assign({ reason: 'stay-rules' }, whenOf(stay.startDate)));
          renderCal({ msg: q.stayRefusal, isError: true });
          summary.innerHTML = '';
          summary.appendChild(GF.el('div', { class: 'gf-empty' }, q.stayRefusal));
          warn.innerHTML = '';
          lastQuote = null;
          setBarAmount('', q.stayRefusal);
          setSubmit(true);
          return;
        }
        // Taken nights the calendar did not show — a link's dates, or a stay booked since the page
        // loaded (specs/site/wordpress-plugin.md rule 36): refused in the calendar like a minimum-stay
        // breach, so a host gating its « Suivant » on the calendar's refusal stops there too, and no
        // price is shown for a stay that cannot be sold. The calendar reloads its nights from GuestFlow.
        if (q.available === false) {
          trackOnce('booking-unavailable', datesKey + '|taken', Object.assign({ reason: 'taken' }, whenOf(stay.startDate)));
          forgetAvailability();
          renderCal({ msg: GF.t('rangeBlocked'), isError: true });
          summary.innerHTML = '';
          summary.appendChild(GF.el('div', { class: 'gf-empty' }, GF.t('datesUnavailable')));
          warn.innerHTML = '';
          lastQuote = null;
          setBarAmount('', GF.t('datesUnavailable'));
          setSubmit(true);
          return;
        }
        lastQuote = q;
        if (q.babyBeds && typeof q.babyBeds.available === 'number' && q.babyBeds.available !== cotsFree) {
          cotsFree = q.babyBeds.available;
          renderBabyBeds();
        }
        drawSummary(q);
        trackOnce('booking-quote', datesKey, Object.assign({ nights: q.nights, guests: persons() }, whenOf(stay.startDate)));
      });
    }

    // What the server priced and what it allows (specs/site/site-meal-portions.md rules 3 + 8). The
    // quantity comes back lowered when the stay can't serve what was asked — the drawer follows it
    // rather than showing a number the price no longer matches.
    function applyOptionLimits(q) {
      (q.options || []).forEach(function (o) {
        var node = optionNodes[o.optionId];
        // On a counted option the quote's quantity is the count, not the « taken » flag.
        if (!node || optionCounts[o.optionId] || state.opt[o.optionId] === o.quantity) return;
        state.opt[o.optionId] = o.quantity;
        node.step.gfRepaint();
        if (node.onChange) node.onChange();
      });
      var announcedBefore = optionCounts;
      optionCounts = {};
      var raised = false;
      (q.optionCounts || []).forEach(function (c) {
        optionCounts[c.optionId] = c;
        // A stepper raised before the quote announced the count is the « taken » toggle from now on: its quantity is 1, the count is the count's own.
        var node = optionNodes[c.optionId];
        if (!announcedBefore[c.optionId] && node && state.opt[c.optionId] > 1) {
          state.opt[c.optionId] = 1;
          node.step.gfRepaint();
          raised = true;
        }
      });
      if (raised) scheduleQuote();
      Object.keys(state.cnt).forEach(function (id) {
        var c = optionCounts[id];
        if (!c || c.selected == null) delete state.cnt[id];
        else if (state.cnt[id] !== c.selected) state.cnt[id] = c.selected;
      });
      optionCaps = {};
      (q.optionLimits || []).forEach(function (l) { optionCaps[l.optionId] = l.maxQuantity; });
      Object.keys(optionNodes).forEach(function (id) {
        var node = optionNodes[id];
        var limit = (q.optionLimits || []).filter(function (l) { return String(l.optionId) === String(id); })[0];
        node.hint.textContent = limit ? limit.hint : '';
        node.hint.style.display = limit ? 'block' : 'none';
        node.step.gfRepaint();
        paintCount(id);
      });
    }

    function drawSummary(q) {
      applyOptionLimits(q);
      paintVoucher(q.payment && q.payment.prepaidKinds);
      if (voucher.kind) voucherOutcome(q);
      promo.outcome(q);
      summary.innerHTML = '';
      function sline(label, value, cls) { return GF.el('div', { class: 'gf-summary-line ' + (cls || '') }, GF.el('span', {}, label), GF.el('span', {}, value)); }
      // Shown only when the summary is the card of a wide block (rule 33).
      summary.appendChild(GF.el('div', { class: 'gf-summary-head' }, GF.t('stayRecap')));
      summary.appendChild(GF.el('div', { class: 'gf-summary-dates' }, shortDate(state.start) + ' → ' + shortDate(state.end)));
      summary.appendChild(sline(q.nights + ' ' + GF.t(q.nights === 1 ? 'night' : 'nights'), GF.euro(q.accommodationTotal)));
      // The sentence is GuestFlow's (`degressiveSavingLabel`, absent from an older one): the block only draws it.
      if (q.degressiveSavingLabel) summary.appendChild(GF.el('div', { class: 'gf-summary-pp' }, q.degressiveSavingLabel));
      // Without this row the listed lines do not add up to the total.
      if (q.extraGuests) {
        summary.appendChild(sline(GF.t('extraGuests', q.extraGuests.count), q.extraGuests.offered ? GF.t('offered') : GF.euro(q.extraGuests.total)));
      }
      (q.options || []).forEach(function (o) {
        summary.appendChild(sline(o.title + ' ×' + o.quantity, o.offered ? GF.t('offered') : GF.euro(o.total)));
      });
      (q.resources || []).forEach(function (r) {
        // `offeredNote` carries the partial case (2 h ordered, 1 h free); a line that costs nothing at
        // all reads « Offert » in the amount column rather than « 0,00 € », which looked like a bug.
        var label = (r.name || '') + ' ×' + r.quantity + (r.offeredNote ? ' · ' + r.offeredNote : '');
        summary.appendChild(sline(label, (r.offered || !r.total) ? GF.t('offered') : GF.euro(r.total)));
      });
      if (q.touristTax && q.touristTax.total) summary.appendChild(sline(GF.t('touristTax'), GF.euro(q.touristTax.total)));
      // « Code NOEL25 (−15 %) − 30,00 € », just above the total: GuestFlow's line and amount (the total below is already net).
      if (q.promo) summary.appendChild(sline(q.promo.label, '− ' + GF.euro(q.promo.discountCents / 100), 'gf-summary-promo'));
      // Headline total = totalStayPrice (tax-INCLUSIVE) — what the guest actually pays online.
      // finalPrice is tax-exclusive; showing it as "Total" under a tax line understated the charge.
      summary.appendChild(sline(GF.t('total'), GF.euro(q.totalStayPrice != null ? q.totalStayPrice : q.finalPrice), 'gf-summary-total'));
      // Indicative, computed by GuestFlow — absent against an older server (booking-drawer-friction rule 9).
      if (q.perPersonPerNight != null) {
        summary.appendChild(GF.el('div', { class: 'gf-summary-pp' }, GF.t('perPersonPerNight', GF.euro(q.perPersonPerNight))));
      }
      // Deposit mode (server-decided): the site charges the acompte now, the solde is emailed later. The
      // server OMITS the deposit/balance blocks in full mode, so these lines only appear when relevant.
      var depositMode = q.payment && q.payment.mode === 'deposit';
      if (depositMode && q.deposit && q.deposit.amount) {
        summary.appendChild(sline(GF.t('depositNow'), GF.euro(q.deposit.amount)));
        if (q.balance && q.balance.amount) {
          var balLabel = q.balance.dueDate ? GF.t('balanceDueBefore', q.balance.dueDate) : GF.t('balance');
          summary.appendChild(sline(balLabel, GF.euro(q.balance.amount)));
        }
      }
      // « Bon cadeau ····3NPC − 150,00 € » then what is left to pay now: both priced by GuestFlow.
      var prepaid = q.payment && q.payment.prepaid && !q.payment.prepaid.refused ? q.payment.prepaid : null;
      if (prepaid) {
        summary.appendChild(sline(prepaid.label, '− ' + GF.euro(prepaid.appliedCents / 100), 'gf-summary-voucher'));
        summary.appendChild(sline(GF.t('payToday'), GF.euro(prepaid.dueTodayCents / 100), 'gf-summary-total'));
      }
      var total = q.totalStayPrice != null ? q.totalStayPrice : q.finalPrice;
      var nightsText = q.nights + ' ' + GF.t(q.nights === 1 ? 'night' : 'nights');
      setBarAmount(GF.euro(total), nightsText + (q.touristTax && q.touristTax.total ? ' · ' + GF.t('taxIncluded') : ''));
      summaryCta = GF.el('button', { type: 'button', class: 'gfb-cta gf-summary-cta', onClick: submit }, submitLabel());
      summary.appendChild(summaryCta);

      // The insurance amount is priced by the server for THIS stay, taken or not (spec §3.3
      // rule 19), so the visitor decides on a real amount rather than on a percentage.
      if (insurance) {
        var ins = q.cancellationInsurance;
        insuranceAmount.textContent = (ins && ins.amount != null)
          ? GF.euro(ins.amount)
          : insurance.priceLabel;
      }

      warn.innerHTML = '';
      // Button reflects what the guest pays now (« Payer l'acompte » vs « Payer en ligne »), or that
      // nothing is paid now.
      setSubmit(false, submitLabel());
    }

    // Bring a refused requirement into view and give it the focus — the page may be long, and the
    // visitor's eye is on the button they just pressed.
    //
    // `gf:refused` (bubbling, cancelable, detail { field, element }) tells a host that re-homes the
    // engine's children — the Solio drawer and its two screens — which requirement refused, so it
    // can show the screen that holds it (specs/site/wordpress-plugin.md rule 28). `field` is `insurance`,
    // `firstName` | `lastName` | `email` | `phone`, `terms` or `feedback`. A host that calls
    // `preventDefault()` brings the field into view and focuses it itself; otherwise the engine does.
    function reveal(node, focusTarget, field) {
      if (node && node.dispatchEvent) {
        var handled = false;
        try {
          handled = !node.dispatchEvent(new CustomEvent('gf:refused', {
            bubbles: true, cancelable: true, detail: { field: field || '', element: focusTarget || node },
          }));
        } catch (e) { /* an old browser without CustomEvent: the engine still reveals the field */ }
        if (handled) return;
      }
      if (focusTarget && focusTarget.focus) focusTarget.focus({ preventScroll: true });
      if (node && node.scrollIntoView) node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }

    // Every requirement refuses the same way (specs/site/wordpress-plugin.md rule 28): marked where it
    // sits, all at once, and the first one in reading order is brought into view with the focus.
    // Refused ON CLICK rather than by greying the button out: a disabled button never says why.
    function refuseMissing() {
      var firstProblem = null;
      // The insurance answer is mandatory (specs/payments/cancellation-insurance.md §3.4 rule 23).
      insuranceNotice.innerHTML = '';
      if (insurance && state.insurance === null) {
        insuranceNotice.appendChild(GF.el('div', { class: 'gf-inline-warn' }, GF.t('insuranceRequired')));
        firstProblem = { reason: 'insurance', field: 'insurance', node: insuranceBox, focus: insuranceYes };
      }
      CONTACT.forEach(function (key) {
        var msg = localFieldError(key);
        showFieldError(key, msg);
        if (msg && !firstProblem) firstProblem = { reason: 'fields', field: key, node: fieldBox[key], focus: f[key] };
      });
      cgvNotice.innerHTML = '';
      if (terms && !f.cgv.checked) {
        cgvNotice.appendChild(GF.el('div', { class: 'gf-inline-warn' }, GF.t('cgvRequired')));
        if (!firstProblem) firstProblem = { reason: 'terms', field: 'terms', node: cgvBox, focus: f.cgv };
      }
      if (!firstProblem) return false;
      refusedOnce = true;
      reveal(firstProblem.node, firstProblem.focus, firstProblem.field);
      GF.track('booking-refused', { lodging: lodging, reason: firstProblem.reason });
      return true;
    }

    // The server's refusal of a contact field, under that field (rule 28). `details[].message` is
    // the server's sentence; a GuestFlow older than it is answered with the plugin's own two words.
    function refuseFromServer(err) {
      var keyOf = { 'guest.firstName': 'firstName', 'guest.lastName': 'lastName', 'guest.email': 'email', 'guest.phone': 'phone' };
      var firstKey = null;
      ((err && err.details) || []).forEach(function (d) {
        var key = d && keyOf[d.field];
        if (!key) return;
        var invalid = d.reason ? d.reason === 'emailInvalid' : (d.issue !== 'required' && f[key].value.trim() !== '');
        var fallback = GF.t(invalid ? 'emailInvalid' : 'fieldRequired');
        showFieldError(key, d.message || fallback);
        if (!firstKey || CONTACT.indexOf(key) < CONTACT.indexOf(firstKey)) firstKey = key;
      });
      if (!firstKey) return false;
      refusedOnce = true;
      reveal(fieldBox[firstKey], f[firstKey], firstKey);
      return true;
    }

    // Proof of work (GuestFlow specs/site/public-request-abuse-and-grouping.md rules 1-5, 29): GF.proof() in assets/runtime.js.
    // Rule 2 — the work starts when the contact form is in front of the guest (the drawer opened on
    // it, the page scrolled to it) or touched, never on a mere page view (observed below).
    var proof = GF.proof();

    // `mode` is 'request' from the « sans payer » button; any other call (the button, the bar, the
    // summary card, which pass their click event) pays when a payment is possible.
    function submit(mode) {
      feedback.innerHTML = '';
      if (!lastQuote) return;
      if (refuseMissing()) return;
      var first = f.firstName.value.trim(), last = f.lastName.value.trim(), email = f.email.value.trim(), phone = f.phone.value.trim();
      var stay = gatherStay();
      var body = Object.assign({}, stay, {
        guest: { firstName: first, lastName: last, email: email, phone: phone },
        message: f.message.value.trim(),
        _hp: f.hp.value,
      });
      if (terms) body.termsVersion = terms.version;
      // The code travels with the request, paying or not: the devis carries its discount (GuestFlow judges it again, authoritatively).
      if (promo.code()) body.promoCode = promo.code();
      // Only a payment uses the voucher: a request sent without paying holds nothing.
      if (mode !== 'request' && paysNow() && voucherPrepaid()) body.prepaid = voucherPrepaid();
      // The quote this drawer already created: only its token lets GuestFlow answer with that quote's
      // id and payment link (specs/site/public-request-abuse-and-grouping.md rule 20).
      if (pendingRequest && pendingRequest.token) body.publicToken = pendingRequest.token;
      var paying = mode !== 'request' && paysNow();
      // The stay alone decides a retry (rule 27): a corrected message or phone keeps the same devis.
      var requestKey = JSON.stringify(Object.assign({}, stay, { promoCode: promo.code() }));
      if (paying && pendingRequest && pendingRequest.key === requestKey) {
        setSubmit(true, GF.t('preparingPayment'));
        startPayment(pendingRequest.requestId, pendingRequest.token);
        return;
      }
      // Where the visit came from (specs/site/site-traffic-analytics.md rule 14). Optional: without it the
      // request reads « Origine inconnue », it is never refused.
      var attribution = GF.attribution();
      if (attribution) body.attribution = attribution;
      send(body, mode, paying, requestKey, false);
    }

    function send(body, mode, paying, requestKey, retried) {
      function busy(text) {
        if (mode === 'request' && f.submitAlt) {
          setSubmit(true);
          f.submitAlt.textContent = text;
        } else {
          setSubmit(true, text);
        }
      }
      proof.attach(body, {
        // « Vérification… » only when the guest is faster than the worker.
        solving: function () { busy(GF.t('verifying')); },
        sending: function () { busy(paying ? GF.t('preparingPayment') : GF.t('sending')); },
      }).then(function () {
        return GF.api('POST', '/booking-requests', body);
      }).then(function (res) {
        // The challenge is spent whatever the answer: the next send gets a fresh one.
        proof.spend();
        // A challenge refused once (expired while the tab slept, a network change) is retried once
        // with a fresh one, without the guest doing anything.
        if (!retried && proof.retryable(res)) {
          send(body, mode, paying, requestKey, true);
          return;
        }
        var data = GF.ok(res);
        if (data) {
          // Rules 20-21 — a request for a stay GuestFlow already has may come back without any quote:
          // no id, no token, so nothing to pay here. The guest reads what happened to their request.
          var noQuote = !data.publicToken;
          // Rules 27 + 30 — a quote GuestFlow already handled answers `messageAdded` (true, or false past
          // the message cap): such an answer never pays here.
          var messageOnly = typeof data.messageAdded === 'boolean';
          GF.track('booking-requested', { lodging: lodging, nights: nightsOf(body.startDate, body.endDate), guests: persons(), mode: paying ? 'pay' : 'request' });
          if (paying && !noQuote && !messageOnly) {
            pendingRequest = {
              key: requestKey, requestId: res.body.data.requestId, token: res.body.data.publicToken, reference: res.body.data.reference || '',
            };
            startPayment(pendingRequest.requestId, pendingRequest.token);
            return;
          }
          keep.clear();
          container.innerHTML = '';
          // Rule 13 — the same stay sent again updated the guest's open request.
          var askedOn = data.requestedOn ? GF.date(data.requestedOn + 'T00:00:00') : '';
          var sentText;
          if (data.messageAdded) sentText = GF.t('messageAdded', askedOn);
          else if (messageOnly) sentText = GF.t('requestReceived');
          else if (data.updated) sentText = GF.t('requestUpdated', askedOn);
          else sentText = data.reference ? GF.t('requestSent', data.reference) : GF.t('requestReceived');
          container.appendChild(GF.el('div', { class: 'gf-success' }, sentText));
          return;
        }
        setSubmit(false, submitLabel());
        // A newer CGV version was published while the guest was filling the form (rule 13): offer
        // that one, unticked, and let GuestFlow's message say why.
        var err = res.body && res.body.error;
        GF.track('booking-error', { lodging: lodging, reason: err && err.code === 'TERMS_OUTDATED' ? 'terms-outdated' : 'server' });
        if (err && err.code === 'TERMS_OUTDATED' && err.details && err.details[0] && err.details[0].currentVersion) {
          terms = { version: err.details[0].currentVersion };
          paintCgv();
          cgvNotice.appendChild(GF.el('div', { class: 'gf-inline-warn' }, GF.errorMessage(res)));
          reveal(cgvBox, f.cgv, 'terms');
          return;
        }
        // A code refused with the request (its window closed since the quote, its last use taken): said on the field, the price shown again without it; the rest of the form stays.
        if (err && /^PROMO_/.test(err.code || '')) {
          promo.refuse(err.message || GF.errorMessage(res));
          recompute();
          return;
        }
        if (err && err.code === 'VALIDATION_FAILED' && refuseFromServer(err)) return;
        feedback.appendChild(GF.el('div', { class: 'gf-inline-warn' }, GF.errorMessage(res)));
        reveal(feedback, null, 'feedback');
      });
    }

    // Use case 2: create/reuse the Qonto FULL link for the just-created devis and send the visitor to
    // the hosted payment page. Qonto returns them to this same page with ?gf_payment=<id>&gf_token=<t>
    // (the status view above then polls until confirmed). Amount + availability are enforced
    // server-side; the per-devis token authorises both the pay call and the return-page status poll.
    // Only an https page may receive the visitor: anything else (javascript:, data:, http:) is a
    // payment error, never a navigation.
    function startPayment(devisId, token) {
      if (!devisId || !token) { paymentError(); return; }
      // `property` comes back too: a generic booking page knows the lodging only from the address.
      saveForm();
      var returnPath = window.location.pathname + '?property=' + propertyId + '&gf_payment=' + devisId + '&gf_token=' + encodeURIComponent(token);
      GF.api('POST', '/booking-requests/' + devisId + '/pay', { returnPath: returnPath, token: token }).then(function (res) {
        var due = GF.ok(res);
        if (due && GF.httpsUrl(due.paymentUrl)) {
          feedback.innerHTML = '';
          feedback.appendChild(GF.el('div', { class: 'gf-loading' }, GF.t('redirectingPayment')));
          GF.track('booking-pay', { lodging: lodging });
          window.location.href = due.paymentUrl;
          return;
        }
        // Nothing due now (a voucher covered what was asked): no payment page, GuestFlow confirmed the stay at once. The same
        // page, with its return address, shows the confirmation the way it does after a payment.
        if (due && due.confirmed === true) {
          window.location.href = returnPath;
          return;
        }
        paymentError(res);
      });
    }

    // The request is recorded whatever the payment did: say so, with its reference, so a visitor who
    // stops here knows GuestFlow has it (rule 16).
    function paymentError(res) {
      setSubmit(false, submitLabel());
      feedback.innerHTML = '';
      feedback.appendChild(GF.el('div', { class: 'gf-inline-warn' }, res ? GF.errorMessage(res) : GF.t('genericError')));
      if (pendingRequest) feedback.appendChild(GF.el('div', { class: 'gf-inline-info' }, GF.t('paymentRetry', pendingRequest.reference)));
    }

    // Rule 19 — the dates of the link, on the month of the arrival; the quote that follows says
    // whether they are still free, as for a stay picked on the calendar.
    if (stayInUrl.start) {
      state.start = stayInUrl.start;
      state.end = stayInUrl.end;
      calBase = firstOfMonth(new Date(stayInUrl.start + 'T00:00:00'));
      f.startDisplay.value = shortDate(state.start);
      f.endDisplay.value = shortDate(state.end);
      f.clearDates.disabled = false;
    }

    // Rules 2-3 — dates (the link's own win), times, options and contact come back; an option the property no longer sells is left out, dates already past are dropped, and the quote says whether
    // the dates are still free. The terms and the insurance are the visitor's to answer again.
    if (kept) {
      var iso = /^\d{4}-\d{2}-\d{2}$/;
      if (!stayInUrl.start && iso.test(kept.start) && iso.test(kept.end) && kept.start >= todayIso() && kept.end > kept.start) {
        state.start = kept.start;
        state.end = kept.end;
        calBase = firstOfMonth(new Date(kept.start + 'T00:00:00'));
        f.startDisplay.value = shortDate(state.start);
        f.endDisplay.value = shortDate(state.end);
        f.clearDates.disabled = false;
      }
      var clock = /^([01]\d|2[0-3]):[0-5]\d$/;
      if (clock.test(kept.checkInTime)) { state.checkInTime = kept.checkInTime; f.checkInTime.value = kept.checkInTime; }
      if (clock.test(kept.checkOutTime)) { state.checkOutTime = kept.checkOutTime; f.checkOutTime.value = kept.checkOutTime; }
      var offeredOptions = {};
      pickable.concat.apply(pickable, optionGroups.map(function (g) { return g.options; })).forEach(function (o) { offeredOptions[o.id] = true; });
      var offeredResources = {};
      supplements.forEach(function (x) { offeredResources[x.id] = true; });
      var keptQty = function (table, offered) {
        var out = {};
        Object.keys(table && typeof table === 'object' ? table : {}).forEach(function (id) {
          var n = Math.floor(Number(table[id]));
          if (offered[id] && n > 0) out[id] = n;
        });
        return out;
      };
      state.opt = keptQty(kept.opt, offeredOptions);
      state.res = keptQty(kept.res, offeredResources);
      Object.keys(state.opt).forEach(function (id) { if (kept.cnt && Math.floor(Number(kept.cnt[id])) > 0) state.cnt[id] = Math.floor(Number(kept.cnt[id])); });
      var keptText = function (value, max) { return typeof value === 'string' ? value.slice(0, max) : ''; };
      f.firstName.value = keptText(kept.firstName, 100);
      f.lastName.value = keptText(kept.lastName, 100);
      f.email.value = keptText(kept.email, 254);
      f.phone.value = keptText(kept.phone, 40);
      f.message.value = keptText(kept.message, 2000);
      if (kept.promo) promo.restore(keptText(kept.promo, 40));
    }
    function saveForm() {
      keep.save({
        property: propertyId,
        start: state.start,
        end: state.end,
        checkInTime: state.checkInTime,
        checkOutTime: state.checkOutTime,
        adults: state.adults,
        teens: state.teens,
        children: state.children,
        babies: state.babies,
        babyBeds: state.babyBeds,
        opt: state.opt,
        res: state.res,
        cnt: state.cnt,
        firstName: f.firstName.value,
        lastName: f.lastName.value,
        email: f.email.value,
        phone: f.phone.value,
        message: f.message.value,
        promo: promo.code(),
      });
    }
    ['input', 'change', 'click'].forEach(function (name) { container.addEventListener(name, saveForm); });

    renderBabyBeds();
    renderSupplements();
    renderCal();
    recompute();
    proof.observe(contact);
  }

  document.querySelectorAll('[data-gf-booking]').forEach(init);
})();
