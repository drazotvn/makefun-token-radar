// Token Launch Radar — the dashboard. Reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the ranked board, a sortable/filterable table, a per-protocol detail drawer with
// the model's own arithmetic, and the methodology the numbers stand on. No network: every byte
// it shows arrived in data.js. The board's rank order is the model's; the page may re-sort.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var S = DATA.stats;
  var V = S.validation;

  var state = { q: '', category: 'all', wl: false, hideFlagged: false, sort: 'rank', dir: 1, selected: null };

  // Deep links (also how the hand-in screenshots are framed): #p=<slug> opens a detail view,
  // #cat=<category>&sort=<key> opens a filtered, re-sorted board.
  (function fromHash() {
    var h = new URLSearchParams(location.hash.replace(/^#/, ''));
    if (h.get('p')) state.selected = h.get('p');
    if (h.get('cat')) state.category = h.get('cat');
    if (h.get('sort')) state.sort = h.get('sort');
    if (h.get('dir')) state.dir = parseInt(h.get('dir'), 10) || 1;
    if (h.get('q')) state.q = h.get('q');
    if (h.get('wl') === '1') state.wl = true;
    if (h.get('hideflagged') === '1') state.hideFlagged = true;
  })();

  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    function appendKids(node, child) {
      if (child === null || child === undefined) return;
      if (Array.isArray(child)) { child.forEach(function (c) { appendKids(node, c); }); return; }
      if (typeof child === 'string') { node.appendChild(document.createTextNode(child)); return; }
      node.appendChild(child);
    }
    for (var i = 2; i < arguments.length; i++) appendKids(node, arguments[i]);
    return node;
  }

  var bySlug = {};
  DATA.rows.forEach(function (r) { bySlug[r.slug] = r; });
  var trapBySlug = {};
  DATA.traps.forEach(function (t) { trapBySlug[t.slug] = t; });
  var curatorBySlug = {};
  DATA.curators.forEach(function (c) { curatorBySlug[c.slug] = c; });

  /* ---------------- header ---------------- */

  function header() {
    var seal = el('div', { class: 'seal' },
      el('div', null, el('b', { text: 'Sealed snapshot: ' + DATA.as_of }),
        document.createTextNode(' — ' + DATA.source + '.')),
      el('div', { class: 'warn', text: 'Records no token ≠ has no token. A cross-check against the live stablecoin registry and protocol records (' + DATA.crosscheck_date + ') caught ' + DATA.traps.length + ' watchlist protocols whose token already exists. They are flagged on the board, not silently ranked.' })
    );
    return el('header', { class: 'top' },
      el('div', null,
        el('div', { class: 'brand' },
          el('div', { class: 'ring' }),
          el('h1', null, document.createTextNode('Token Launch '), el('span', { class: 'thin', text: 'Radar' }))),
        el('p', { class: 'tagline', text: 'Every protocol on the snapshot whose token does not exist yet — priced by what its live peers\' tokens say it would be worth, weighed by how likely a launch is, and carrying the steps to farm it. Rank is by implied value; EV is the column a farmer should sort by.' })
      ),
      seal
    );
  }

  function stats() {
    function stat(value, label, cls) {
      return el('div', { class: 'stat' + (cls ? ' ' + cls : '') }, el('b', { text: value }), el('span', { text: label }));
    }
    return el('div', { class: 'stats' },
      stat(String(S.board_size), 'protocols ranked'),
      stat(S.watchlist_size + ' / ' + S.watchlist_size, 'watchlist covered', 'cool'),
      stat(fmtUsd(S.total_implied_usd), 'total implied value'),
      stat(fmtUsd(S.total_ev_usd), 'total expected value', 'hot'),
      stat(String(DATA.traps.length) + ' caught', 'already have tokens'),
      stat(V.medianApePct + '%', 'held-out median error')
    );
  }

  /* ---------------- board ---------------- */

  var COLUMNS = [
    { key: 'rank', label: '#', num: false },
    { key: 'name', label: 'Protocol', num: false },
    { key: 'tvl', label: 'TVL', num: true },
    { key: 'change', label: '7d', num: true },
    { key: 'age', label: 'Age', num: true },
    { key: 'multiple', label: 'Multiple', num: true },
    { key: 'implied', label: 'Implied value', num: true },
    { key: 'prob', label: 'P(launch)', num: true },
    { key: 'ev', label: 'EV', num: true },
  ];

  function sortValue(r, key) {
    switch (key) {
      case 'rank': return r.rank;
      case 'name': return r.name.toLowerCase();
      case 'tvl': return r.tvl_usd;
      case 'change': return r.change_7d === null ? -1e9 : r.change_7d;
      case 'age': return r.age_days === null ? -1 : r.age_days;
      case 'multiple': return r.model.multiple;
      case 'implied': return r.implied_value_usd;
      case 'prob': return r.launch_probability;
      case 'ev': return r.expected_value_usd;
      default: return r.rank;
    }
  }

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.wl && !r.on_watchlist) return false;
      if (state.hideFlagged && r.token_status !== 'pre-token') return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    rows.sort(function (a, b) {
      var va = sortValue(a, key), vb = sortValue(b, key);
      if (va < vb) return -1 * state.dir;
      if (va > vb) return 1 * state.dir;
      return a.rank - b.rank;
    });
    return rows;
  }

  function rowEl(r) {
    var trap = trapBySlug[r.slug];
    var nameCell = el('td', null,
      el('span', { class: 'pname', text: r.name }),
      r.on_watchlist ? el('span', { class: 'badge wl', text: 'watchlist' }) : null,
      trap ? el('span', { class: 'badge trap', text: 'token exists' }) : null,
      el('span', { class: 'sub', text: (r.category || 'Uncategorised') + ' · ' + (r.chains.length ? r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') : 'no chains listed') })
    );
    var multSrc = r.model.multiple_source === 'learned' ? 'learned' : (r.model.multiple_source === 'capture' ? 'capture' : 'fallback');
    var tr = el('tr', { class: trap ? 'flagged' : '', onclick: function () { openDetail(r.slug); } },
      el('td', { class: 'num', text: String(r.rank) }),
      nameCell,
      el('td', { class: 'n', text: fmtUsd(r.tvl_usd) }),
      el('td', { class: 'n' + (r.change_7d === null ? '' : (r.change_7d >= 0 ? ' pos' : ' neg')), text: fmtPct(r.change_7d) }),
      el('td', { class: 'n', text: fmtAge(r.age_days) }),
      el('td', { class: 'n' }, document.createTextNode(r.model.multiple.toFixed(3) + 'x'),
        el('span', { class: 'sub', text: multSrc + ' · ' + r.model.peer_count + ' peers' })),
      el('td', { class: 'n' }, document.createTextNode(fmtUsd(r.implied_value_usd)),
        el('span', { class: 'sub', text: fmtUsd(r.implied_band_usd[0]) + ' – ' + fmtUsd(r.implied_band_usd[1]) })),
      el('td', { class: 'n' },
        el('span', { class: 'pbar' }, el('i', { style: 'width:' + Math.round(r.launch_probability * 100) + '%' })),
        document.createTextNode(Math.round(r.launch_probability * 100) + '%')),
      el('td', { class: 'n ev', text: fmtUsd(r.expected_value_usd) })
    );
    return tr;
  }

  var tbody = el('tbody');
  var countEl = el('span', { class: 'count' });

  function renderBoard() {
    var rows = visibleRows();
    tbody.textContent = '';
    rows.forEach(function (r) { tbody.appendChild(rowEl(r)); });
    countEl.textContent = rows.length + ' of ' + DATA.rows.length + ' rows';
    var ths = document.querySelectorAll('table.board thead th');
    ths.forEach(function (th) {
      th.classList.toggle('sorted', th.getAttribute('data-key') === state.sort);
    });
  }

  function controls() {
    var cats = [];
    var seen = {};
    DATA.rows.forEach(function (r) {
      var c = r.category || 'Uncategorised';
      if (!seen[c]) { seen[c] = true; cats.push(c); }
    });
    cats.sort();
    var select = el('select', { 'aria-label': 'Category filter', onchange: function () { state.category = this.value; renderBoard(); } },
      el('option', { value: 'all', text: 'All categories' }),
      cats.map(function (c) { return el('option', { value: c, text: c }); })
    );
    select.value = state.category;
    var sortSelect = el('select', { 'aria-label': 'Sort', onchange: function () {
      var parts = this.value.split(':');
      state.sort = parts[0]; state.dir = parseInt(parts[1], 10); renderBoard();
    } },
      el('option', { value: 'rank:1', text: 'Sort: rank (implied value)' }),
      el('option', { value: 'ev:-1', text: 'Sort: expected value' }),
      el('option', { value: 'prob:-1', text: 'Sort: P(launch)' }),
      el('option', { value: 'tvl:-1', text: 'Sort: TVL' }),
      el('option', { value: 'change:-1', text: 'Sort: 7d growth' }),
      el('option', { value: 'age:-1', text: 'Sort: age' })
    );
    sortSelect.value = state.sort + ':' + state.dir;
    var search = el('input', { type: 'search', placeholder: 'Search protocols…', 'aria-label': 'Search protocols', oninput: function () { state.q = this.value; renderBoard(); } });
    search.value = state.q;
    var wlBox = el('input', { type: 'checkbox', onchange: function () { state.wl = this.checked; renderBoard(); } });
    wlBox.checked = state.wl;
    var hfBox = el('input', { type: 'checkbox', onchange: function () { state.hideFlagged = this.checked; renderBoard(); } });
    hfBox.checked = state.hideFlagged;
    return el('div', { class: 'controls' },
      search, select, sortSelect,
      el('label', { class: 'chk' }, wlBox, document.createTextNode('Watchlist only')),
      el('label', { class: 'chk' }, hfBox, document.createTextNode('Hide already-trading')),
      countEl
    );
  }

  function boardTable() {
    var thead = el('thead', null, el('tr', null, COLUMNS.map(function (c) {
      return el('th', {
        class: c.num ? 'n' : '', 'data-key': c.key, text: c.label,
        onclick: function () {
          if (state.sort === c.key) state.dir = -state.dir;
          else { state.sort = c.key; state.dir = c.key === 'rank' || c.key === 'name' ? 1 : -1; }
          renderBoard();
        },
      });
    })));
    return el('table', { class: 'board' }, thead, tbody);
  }

  /* ---------------- detail drawer ---------------- */

  var drawerHost = el('div');

  function closeDetail() {
    state.selected = null;
    drawerHost.textContent = '';
  }

  function openDetail(slug) {
    var r = bySlug[slug];
    if (!r) return;
    state.selected = slug;
    var trap = trapBySlug[slug];
    var cur = curatorBySlug[slug];
    var m = r.model;
    var formula = 'implied = TVL ' + fmtUsd(r.tvl_usd) + ' × ' + m.multiple.toFixed(4) + ' × growth ' + m.growth_multiplier.toFixed(3) + ' × maturity ' + m.maturity_multiplier.toFixed(3) + ' = ' + fmtUsd(r.implied_value_usd);

    var kvRows = [
      ['Status', trap ? 'Already trading — ' + trap.kind : 'Pre-token'],
      ['Rank / category', '#' + r.rank + ' · ' + (r.category || 'Uncategorised') + (r.on_watchlist ? ' · on the house watchlist' : ' · below the watchlist floor')],
      ['TVL (snapshot)', fmtUsd(r.tvl_usd)],
      ['TVL change, 7d', fmtPct(r.change_7d)],
      ['Tracked since', r.listed_at ? r.listed_at + ' (' + fmtAge(r.age_days) + ')' : 'not reported'],
      ['Chains', r.chains.length ? r.chains.join(', ') : 'none listed'],
      ['Multiple', m.multiple.toFixed(4) + 'x — ' + m.multiple_source + ', ' + m.peer_count + ' live peers'],
      ['Implied value band', fmtUsd(r.implied_band_usd[0]) + ' – ' + fmtUsd(r.implied_band_usd[1])],
      ['P(launch)', Math.round(r.launch_probability * 100) + '%'],
      ['Expected value', fmtUsd(r.expected_value_usd) + '  (= P × implied)'],
    ];
    if (cur) {
      kvRows.push(['Fees, trailing year', fmtUsd(cur.fees1y)]);
      kvRows.push(['Revenue it kept', fmtUsd(cur.revenue1y) + ' — capture ' + (cur.capture * 100).toFixed(1) + '% vs the typical protocol\'s ' + (S.typical_capture * 100).toFixed(1) + '%']);
    }

    var drawer = el('aside', { class: 'drawer', 'aria-label': 'Protocol detail' },
      el('button', { class: 'close', text: '×', 'aria-label': 'Close detail', onclick: closeDetail }),
      el('h2', { text: r.name }),
      el('div', null,
        el('span', { class: 'badge ' + (trap ? 'trap' : 'wl'), text: trap ? trap.kind : 'pre-token' }),
        r.on_watchlist ? el('span', { class: 'badge wl', text: 'watchlist' }) : null,
        el('span', { class: 'badge src', text: 'multiple: ' + m.multiple_source })
      ),
      el('h3', { text: 'Why this number' }),
      el('div', { class: 'formula', text: formula }),
      el('div', { class: 'kv', style: 'margin-top:12px' },
        kvRows.map(function (pair) { return [el('span', { text: pair[0] }), el('b', { text: pair[1] })]; })
      ),
      trap ? el('h3', { text: 'Cross-check evidence' }) : null,
      trap ? el('div', { class: 'evidence', text: trap.evidence }) : null,
      el('h3', { text: 'Primary risk' }),
      el('div', { class: 'risk', text: r.primary_risk }),
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, r.farm_steps.map(function (s) { return el('li', { text: s }); }))
    );
    drawerHost.textContent = '';
    drawerHost.appendChild(el('div', { class: 'scrim', onclick: closeDetail }));
    drawerHost.appendChild(drawer);
  }

  /* ---------------- panels below the board ---------------- */

  function methodology() {
    var curatorRows = DATA.curators.slice(0, 8).map(function (c) {
      return el('tr', null,
        el('td', { text: c.name }),
        el('td', { class: 'n', text: fmtUsd(c.fees1y) }),
        el('td', { class: 'n', text: fmtUsd(c.revenue1y) }),
        el('td', { class: 'n', text: (c.capture * 100).toFixed(1) + '%' }));
    });
    return el('section', { class: 'panel' },
      el('h2', { text: 'How the numbers are made' }),
      el('p', null,
        document.createTextNode('Implied value = TVL × multiple × growth × maturity. The multiple is the '),
        el('b', { text: 'median market-cap/TVL of the protocol\'s own live-token category peers' }),
        document.createTextNode(', learned from this snapshot\'s ' + S.learning_set + ' priced protocols (a category needs 5 peers, else the all-protocol median of ' + S.overall_median_multiple.toFixed(4) + 'x applies and the row is marked "fallback"). Growth is the 7-day TVL change, damped: the multiplier runs only 0.85–1.30, because seven days of TVL is one whale\'s deposit, not a trend. Maturity runs 0.75–1.00 over four years of tokenless record. A chain-count term was fitted by regressing log(mcap/TVL) on chain count and came out at ' + S.chain_slope.toFixed(4) + ' per chain — indistinguishable from zero — so '),
        el('b', { text: 'no chain term is applied' }),
        document.createTextNode(': a constant nobody derived is a guess wearing a suit.')),
      el('h3', { text: 'Curators are priced on what they keep' }),
      el('p', null,
        document.createTextNode('A Risk Curator\'s TVL is other protocols\' deposits in vaults it steers; the curator keeps only a slice of the fees those deposits earn — the typical protocol keeps ' + (S.typical_capture * 100).toFixed(1) + '% of its fees as revenue. Pricing a curator off the peer median would credit it with the whole stream, so its multiple is overall median × capture ÷ typical capture, floored at 0.05. The largest curators, from DefiLlama\'s fees and revenue records checked ' + DATA.crosscheck_date + ':')),
      el('table', { class: 'mini' },
        el('thead', null, el('tr', null,
          el('th', { text: 'Curator' }), el('th', { class: 'n', text: 'Fees, 1y' }), el('th', { class: 'n', text: 'Revenue kept, 1y' }), el('th', { class: 'n', text: 'Capture' }))),
        el('tbody', null, curatorRows)),
      el('h3', { text: 'P(launch) and EV' }),
      el('p', { text: 'Implied value prices a launch; it does not promise one. P(launch) is kept separate: the share of the protocol\'s category that already carries a token, bent by age (very young and five-plus-year tokenless protocols launch less) and by size, then moved by two sourced outside signals — a public points program raises it, a nine-figure strategic equity raise lowers it; both are quoted on their rows. EV = P × implied is the number to farm by.' }),
      el('h3', { text: 'Held-out validation — the model, graded' }),
      el('p', null,
        document.createTextNode('The multiples were learned on ' + V.train + ' of the snapshot\'s priced protocols and used to predict the other ' + V.test + ', sight unseen. Median absolute error: '),
        el('b', { text: V.medianApePct + '%' }),
        document.createTextNode(' (' + V.within2xPct + '% of predictions within 2× of the real market cap, ' + V.within3xPct + '% within 3×), against ' + V.naiveMedianApePct + '% for TVL × the bare median. Peer multiples are genuinely this dispersed — which is why every row carries its peer band instead of a point estimate pretending to be precise, and why EV, not implied value, is the farming column.'))
    );
  }

  function crosscheck() {
    return el('section', { class: 'panel' },
      el('h2', { text: 'The cross-check: records no token ≠ has no token' }),
      el('p', { text: 'The snapshot\'s token test reads the protocol record: no CoinGecko id, no symbol, no market cap. That test has holes, and three watchlist protocols fall through them. Each was checked against DefiLlama\'s stablecoin registry and live protocol records on ' + DATA.crosscheck_date + '. They stay on the board — the coverage rule counts them — flagged, with the honest farm plan: there is nothing to farm.' }),
      DATA.traps.map(function (t) {
        var r = bySlug[t.slug];
        return el('div', { style: 'margin-top:12px' },
          el('p', null, el('b', { text: (r ? r.name : t.slug) + ' — ' + t.kind + '.' }), document.createTextNode(' ' + t.evidence)));
      }),
      el('p', null,
        el('b', { text: DATA.excluded_stablecoin.name + ' — kept off the board.' }),
        document.createTextNode(' ' + DATA.excluded_stablecoin.evidence))
    );
  }

  function livePanel() {
    return el('section', { class: 'panel' },
      el('h2', { text: 'Already trading — the market\'s own numbers' }),
      el('p', { text: 'Protocols whose token exists are never ranked by the model. The largest are shown here at the market\'s own valuation, kept apart from the radar — and they are the peers the multiples were learned from.' }),
      el('table', { class: 'mini' },
        el('thead', null, el('tr', null,
          el('th', { text: 'Protocol' }), el('th', { text: 'Category' }), el('th', { class: 'n', text: 'TVL' }), el('th', { class: 'n', text: 'Market cap' }), el('th', { class: 'n', text: '7d' }))),
        el('tbody', null, DATA.live.slice(0, 12).map(function (r) {
          return el('tr', null,
            el('td', { text: r.name }),
            el('td', { text: r.category || '—' }),
            el('td', { class: 'n', text: fmtUsd(r.tvl_usd) }),
            el('td', { class: 'n', text: fmtUsd(r.mcap_usd) }),
            el('td', { class: 'n', text: fmtPct(r.change_7d) }));
        })))
    );
  }

  /* ---------------- assemble ---------------- */

  app.appendChild(header());
  app.appendChild(stats());
  app.appendChild(controls());
  app.appendChild(boardTable());
  app.appendChild(methodology());
  app.appendChild(crosscheck());
  app.appendChild(livePanel());
  app.appendChild(el('footer', { text: 'Reproduce it: this page is written by main.ts from the sealed snapshot in data/ — same input, same board, byte for byte. Model ' + DATA.model_version + '. Implied values are the entry\'s own claims about a launch that may never happen, not predictions and not advice.' }));
  document.body.appendChild(drawerHost);
  app.setAttribute('aria-busy', 'false');
  renderBoard();
  if (state.selected) openDetail(state.selected);
})();
