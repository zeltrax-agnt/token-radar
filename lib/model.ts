// Peer-Calibrated TVL Multiple (PCTM) v2 — the whole valuation model.
//
// Implied value = TVL x peerMultiple x scaleFactor x momentumFactor x ageFactor
//
// peerMultiple   median mcap/TVL of protocols whose token already trades,
//                in the same DefiLlama category, winsorised to [0.02, 2.0]
//                and shrunk toward the global median with weight n/(n+4),
//                so a category with one loud peer cannot set the price.
// scaleFactor    (50M / TVL)^0.20 clamped to [0.50, 1.35]: a curator's TVL
//                is other people's vault assets, so each extra dollar of
//                TVL is worth less token value than the first.
// momentumFactor 1 + 0.011 x clamp(change_7d, -25, +25); unreported = 1.
// ageFactor      0.84 + 0.34 x (1 - exp(-ageDays/650)): surviving years
//                with no token recorded is evidence the TVL is durable;
//                a protocol listed last month has not proved that yet.
//                Unknown listing date counts as 365 days and is flagged.
//
// Nothing is hardcoded by name. Every input is a snapshot field, and the
// model is calibrated leave-one-out on the trading peers themselves:
// each peer is priced by a multiple computed without it, then compared
// with its real market cap. Those error stats ship on the board cover.

export interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot {
  as_of: string; source: string; floor_usd: number;
  protocols: Protocol[]; watchlist: string[];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const ratio = (p: Protocol) => clamp((p.mcap_usd as number) / p.tvl_usd, 0.02, 2.0);
// Large trading peers only: a dust market cap does not price a launch.
const isTrading = (p: Protocol) => (p.mcap_usd ?? 0) >= 5_000_000 && p.tvl_usd >= 20_000_000;

const EXCLUDED_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

// A board row must record no token and not be a wrapped / staked / bridged
// product of one that trades — the watchlist rule, applied at every size so
// the radar also covers the early protocols below the $50M floor.
export function isPreToken(p: Protocol): boolean {
  if (p.gecko_id || p.symbol) return false;
  if (p.category && EXCLUDED_CATS.has(p.category)) return false;
  if (/\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(p.name)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  if (EXCHANGES.some((e) => p.name.startsWith(e))) return false;
  return p.tvl_usd > 0;
}

export interface Factors { peer: number; peerN: number; scale: number; momentum: number; age: number; ageDays: number; ageKnown: boolean }

export class PeerModel {
  globalMedian: number;
  private byCat = new Map<string, number[]>();
  peers: Protocol[];
  private snap: Snapshot;
  constructor(snap: Snapshot) {
    this.snap = snap;
    this.peers = snap.protocols.filter(isTrading);
    this.globalMedian = median(this.peers.map(ratio));
    for (const p of this.peers) {
      const k = p.category ?? 'Uncategorised';
      this.byCat.set(k, [...(this.byCat.get(k) ?? []), ratio(p)]);
    }
  }
  peerMultiple(category: string | null, exclude?: Protocol): { mult: number; n: number } {
    let pool = this.peers;
    if (exclude) pool = pool.filter((p) => p.slug !== exclude.slug);
    const global = median(pool.map(ratio));
    const cat = pool.filter((p) => (p.category ?? 'Uncategorised') === (category ?? 'Uncategorised'));
    if (!cat.length) return { mult: global, n: 0 };
    const med = median(cat.map(ratio));
    const n = cat.length;
    return { mult: Math.exp((n * Math.log(med) + 4 * Math.log(global)) / (n + 4)), n };
  }
  factors(p: Protocol, exclude?: Protocol): Factors {
    const { mult, n } = this.peerMultiple(p.category, exclude);
    const asOf = Date.parse(this.snap.as_of + 'T00:00:00Z');
    const ageKnown = !!p.listed_at;
    const ageDays = ageKnown
      ? Math.max(0, Math.round((asOf - Date.parse(p.listed_at + 'T00:00:00Z')) / 86_400_000))
      : 365;
    return {
      peer: mult, peerN: n,
      scale: clamp(Math.pow(50_000_000 / p.tvl_usd, 0.20), 0.50, 1.35),
      momentum: 1 + 0.011 * clamp(p.change_7d ?? 0, -25, 25),
      age: 0.84 + 0.34 * (1 - Math.exp(-ageDays / 650)),
      ageDays, ageKnown,
    };
  }
  value(p: Protocol, exclude?: Protocol): { usd: number; f: Factors } {
    const f = this.factors(p, exclude);
    return { usd: p.tvl_usd * f.peer * f.scale * f.momentum * f.age, f };
  }
  // Leave-one-out calibration on the trading peers: how wrong is PCTM when
  // it prices a token that already exists, without seeing that token?
  calibration() {
    const errs = this.peers.map((p) => Math.abs(Math.log(this.value(p, p).usd / (p.mcap_usd as number))));
    const share = (x: number) => Math.round(100 * errs.filter((e) => e < Math.log(x)).length / errs.length);
    return {
      peers: this.peers.length,
      medianMultiple: Math.round(this.globalMedian * 1000) / 1000,
      medianErrorX: Math.round(Math.exp(median(errs)) * 100) / 100,
      within2xPct: share(2), within3xPct: share(3),
    };
  }
}

// ---- farm plans -------------------------------------------------------
// Concrete by archetype: a sized deposit, the second action that makes an
// account look like a user rather than a sybil, a weekly cadence, an exit
// test, and the risk that actually bites. Cost = estimated fees; the
// deposit itself is stated separately and stays the reader's money.

type Archetype = 'curator' | 'dex' | 'lending' | 'rwa' | 'basis' | 'chain' | 'yield';
function archetype(cat: string | null): Archetype {
  if (['Risk Curators', 'Onchain Capital Allocator', 'Yield Aggregator', 'Liquidity Manager'].includes(cat ?? '')) return 'curator';
  if (['Dexs', 'Derivatives', 'Prediction Market', 'Options'].includes(cat ?? '')) return 'dex';
  if (['Lending', 'CDP', 'CDP Manager', 'Uncollateralized Lending', 'Collateral Markets', 'Interest Rate Derivatives'].includes(cat ?? '')) return 'lending';
  if (['RWA', 'Insurance', 'Crypto Card Issuer', 'CeDeFi'].includes(cat ?? '')) return 'rwa';
  if (cat === 'Basis Trading') return 'basis';
  if (['Chain', 'Payments', 'Cross Chain Bridge'].includes(cat ?? '')) return 'chain';
  return 'yield';
}
const gasUsd = (chain: string) =>
  chain === 'Ethereum' ? 6 : chain === 'Bitcoin' ? 3 : chain === 'Solana' ? 0.05
  : chain === 'Tron' ? 1 : 0.8;
export const depositFor = (tvl: number) => tvl >= 200e6 ? 2500 : tvl >= 50e6 ? 1000 : tvl >= 20e6 ? 500 : 250;

export function farmPlan(p: Protocol) {
  const chain = p.chains[0] ?? 'its main chain';
  const dep = depositFor(p.tvl_usd);
  const gas = gasUsd(chain);
  const fees = Math.round((gas * 6 + dep * 0.004) * 100) / 100;
  const money = (n: number) => '$' + n.toLocaleString('en-US');
  const kind = archetype(p.category);
  const open = `Use one clean wallet on ${chain}; bridge or buy ${money(dep)} of the deposit asset first (about ${money(Math.round(gas))} in gas/fees) and keep the tx hashes in a note.`;
  const keep = `Weekly, about 15 minutes: top up or rebalance back toward ${money(dep)}, do one genuine action (not a loop), and screenshot balances so a future claim can prove duration.`;
  const exit = `Monthly exit test: withdraw 5% (${money(Math.round(dep * 0.05))}), confirm it lands, then re-deposit; cap total exposure at money you can leave locked for 6 months.`;
  const mid: Record<Archetype, [string, string, number]> = {
    curator: [
      `Deposit ${money(dep)} into a ${p.name} vault on ${chain} that you understand; pick the vault by its stated strategy and withdrawal delay, not the headline APY.`,
      `After 7 days, move 20% to a second ${p.name} vault or strategy so the account shows breadth, and note the share price you entered at.`, 35],
    dex: [
      `Swap ${money(Math.round(dep * 0.4))} through ${p.name} on ${chain} in 3 trades on different days, then provide ${money(Math.round(dep * 0.6))} as liquidity in its deepest pool.`,
      `Claim or compound fees weekly and leave the LP position untouched between claims; volume plus duration beats one large wash trade.`, 40],
    lending: [
      `Supply ${money(dep)} of a stablecoin or blue-chip asset to ${p.name} on ${chain}, then borrow about 25% against it and repay half after a week.`,
      `Keep health factor above 2.0 at all times; set a price alert 30% above liquidation and never let a farm position become a liquidation.`, 30],
    rwa: [
      `Check eligibility first: RWA products often need KYC and exclude some countries — confirm you qualify before depositing ${money(dep)} into ${p.name} on ${chain}.`,
      `Hold through at least one full yield/distribution cycle and download every statement; for RWA the paper trail is the farming record.`, 25],
    basis: [
      `Deposit ${money(dep)} into ${p.name} on ${chain} only after reading how its basis/hedge leg works; size so a funding-rate flip costs you yield, not principal.`,
      `Check the position twice a week (10 minutes): if the hedge leg depegs or funding stays negative 7 days, cut half and reassess.`, 45],
    chain: [
      `Bridge ${money(dep)} to ${chain} via the canonical route, then use ${p.name} weekly: one transfer, one app interaction, one small swap or payment.`,
      `Keep a small native-gas balance at all times and spread activity across at least 4 different weeks; chains reward sustained, varied use.`, 30],
    yield: [
      `Deposit ${money(dep)} into ${p.name}'s main ${chain} pool/vault; read where the yield comes from first — if you cannot name the payer, halve the size.`,
      `Compound rewards weekly instead of claiming to a fresh wallet, and add one smaller second position so activity is not a single deposit.`, 35],
  };
  const [act, second, minutes] = mid[kind];
  const risk: Record<Archetype, string> = {
    curator: `Risk: curator/vault strategy risk and withdrawal queues; a vault can lose money even when the curator is honest. Fees est. ${money(Math.round(fees))} total, deposit separate.`,
    dex: `Risk: impermanent loss on the LP leg and thin-pool slippage; keep pairs to assets you would hold anyway. Fees est. ${money(Math.round(fees))} total, deposit separate.`,
    lending: `Risk: liquidation and oracle failure; the borrow leg is for account history, never for leverage. Fees est. ${money(Math.round(fees))} total, deposit separate.`,
    rwa: `Risk: issuer/custodian and redemption risk, plus possible KYC lock-in; verify redemption terms before sizing up. Fees est. ${money(Math.round(fees))} total, deposit separate.`,
    basis: `Risk: funding flips, hedge counterparty and depeg risk; this is the archetype most likely to lose principal quietly. Fees est. ${money(Math.round(fees))} total, deposit separate.`,
    chain: `Risk: bridge risk on the way in and out; use the canonical bridge for size and keep bridge exposure brief. Fees est. ${money(Math.round(fees))} total, deposit separate.`,
    yield: `Risk: unsustainable emissions and smart-contract risk; if APY halves, the farm thesis should be re-underwritten, not topped up. Fees est. ${money(Math.round(fees))} total, deposit separate.`,
  };
  return {
    steps: [open, act, second, keep, exit, risk[kind]],
    depositUsd: dep, feesUsd: fees, minutesPerWeek: minutes, chain,
  };
}

export function confidence(f: Factors, p: Protocol): 'High' | 'Medium' | 'Low' {
  let s = 0;
  if (f.peerN >= 8) s += 2; else if (f.peerN >= 3) s += 1;
  if (f.ageKnown && f.ageDays >= 365) s += 1;
  if (p.change_7d !== null) s += 1;
  if (p.tvl_usd >= 50_000_000) s += 1;
  return s >= 4 ? 'High' : s >= 2 ? 'Medium' : 'Low';
}
