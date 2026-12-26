/**
 * The options and supplements of the booking block, moved out of `blocks/booking/view.js` unchanged (no source file above 1 500 lines):
 * the option rows, the categories, the supplements list and what the server priced and allows of them
 * (specs/site/site-meal-portions.md rules 3 + 8). Build-free plain ES.
 *
 *   GFBooking.bookingOptions(ctx) → { supplementsBox, renderSupplements, applyOptionLimits, optionCounts() }
 *     ctx   state, pickable, supplements, optionGroups, openGroups (the block's data), persons, stepper, line, scheduleQuote, recompute (its helpers)
 *     optionCounts()   the `optionCounts` of the last quote, by option (the object is replaced at each quote)
 */
(function () {
  var GF = window.GFBooking;
  if (!GF) return;

  GF.bookingOptions = function (c) {
    var state = c.state, pickable = c.pickable, supplements = c.supplements, optionGroups = c.optionGroups, openGroups = c.openGroups;
    var persons = c.persons, stepper = c.stepper, line = c.line, scheduleQuote = c.scheduleQuote, recompute = c.recompute;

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

    return { supplementsBox: supplementsBox, renderSupplements: renderSupplements, applyOptionLimits: applyOptionLimits, optionCounts: function () { return optionCounts; } };
  };
})();
