/**
 * Shared frontend runtime for the GuestFlow blocks (build-free, plain ES).
 *
 * `window.GFBooking` is created by wp_localize_script (config + i18n) BEFORE this file runs; here we
 * augment it with small helpers used by every block's view.js: a fetch wrapper that targets the
 * plugin's own REST proxy (carrying the wp_rest nonce — the GuestFlow key never reaches the browser),
 * a DOM element builder, a euro formatter, and an i18n helper with %s/%d substitution.
 */
(function () {
  var GF = window.GFBooking || (window.GFBooking = {});

  GF.t = function (key) {
    var str = (GF.i18n && GF.i18n[key]) || key;
    var args = Array.prototype.slice.call(arguments, 1);
    var i = 0;
    return str.replace(/%[sd]/g, function () { return args[i++]; });
  };

  // The locale the SERVER says this page is read in — used for dates and month names.
  // `fr-FR` while an older plugin build has not published one yet.
  GF.locale = GF.locale || 'fr-FR';

  // Amounts stay in the French convention in BOTH languages, on purpose: the quote PDF attached to
  // the confirmation e-mail already writes « 1 234,56 € » to English guests, and one convention
  // across the site, the e-mail and the PDF is worth more than local elegance on one of the three
  // (specs/site/site-english-version.md rule 10). Formatting a euro amount in en-GB would print
  // « €1,234.56 » and disagree with the document the guest receives minutes later.
  GF.euro = function (n) {
    var v = Number(n || 0);
    try {
      return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(v);
    } catch (e) {
      return v.toFixed(2) + ' €';
    }
  };

  // Dates, unlike amounts, DO follow the language: « 10 juillet 2026 » / « 10 July 2026 ».
  GF.date = function (value, options) {
    var d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return '';
    try {
      return d.toLocaleDateString(GF.locale, options || { day: 'numeric', month: 'long', year: 'numeric' });
    } catch (e) {
      return d.toLocaleDateString('fr-FR', options || { day: 'numeric', month: 'long', year: 'numeric' });
    }
  };

  // Weekday headings Monday → Sunday in the page's language (« Lun » / « Mon »), shared by the booking
  // and calendar blocks (specs/site/wordpress-plugin.md rule 19). Built from a week that really starts on
  // a Monday (2024-01-01 was one), so the order matches the grids rather than the locale's first day.
  GF.weekdays = function () {
    try {
      var f = new Intl.DateTimeFormat(GF.locale, { weekday: 'short' });
      var out = [];
      for (var i = 0; i < 7; i++) {
        var j = f.format(new Date(2024, 0, 1 + i));
        out.push(j.charAt(0).toUpperCase() + j.slice(1).replace(/\.$/, ''));
      }
      return out;
    } catch (e) {
      return ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
    }
  };

  // A calendar day read in full by a screen reader: « vendredi 6 novembre 2026 », and «, indisponible »
  // when it cannot be booked (specs/site/wordpress-plugin.md rule 15).
  GF.dayLabel = function (year, month, day, blocked) {
    var label = GF.date(new Date(year, month, day), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return blocked ? label + ', ' + GF.t('blocked').toLowerCase() : label;
  };

  // A unique id for a label's `for` (specs/site/wordpress-plugin.md rule 15): several blocks may share a page.
  var uid = 0;
  GF.uid = function (prefix) { uid += 1; return (prefix || 'gf') + '-' + uid; };

  // Build a DOM node: el('div', { class: 'x', onclick: fn }, child, child, ...)
  GF.el = function (tag, attrs) {
    var node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      var val = attrs[k];
      if (val == null || val === false) return;
      if (k === 'class') node.className = val;
      else if (k === 'html') node.innerHTML = val;
      else if (k.indexOf('on') === 0 && typeof val === 'function') node.addEventListener(k.slice(2).toLowerCase(), val);
      else if (k === 'dataset') Object.keys(val).forEach(function (d) { node.dataset[d] = val[d]; });
      else node.setAttribute(k, val);
    });
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child == null || child === false) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c != null && c !== false) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
      else node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  };

  // Call the plugin REST proxy. Returns a promise resolving to { status, body }.
  //
  // EVERY call carries the language. A REST request has no page, so Polylang cannot tell the plugin
  // which language the visitor is reading — it would resolve the site default and ask GuestFlow in
  // French, then cache the answer under that key. That is how an English page ended up listing its
  // options, its price units and its refusals in French while the rest of the drawer was translated
  // (specs/site/site-english-version.md rule 56).
  GF.api = function (method, path, body) {
    var opts = {
      method: method,
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json', 'X-WP-Nonce': GF.nonce },
    };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    var url = GF.restUrl + path + (path.indexOf('?') === -1 ? '?' : '&') + 'lang=' + encodeURIComponent(GF.lang || 'fr');
    return fetch(url, opts).then(function (r) {
      return r.json().then(function (j) { return { status: r.status, body: j }; })
        .catch(function () { return { status: r.status, body: {} }; });
    }).catch(function () {
      return { status: 0, body: { error: { code: 'NETWORK', message: GF.t('genericError') } } };
    });
  };

  // « Code promo » (GuestFlow specs/site/promo-codes.md rules 5-7, 10). A discreet link opening a field and « Appliquer »; once GuestFlow accepts the code the field offers « Retirer »,
  // a refusal is said under the field in GuestFlow's own words (in the page's language) and the rest of the form stays untouched. The field exists only while GuestFlow says a code
  // is active for this kind of purchase (`promoCodeTargets`). This helper judges nothing, prices nothing: the discount line and the amounts are GuestFlow's.
  //   var promo = GF.promoField({ kind: 'lodging', onChange: recompute });
  //   promo.el                       the node to place once in the form
  //   promo.code()                   the code to send (`promoCode`), '' when none
  //   promo.outcome(answer)          { promo, promoRefusal, promoCodeTargets } of a quote / price answer: shows or hides the field, says the refusal, offers « Retirer »
  //   promo.refuse(message)          a refusal that came with a request (the field says it, nothing is sent again)
  GF.promoField = function (opts) {
    var kind = opts.kind;
    var applied = '';
    var allowed = false;
    var id = GF.uid('gf-promo');
    var notice = GF.el('div', { class: 'gf-promo-msg', 'aria-live': 'polite', hidden: 'hidden' });
    var input = GF.el('input', {
      type: 'text', class: 'gf-promo-input', id: id, 'aria-label': GF.t('promoLink'), autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '40',
      onKeydown: function (e) { if (e.key === 'Enter') { e.preventDefault(); apply(); } },
    });
    var removeBtn = GF.el('button', { type: 'button', class: 'gf-link gf-promo-remove', hidden: 'hidden', onClick: remove }, GF.t('promoRemove'));
    var applyBtn = GF.el('button', { type: 'button', class: 'gf-promo-apply', onClick: apply }, GF.t('promoApply'));
    var row = GF.el('div', { class: 'gf-promo-row', hidden: 'hidden' }, input, applyBtn, removeBtn);
    var toggle = GF.el('button', {
      type: 'button', class: 'gf-link gf-promo-toggle', 'aria-expanded': 'false', 'aria-controls': id,
      onClick: function () { open(row.hidden); },
    }, GF.t('promoLink'));
    var el = GF.el('div', { class: 'gf-promo', hidden: 'hidden' }, toggle, row, notice);

    function open(show) {
      row.hidden = !show;
      toggle.setAttribute('aria-expanded', show ? 'true' : 'false');
      if (show) input.focus();
    }
    function say(text) {
      notice.textContent = text || '';
      notice.hidden = !text;
    }
    function apply() {
      var typed = input.value.trim();
      if (!typed) { remove(); return; }
      say('');
      applied = typed;
      if (opts.onChange) opts.onChange();
    }
    function remove() {
      applied = '';
      input.value = '';
      say('');
      removeBtn.hidden = true;
      if (opts.onChange) opts.onChange();
    }
    return {
      el: el,
      code: function () { return applied; },
      outcome: function (answer) {
        var targets = (answer && answer.promoCodeTargets) || [];
        allowed = targets.indexOf(kind) !== -1;
        var accepted = Boolean(answer && answer.promo);
        el.hidden = !(allowed || applied || accepted);
        removeBtn.hidden = !accepted;
        if (answer && answer.promoRefusal) {
          // Said on the field; the refused code is not sent again until the visitor types another.
          applied = '';
          open(true);
          say(answer.promoRefusal.message);
        } else if (accepted) {
          say('');
        }
      },
      refuse: function (message) {
        applied = '';
        el.hidden = false;
        open(true);
        say(message);
      },
    };
  };

  // Funnel events (specs/site/site-traffic-analytics.md rules 9-11): a DOM event the site listens to with
  // whatever audience tool it runs, or not at all. The plugin knows nothing about that tool, and an
  // analytics failure can never break a booking.
  GF.track = function (name, detail) {
    try {
      var d = { name: name };
      Object.keys(detail || {}).forEach(function (k) { d[k] = detail[k]; });
      document.dispatchEvent(new CustomEvent('guestflow:booking', { detail: d }));
    } catch (e) { /* never in the way of a booking */ }
  };

  // The visit's first-touch record written by assets/attribution.js, or undefined.
  GF.attribution = function () {
    try {
      var raw = window.sessionStorage.getItem('gf_attr');
      return raw ? JSON.parse(raw) : undefined;
    } catch (e) { return undefined; }
  };

  // « La Granja » → « la-granja », « L'Estiva » → « l-estiva »: events name a lodging in words (rule 12).
  GF.slug = function (name) {
    return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  };

  // A plain string error (`{"error":"PLUGIN_INACTIVE"}`) is GuestFlow saying the website booking is
  // switched off: the site shows its « unavailable » state, not a generic failure
  // (specs/site/wordpress-plugin.md rule 18).
  GF.errorMessage = function (res) {
    if (res && res.body && typeof res.body.error === 'string') return GF.t('unavailable');
    if (res && res.body && res.body.error && res.body.error.message) return res.body.error.message;
    return GF.t('genericError');
  };
})();
