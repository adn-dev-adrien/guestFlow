/**
 * The start of the booking block, moved out of `blocks/booking/view.js` unchanged (specs/tech/architecture-boundaries.md: no source file above
 * 1 500 lines): the localised month names, the date helpers, the landing-link stay (specs/site/google-vacation-rentals-feed.md rule 19),
 * `init` (what a block shows first) and the success-page status (specs/site/payment-failure-fallback.md). Build-free plain ES.
 *
 *   GFBooking.bookingStart.bind(build, keep)   view.js hands over its `build` and the form keeper once
 *   GFBooking.bookingStart.init(container)     mounts one block
 *   …and the helpers view.js reads: MONTHS, MONTHS_SHORT, todayIso, addDaysIso, firstOfMonth, shortDate, stayFromUrl
 */
(function () {
  var GF = window.GFBooking;
  if (!GF) return;

  var pad = GF.pad, isoOf = GF.isoOf, addMonths = GF.addMonths, queryParam = GF.query;
  var build;
  var keep;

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


  GF.bookingStart = {
    MONTHS: MONTHS, MONTHS_SHORT: MONTHS_SHORT, todayIso: todayIso, addDaysIso: addDaysIso, firstOfMonth: firstOfMonth, shortDate: shortDate, stayFromUrl: stayFromUrl,
    init: init,
    bind: function (b, k) { build = b; keep = k; },
  };
})();
