/**
 * The `[guestflow_contact]` form (GuestFlow specs/site/site-welcome-badges-groups-contact.md rules 21-27, 34).
 *
 * The markup is rendered by GF_Shortcodes::render_contact, hidden: this file shows it, folds the dates in and out with
 * the chips, pre-selects a chip from `?objet=`, checks what it can before sending (a convenience: GuestFlow re-checks
 * everything and its refusals are shown at the same place), and sends the message with the booking request's proof of
 * work (assets/pow.js, fetched once the form is in view or touched — abuse spec rule 29). Plain ES5, no build.
 */
(function () {
  var GF = window.GFBooking;
  if (!GF) return;

  var SUBJECT_OF = { question: 'question', groupe: 'group', domaine: 'estate' };
  var PLACEHOLDER = { question: 'contactPlaceholderQuestion', group: 'contactPlaceholderGroup', estate: 'contactPlaceholderEstate' };
  // Rule 24 — the field a refusal belongs to, in the order they sit on the page (the first faulty one takes the focus).
  var ORDER = ['firstName', 'lastName', 'email', 'phone', 'arrival', 'departure', 'guests', 'message'];
  var ERROR_KEY = {
    firstName: 'contactErrFirstName', lastName: 'contactErrLastName', email: 'contactErrEmail', phone: 'contactErrPhone',
    arrival: 'contactErrPast', departure: 'contactErrDeparture', guests: 'contactErrGuests', message: 'contactErrMessage'
  };

  // Today in Europe/Paris as YYYY-MM-DD, the clock the estate lives by (rule 21).
  function parisToday() {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch (e) {
      var d = new Date();
      return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    }
  }

  // Rule 23 — what `?objet=` asks for, or '' when it is absent or unknown.
  function subjectAsked() {
    var asked = /[?&]objet=([^&#]*)/.exec(window.location.search);
    if (!asked) return '';
    var key;
    try { key = decodeURIComponent(asked[1]); } catch (e) { return ''; }
    return Object.prototype.hasOwnProperty.call(SUBJECT_OF, key) ? SUBJECT_OF[key] : '';
  }

  function init(root) {
    var form = root.querySelector('.gf-contact-form__form');
    var done = root.querySelector('[data-gf-done]');
    if (!form || !done) return;
    var more = root.querySelector('[data-gf-more]');
    var moreInner = more.querySelector('.gf-contact-form__more-inner');
    var hint = root.querySelector('[data-gf-hint]');
    var status = root.querySelector('[data-gf-status]');
    var submit = form.querySelector('.gf-contact-form__submit');
    var capacity = parseInt(root.getAttribute('data-capacity'), 10) || 0;
    var contactEmail = root.getAttribute('data-email') || '';
    var submitLabel = submit.textContent;
    var sending = false;

    function box(name) { return form.querySelector('[data-gf-field="' + name + '"]'); }
    function control(name) { return form.elements[name]; }
    function subject() {
      var checked = form.querySelector('input[name="subject"]:checked');
      return checked ? checked.value : 'question';
    }

    // ── errors, under the field, nothing lost (rule 24) ──────────────────────────────────────────────
    function showError(name, text) {
      var b = box(name), c = control(name), p = b.querySelector('[data-gf-error]');
      p.textContent = text;
      p.hidden = false;
      c.setAttribute('aria-invalid', 'true');
      c.setAttribute('aria-describedby', p.id);
      b.classList.add('is-invalid');
    }
    function clearError(name) {
      var b = box(name), c = control(name), p = b.querySelector('[data-gf-error]');
      p.textContent = '';
      p.hidden = true;
      c.removeAttribute('aria-invalid');
      c.removeAttribute('aria-describedby');
      b.classList.remove('is-invalid');
    }
    function clearErrors() { ORDER.forEach(clearError); setStatus(''); }
    function setStatus(text) { status.textContent = text; status.hidden = !text; }

    // ── the chips fold the dates in and out (rules 21, 23) ───────────────────────────────────────────
    function syncSubject() {
      var s = subject();
      var open = s !== 'question';
      more.setAttribute('data-open', open ? '1' : '0');
      if (open) moreInner.removeAttribute('inert'); else moreInner.setAttribute('inert', '');
      control('message').placeholder = GF.t(PLACEHOLDER[s]);
    }

    function syncHint() {
      if (!hint) return;
      var n = parseInt(control('guests').value, 10);
      var over = capacity > 0 && n > capacity;
      hint.hidden = !over;
      hint.textContent = over ? GF.t('contactHintAbove', capacity) : '';
    }

    // ── the checks a browser can make (rules 21, 24); GuestFlow re-checks all of it ─────────────────
    function check() {
      var v = {
        firstName: control('firstName').value.trim(), lastName: control('lastName').value.trim(), email: control('email').value.trim(),
        phone: control('phone').value.trim(), message: control('message').value.trim(),
        arrival: control('arrival').value, departure: control('departure').value, guests: control('guests').value.trim()
      };
      var errors = {};
      if (!v.firstName || v.firstName.length > 80) errors.firstName = true;
      if (!v.lastName || v.lastName.length > 80) errors.lastName = true;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email) || v.email.length > 254) errors.email = true;
      if (v.phone && !/^[0-9 +().\-]{8,20}$/.test(v.phone)) errors.phone = true;
      if (v.message.length < 2 || v.message.length > 2000) errors.message = true;
      if (subject() !== 'question') {
        if (v.arrival && v.arrival < parisToday()) errors.arrival = true;
        if (v.arrival && v.departure && v.departure <= v.arrival) errors.departure = true;
        if (v.guests && (!/^\d{1,3}$/.test(v.guests) || +v.guests < 1 || +v.guests > 99)) errors.guests = true;
      }
      return { values: v, errors: errors };
    }

    function reveal(errors, texts) {
      var first = null;
      ORDER.forEach(function (name) {
        if (!errors[name]) return;
        showError(name, (texts && texts[name]) || GF.t(ERROR_KEY[name]));
        if (!first) first = name;
      });
      if (first) control(first).focus();
      return first;
    }

    // The proof of work of the booking drawer (rules 2, 29), shared: GF.proof() in assets/runtime.js.
    var proof = GF.proof();

    // ── sending (rule 25) ────────────────────────────────────────────────────────────────────────────
    function busy(on, label) {
      sending = on;
      submit.disabled = on;
      submit.textContent = on ? label : submitLabel;
    }

    function failure() {
      status.textContent = '';
      if (contactEmail) {
        var parts = GF.t('contactFailed', '\u0000').split('\u0000');
        status.appendChild(document.createTextNode(parts[0]));
        var link = document.createElement('a');
        link.href = 'mailto:' + contactEmail;
        link.textContent = contactEmail;
        status.appendChild(link);
        status.appendChild(document.createTextNode(parts[1] || ''));
      } else {
        status.textContent = GF.t('contactFailedNoMail');
      }
      status.hidden = false;
    }

    function succeeded(first, email) {
      done.querySelector('[data-gf-done-text]').textContent = GF.t('contactSent', first, email);
      form.hidden = true;
      done.hidden = false;
      done.querySelector('.gf-contact-form__done-title').focus();
    }

    function body(v) {
      var out = { subject: subject(), firstName: v.firstName, lastName: v.lastName, email: v.email, message: v.message, website: control('website').value };
      if (v.phone) out.phone = v.phone;
      // « Une question » never sends the dates or the number, even if they were typed before changing one's mind (rule 21).
      if (out.subject !== 'question') {
        if (v.arrival) out.arrival = v.arrival;
        if (v.departure) out.departure = v.departure;
        if (v.guests) out.guests = parseInt(v.guests, 10);
      }
      return out;
    }

    function send(payload, values, retried) {
      proof.attach(payload, {
        // « Vérification… » only when the visitor is faster than the worker.
        solving: function () { busy(true, GF.t('verifying')); },
        sending: function () { busy(true, GF.t('sending')); },
      }).then(function () {
        return GF.api('POST', '/contact-messages', payload);
      }).then(function (res) {
        // A challenge is spent whatever the answer: the next send gets a fresh one.
        proof.spend();
        var refusal = res.body && res.body.error;
        if (!retried && proof.retryable(res)) {
          send(payload, values, true);
          return;
        }
        busy(false);
        var sent = GF.ok(res);
        if (sent && sent.received) {
          succeeded(values.firstName, values.email);
          return;
        }
        if (res.status === 422 && refusal && refusal.details) {
          var errors = {}, texts = {};
          refusal.details.forEach(function (d) {
            if (ERROR_KEY[d.field]) { errors[d.field] = true; if (d.message) texts[d.field] = d.message; }
          });
          if (reveal(errors, texts)) return;
        }
        // Too many messages: GuestFlow says so, in the page's language. Anything else is the failure of rule 25, the form intact.
        if (res.status === 429 && refusal && refusal.message) { status.textContent = refusal.message; status.hidden = false; return; }
        failure();
      });
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (sending) return;
      clearErrors();
      var result = check();
      if (reveal(result.errors)) return;
      busy(true, GF.t('sending'));
      send(body(result.values), result.values, false);
    });

    form.addEventListener('change', function (e) { if (e.target.name === 'subject') syncSubject(); });
    form.addEventListener('input', function (e) {
      var name = e.target.name;
      if (ORDER.indexOf(name) !== -1) clearError(name);
      if (name === 'guests') syncHint();
    });

    root.querySelector('.gf-contact-form__again').addEventListener('click', function () {
      form.reset();
      clearErrors();
      syncSubject();
      syncHint();
      done.hidden = true;
      form.hidden = false;
      form.querySelector('input[name="subject"]:checked').focus();
    });

    // Rule 23 — `?objet=question|groupe|domaine` selects the chip; anything else is ignored.
    var wanted = subjectAsked();
    if (wanted) form.querySelector('input[name="subject"][value="' + wanted + '"]').checked = true;
    syncSubject();
    syncHint();
    proof.observe(root);
    form.hidden = false;
  }

  function boot() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-gf-contact]'), init);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
