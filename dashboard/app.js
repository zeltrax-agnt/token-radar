// Token Radar dashboard: renders window.RADAR (written by main.ts from the
// same board.json). No network, no framework. Sort by clicking a header,
// filter by category / verdict / search, click a row for its detail view.
// Deep links: ?verdict=FARM&cat=Dexs  and  ?detail=<slug>
(function () {
  var D = window.RADAR, M = D.meta, rows = D.rows.slice();
  var app = document.getElementById('app');
  var q = new URLSearchParams(location.search);
  var state = {
    cat: q.get('cat') || 'all', verdict: q.get('verdict') || 'all',
    search: q.get('q') || '', sort: 'rank', dir: 1, detail: q.get('detail') || null,
  };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var money = function (v) {
    if (Math.abs(v) >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (Math.abs(v) >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (Math.abs(v) >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'k';
    return '$' + Math.round(v);
  };
  var cats = Array.from(new Set(rows.map(function (r) { return r.category; }))).sort();

  function header() {
    return '<header><div><h1>Token <span class="accent">Radar</span></h1>'
      + '<p class="sub">Pre-token protocols ranked by implied value = peer-calibrated launch value &times; token odds. '
      + 'Every number below is computed from the sealed snapshot at run time — validation first, claims second.</p></div>'
      + '<div class="asof">snapshot as of<br><b>' + M.as_of + '</b><br>' + M.total + ' protocols accounted</div></header>'
      + '<section class="tiles">'
      + tile('×' + M.median_x.toFixed(2), 'held-out median error',
          '5-fold CV on ' + M.peers + ' trading peers (' + M.peer_band + '); ' + Math.round(M.within_2x * 100) + '% within ×2')
      + tile(M.brier.toFixed(3) + ' / ' + M.auc.toFixed(2), 'token-odds Brier / AUC',
          'held-out on ' + M.odds_pool + ' protocols; base-rate Brier ' + M.base_brier.toFixed(3))
      + tile(M.total + ' accounted', 'coverage, nothing dropped',
          M.trading + ' trading + ' + M.wrapped + ' wrapped/staked excluded + ' + M.board_rows + ' board rows')
      + tile(M.board_rows + ' rows', 'pre-token board',
          'all ' + M.watchlist + ' watchlist protocols included · ' + M.farm_count + ' FARM / ' + M.watch_count + ' WATCH / ' + M.skip_count + ' SKIP')
      + '</section>'
      + '<div class="integrity"><b>Integrity strip.</b> Value model: Huber log-log, log10(mcap) = '
      + M.value_beta[0].toFixed(2) + ' + ' + M.value_beta[1].toFixed(2) + '·log10(TVL) + ' + M.value_beta[2].toFixed(2)
      + '·log1p(chains), fit on ' + M.peers + ' peers. Growth + age were <b>dropped from value</b> — held-out median ×'
      + M.dropped_median_x.toFixed(2) + ' vs ×' + M.median_x.toFixed(2) + ' kept — but <b>kept in token odds</b>, where they earn it. '
      + 'Rank bands are 10–90th percentile over 200 bootstrap peer refits. “Records no token” is DefiLlama’s record, not proof none exists.</div>';
  }
  function tile(big, lab, note) {
    return '<div class="tile"><div class="big">' + big + '</div><div class="lab">' + lab
      + '</div><div class="note">' + note + '</div></div>';
  }
  function controls(shown) {
    var opts = function (vals, cur) { return vals.map(function (v) {
      return '<option' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join(''); };
    return '<div class="controls"><label>Category <select id="f-cat"><option value="all">all</option>'
      + opts(cats, state.cat) + '</select></label>'
      + '<label>Verdict <select id="f-verdict"><option value="all">all</option>'
      + opts(['FARM', 'WATCH', 'SKIP'], state.verdict) + '</select></label>'
      + '<label>Search <input type="search" id="f-q" value="' + esc(state.search) + '" placeholder="name or slug"></label>'
      + '<span class="count">showing ' + shown + ' of ' + rows.length + ' rows</span></div>';
  }
  function filtered() {
    var out = rows.filter(function (r) {
      return (state.cat === 'all' || r.category === state.cat)
        && (state.verdict === 'all' || r.verdict === state.verdict)
        && (!state.search || (r.name + ' ' + r.slug).toLowerCase().includes(state.search.toLowerCase()));
    });
    var k = state.sort;
    out.sort(function (a, b) {
      var va = a[k], vb = b[k];
      return (typeof va === 'string' ? va.localeCompare(vb) : va - vb) * state.dir;
    });
    return out;
  }
  function board() {
    var list = filtered();
    var cols = [['rank', '#'], ['name', 'Protocol'], ['implied_value_usd', 'Implied value'],
      ['launch_value_usd', 'Launch value'], ['token_odds', 'Token odds'], ['tvl_usd', 'TVL'],
      ['change_7d', '7d'], ['age_years', 'Age'], ['net_per_hour', 'Net $/hr'], ['verdict', 'Verdict']];
    var head = cols.map(function (c) {
      return '<th data-sort="' + c[0] + '">' + c[1] + (state.sort === c[0] ? (state.dir > 0 ? ' ↑' : ' ↓') : '') + '</th>';
    }).join('');
    var body = list.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"' + (r.rank <= 3 ? ' class="top3"' : '') + '>'
        + '<td class="rank">' + r.rank + ' <span class="band">[' + r.rank_lo + '–' + r.rank_hi + ']</span></td>'
        + '<td><span class="name">' + esc(r.name) + '</span>' + (r.watchlist ? '<span class="watch">watchlist</span>' : '')
        + '<br><span class="cat">' + esc(r.category) + ' · ' + esc(r.chains.slice(0, 3).join(', ')) + '</span></td>'
        + '<td><b>' + money(r.implied_value_usd) + '</b></td><td>' + money(r.launch_value_usd) + '</td>'
        + '<td><span class="oddsbar"><i style="width:' + Math.round(r.token_odds * 100) + '%"></i></span>'
        + Math.round(r.token_odds * 100) + '%</td>'
        + '<td>' + money(r.tvl_usd) + '</td>'
        + '<td>' + (r.change_7d === null ? '—' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') + '</td>'
        + '<td>' + r.age_years.toFixed(1) + 'y</td>'
        + '<td>' + (r.net_per_hour < 0 ? '−$' + Math.abs(r.net_per_hour).toFixed(0) : '$' + r.net_per_hour.toFixed(0)) + '</td>'
        + '<td><span class="chip ' + r.verdict + '">' + r.verdict + '</span></td></tr>';
    }).join('');
    return controls(list.length) + '<table><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>'
      + '<footer>Farm economics, same assumptions every row: six-month farm, airdrop pool = 5% of implied value split over '
      + 'an estimated active-wallet count (TVL / $25k, capped 2,000–50,000), gas by chain count, 4.3% T-bill hurdle on the deposit. '
      + 'FARM needs net ≥ $25/hr and odds ≥ 30%; WATCH ≥ $5/hr. Token odds is a peer propensity index — it does not promise a launch. '
      + 'Click any row for its formula inputs and farm plan.</footer>';
  }
  function detail(r) {
    var kv = function (k, v) { return '<div class="kv"><span>' + k + '</span><b>' + v + '</b></div>'; };
    return '<button class="back" id="back">← back to board</button>'
      + '<section class="detail" style="margin-top:12px"><h2>#' + r.rank + ' ' + esc(r.name)
      + ' <span class="chip ' + r.verdict + '">' + r.verdict + '</span></h2>'
      + '<div class="cat">' + esc(r.category) + ' · ' + esc(r.chains.join(', ')) + (r.watchlist ? ' · watchlist' : '')
      + ' · records no token in the snapshot</div><div class="grid"><div><h3>Formula inputs</h3>'
      + kv('TVL', money(r.tvl_usd)) + kv('7-day TVL change', r.change_7d === null ? 'unreported' : r.change_7d.toFixed(2) + '%')
      + kv('Tracked age', r.age_years.toFixed(1) + ' years')
      + kv('Launch value (peer curve)', money(r.launch_value_usd))
      + kv('Token odds (peer propensity)', Math.round(r.token_odds * 100) + '%')
      + kv('Implied value', money(r.implied_value_usd))
      + kv('Bootstrap rank band', r.rank_lo + '–' + r.rank_hi + ' of ' + rows.length)
      + '<div class="formula" style="margin-top:10px">log10(launch) = ' + M.value_beta[0].toFixed(3) + ' + '
      + M.value_beta[1].toFixed(3) + '·log10(TVL) + ' + M.value_beta[2].toFixed(3) + '·log1p(chains)\n'
      + 'implied = launch × odds · held-out median ×' + M.median_x.toFixed(2) + ', odds Brier ' + M.brier.toFixed(3) + '</div></div>'
      + '<div><h3>Farm plan — costed</h3>'
      + kv('Deposit tier', money(r.deposit_usd)) + kv('Gas + hurdle cost', money(r.farm_cost_usd))
      + kv('Upkeep', r.minutes_week + ' min/week × 26 weeks')
      + kv('Expected value if token lands', money(r.ev_usd))
      + kv('Net per hour vs 4.3% hurdle', '$' + r.net_per_hour.toFixed(2) + '/hr')
      + '<ol class="steps" style="margin-top:10px">' + r.farm_steps.map(function (s) {
          return '<li>' + esc(s) + '</li>'; }).join('') + '</ol></div></div></section>';
  }
  function render() {
    var r = state.detail && rows.find(function (x) { return x.slug === state.detail; });
    app.innerHTML = header() + (r ? detail(r) : board());
    app.setAttribute('aria-busy', 'false');
    var on = function (id, ev, fn) { var el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
    on('f-cat', 'change', function (e) { state.cat = e.target.value; render(); });
    on('f-verdict', 'change', function (e) { state.verdict = e.target.value; render(); });
    on('f-q', 'input', function (e) { state.search = e.target.value; render();
      var el = document.getElementById('f-q'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
    on('back', 'click', function () { state.detail = null; render(); });
    app.querySelectorAll('th[data-sort]').forEach(function (th) {
      th.addEventListener('click', function () {
        var k = th.getAttribute('data-sort');
        if (state.sort === k) state.dir *= -1; else { state.sort = k; state.dir = k === 'rank' || k === 'name' ? 1 : -1; }
        render();
      });
    });
    app.querySelectorAll('tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { state.detail = tr.getAttribute('data-slug'); render(); window.scrollTo(0, 0); });
    });
  }
  render();
})();
