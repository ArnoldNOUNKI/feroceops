/* FeroceOps — comportements de l'interface (aucun script tiers) */
(function () {
  'use strict';
  document.addEventListener('click', function (e) {
    var t = e.target;
    // Menu mobile
    if (t.closest('[data-toggle-nav]')) { document.body.classList.toggle('nav-open'); return; }
    if (document.body.classList.contains('nav-open') && !t.closest('.side') && !t.closest('.site-nav')) document.body.classList.remove('nav-open');
    // Retour
    var back = t.closest('[data-back]');
    if (back && history.length > 1) { e.preventDefault(); history.back(); return; }
    // Lignes de tableau cliquables
    var row = t.closest('tr[data-href]');
    if (row && !t.closest('a,button,input,select,form')) { window.location = row.getAttribute('data-href'); return; }
    // Éditeur de lignes (devis / factures)
    if (t.closest('[data-add-line]')) { e.preventDefault(); addLine(); return; }
    var del = t.closest('[data-del-line]');
    if (del) { e.preventDefault(); var tr = del.closest('tr'); if (document.querySelectorAll('#lines tbody tr').length > 1) tr.remove(); else tr.querySelectorAll('input').forEach(function (i) { i.value = ''; }); recalc(); return; }
    // Copier dans le presse-papiers
    var cp = t.closest('[data-copy]');
    if (cp) { e.preventDefault(); var txt = cp.getAttribute('data-copy'); var done = function () { var o = cp.textContent; cp.textContent = '✓'; setTimeout(function () { cp.textContent = o; }, 1400); };
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(done); else { var ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); done(); } return; }
    // Impression
    if (t.closest('[data-print]')) { e.preventDefault(); window.print(); }
  });
  // Confirmation avant les actions irréversibles
  document.addEventListener('submit', function (e) {
    var msg = e.target.getAttribute('data-confirm');
    if (msg && !window.confirm(msg)) e.preventDefault();
    var btn = e.target.querySelector('button[type=submit]:not([name]), button:not([type]):not([name])');
    if (btn && !e.defaultPrevented) setTimeout(function () { btn.disabled = true; }, 0);
  });

  /* ---------- Devis et factures : lignes et totaux ---------- */
  var lines = document.getElementById('lines');
  function num(v) { v = String(v || '').replace(/\s| /g, '').replace(',', '.'); var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function fmt(n) {
    var cur = lines ? lines.getAttribute('data-currency') : 'EUR';
    var lang = document.documentElement.lang === 'en' ? 'en-GB' : 'fr-FR';
    if (cur === 'EUR') return new Intl.NumberFormat(lang, { style: 'currency', currency: 'EUR' }).format(n);
    return new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }).format(n) + ' FCFA';
  }
  function recalc() {
    if (!lines) return;
    var sub = 0;
    lines.querySelectorAll('tbody tr').forEach(function (tr) {
      var q = num(tr.querySelector('[name=item_qty]').value), u = num(tr.querySelector('[name=item_unit]').value);
      var tot = Math.round(q * u * 100) / 100; sub += tot;
      tr.querySelector('[data-line-total]').textContent = fmt(tot);
    });
    var rate = num((document.querySelector('[name=tax_rate]') || {}).value);
    var tax = Math.round(sub * rate) / 100;
    var set = function (sel, v) { var el = document.querySelector(sel); if (el) el.textContent = fmt(v); };
    set('[data-subtotal]', sub); set('[data-tax]', tax); set('[data-total]', sub + tax);
  }
  function addLine(label, unit) {
    var tb = lines.querySelector('tbody'), tpl = tb.querySelector('tr');
    var tr = tpl.cloneNode(true);
    tr.querySelectorAll('input').forEach(function (i) { i.value = ''; });
    tr.querySelector('[name=item_qty]').value = '1';
    if (label) tr.querySelector('[name=item_label]').value = label;
    if (unit !== undefined) tr.querySelector('[name=item_unit]').value = unit;
    tb.appendChild(tr); recalc();
    if (!label) tr.querySelector('[name=item_label]').focus();
  }
  if (lines) {
    document.addEventListener('input', function (e) { if (e.target.closest('#lines') || e.target.name === 'tax_rate') recalc(); });
    var pick = document.getElementById('svc-pick');
    if (pick) pick.addEventListener('change', function () {
      var o = pick.options[pick.selectedIndex];
      if (o && o.value) {
        var first = lines.querySelector('tbody tr [name=item_label]');
        if (lines.querySelectorAll('tbody tr').length === 1 && !first.value) { first.value = o.getAttribute('data-label'); lines.querySelector('[name=item_unit]').value = o.getAttribute('data-unit'); recalc(); }
        else addLine(o.getAttribute('data-label'), o.getAttribute('data-unit'));
      }
      pick.value = '';
    });
    // Changement de client : devise et taux de taxe par défaut
    var orgSel = document.querySelector('select[name=org_id]');
    if (orgSel) orgSel.addEventListener('change', function () {
      var o = orgSel.options[orgSel.selectedIndex];
      var cur = o.getAttribute('data-currency') || 'EUR';
      lines.setAttribute('data-currency', cur);
      document.querySelectorAll('[data-cur-label]').forEach(function (el) { el.textContent = cur === 'EUR' ? '€' : 'FCFA'; });
      recalc();
    });
    recalc();
  }
  // Listes qui enregistrent dès qu'on change la valeur
  document.addEventListener('change', function (e) { if (e.target.matches('[data-autosubmit]')) e.target.form.submit(); });
  // Pièces jointes : afficher les noms choisis
  document.querySelectorAll('input[type=file][data-names]').forEach(function (inp) {
    inp.addEventListener('change', function () {
      var out = document.getElementById(inp.getAttribute('data-names'));
      if (out) out.textContent = Array.prototype.map.call(inp.files, function (f) { return f.name; }).join(', ');
    });
  });
  // Apparition progressive des sections au défilement
  var rev = document.querySelectorAll('.reveal');
  if (rev.length) {
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) { entries.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } }); }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
      rev.forEach(function (el) { io.observe(el); });
    } else rev.forEach(function (el) { el.classList.add('in'); });
  }
  // Défilement jusqu'au dernier message
  if (location.hash === '#fin') { var f = document.getElementById('fin'); if (f) f.scrollIntoView(); }
})();
