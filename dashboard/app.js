// Token Launch Radar page: renders window.RADAR (written by the entry's model) as a sortable,
// filterable board with a per-protocol detail drawer. No network, no libraries: the data file and
// this script are the whole application.

(function () {
  var R = window.RADAR;
  var rows = R.rows;
  var details = R.details;
  var meta = R.meta;
  var integrity = R.integrity;

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtUsd(v) {
    if (v >= 1e9) return '$' + trimNum(v / 1e9) + 'B';
    if (v >= 1e6) return '$' + trimNum(v / 1e6) + 'M';
    if (v >= 1e3) return '$' + trimNum(v / 1e3) + 'K';
    return '$' + Math.round(v);
  }
  function trimNum(x) { return String(Math.round(x * 100) / 100); }
  function fmtAge(years) {
    if (years == null) return '—';
    if (years < 0.1) return Math.max(1, Math.round(years * 365)) + 'd';
    if (years < 1) return Math.round(years * 12) + 'mo';
    return (Math.round(years * 10) / 10) + 'y';
  }
  function fmtGrowth(g) {
    if (g == null) return '—';
    var s = (g > 0 ? '+' : '') + (Math.round(g * 10) / 10) + '%';
    return s;
  }
  function chipClass(verdict) {
    if (verdict === 'Farm cheap') return 'chip chip-farmcheap';
    if (verdict === 'Farm') return 'chip chip-farm';
    if (verdict === 'Watch') return 'chip chip-watch';
    return 'chip chip-skip';
  }
  function chainsLabel(chains) {
    if (chains.length <= 3) return chains.join(', ');
    return chains.slice(0, 3).join(', ') + ' +' + (chains.length - 3);
  }

  /* Masthead and model strip */

  el('meta-count').textContent = R.board_size + ' protocols ranked';
  el('meta-source').textContent = 'snapshot of ' + meta.as_of + ' · DefiLlama ' + meta.source;

  var held = integrity.held_out;
  function heldText(h) {
    return '×' + h.median_error_x + ' median error (' + Math.round(h.within_3 * 100) + '% within ×3, fit on ' + h.fit + ', tested on ' + h.tested + ')';
  }
  var strip = [
    ['Model', '<b>peerfit-3</b>'],
    ['Fitted on', '<b>' + integrity.peers + '</b> traded peers'],
    ['Held-out 1', '<b>' + heldText(held[0]) + '</b>'],
    ['Held-out 2', '<b>' + heldText(held[1]) + '</b>'],
    ['Odds base', '<b>' + Math.round(integrity.base_rate * 100) + '%</b> of the snapshot already carries a token'],
    ['Coverage', 'watchlist <b>' + meta.watchlist + '/' + meta.watchlist + '</b>, board <b>' + R.board_size + '</b> rows, <b>' + R.screened_size + '</b> screened out'],
  ];
  el('strip-inner').innerHTML = strip.map(function (item) {
    return '<div class="strip-item"><span class="k">' + esc(item[0]) + '</span>' + item[1] + '</div>';
  }).join('');
  el('strip-method').textContent =
    'Method: a log-log fit of market cap on TVL, seven-day growth, age with no token and chain breadth, ' +
    'fitted on the snapshot\u2019s own traded peers. Category terms were tested and dropped: they did not ' +
    'survive held-out validation. Token odds are read from each protocol\u2019s own neighbourhood of the ' +
    'snapshot, never from a flat rate.';

  /* Filters */

  var categories = {};
  var chains = {};
  rows.forEach(function (r) {
    if (r.category) categories[r.category] = true;
    r.chains.forEach(function (c) { chains[c] = true; });
  });
  var catSel = el('filter-category');
  Object.keys(categories).sort().forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c;
    catSel.appendChild(o);
  });
  var chainSel = el('filter-chain');
  Object.keys(chains).sort().forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c;
    chainSel.appendChild(o);
  });

  var sortKey = 'rank';
  var sortDir = 1;
  var verdictOrder = { 'Farm cheap': 0, 'Farm': 1, 'Watch': 2, 'Skip': 3 };

  function currentRows() {
    var text = el('filter-text').value.trim().toLowerCase();
    var cat = catSel.value;
    var chain = chainSel.value;
    var watchOnly = el('filter-watchlist').checked;
    var verdictOnly = el('filter-verdict').checked;
    var out = rows.filter(function (r) {
      if (text && r.name.toLowerCase().indexOf(text) === -1 && r.slug.indexOf(text) === -1) return false;
      if (cat && r.category !== cat) return false;
      if (chain && r.chains.indexOf(chain) === -1) return false;
      if (watchOnly && !r.watchlist) return false;
      if (verdictOnly && r.verdict !== 'Farm cheap' && r.verdict !== 'Farm') return false;
      return true;
    });
    out.sort(function (a, b) {
      var va = a[sortKey];
      var vb = b[sortKey];
      if (sortKey === 'verdict') { va = verdictOrder[va]; vb = verdictOrder[vb]; }
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (typeof va === 'string') return sortDir * va.localeCompare(vb);
      return sortDir * (va - vb);
    });
    return out;
  }

  function render() {
    var list = currentRows();
    el('showing').textContent = 'Showing ' + list.length + ' of ' + rows.length + ' ranked protocols';
    el('empty').hidden = list.length > 0;
    var html = list.map(function (r) {
      var growthCls = r.change_7d == null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg');
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><span class="proto-name">' + esc(r.name) + '</span>' +
        (r.watchlist ? '<span class="badge">WATCHLIST</span>' : '') +
        '<span class="proto-slug">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td class="chains">' + esc(chainsLabel(r.chains)) + '</td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num ' + growthCls + '">' + fmtGrowth(r.change_7d) + '</td>' +
        '<td class="num">' + fmtAge(r.age_years) + '</td>' +
        '<td class="num"><span class="odds"><span class="odds-bar"><span class="odds-fill" style="width:' + r.odds_pct + '%"></span></span>' + r.odds_pct + '%</span></td>' +
        '<td class="num value">' + fmtUsd(r.implied_value_usd) + '</td>' +
        '<td class="num">' + fmtUsd(r.expected_value_usd) + '</td>' +
        '<td><span class="' + chipClass(r.verdict) + '">' + esc(r.verdict) + '</span></td>' +
        '</tr>';
    }).join('');
    el('board-body').innerHTML = html;
    var heads = document.querySelectorAll('#board-table th.sortable');
    heads.forEach(function (th) {
      var label = th.getAttribute('data-label') || th.textContent;
      th.setAttribute('data-label', label);
      th.innerHTML = esc(label) + (th.getAttribute('data-sort') === sortKey ? ' <span class="arrow">' + (sortDir === 1 ? '↑' : '↓') + '</span>' : '');
    });
  }

  document.querySelectorAll('#board-table th.sortable').forEach(function (th) {
    th.addEventListener('click', function () {
      var key = th.getAttribute('data-sort');
      if (key === sortKey) sortDir = -sortDir;
      else { sortKey = key; sortDir = key === 'name' || key === 'category' || key === 'verdict' ? 1 : -1; if (key === 'rank') sortDir = 1; }
      render();
    });
  });
  ['filter-text', 'filter-category', 'filter-chain', 'filter-watchlist', 'filter-verdict'].forEach(function (id) {
    el(id).addEventListener('input', render);
    el(id).addEventListener('change', render);
  });

  /* Detail drawer */

  function openDetail(slug) {
    var row = null;
    rows.forEach(function (r) { if (r.slug === slug) row = r; });
    if (!row) return;
    var d = details[slug];
    var termsHtml = d.terms.map(function (t) {
      return '<tr><td>' + esc(t.label) + '</td><td class="num">' + t.log10.toFixed(4) + '</td><td class="num">×' + t.multiple.toLocaleString('en-US') + '</td></tr>';
    }).join('');
    var stepsHtml = row.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    el('drawer-content').innerHTML =
      '<h2>' + esc(row.name) + (row.watchlist ? '<span class="badge">WATCHLIST</span>' : '') + '</h2>' +
      '<p class="sub">Rank #' + row.rank + ' · ' + esc(row.category || 'Uncategorised') + ' · ' + esc(row.chains.join(', ')) +
      (row.watchlist ? ' · on the snapshot watchlist' : '') + '</p>' +
      '<div class="facts">' +
      '<div class="fact"><span class="k">Implied launch value</span><div class="v">' + fmtUsd(row.implied_value_usd) + '</div></div>' +
      '<div class="fact"><span class="k">Token odds (peers\u2019 record)</span><div class="v">' + d.odds.pct + '%</div></div>' +
      '<div class="fact"><span class="k">Expected value</span><div class="v">' + fmtUsd(row.expected_value_usd) + '</div></div>' +
      '<div class="fact"><span class="k">TVL · 7d · Age</span><div class="v">' + fmtUsd(row.tvl_usd) + ' · ' + fmtGrowth(row.change_7d) + ' · ' + fmtAge(row.age_years) + '</div></div>' +
      '<div class="fact"><span class="k">Farm capital</span><div class="v">$' + d.plan.capital_usd + '</div><span class="n">stays yours throughout</span></div>' +
      '<div class="fact"><span class="k">Plan cost (out of pocket)</span><div class="v">$' + d.plan.cost_usd + '</div><span class="n">gas only, about ' + d.plan.weekly_minutes + ' minutes a week</span></div>' +
      '</div>' +
      '<h3>How the value is fitted</h3>' +
      '<table class="terms"><thead><tr><th>Term</th><th>Log10</th><th>As a multiple</th></tr></thead><tbody>' +
      termsHtml +
      '<tr class="total"><td>Predicted log10 value</td><td class="num">' + d.predicted_log10.toFixed(4) + '</td><td class="num">' + fmtUsd(row.implied_value_usd) + '</td></tr>' +
      '</tbody></table>' +
      '<h3>Why these odds</h3>' +
      '<p class="odds-note">' + d.odds.hood_tokened + ' of the ' + d.odds.hood_total + ' protocols comparable to ' + esc(row.name) +
      ' — ' + esc(d.odds.band_label) + ', with TVL within a factor of ten — already carry a token. Smoothed toward the snapshot\u2019s ' +
      'base rate of ' + d.odds.base_pct + '%, the odds land at ' + d.odds.pct + '%.</p>' +
      '<div class="verdict-box"><span class="' + chipClass(row.verdict) + '">' + esc(row.verdict) + '</span> ' + esc(d.verdict_reason) + '</div>' +
      '<h3>The farm plan</h3>' +
      '<ol class="plan">' + stepsHtml + '</ol>';
    el('drawer').hidden = false;
    el('scrim').hidden = false;
  }
  function closeDetail() {
    el('drawer').hidden = true;
    el('scrim').hidden = true;
  }
  el('board-body').addEventListener('click', function (ev) {
    var tr = ev.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });
  el('drawer-close').addEventListener('click', closeDetail);
  el('scrim').addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') closeDetail(); });

  render();
})();
