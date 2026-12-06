/**
 * Pure helpers of the finer audience events (specs/site/site-analytics-finer-measurement.md rules 2, 4, 6, 10).
 * No DOM, no network: the booking engine, the gift voucher block and the Solio drawer feed them, and
 * a node test loads this very file. Nothing here reads the value of a field, a price or a name.
 *
 *   GFBooking.funnel.monthOf(isoDate)             'YYYY-MM' of an ISO date, or ''
 *   GFBooking.funnel.leadBucket(todayIso, arrival) '0-7' | '8-30' | '31-90' | '91+' — whole calendar days, a past arrival is '0-7'
 *   GFBooking.funnel.fieldKey(el)                 the stable key of a form field (closed list), 'none' for anything else
 *   GFBooking.funnel.abandonState(state, event)   the drop-out reducer → { state, fire }, `fire` being { step, field } or null
 *
 * `abandonState` events: { type: 'open', kind: 'booking' | 'voucher' } starts (or restarts) an opening;
 * { type: 'step', step } records a step; { type: 'field', field } the last field focused;
 * { type: 'done' } (a request sent, a payment started) cancels; { type: 'leave' } closes or leaves the page.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root) { var GF = root.GFBooking || (root.GFBooking = {}); GF.funnel = api; }
})(typeof window !== 'undefined' ? window : null, function () {
  var FIELD_KEYS = ['firstName', 'lastName', 'email', 'phone', 'message', 'terms', 'insurance', 'amount', 'recipient', 'sender', 'none'];

  // Booking: nothing is worth reporting before the dates are set. Voucher: the form shown is the first step.
  var STEPS = {
    booking: { dates: 1, quote: 2, unavailable: 2, step2: 3 },
    voucher: { open: 1, ready: 2, details: 3 },
  };

  function parts(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  }

  function monthOf(iso) {
    var p = parts(iso);
    return p ? String(iso).slice(0, 7) : '';
  }

  function leadBucket(todayIso, arrivalIso) {
    var a = parts(todayIso);
    var b = parts(arrivalIso);
    if (!a || !b) return '';
    var days = Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 86400000);
    if (days <= 7) return '0-7';
    if (days <= 30) return '8-30';
    if (days <= 90) return '31-90';
    return '91+';
  }

  function fieldKey(el) {
    if (!el) return 'none';
    var ds = el.dataset || {};
    var keys = [ds.gfField, el.name, el.id];
    for (var i = 0; i < keys.length; i++) {
      if (keys[i] && FIELD_KEYS.indexOf(keys[i]) !== -1) return keys[i];
    }
    var type = String(el.type || '').toLowerCase();
    if (type === 'email') return 'email';
    if (type === 'tel') return 'phone';
    return 'none';
  }

  function abandonState(state, event) {
    var ev = event || {};
    var s = state || { kind: 'booking', open: false, rank: 0, step: '', field: 'none', done: false };
    if (ev.type === 'open') {
      return { state: { kind: ev.kind === 'voucher' ? 'voucher' : 'booking', open: true, rank: ev.kind === 'voucher' ? 1 : 0, step: ev.kind === 'voucher' ? 'open' : '', field: 'none', done: false }, fire: null };
    }
    if (!s.open) return { state: s, fire: null };
    var next = { kind: s.kind, open: true, rank: s.rank, step: s.step, field: s.field, done: s.done };
    if (ev.type === 'step') {
      var rank = (STEPS[s.kind] || {})[ev.step];
      if (rank && rank >= s.rank) { next.rank = rank; next.step = ev.step; }
    } else if (ev.type === 'field') {
      if (ev.field && ev.field !== 'none' && FIELD_KEYS.indexOf(ev.field) !== -1) next.field = ev.field;
    } else if (ev.type === 'done') {
      next.done = true;
    } else if (ev.type === 'leave') {
      next.open = false;
      if (!s.done && s.rank > 0) return { state: next, fire: { step: s.step, field: s.field } };
    }
    return { state: next, fire: null };
  }

  return { FIELD_KEYS: FIELD_KEYS, monthOf: monthOf, leadBucket: leadBucket, fieldKey: fieldKey, abandonState: abandonState };
});
