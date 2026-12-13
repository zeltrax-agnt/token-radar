// Token Launch Radar dashboard. Data arrives in data.js (window.RADAR),
// written by main.ts from the sealed snapshot — no network, ever.
// Row columns: [rank, slug, name, categoryIndex, chains, tvl/1e5, change7d,
// ageDays, peerMultiple, peerCount, implied/1e4, watchlist, farmDeposit,
// farmFees, farmMinutes, confidenceInitial, scale, momentum, ageFactor,
// ageKnown, listedYear]. Bands are implied divided/multiplied by the
// calibration median error, computed here so page and board.json agree.
'use strict';
const D = window.RADAR, M = D.meta, C = M.calibration;
const rows = D.rows.map((a) => ({
  rank: a[0], slug: a[1], name: a[2], cat: D.cats[a[3]], chains: a[4],
  tvl: a[5] * 1e5, chg: a[6], ageDays: a[7], peer: a[8], peerN: a[9],
  implied: a[10] * 1e4, watch: !!a[11], dep: a[12], fees: a[13], mins: a[14],
  conf: { H: 'High', M: 'Medium', L: 'Low' }[a[15]], scale: a[16], mom: a[17],
  ageF: a[18], ageKnown: !!a[19], listed: a[20],
  bandLo: a[10] * 1e4 / C.medianErrorX, bandHi: a[10] * 1e4 * C.medianErrorX,
}));
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const usd = (n) => n >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B'
  : n >= 1e6 ? '$' + (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M'
  : n >= 1e3 ? '$' + Math.round(n / 1e3) + 'k' : '$' + Math.round(n);
const money = (n) => '$' + n.toLocaleString('en-US');
const pct = (v) => v === null ? '<span class="mut">n/r</span>'
  : `<span class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : ''}${v.toFixed(1)}%</span>`;
const ageTxt = (r) => !r.ageKnown ? 'unknown'
  : r.ageDays >= 730 ? (r.ageDays / 365).toFixed(1) + ' yrs'
  : r.ageDays >= 60 ? Math.round(r.ageDays / 30.4) + ' mo' : r.ageDays + ' days';

// Farm steps are generated from the same archetype templates as
// lib/model.ts farmPlan(), so the page and board.json always agree.
function farmSteps(r) {
  const chain = r.chains.split(', ')[0] || 'its main chain';
  const gas = chain === 'Ethereum' ? 6 : chain === 'Bitcoin' ? 3
    : chain === 'Solana' ? 0.05 : chain === 'Tron' ? 1 : 0.8;
  const kind = ['Risk Curators', 'Onchain Capital Allocator', 'Yield Aggregator', 'Liquidity Manager'].includes(r.cat) ? 'curator'
    : ['Dexs', 'Derivatives', 'Prediction Market', 'Options'].includes(r.cat) ? 'dex'
    : ['Lending', 'CDP', 'CDP Manager', 'Uncollateralized Lending', 'Collateral Markets', 'Interest Rate Derivatives'].includes(r.cat) ? 'lending'
    : ['RWA', 'Insurance', 'Crypto Card Issuer', 'CeDeFi'].includes(r.cat) ? 'rwa'
    : r.cat === 'Basis Trading' ? 'basis'
    : ['Chain', 'Payments', 'Cross Chain Bridge'].includes(r.cat) ? 'chain' : 'yield';
  const mid = {
    curator: [`Deposit ${money(r.dep)} into a ${r.name} vault on ${chain} that you understand; pick the vault by its stated strategy and withdrawal delay, not the headline APY.`,
      `After 7 days, move 20% to a second ${r.name} vault or strategy so the account shows breadth, and note the share price you entered at.`],
    dex: [`Swap ${money(Math.round(r.dep * 0.4))} through ${r.name} on ${chain} in 3 trades on different days, then provide ${money(Math.round(r.dep * 0.6))} as liquidity in its deepest pool.`,
      'Claim or compound fees weekly and leave the LP position untouched between claims; volume plus duration beats one large wash trade.'],
    lending: [`Supply ${money(r.dep)} of a stablecoin or blue-chip asset to ${r.name} on ${chain}, then borrow about 25% against it and repay half after a week.`,
      'Keep health factor above 2.0 at all times; set a price alert 30% above liquidation and never let a farm position become a liquidation.'],
    rwa: [`Check eligibility first: RWA products often need KYC and exclude some countries — confirm you qualify before depositing ${money(r.dep)} into ${r.name} on ${chain}.`,
      'Hold through at least one full yield/distribution cycle and download every statement; for RWA the paper trail is the farming record.'],
    basis: [`Deposit ${money(r.dep)} into ${r.name} on ${chain} only after reading how its basis/hedge leg works; size so a funding-rate flip costs you yield, not principal.`,
      'Check the position twice a week (10 minutes): if the hedge leg depegs or funding stays negative 7 days, cut half and reassess.'],
    chain: [`Bridge ${money(r.dep)} to ${chain} via the canonical route, then use ${r.name} weekly: one transfer, one app interaction, one small swap or payment.`,
      'Keep a small native-gas balance at all times and spread activity across at least 4 different weeks; chains reward sustained, varied use.'],
    yield: [`Deposit ${money(r.dep)} into ${r.name}'s main ${chain} pool/vault; read where the yield comes from first — if you cannot name the payer, halve the size.`,
      'Compound rewards weekly instead of claiming to a fresh wallet, and add one smaller second position so activity is not a single deposit.'],
  }[kind];
  const risk = {
    curator: 'Risk: curator/vault strategy risk and withdrawal queues; a vault can lose money even when the curator is honest.',
    dex: 'Risk: impermanent loss on the LP leg and thin-pool slippage; keep pairs to assets you would hold anyway.',
    lending: 'Risk: liquidation and oracle failure; the borrow leg is for account history, never for leverage.',
    rwa: 'Risk: issuer/custodian and redemption risk, plus possible KYC lock-in; verify redemption terms before sizing up.',
    basis: 'Risk: funding flips, hedge counterparty and depeg risk; this is the archetype most likely to lose principal quietly.',
    chain: 'Risk: bridge risk on the way in and out; use the canonical bridge for size and keep bridge exposure brief.',
    yield: 'Risk: unsustainable emissions and smart-contract risk; if APY halves, the farm thesis should be re-underwritten, not topped up.',
  }[kind];
  return [
    `Use one clean wallet on ${chain}; bridge or buy ${money(r.dep)} of the deposit asset first (about ${money(Math.round(gas))} in gas/fees) and keep the tx hashes in a note.`,
    mid[0], mid[1],
    `Weekly, about 15 minutes: top up or rebalance back toward ${money(r.dep)}, do one genuine action (not a loop), and screenshot balances so a future claim can prove duration.`,
    `Monthly exit test: withdraw 5% (${money(Math.round(r.dep * 0.05))}), confirm it lands, then re-deposit; cap total exposure at money you can leave locked for 6 months.`,
    `${risk} Fees est. ${money(r.fees)} total, deposit separate.`,
  ];
}

// ---- cover -------------------------------------------------------------
$('snapshot').innerHTML = `snapshot <b>${esc(M.as_of)}</b><br>DefiLlama, sealed<br>${M.protocols_total} protocols scanned`;
$('stats').innerHTML = [
  ['Watchlist covered', `${M.watchlist_covered}<em>/${M.watchlist_total}</em>`, 'every ≥$50M pre-token protocol, ranked'],
  ['Board', `${M.board_rows}`, `pre-token rows · ${M.below_floor_rows} below the $50M floor`],
  ['Median peer multiple', `×${C.medianMultiple}`, `mcap/TVL across ${C.peers} trading peers`],
  ['Calibration', `×${C.medianErrorX}`, `median leave-one-out error pricing real tokens`],
  ['Within 2×', `${C.within2xPct}%`, `of trading peers priced within 2× (${C.within3xPct}% within 3×)`],
].map(([k, v, d]) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div><div class="d">${d}</div></div>`).join('');
$('formula').innerHTML = `${esc(M.model)} &nbsp;·&nbsp; ${esc(M.formula)} ` +
  '<span>— peer = same-category median mcap/TVL shrunk to global · scale discounts giant TVL · ' +
  'momentum = 7-day growth · age = years running with no token recorded</span>';

// ---- state -------------------------------------------------------------
const hash = new URLSearchParams(location.hash.slice(1));
const state = {
  view: hash.get('view') || 'all', cat: hash.get('cat') || 'All',
  sort: hash.get('sort') || 'rank', q: hash.get('q') || '',
  detail: hash.get('detail') || '',
};
const VIEWS = [
  ['all', `All pre-token · ${rows.length}`],
  ['watch', `Watchlist ≥$50M · ${M.watchlist_total}`],
  ['below', `Below floor · early · ${M.below_floor_rows}`],
  ['trading', 'Trading peers · not ranked'],
];
$('views').innerHTML = VIEWS.map(([v, label]) =>
  `<button class="chip" data-view="${v}">${label}</button>`).join('');
const cats = ['All', ...new Set(rows.map((r) => r.cat))].sort();
$('cat').innerHTML = cats.map((c) => `<option>${esc(c)}</option>`).join('');
$('cat').value = state.cat; $('sort').value = state.sort; $('q').value = state.q;

function filtered() {
  let out = rows.filter((r) =>
    (state.view === 'all' || (state.view === 'watch' && r.watch) ||
     (state.view === 'below' && !r.watch && r.tvl < M.floor_usd)) &&
    (state.cat === 'All' || r.cat === state.cat) &&
    (!state.q || (r.name + ' ' + r.cat + ' ' + r.chains).toLowerCase().includes(state.q.toLowerCase())));
  const key = { rank: (r) => r.rank, tvl: (r) => -r.tvl, mom: (r) => -(r.chg ?? -999),
    age: (r) => -r.ageDays, cheap: (r) => r.dep + r.fees }[state.sort];
  return out.sort((a, b) => key(a) - key(b) || a.rank - b.rank);
}

function board() {
  const list = filtered();
  const label = VIEWS.find(([v]) => v === state.view)[1];
  return `<p class="count">Showing <b>${list.length}</b> protocols — ${esc(label)}` +
    (state.cat !== 'All' ? ` · category <b>${esc(state.cat)}</b>` : '') +
    (state.q ? ` · matching “<b>${esc(state.q)}</b>”` : '') +
    ' · click a row for its model breakdown and farm plan</p>' +
    `<table><thead><tr>
      <th data-sort="rank">#</th><th>Protocol</th><th data-sort="rank">Implied value ↓</th>
      <th data-sort="tvl">TVL</th><th data-sort="mom">7-day</th><th data-sort="age">No token for</th>
      <th>Peer ×</th><th data-sort="cheap">Farm plan</th><th>Conf.</th></tr></thead><tbody>` +
    list.slice(0, 60).map((r) => `<tr data-slug="${esc(r.slug)}" class="${r.rank <= 3 ? 'top3' : ''}">
      <td class="rank">${r.rank}</td>
      <td><span class="name">${esc(r.name)}</span>${r.watch ? '<span class="tag watch">WATCHLIST</span>'
        : r.tvl < M.floor_usd ? '<span class="tag early">EARLY</span>' : ''}
        <div class="meta">${esc(r.cat)} · ${esc(r.chains)}</div></td>
      <td><div class="value">${usd(r.implied)}</div><div class="band">${usd(r.bandLo)} – ${usd(r.bandHi)}</div></td>
      <td class="num">${usd(r.tvl)}</td><td class="num">${pct(r.chg)}</td>
      <td class="num">${ageTxt(r)}</td>
      <td class="num">×${r.peer.toFixed(2)}<div class="band">${r.peerN ? r.peerN + ' peers' : 'global median'}</div></td>
      <td><span class="farm">${money(r.dep)} in · ~${money(r.fees)} fees · ${r.mins} min/wk</span></td>
      <td><span class="conf ${r.conf}">${r.conf}</span></td></tr>`).join('') +
    '</tbody></table>' +
    (list.length > 60 ? `<p class="count">First 60 shown — filter or search to narrow the ${list.length}.</p>` : '');
}

function trading() {
  return `<p class="banner"><strong>Already trading — calibration only.</strong> These ${D.trading.length} largest ` +
    `token-bearing protocols are <strong>excluded from the ranking</strong>; their real mcap/TVL multiples are what ` +
    `price the pre-token board above (median ×${C.medianMultiple} over ${C.peers} peers).</p>` +
    `<table><thead><tr><th>Protocol</th><th>Token</th><th>Market cap</th><th>TVL</th><th>mcap / TVL</th></tr></thead><tbody>` +
    D.trading.map((t) => `<tr><td><span class="name">${esc(t.name)}</span><div class="meta">${esc(t.category)} · ${esc(t.chains.join(', '))}</div></td>
      <td class="num">${esc(t.symbol || '—')}</td><td class="value">${usd(t.mcap_usd)}</td>
      <td class="num">${usd(t.tvl_usd)}</td><td class="num">×${t.multiple.toFixed(2)}</td></tr>`).join('') +
    '</tbody></table>';
}

function detail(r) {
  const bar = (label, val, frac, note) =>
    `<div>${label} <b>${val}</b> <span class="mut">${note}</span></div><div class="bar"><i style="width:${Math.round(frac * 100)}%"></i></div>`;
  return `<button class="back" id="back">← Back to board</button>
  <div class="detail">
    <section class="card">
      <h3>Rank #${r.rank} · ${esc(r.cat)}${r.watch ? ' · watchlist' : r.tvl < M.floor_usd ? ' · early, below floor' : ''}</h3>
      <h2>${esc(r.name)}</h2>
      <div class="meta">${esc(r.chains)} · records no token${r.listed ? ' · tracked since ' + esc(r.listed) : ' · listing date unreported'}</div>
      <div class="big">${usd(r.implied)}</div>
      <div class="meta">implied token value · calibration band ${usd(r.bandLo)} – ${usd(r.bandHi)} (÷/× median error ${C.medianErrorX}) · confidence ${r.conf}</div>
      <h3 style="margin-top:22px">How the model gets there</h3>
      <div class="eq">
        ${bar('TVL', usd(r.tvl), Math.min(1, Math.log10(r.tvl) / 10), 'snapshot figure, ' + M.as_of)}
        ${bar('× peer multiple', '×' + r.peer.toFixed(3), Math.min(1, r.peer / 0.6), r.peerN ? `same-category trading peers, n=${r.peerN}, shrunk to global ×${C.medianMultiple}` : 'no large same-category peer — global median used')}
        ${bar('× scale', '×' + r.scale.toFixed(2), r.scale / 1.35, 'giant TVL is discounted — vault assets are not equity')}
        ${bar('× momentum', '×' + r.mom.toFixed(2), (r.mom - 0.7) / 0.6, '7-day TVL change ' + (r.chg === null ? 'unreported' : (r.chg >= 0 ? '+' : '') + r.chg.toFixed(1) + '%') + ', clamped ±25%')}
        ${bar('× age', '×' + r.ageF.toFixed(2), (r.ageF - 0.8) / 0.4, ageTxt(r) + ' running with no token recorded')}
        <div>= <b>${usd(r.implied)}</b> <span class="mut">no name-based adjustments anywhere in the model</span></div>
      </div>
    </section>
    <section class="card">
      <h3>Farm plan · ${money(r.dep)} in · ~${money(r.fees)} fees · ${r.mins} min/week</h3>
      <ol class="steps">${farmSteps(r).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
      <p class="meta">Sized example for one wallet. If ${money(r.dep)} is more than you can leave locked for
      six months, scale every step down proportionally — duration and breadth matter more than size.</p>
    </section>
  </div>`;
}

function render() {
  document.body.classList.toggle('detail-open', !!state.detail);
  document.querySelectorAll('.chip').forEach((b) =>
    b.classList.toggle('on', b.dataset.view === state.view && !state.detail));
  const r = rows.find((x) => x.slug === state.detail);
  $('main').innerHTML = r ? detail(r) : state.view === 'trading' ? trading() : board();
  document.querySelectorAll('tbody tr[data-slug]').forEach((tr) =>
    tr.onclick = () => { state.detail = tr.dataset.slug; render(); scrollTo(0, 0); });
  document.querySelectorAll('th[data-sort]').forEach((th) =>
    th.onclick = () => { state.sort = th.dataset.sort; $('sort').value = state.sort; render(); });
  const back = $('back');
  if (back) back.onclick = () => { state.detail = ''; render(); };
}
$('views').onclick = (e) => {
  if (!e.target.dataset.view) return;
  state.view = e.target.dataset.view; state.detail = ''; render();
};
$('cat').onchange = (e) => { state.cat = e.target.value; state.detail = ''; render(); };
$('sort').onchange = (e) => { state.sort = e.target.value; render(); };
$('q').oninput = (e) => { state.q = e.target.value; state.detail = ''; render(); };
render();
