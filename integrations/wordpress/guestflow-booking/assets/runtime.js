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
    // Whole euros print without decimals (« 50 € »), every other amount with two (« 7,50 € »).
    var digits = Math.round(v * 100) % 100 === 0 ? 0 : 2;
    try {
      return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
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
      return r.json().then(function (j) {
        // A page left open past the nonce's life: retrying cannot work, only a reload (wordpress-plugin rule 37).
        if (r.status === 403 && j && j.code === 'rest_cookie_invalid_nonce') return { status: 403, body: { error: { code: 'PAGE_EXPIRED', message: GF.t('pageExpired') } } };
        return { status: r.status, body: j };
      }).catch(function () { return { status: r.status, body: {} }; });
    }).catch(function () {
      return { status: 0, body: { error: { code: 'NETWORK', message: GF.t('genericError') } } };
    });
  };

  // The form a visitor filled, kept in this tab only (specs/site/payment-failure-fallback.md rules 1-4): « Précédent » from the bank, « Réessayer » and « Recommencer » land on it filled.
  // One key per block and per page. Silent when the browser refuses sessionStorage (private mode): the flows then work as they always did, nothing is kept.
  //   var keep = GF.keepForm('gift-voucher');   keep.save({ ... })   keep.read() → the object or null   keep.clear()
  GF.keepForm = function (block) {
    var key = 'gf_form:' + block + ':' + window.location.pathname;
    return {
      save: function (values) { try { window.sessionStorage.setItem(key, JSON.stringify(values)); } catch (e) { /* kept nowhere: the form works as before */ } },
      read: function () {
        try {
          var parsed = JSON.parse(window.sessionStorage.getItem(key) || 'null');
          return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
        } catch (e) { return null; }
      },
      clear: function () { try { window.sessionStorage.removeItem(key); } catch (e) { /* ignored */ } },
    };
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
      // A kept code put back in the field (payment-failure-fallback rule 2): GuestFlow judges it again with the next price; a refusal is said on the field, as for any code.
      restore: function (code) { applied = code; input.value = code; },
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
  // ── Small helpers every block shares ───────────────────────────────────────────────────────────────

  GF.query = function (name) {
    try { return new URLSearchParams(window.location.search).get(name); } catch (e) { return null; }
  };

  GF.pad = function (n) { return n < 10 ? '0' + n : '' + n; };
  GF.isoOf = function (d) { return d.getFullYear() + '-' + GF.pad(d.getMonth() + 1) + '-' + GF.pad(d.getDate()); };
  // The first of the month `n` months after (or before) `d`'s.
  GF.addMonths = function (d, n) { return new Date(d.getFullYear(), d.getMonth() + n, 1); };

  // The answer's `data` on a 2xx, else null.
  GF.ok = function (res) { return res && res.status >= 200 && res.status < 300 && res.body && res.body.data ? res.body.data : null; };

  // Only an https page may receive the visitor after a payment call: javascript:, data: and http: are an error, never a navigation.
  GF.httpsUrl = function (url) {
    if (typeof url !== 'string' || url === '') return false;
    try { return new URL(url).protocol === 'https:'; } catch (e) { return false; }
  };

  GF.EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  GF.scrollTo = function (node) {
    if (!node || !node.scrollIntoView) return;
    var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  };

  // One month, Monday first: the weekday headings (read by no screen reader), the empty cells before the 1st, then
  // `dayCell(iso, day)` for each day, which returns the node to draw. Returns the grid.
  GF.monthGrid = function (year, month, dayCell) {
    var grid = GF.el('div', { class: 'gf-cal-grid' });
    GF.weekdays().forEach(function (d) { grid.appendChild(GF.el('div', { class: 'gf-cal-dow', 'aria-hidden': 'true' }, d)); });
    var lead = (new Date(year, month, 1).getDay() + 6) % 7;
    for (var i = 0; i < lead; i++) grid.appendChild(GF.el('div', { class: 'gf-cal-day gf-empty-cell' }));
    var days = new Date(year, month + 1, 0).getDate();
    for (var d = 1; d <= days; d++) grid.appendChild(dayCell(year + '-' + GF.pad(month + 1) + '-' + GF.pad(d), d));
    return grid;
  };

  // Runs `step()` now, then every `every` ms up to `tries` times in all, until its promise gives true; then `onGiveUp()`.
  GF.poll = function (step, o) {
    var n = 0;
    (function run() {
      n += 1;
      step().then(function (stop) {
        if (stop) return;
        if (n < o.tries) { setTimeout(run, o.every); return; }
        if (o.onGiveUp) o.onGiveUp();
      });
    })();
  };

  // ── The proof of work of the public requests ─────────────────────────────────────────────────────────
  // (GuestFlow specs/site/public-request-abuse-and-grouping.md rules 1-5, 29; specs/gift-vouchers/gift-vouchers.md rule 15.)
  // A challenge is fetched once the form is in view or touched and solved in a Web Worker (assets/pow-worker.js) while the visitor
  // fills it in, the page being the fallback (assets/pow.js). GuestFlow refuses a request sent less than 3 s after its challenge
  // was issued and one older than 15 min: the first is waited out, the second re-fetched. A challenge is spent by one request.
  // Without a challenge (an older GuestFlow, a network error, no Worker nor GFPow) the request goes without one, and GuestFlow
  // decides. GuestFlow verifies the proof; this only produces it. One holder per form:
  //   wake()              start the work if none is ready
  //   observe(root)       wake on first focus, touch or sight of `root`
  //   attach(body, hooks) → Promise<body> with `challenge` + `nonce` set once solved; `hooks.solving()` runs when the visitor
  //                       has to wait for the work, `hooks.sending()` just before the call
  //   spend()             a challenge is spent by one request, whatever the answer: prepare the next one
  //   retryable(res)      the refusal is a challenge expired while the tab slept, a network change…: retry once with a fresh one
  var CHALLENGE_MIN_MS = 3200;
  var CHALLENGE_REFRESH_MS = 14 * 60 * 1000;

  function solveOnPage(c, finish) {
    if (!window.GFPow) { finish(null); return; }
    var start = 0;
    (function slice() {
      var nonce = window.GFPow.search(String(c.salt), Number(c.difficulty), start, 4000);
      if (nonce !== null) { finish(nonce); return; }
      start += 4000;
      setTimeout(slice, 0);
    })();
  }

  function solveChallenge(c) {
    return new Promise(function (resolve) {
      var done = false;
      function finish(nonce) { if (!done) { done = true; resolve(nonce); } }
      try {
        var worker = new Worker(GF.powWorkerUrl);
        worker.onmessage = function (e) { worker.terminate(); finish(e.data && e.data.nonce); };
        worker.onerror = function () { worker.terminate(); solveOnPage(c, finish); };
        worker.postMessage({ salt: c.salt, difficulty: c.difficulty });
      } catch (e) {
        solveOnPage(c, finish);
      }
    });
  }

  GF.proof = function () {
    var proof = null;

    function prepare() {
      var entry = { receivedAt: Date.now(), solved: false };
      entry.promise = GF.api('GET', '/booking-requests/challenge').then(function (res) {
        var c = GF.ok(res);
        if (!c || !c.salt) return null;
        entry.receivedAt = Date.now();
        return solveChallenge(c).then(function (nonce) { return nonce ? { challenge: c, nonce: nonce } : null; });
      }).then(function (p) { entry.solved = true; return p; });
      proof = entry;
      return entry;
    }

    function current() {
      if (!proof || Date.now() - proof.receivedAt > CHALLENGE_REFRESH_MS) prepare();
      return proof;
    }

    return {
      wake: function () { current(); },
      observe: function (root) {
        var wake = function () { current(); };
        root.addEventListener('focusin', wake);
        root.addEventListener('pointerdown', wake);
        if (window.IntersectionObserver) {
          new IntersectionObserver(function (entries) {
            if (entries.some(function (en) { return en.isIntersecting; })) wake();
          }).observe(root);
        }
      },
      attach: function (body, hooks) {
        var entry = current();
        if (!entry.solved && hooks && hooks.solving) hooks.solving();
        return entry.promise.then(function (p) {
          delete body.challenge;
          delete body.nonce;
          if (p) { body.challenge = p.challenge; body.nonce = p.nonce; }
          if (hooks && hooks.sending) hooks.sending();
          var wait = p ? Math.max(0, entry.receivedAt + CHALLENGE_MIN_MS - Date.now()) : 0;
          return new Promise(function (resolve) { setTimeout(resolve, wait); });
        }).then(function () { return body; });
      },
      spend: function () { prepare(); },
      // `missing` is a request that carried no proof at all: a fresh one would change nothing.
      retryable: function (res) {
        var err = res && res.body && res.body.error;
        if (!err || (err.code !== 'CHALLENGE_INVALID' && err.code !== 'PROOF_INVALID')) return false;
        return !(err.details && err.details[0] && err.details[0].issue === 'missing');
      },
    };
  };
})();
