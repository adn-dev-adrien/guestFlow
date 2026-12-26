/**
 * The insurance choice, the gift voucher field, the promo code field and the contact inputs of the booking block, moved out of
 * `blocks/booking/view.js` unchanged (no source file above 1 500 lines). Build-free plain ES.
 *
 *   GFBooking.bookingExtras(ctx) → { insuranceAmount, insuranceNotice, insuranceYes, insuranceNo, insuranceBox, summary, warn,
 *                                    voucher, voucherBox, voucherPrepaid, paintVoucher, voucherOutcome, promo }
 *     ctx   state, insurance, f (the field registry the contact inputs are added to), recompute
 */
(function () {
  var GF = window.GFBooking;
  if (!GF) return;

  GF.bookingExtras = function (c) {
    var state = c.state, insurance = c.insurance, f = c.f, recompute = c.recompute;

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

    return {
      insuranceAmount: insuranceAmount, insuranceNotice: insuranceNotice, insuranceYes: insuranceYes, insuranceNo: insuranceNo, insuranceBox: insuranceBox,
      summary: summary, warn: warn, voucher: voucher, voucherBox: voucherBox, voucherPrepaid: voucherPrepaid, paintVoucher: paintVoucher, voucherOutcome: voucherOutcome, promo: promo,
    };
  };
})();
