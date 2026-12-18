/**
 * Calendar block frontend (build-free, plain ES). Renders N month grids for one property, greying out
 * blocked dates fetched from the plugin REST proxy. Prev/next shift the window and refetch.
 */
(function () {
  var GF = window.GFBooking;
  if (!GF) return;

  var isoOf = GF.isoOf, addMonths = GF.addMonths;

  function init(container) {
    var propertyId = parseInt(container.dataset.propertyId, 10) || 0;
    var months = parseInt(container.dataset.months, 10) || 2;
    if (!GF.configured || !propertyId) {
      container.innerHTML = '';
      container.appendChild(GF.el('div', { class: 'gf-error' }, GF.t('unavailable')));
      return;
    }
    var base = addMonths(new Date(), 0);

    function monthGrid(monthDate, blocked) {
      var year = monthDate.getFullYear();
      var month = monthDate.getMonth();
      var today = isoOf(new Date());
      var grid = GF.monthGrid(year, month, function (iso, d) {
        // A past day is neither free nor taken: a muted figure, never struck through
        // (specs/site/wp-booking-widget-redesign.md rule 31).
        var isPast = iso < today;
        var isBlocked = !isPast && !!blocked[iso];
        return GF.el('div', {
          class: 'gf-cal-day ' + (isPast ? 'gf-past' : (isBlocked ? 'gf-blocked' : 'gf-free')),
          title: isPast ? null : (isBlocked ? GF.t('blocked') : GF.t('available')),
          role: 'img',
          'aria-label': GF.dayLabel(year, month, d, isBlocked),
        }, String(d));
      });
      // The month names follow the page's language (specs/site/site-english-version.md rule 24); the
      // prices beside them do not (rule 10).
      var label = monthDate.toLocaleDateString(GF.locale, { month: 'long', year: 'numeric' });
      return GF.el('div', { class: 'gf-cal-month' }, GF.el('div', { class: 'gf-cal-head' }, label), grid);
    }

    function draw(blocked) {
      container.innerHTML = '';
      var nav = GF.el('div', { class: 'gf-cal-head' },
        GF.el('button', { class: 'gf-cal-nav', type: 'button', 'aria-label': GF.t('calPrevMonth'), onClick: function () { var prev = addMonths(base, -1); if (prev >= addMonths(new Date(), 0)) { base = prev; load(); } } }, '‹'),
        GF.el('button', { class: 'gf-cal-nav', type: 'button', 'aria-label': GF.t('calNextMonth'), onClick: function () { base = addMonths(base, 1); load(); } }, '›')
      );
      container.appendChild(nav);
      var wrap = GF.el('div', { class: 'gf-cal-wrap' });
      for (var i = 0; i < months; i++) wrap.appendChild(monthGrid(addMonths(base, i), blocked));
      container.appendChild(wrap);
    }

    function load() {
      container.innerHTML = '';
      container.appendChild(GF.el('div', { class: 'gf-loading' }, GF.t('loading')));
      var from = isoOf(base);
      var to = isoOf(addMonths(base, months));
      GF.api('GET', '/properties/' + propertyId + '/availability?from=' + from + '&to=' + to).then(function (res) {
        if (res.status < 200 || res.status >= 300 || !res.body || !res.body.data) {
          container.innerHTML = '';
          container.appendChild(GF.el('div', { class: 'gf-error' }, GF.errorMessage(res)));
          return;
        }
        var blocked = {};
        (res.body.data.blockedDates || []).forEach(function (x) { blocked[x] = true; });
        draw(blocked);
      });
    }

    load();
  }

  document.querySelectorAll('[data-gf-calendar]').forEach(init);
})();
