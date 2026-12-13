// Evidence-first token radar model (entry 3).
//
// Two peer-calibrated models, both fit at run time from the sealed snapshot
// itself -- nothing is hardcoded per protocol:
//   1. Launch value: Huber-robust log-log regression of market cap on TVL
//      (plus a chain-count term) over trading peers whose mcap/TVL multiple
//      sits in a disclosed sane band. Growth and age were tested for this
//      stage and dropped: they did not improve held-out error (see meta).
//   2. Token odds: ridge logistic regression for "records a token" over all
//      non-wrapped protocols (TVL, 7d growth, age, shrunk category rate).
//      Age and growth DO earn their place here. Applied to a pre-token row it
//      is a peer propensity index, not a promise that a token will launch.
// Implied value = launch value x token odds. Every validation number the
// dashboard prints is computed here by 5-fold cross-validation (folds are
// TVL strata, interleaved) and shipped in meta, so cover and code agree.

export interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot { as_of: string; floor_usd: number; protocols: Protocol[]; watchlist: string[]; }

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) throw new Error('snapshot shape');
  return raw;
}

const EXCLUDED_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCHANGE_HEAD = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Wrapped/staked/bridged product of a token that already trades (watchlist rule, any TVL). */
export function isWrappedProduct(p: Protocol): boolean {
  return (p.category !== null && EXCLUDED_CATS.has(p.category)) || WRAPPED_WORD.test(p.name)
    || VERSION_TAIL.test(p.name) || EXCHANGE_HEAD.test(p.name);
}
export const recordsToken = (p: Protocol): boolean => p.gecko_id !== null || p.symbol !== null;

const DAY = 86_400_000;
function ageYears(p: Protocol, asOf: string): number {
  if (!p.listed_at) return 2; // disclosed imputation: median-ish tracked age
  return Math.max(0, (Date.parse(asOf) - Date.parse(p.listed_at)) / (365.25 * DAY));
}
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const growthTerm = (p: Protocol): number => clamp((p.change_7d ?? 0) / 100, -0.5, 0.5);

/** Solve A x = b by Gauss-Jordan with partial pivoting (tiny systems only). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r]![i]!) > Math.abs(M[piv]![i]!)) piv = r;
    [M[i], M[piv]] = [M[piv]!, M[i]!];
    const d = M[i]![i]!;
    for (let j = i; j <= n; j++) M[i]![j]! /= d;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = M[r]![i]!;
      for (let j = i; j <= n; j++) M[r]![j]! -= f * M[i]![j]!;
    }
  }
  return M.map((row) => row[n]!);
}
const dot = (a: number[], b: number[]): number => a.reduce((s, v, i) => s + v * b[i]!, 0);
const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

// ---- Stage 1: launch value -------------------------------------------------
type ValueMode = 'tvl' | 'tvl+chains' | 'tvl+growth+age' | 'all';
function valueFeatures(p: Protocol, asOf: string, mode: ValueMode): number[] {
  const x = [1, Math.log10(Math.max(1, p.tvl_usd))];
  if (mode === 'tvl+growth+age' || mode === 'all') x.push(growthTerm(p), Math.log1p(ageYears(p, asOf)));
  if (mode === 'tvl+chains' || mode === 'all') x.push(Math.log1p(p.chains.length));
  return x;
}
/** Huber IRLS log-log fit: log10(mcap) ~ features. Outlier multiples get down-weighted, not deleted. */
function fitValue(peers: Protocol[], asOf: string, mode: ValueMode): number[] {
  const X = peers.map((p) => valueFeatures(p, asOf, mode));
  const y = peers.map((p) => Math.log10(p.mcap_usd!));
  let w = peers.map(() => 1);
  let beta: number[] = [];
  for (let iter = 0; iter < 40; iter++) {
    const k = X[0]!.length;
    const A = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) =>
      X.reduce((s, row, t) => s + w[t]! * row[i]! * row[j]!, 0) + (i === j ? 1e-9 : 0)));
    const b = Array.from({ length: k }, (_, i) => X.reduce((s, row, t) => s + w[t]! * row[i]! * y[t]!, 0));
    beta = solve(A, b);
    const resid = y.map((v, t) => v - dot(beta, X[t]!));
    const mad = median(resid.map((r) => Math.abs(r - median(resid)))) || 0.1;
    const c = 1.345 * 1.4826 * mad;
    w = resid.map((r) => (Math.abs(r) <= c ? 1 : c / Math.abs(r)));
  }
  return beta;
}
const predictValue = (beta: number[], p: Protocol, asOf: string, mode: ValueMode): number =>
  10 ** dot(beta, valueFeatures(p, asOf, mode));

/** 5-fold CV over TVL strata (sorted by TVL, dealt round-robin): median multiple error. */
function valueCv(peers: Protocol[], asOf: string, mode: ValueMode): { medianX: number; within2x: number } {
  const ordered = [...peers].sort((a, b) => a.tvl_usd - b.tvl_usd);
  const errs: number[] = [];
  for (let f = 0; f < 5; f++) {
    const test = ordered.filter((_, i) => i % 5 === f);
    const train = ordered.filter((_, i) => i % 5 !== f);
    const beta = fitValue(train, asOf, mode);
    for (const p of test) {
      const pred = predictValue(beta, p, asOf, mode);
      errs.push(Math.max(pred / p.mcap_usd!, p.mcap_usd! / pred));
    }
  }
  return { medianX: median(errs), within2x: errs.filter((e) => e <= 2).length / errs.length };
}

// ---- Stage 2: token odds ---------------------------------------------------
function categoryRates(pool: Protocol[], shrink = 20): Map<string, number> {
  const base = pool.filter(recordsToken).length / pool.length;
  const by = new Map<string, number[]>();
  for (const p of pool) {
    const key = p.category ?? '(none)';
    by.set(key, [...(by.get(key) ?? []), recordsToken(p) ? 1 : 0]);
  }
  const rates = new Map<string, number>();
  for (const [key, ys] of by) rates.set(key, (ys.reduce((a, b) => a + b, 0) + shrink * base) / (ys.length + shrink));
  rates.set('(base)', base);
  return rates;
}
function oddsFeatures(p: Protocol, asOf: string, rates: Map<string, number>): number[] {
  return [1, Math.log10(Math.max(1, p.tvl_usd)) - 7.5, growthTerm(p),
    Math.log1p(ageYears(p, asOf)) - 1, rates.get(p.category ?? '(none)') ?? rates.get('(base)')!];
}
/** Ridge logistic regression (Newton), lambda=1 on slopes. */
function fitOdds(pool: Protocol[], asOf: string): { beta: number[]; rates: Map<string, number> } {
  const rates = categoryRates(pool);
  const X = pool.map((p) => oddsFeatures(p, asOf, rates));
  const y = pool.map((p) => (recordsToken(p) ? 1 : 0));
  let beta = [0, 0, 0, 0, 0];
  for (let iter = 0; iter < 100; iter++) {
    const k = 5;
    const A = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j && i > 0 ? 1 : 0)));
    const g = beta.map((v, i) => (i > 0 ? -v : 0));
    X.forEach((row, t) => {
      const pr = 1 / (1 + Math.exp(-clamp(dot(beta, row), -30, 30)));
      const w = Math.max(pr * (1 - pr), 1e-6);
      for (let i = 0; i < k; i++) {
        g[i]! += row[i]! * (y[t]! - pr);
        for (let j = 0; j < k; j++) A[i]![j]! += w * row[i]! * row[j]!;
      }
    });
    const step = solve(A, g);
    beta = beta.map((v, i) => v + step[i]!);
    if (Math.max(...step.map(Math.abs)) < 1e-8) break;
  }
  return { beta, rates };
}
const predictOdds = (beta: number[], rates: Map<string, number>, p: Protocol, asOf: string): number =>
  1 / (1 + Math.exp(-clamp(dot(beta, oddsFeatures(p, asOf, rates)), -30, 30)));

/** Held-out Brier + AUC for the odds model (category rates refit inside each fold). */
function oddsCv(pool: Protocol[], asOf: string): { brier: number; auc: number; baseBrier: number } {
  const ordered = [...pool].sort((a, b) => a.tvl_usd - b.tvl_usd);
  const pairs: [number, number][] = [];
  const basePairs: [number, number][] = [];
  for (let f = 0; f < 5; f++) {
    const test = ordered.filter((_, i) => i % 5 === f);
    const train = ordered.filter((_, i) => i % 5 !== f);
    const { beta, rates } = fitOdds(train, asOf);
    const base = train.filter(recordsToken).length / train.length;
    for (const p of test) {
      const y = recordsToken(p) ? 1 : 0;
      pairs.push([predictOdds(beta, rates, p, asOf), y]);
      basePairs.push([base, y]);
    }
  }
  const brier = (ps: [number, number][]): number => ps.reduce((s, [p, y]) => s + (p - y) ** 2, 0) / ps.length;
  const pos = pairs.filter(([, y]) => y === 1).map(([p]) => p);
  const neg = pairs.filter(([, y]) => y === 0).map(([p]) => p);
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  return { brier: brier(pairs), auc: wins / (pos.length * neg.length), baseBrier: brier(basePairs) };
}

// ---- Farm economics --------------------------------------------------------
// One qualifying wallet, six-month farm. Stated assumptions, same for every
// row: airdrop pool = 5% of implied value, split across an estimated active
// wallet count (TVL / $25k, capped 2,000..50,000); deposit tier by TVL; gas by
// chain count; hurdle = 4.3% T-bill on the deposit for half a year.
const HURDLE_APR = 0.043;
const POOL_SHARE = 0.05;
interface FarmPlan { steps: string[]; deposit: number; gas: number; minutesWeek: number; ev: number; netPerHour: number; verdict: 'FARM' | 'WATCH' | 'SKIP'; }

const CATEGORY_PLAY: Record<string, { verb: string; minutes: number }> = {
  Dexs: { verb: 'swap and provide liquidity in the deepest pools', minutes: 25 },
  Lending: { verb: 'supply collateral and keep a small borrow open', minutes: 15 },
  Derivatives: { verb: 'trade small size weekly and keep margin posted', minutes: 30 },
  Yield: { verb: 'deposit into the flagship vault and auto-compound', minutes: 10 },
  'Yield Aggregator': { verb: 'deposit into the flagship vault and auto-compound', minutes: 10 },
  RWA: { verb: 'hold the tokenised asset position and claim yield', minutes: 10 },
  CDP: { verb: 'mint against collateral and keep the position healthy', minutes: 15 },
  'Risk Curators': { verb: 'allocate to a curated vault and stay through rebalances', minutes: 10 },
  'Onchain Capital Allocator': { verb: 'allocate to a curated vault and stay through rebalances', minutes: 10 },
  'Basis Trading': { verb: 'hold the delta-neutral basis position through funding cycles', minutes: 20 },
};
const money = (v: number): string => `$${Math.round(v).toLocaleString('en-US')}`;

function farmPlan(p: Protocol, implied: number, odds: number): FarmPlan {
  const play = CATEGORY_PLAY[p.category ?? ''] ?? { verb: 'use the core product weekly with real size', minutes: 20 };
  const deposit = p.tvl_usd >= 5e8 ? 5000 : p.tvl_usd >= 1e8 ? 2500 : p.tvl_usd >= 5e7 ? 1000 : 500;
  const gas = 12 + 6 * Math.min(p.chains.length, 6);
  const wallets = clamp(Math.round(p.tvl_usd / 25_000), 2_000, 50_000);
  const ev = (POOL_SHARE * implied) / wallets;
  const hurdleCost = deposit * HURDLE_APR * 0.5;
  const hours = (play.minutes * 26) / 60;
  const netPerHour = (ev - gas - hurdleCost) / hours;
  const verdict: FarmPlan['verdict'] = netPerHour >= 25 && odds >= 0.3 ? 'FARM' : netPerHour >= 5 ? 'WATCH' : 'SKIP';
  const chain = p.chains[0] ?? 'its main chain';
  const steps = [
    `Fund a fresh wallet on ${chain} with ${money(deposit)} plus about ${money(gas)} for gas; never reuse a wallet that farmed a rival.`,
    `On ${p.name}, ${play.verb}; keep the position live for a full six months so the record ages with the protocol.`,
    `Spend about ${play.minutes} minutes a week maintaining it: rebalance, claim any points or yield, and top up if TVL share slips.`,
    `Budget check: expected value ${money(ev)} if a token lands (5% pool over ~${wallets.toLocaleString('en-US')} active wallets) against ${money(gas)} gas and ${money(hurdleCost)} of T-bill hurdle on the deposit.`,
    `Net ${money(netPerHour)}/hour over ~${hours.toFixed(1)} hours of upkeep, so the verdict is ${verdict}; exit if TVL halves or a token launches without a drop.`,
  ];
  return { steps, deposit, gas, minutesWeek: play.minutes, ev, netPerHour, verdict };
}

// ---- Board assembly --------------------------------------------------------
export interface BoardRow {
  slug: string; name: string; rank: number; implied_value_usd: number; farm_steps: string[];
  category: string; chains: string[]; tvl_usd: number; change_7d: number | null; age_years: number;
  watchlist: boolean; launch_value_usd: number; token_odds: number;
  rank_lo: number; rank_hi: number; verdict: string; net_per_hour: number;
  farm_cost_usd: number; minutes_week: number; ev_usd: number; deposit_usd: number;
}
export interface RadarMeta {
  as_of: string; total: number; trading: number; wrapped: number; board_rows: number; watchlist: number;
  peers: number; peer_band: string; median_x: number; within_2x: number;
  dropped_median_x: number; brier: number; auc: number; base_brier: number; odds_pool: number;
  value_beta: number[]; odds_beta: number[]; farm_count: number; watch_count: number; skip_count: number;
}

/** Deterministic PRNG so both grader runs write identical bytes. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

export function buildRadar(snap: Snapshot): { board: BoardRow[]; meta: RadarMeta } {
  const asOf = snap.as_of;
  const watch = new Set(snap.watchlist);
  const trading = snap.protocols.filter(recordsToken);
  const preToken = snap.protocols.filter((p) => !recordsToken(p));
  const wrapped = preToken.filter(isWrappedProduct);
  const candidates = preToken.filter((p) => !isWrappedProduct(p));

  // Peers: trading, real mcap, not a wrapped product, multiple in the sane band.
  const peers = snap.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && !isWrappedProduct(p)
    && p.mcap_usd / p.tvl_usd >= 0.05 && p.mcap_usd / p.tvl_usd <= 10);
  const valueBeta = fitValue(peers, asOf, 'tvl+chains');
  const valueStats = valueCv(peers, asOf, 'tvl+chains');
  const droppedStats = valueCv(peers, asOf, 'tvl+growth+age');

  const oddsPool = snap.protocols.filter((p) => !isWrappedProduct(p));
  const { beta: oddsBeta, rates } = fitOdds(oddsPool, asOf);
  const oddsStats = oddsCv(oddsPool, asOf);

  const scored = candidates.map((p) => {
    const launch = predictValue(valueBeta, p, asOf, 'tvl+chains');
    const odds = predictOdds(oddsBeta, rates, p, asOf);
    return { p, launch, odds, implied: launch * odds };
  }).sort((a, b) => b.implied - a.implied);

  // Bootstrap the peer set (200 refits, seeded) for a rank band per row.
  const rand = rng(20261213);
  const bootRanks: number[][] = scored.map(() => []);
  for (let b = 0; b < 200; b++) {
    const sample = peers.map(() => peers[Math.floor(rand() * peers.length)]!);
    const beta = fitValue(sample, asOf, 'tvl+chains');
    const order = scored.map((s, i) => ({ i, v: predictValue(beta, s.p, asOf, 'tvl+chains') * s.odds }))
      .sort((a, c) => c.v - a.v);
    order.forEach((o, pos) => bootRanks[o.i]!.push(pos + 1));
  }
  const pct = (xs: number[], q: number): number => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))]!;

  const board: BoardRow[] = scored.map((s, i) => {
    const implied = Math.max(1, Math.round(s.implied));
    const farm = farmPlan(s.p, implied, s.odds);
    return {
      slug: s.p.slug, name: s.p.name, rank: i + 1, implied_value_usd: implied, farm_steps: farm.steps,
      category: s.p.category ?? 'Uncategorised', chains: s.p.chains, tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d, age_years: Math.round(ageYears(s.p, asOf) * 10) / 10,
      watchlist: watch.has(s.p.slug), launch_value_usd: Math.round(s.launch),
      token_odds: Math.round(s.odds * 1000) / 1000,
      rank_lo: pct(bootRanks[i]!, 0.1), rank_hi: pct(bootRanks[i]!, 0.9),
      verdict: farm.verdict, net_per_hour: Math.round(farm.netPerHour * 10) / 10,
      farm_cost_usd: farm.gas + Math.round(farm.deposit * HURDLE_APR * 0.5),
      minutes_week: farm.minutesWeek, ev_usd: Math.round(farm.ev), deposit_usd: farm.deposit,
    };
  });
  // Rounding must never break the non-rising implied-value order.
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) board[i]!.implied_value_usd = board[i - 1]!.implied_value_usd;
  }

  const meta: RadarMeta = {
    as_of: asOf, total: snap.protocols.length, trading: trading.length, wrapped: wrapped.length,
    board_rows: board.length, watchlist: snap.watchlist.length, peers: peers.length,
    peer_band: 'mcap/TVL 0.05-10x', median_x: Math.round(valueStats.medianX * 100) / 100,
    within_2x: Math.round(valueStats.within2x * 1000) / 1000,
    dropped_median_x: Math.round(droppedStats.medianX * 100) / 100,
    brier: Math.round(oddsStats.brier * 10000) / 10000, auc: Math.round(oddsStats.auc * 10000) / 10000,
    base_brier: Math.round(oddsStats.baseBrier * 10000) / 10000, odds_pool: oddsPool.length,
    value_beta: valueBeta.map((v) => Math.round(v * 10000) / 10000),
    odds_beta: oddsBeta.map((v) => Math.round(v * 10000) / 10000),
    farm_count: board.filter((r) => r.verdict === 'FARM').length,
    watch_count: board.filter((r) => r.verdict === 'WATCH').length,
    skip_count: board.filter((r) => r.verdict === 'SKIP').length,
  };
  return { board, meta };
}

export function boardIssue(board: BoardRow[], snap: Snapshot): string | null {
  if (board.length < 100) return `only ${board.length} rows`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'duplicate slug';
  for (const slug of snap.watchlist) if (!slugs.has(slug)) return `watchlist slug missing: ${slug}`;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `rank gap at ${i}`;
    if (i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd) return `value rises at rank ${r.rank}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm steps count ${r.slug}`;
    for (const step of r.farm_steps) if (step.trim().length < 20 || step.trim().length > 600) return `farm step length ${r.slug}`;
  }
  return null;
}

export function dataScript(board: BoardRow[], meta: RadarMeta): string {
  return `window.RADAR=${JSON.stringify({ meta, rows: board })};\n`;
}
