/**
 * The « Facturation » group the two site forms that sell something share (build-free plain ES): the gift voucher purchase
 * (specs/accounting/sale-invoice-billing-address.md rules 1-4) and the session booking (specs/resources/session-booking-billing-address.md rules 1-4a).
 * The page only hints; GuestFlow judges the details again (`BILLING_INVALID`).
 *
 *   GFBooking.billingGroup({ field, setError, withName })   → { node, problem(k), body(), refuse(err, text), inputs }
 *     field(key, label, input)   the block's own field builder (label, error line, registry), called with the keys billName, billStreet, billPostcode, billCity, billCountry
 *     setError(key, message)     the block's own error painter
 *     withName                   the voucher form asks the name of the invoice; the session form already has the contact's
 *     problem(k)                 the hint of a field ('' when fine), k in name | street | postcode | city
 *     body()                     the `billing` object to send
 *     refuse(err, text)          shows a `BILLING_INVALID` answer under its field and focuses it → true when it did
 *
 * Cities suggested from the postcode (rule 4a): with France and 5 digits, the State's public commune API is asked — only the postcode leaves the page.
 * One commune fills an empty city (or one still holding a previous suggestion), several are offered as the field's suggestions; a city typed by hand is
 * never overwritten, and an error, a timeout (3 s) or no answer changes nothing.
 */
(function () {
  var GF = window.GFBooking;
  if (!GF) return;

  var BILL_MAX = 200;
  var LOOKUP_URL = 'https://geo.api.gouv.fr/communes?fields=nom&codePostal=';
  var LOOKUP_TIMEOUT_MS = 3000;
  var COUNTRIES = [['FR', 'gvCountryFR'], ['BE', 'gvCountryBE'], ['CH', 'gvCountryCH'], ['LU', 'gvCountryLU'], ['DE', 'gvCountryDE'], ['NL', 'gvCountryNL'], ['GB', 'gvCountryGB'], ['ES', 'gvCountryES'], ['IT', 'gvCountryIT']];
  var KEYS = { name: 'billName', street: 'billStreet', postcode: 'billPostcode', city: 'billCity', country: 'billCountry' };

  GF.billingGroup = function (opts) {
    var withName = opts.withName === true;
    var inputs = {
      name: GF.el('input', { type: 'text', maxlength: BILL_MAX, autocomplete: 'name' }),
      street: GF.el('input', { type: 'text', maxlength: BILL_MAX, autocomplete: 'street-address' }),
      postcode: GF.el('input', { type: 'text', maxlength: BILL_MAX, autocomplete: 'postal-code', inputmode: 'numeric' }),
      city: GF.el('input', { type: 'text', maxlength: BILL_MAX, autocomplete: 'address-level2' }),
      country: GF.el('select', { autocomplete: 'country' }, COUNTRIES.map(function (c) { return GF.el('option', { value: c[0] }, GF.t(c[1])); })),
    };
    var fields = {
      name: withName ? opts.field(KEYS.name, GF.t('gvBillName'), inputs.name) : null,
      street: opts.field(KEYS.street, GF.t('gvBillStreet'), inputs.street),
      postcode: opts.field(KEYS.postcode, GF.t('gvBillPostcode'), inputs.postcode),
      city: opts.field(KEYS.city, GF.t('gvBillCity'), inputs.city),
      country: opts.field(KEYS.country, GF.t('gvBillCountry'), inputs.country),
    };
    Object.keys(fields).forEach(function (k) { if (fields[k]) fields[k].classList.add('gf-gv-field'); }); // the voucher form's look, whichever form builds the field
    var names = GF.el('datalist', { id: GF.uid('gf-bill-cities') });
    inputs.city.setAttribute('list', names.id);
    fields.city.appendChild(names);
    var node = GF.el('div', { class: 'gf-gv-billing' },
      GF.el('div', { class: 'gf-gv-group-label' }, GF.t('gvBilling')),
      GF.el('p', { class: 'gf-gv-hint' }, GF.t('gvBillingSub')),
      fields.name, fields.street,
      GF.el('div', { class: 'gf-gv-postcity' }, fields.postcode, fields.city),
      fields.country);
    var asked = withName ? ['name', 'street', 'postcode', 'city', 'country'] : ['street', 'postcode', 'city', 'country'];
    asked.forEach(function (k) {
      inputs[k].addEventListener('input', function () { opts.setError(KEYS[k], ''); if (k === 'country') opts.setError(KEYS.postcode, ''); });
    });

    // ── Cities from the postcode ──
    var suggested = ''; // the city the page wrote itself: the only one it may replace
    var seq = 0;
    function offer(cities) {
      names.innerHTML = '';
      cities.forEach(function (c) { names.appendChild(GF.el('option', { value: c })); });
    }
    // A city the page wrote for a postcode or a country no longer typed goes; one typed by hand stays.
    function dropSuggested() {
      if (suggested && inputs.city.value.trim() === suggested) inputs.city.value = '';
      suggested = '';
    }
    function lookup() {
      seq += 1;
      var mine = seq;
      var code = inputs.postcode.value.trim();
      if (inputs.country.value !== 'FR' || !/^\d{5}$/.test(code) || typeof window.fetch !== 'function') { offer([]); dropSuggested(); return; }
      var ctl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); }, LOOKUP_TIMEOUT_MS);
      window.fetch(LOOKUP_URL + code, ctl ? { signal: ctl.signal } : {}).then(function (res) {
        return res.ok ? res.json() : [];
      }).then(function (list) {
        clearTimeout(timer);
        if (mine !== seq || !Array.isArray(list)) return;
        var found = list.map(function (c) { return c && typeof c.nom === 'string' ? c.nom : ''; }).filter(Boolean);
        offer(found.length > 1 ? found : []);
        var typed = inputs.city.value.trim();
        var mayWrite = !typed || typed === suggested;
        if (found.length === 1 && mayWrite) { inputs.city.value = found[0]; suggested = found[0]; opts.setError(KEYS.city, ''); }
        else if (typed === suggested && found.indexOf(typed) === -1) dropSuggested();
      }).catch(function () { clearTimeout(timer); });
    }
    inputs.postcode.addEventListener('input', lookup);
    inputs.country.addEventListener('change', lookup);
    inputs.city.addEventListener('input', function () { suggested = ''; });

    function problem(k) {
      var v = inputs[k].value.trim();
      if (!v) return GF.t('gvBillRequired');
      if (v.length > BILL_MAX) return GF.t('gvBillTooLong');
      if (k === 'postcode') {
        if (inputs.country.value === 'FR' && !/^\d{5}$/.test(v)) return GF.t('gvBillPostcodeFr');
        if (v.length > 20) return GF.t('gvBillPostcodeLong');
      }
      return '';
    }
    function body() {
      var out = {};
      asked.forEach(function (k) { out[k] = inputs[k].value.trim(); });
      return out;
    }
    function refuse(err, text) {
      var detail = err && Array.isArray(err.details) ? err.details.filter(function (d) { return d && /^billing\./.test(d.field || ''); })[0] : null;
      var which = detail ? detail.field.slice('billing.'.length) : (withName ? 'name' : 'street');
      if (!KEYS[which] || asked.indexOf(which) === -1) return false;
      opts.setError(KEYS[which], text);
      inputs[which].focus();
      return true;
    }
    return { node: node, inputs: inputs, problem: problem, body: body, refuse: refuse };
  };
})();
