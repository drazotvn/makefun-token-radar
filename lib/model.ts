// Token Launch Radar — the model.
//
// One sealed DefiLlama snapshot in, one ranked board out. The board ranks protocols whose token
// does not exist yet by what that token would be worth if it launched against the record the
// snapshot sealed, and says how likely a launch is, separately: implied value prices the launch,
// P(launch) weighs it, and EV = P x implied is the number a farmer should sort by.
//
// How a row is priced (every input is the snapshot's own, unless a line says otherwise):
//
//   multiple   the median market-cap/TVL of the protocol's live-token category peers, learned
//              from the snapshot itself (a category needs 5 live peers, else the board falls
//              back to the all-protocol median and the row says so). Risk Curators are priced
//              off what they keep, not what they hold: see capture below.
//   growth     1 + clamp(change_7d, -60, 120)/100 x 0.25. Seven days of TVL is one whale's
//              deposit, so the coefficient is damped to a 0.85..1.30 band instead of the raw
//              swing; the snapshot carries no 30-day figure to use instead.
//   maturity   0.75 + 0.25 x min(age_days, 1460)/1460: a protocol that has run longer with no
//              token has more record to price. Unknown age counts as one year.
//   chains     fitted, then dropped: regressing log(mcap/TVL) on chain count across the live
//              set gives a slope of about zero (the exact figure is published on the page), so
//              no chain term is applied. A constant nobody derived is a guess wearing a suit.
//   implied    TVL x multiple x growth x maturity, with a band from the peer multiples'
//              interquartile range: the honest width of the estimate, printed on every row.
//
//   capture    A Risk Curator's TVL is other protocols' deposits inside vaults it steers; the
//              curator keeps only its revenue share of the fees those deposits earn. Pricing it
//              off a peer median learned from protocols that own their TVL and keep the whole
//              fee stream overstates it by the ratio of the two captures, so a curator's
//              multiple is overall_median x capture/typical_capture, floored at 0.05 and
//              capped at 0.80, from the fees table in lib/research.ts.
//
// P(launch) is a separate judgement, built from the snapshot: the share of the protocol's
// category that already carries a token (shrunk toward the global share), bent by age (very
// young and very old tokenless protocols launch less) and by size, then moved by the two
// sourced outside signals in lib/research.ts. It never touches the implied value.
//
// The cross-check: the snapshot's token test reads the protocol record only. Three watchlist
// protocols fail a wider check (lib/research.ts): one is a live stablecoin, two have launched
// since the snapshot. They stay on the board — the gate's coverage counts them — flagged, with
// the evidence on their rows, and out of the radar's own picks.

import { createHash } from 'node:crypto';
import { CURATOR_FEES, CURATOR_MEDIAN_CAPTURE, EXCLUDED_STABLECOIN, LAUNCH_SIGNALS, TOKEN_TRAPS, TYPICAL_CAPTURE } from './research.ts';

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's stated constants. Everything else is learned from the snapshot at run time. */
export const MODEL = {
  growth_weight: 0.25,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.75,
  maturity_range: 0.25,
  maturity_days: 1460,
  unknown_age_days: 365,
  min_peers: 5,
  capture_floor: 0.05,
  capture_cap: 0.8,
  chain_slope_min: 0.02,
  p_min: 0.03,
  p_max: 0.9,
};

export const MODEL_VERSION = 'launch-radar-2';

/** When the cross-check tables in lib/research.ts were verified against the live source. */
export const CROSSCHECK_DATE = '2026-11-28';

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** Whole days from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty sorted copy of `values`. */
function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** The q-th value of a sorted copy (nearest-rank), for the uncertainty band. */
function quantile(values: number[], q: number): number {
  const s = [...values].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]!;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round3 = (n: number): number => Math.round(n * 1e3) / 1e3;

/** What the snapshot's live-token protocols teach about one category, or about all of them. */
export interface PeerStats {
  peers: number;
  median: number;
  p25: number;
  p75: number;
}

/** The learned pricing basis: per-category peer stats, the global stats, and the chain fit. */
export interface PricingBasis {
  byCategory: Map<string, PeerStats>;
  overall: PeerStats;
  learningSetSize: number;
  chainSlope: number;
}

/** A protocol records a token when any of the three token fields is set (an mcap of 0 still counts). */
export function hasToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
}

/** Protocols a multiple may be learned from: a real market cap, real TVL, and not an exchange token. */
function learningSet(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX',
  );
}

/** Learn the peer multiples and the chain-count slope from the snapshot's live-token protocols. */
export function learnPricing(rows: SnapshotProtocol[]): PricingBasis {
  const ratios = rows.map((p) => p.mcap_usd! / p.tvl_usd);
  const overall: PeerStats = { peers: rows.length, median: median(ratios), p25: quantile(ratios, 0.25), p75: quantile(ratios, 0.75) };
  const byCategory = new Map<string, PeerStats>();
  const groups = new Map<string, number[]>();
  for (const p of rows) {
    if (p.category === null) continue;
    const list = groups.get(p.category) ?? [];
    list.push(p.mcap_usd! / p.tvl_usd);
    groups.set(p.category, list);
  }
  for (const [category, list] of groups) {
    byCategory.set(category, { peers: list.length, median: median(list), p25: quantile(list, 0.25), p75: quantile(list, 0.75) });
  }
  // The chain fit: slope of log(mcap/TVL) on (chains - 1) across the live set.
  const xs = rows.map((p) => Math.max(0, p.chains.length - 1));
  const ys = rows.map((p) => Math.log(p.mcap_usd! / p.tvl_usd));
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) * (xs[i]! - mx);
  }
  const chainSlope = den > 0 ? num / den : 0;
  return { byCategory, overall, learningSetSize: rows.length, chainSlope };
}

/** The growth and maturity multipliers one protocol gets, and its age. */
function adjustments(p: SnapshotProtocol, asOf: string): { growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const raw = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0;
  const growthPct = Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, raw));
  const growthMult = 1 + (growthPct / 100) * MODEL.growth_weight;
  const age = ageDays(asOf, p.listed_at);
  const ageForModel = age ?? MODEL.unknown_age_days;
  const maturityMult = MODEL.maturity_floor + (Math.min(Math.max(ageForModel, 0), MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
  return { growthPct, growthMult, maturityMult, age };
}

/** The multiple one protocol is priced with, and where that multiple came from. */
export function multipleFor(
  p: SnapshotProtocol,
  basis: PricingBasis,
): { multiple: number; source: 'learned' | 'fallback' | 'capture'; peers: number; bandLow: number; bandHigh: number; capture: number | null } {
  if (p.category === 'Risk Curators') {
    const fees = CURATOR_FEES[p.slug];
    const capture = fees !== undefined ? fees.capture : CURATOR_MEDIAN_CAPTURE;
    const multiple = Math.min(MODEL.capture_cap, Math.max(MODEL.capture_floor, (basis.overall.median * capture) / TYPICAL_CAPTURE));
    return { multiple, source: 'capture', peers: basis.overall.peers, bandLow: multiple / 2, bandHigh: multiple * 2, capture };
  }
  const cat = p.category !== null ? basis.byCategory.get(p.category) : undefined;
  if (cat !== undefined && cat.peers >= MODEL.min_peers) {
    return { multiple: cat.median, source: 'learned', peers: cat.peers, bandLow: cat.p25, bandHigh: cat.p75, capture: null };
  }
  return { multiple: basis.overall.median, source: 'fallback', peers: basis.overall.peers, bandLow: basis.overall.p25, bandHigh: basis.overall.p75, capture: null };
}

/** The implied value of one protocol under a pricing basis, before any launch weighing. */
export function impliedFor(p: SnapshotProtocol, asOf: string, basis: PricingBasis): number {
  const { multiple } = multipleFor(p, basis);
  const { growthMult, maturityMult } = adjustments(p, asOf);
  const chainMult = Math.abs(basis.chainSlope) >= MODEL.chain_slope_min ? Math.exp(basis.chainSlope * Math.min(Math.max(0, p.chains.length - 1), 9)) : 1;
  return Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * maturityMult * chainMult));
}

/** Category launch base rates: the share of each category that already carries a token. */
export function launchBaseRates(snapshot: Snapshot): { byCategory: Map<string, number>; global: number } {
  let tok = 0;
  const groups = new Map<string, { total: number; token: number }>();
  for (const p of snapshot.protocols) {
    const t = hasToken(p) ? 1 : 0;
    tok += t;
    if (p.category === null) continue;
    const g = groups.get(p.category) ?? { total: 0, token: 0 };
    g.total += 1;
    g.token += t;
    groups.set(p.category, g);
  }
  const global = tok / snapshot.protocols.length;
  const byCategory = new Map<string, number>();
  for (const [category, g] of groups) byCategory.set(category, (g.token + 10 * global) / (g.total + 10));
  return { byCategory, global };
}

/** P(launch): the base rate for the category, bent by age and size, then by a sourced signal. */
export function launchProbability(
  p: SnapshotProtocol,
  asOf: string,
  rates: { byCategory: Map<string, number>; global: number },
): { p: number; baseRate: number; signal: string | null } {
  const baseRate = p.category !== null ? (rates.byCategory.get(p.category) ?? rates.global) : rates.global;
  const age = ageDays(asOf, p.listed_at);
  let f = 1;
  if (age !== null) {
    if (age < 90) f *= 0.8;
    else if (age > 1825) f *= 0.6;
    else if (age > 1095) f *= 0.85;
  }
  if (p.tvl_usd >= 1_000_000_000) f *= 1.15;
  else if (p.tvl_usd >= 200_000_000) f *= 1.05;
  else if (p.tvl_usd < 50_000_000) f *= 0.9;
  let signal: string | null = null;
  const sig = LAUNCH_SIGNALS.find((s) => s.slug === p.slug);
  if (sig !== undefined) {
    f *= sig.factor;
    signal = sig.note;
  }
  return { p: Math.min(MODEL.p_max, Math.max(MODEL.p_min, round3(baseRate * f))), baseRate: round4(baseRate), signal };
}

/**
 * Held-out validation: a deterministic 80/20 split of the learning set by slug hash. Multiples
 * are learned on the 80%, the held-out 20%'s real market caps are predicted with the full
 * formula, and the errors are published. The radar's own accuracy claim, measured, not asserted.
 */
export interface Validation {
  train: number;
  test: number;
  medianApePct: number;
  medianLogError: number;
  within2xPct: number;
  within3xPct: number;
  naiveMedianApePct: number;
}

function inTestSet(slug: string): boolean {
  const hex = createHash('sha256').update(slug).digest('hex');
  return parseInt(hex.slice(0, 8), 16) % 5 === 0;
}

export function validateModel(snapshot: Snapshot): Validation {
  const rows = learningSet(snapshot);
  const train = rows.filter((p) => !inTestSet(p.slug));
  const test = rows.filter((p) => inTestSet(p.slug));
  const basis = learnPricing(train);
  const apes: number[] = [];
  const logs: number[] = [];
  const naive: number[] = [];
  let within2 = 0;
  let within3 = 0;
  for (const p of test) {
    const predicted = impliedFor(p, snapshot.as_of, basis);
    const actual = p.mcap_usd!;
    apes.push(Math.abs(predicted - actual) / actual);
    logs.push(Math.abs(Math.log10(predicted / actual)));
    naive.push(Math.abs(p.tvl_usd * basis.overall.median - actual) / actual);
    const ratio = predicted / actual;
    if (ratio >= 0.5 && ratio <= 2) within2 += 1;
    if (ratio >= 1 / 3 && ratio <= 3) within3 += 1;
  }
  const pct = (x: number): number => Math.round(x * 1000) / 10;
  return {
    train: train.length,
    test: test.length,
    medianApePct: pct(median(apes)),
    medianLogError: round3(median(logs)),
    within2xPct: pct(within2 / test.length),
    within3xPct: pct(within3 / test.length),
    naiveMedianApePct: pct(median(naive)),
  };
}

// ---------------------------------------------------------------------------
// Board selection: the house's own exclusions, applied to every row.
// ---------------------------------------------------------------------------

const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** A wrapped, staked or bridged product of a token that trades is not a launch that has not happened. */
export function isProductOfTokenised(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (VERSIONED.test(p.name) || WRAPPED_WORD.test(p.name)) return true;
  return EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return !hasToken(p);
}

// ---------------------------------------------------------------------------
// Farm plans: derived from the protocol's own record, with a cost and a time
// on every step. Flagged rows get the honest plan: there is nothing to farm.
// ---------------------------------------------------------------------------

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} of USDC into a ${name} vault on ${chain}, keep the vault shares in the farming wallet, and do not route the deposit through a second aggregator, which can split the attribution.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC as collateral to ${name} on ${chain}, borrow no more than 30% against it, and keep the position open so both sides of the market see the wallet.`;
  if (c.includes('dex') || c.includes('perpetual') || c.includes('derivative')) return `Trade on ${name} on ${chain} with $${capital} of margin or pool capital: open and close one small position a week rather than one large one, so the activity looks like use, not a single airdrop transaction.`;
  if (c.includes('yield') || c.includes('farm')) return `Deposit $${capital} of USDC into ${name}'s main vault on ${chain} and keep the shares; compounding weekly is enough activity for most points ledgers.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield asset on ${chain} after its onboarding check, and hold the asset in the farming wallet rather than moving it to an exchange.`;
  if (c.includes('restak') || c.includes('staking')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token in the farming wallet.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} for the longest term it offers, and keep the policy NFT in the farming wallet.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and hold one position in a liquid market on ${chain}; a position held to settlement counts for more than churn.`;
  if (c.includes('payment')) return `Route one real payment of about $${capital} through ${name} each month and keep the receiving address the same, so the history is one user's, not a spray.`;
  if (c.includes('chain')) return `Bridge $${capital} to ${name}'s chain, hold a balance there, and use one native application a week so the wallet reads as an early user of the chain itself.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open; use the protocol's own interface, not an aggregator, so the wallet is attributed directly.`;
}

/** The plan for a protocol the cross-check caught: its token exists, so there is nothing to farm. */
function flaggedSteps(p: SnapshotProtocol, trapKind: string): FarmStep[] {
  if (trapKind === 'live stablecoin') {
    return [
      {
        text: `Do not farm ${p.name} for an airdrop: its token already exists and trades. There is no launch to position for, and any site offering a ${p.name} presale, claim or allocation check is a scam.`,
        cost: 'nothing — that is the point of this row',
        time: '2 minutes to read this and move on',
      },
      {
        text: `If you want exposure, buy the stablecoin itself on a reputable exchange and hold it only where you would hold any dollar stablecoin; its price is the peg, about $1, not a launch waiting to happen.`,
        cost: 'the amount you choose, plus normal exchange fees',
        time: '15 minutes',
      },
      {
        text: `If you already hold a position you opened to farm it, unwind it on your own schedule: the position earns its normal yield, but it is not earning a future allocation.`,
        cost: 'one withdrawal transaction of gas',
        time: '10 minutes',
      },
      {
        text: `Spend the farming time this row saves you on a protocol on this board whose token genuinely does not exist yet; the radar's EV column is sorted for exactly that choice.`,
        cost: 'the capital you were going to park here',
        time: '10 minutes to pick the replacement',
      },
    ];
  }
  return [
    {
      text: `Do not open a farm position in ${p.name}: the launch this board exists to predict has already happened — its token trades (see the evidence on this row), so new activity earns no launch allocation.`,
      cost: 'nothing — that is the point of this row',
      time: '2 minutes to read this and move on',
    },
    {
      text: `If you farmed ${p.name} before the launch, check the protocol's own published claim page — and only that page — for an allocation, and claim before its deadline if you qualify.`,
      cost: 'no fee to check, and never pay anyone to claim for you',
      time: '10 minutes',
    },
    {
      text: `If you want to own the token, buy it in the market like any listed asset and size it as a purchase, not as a farm: the airdrop edge, if there was one, is gone.`,
      cost: 'the amount you choose, plus normal trading fees',
      time: '15 minutes',
    },
    {
      text: `Move the time and capital to a protocol on this board whose token does not exist yet; the radar's EV column is sorted for exactly that choice.`,
      cost: 'the capital you were going to park here',
      time: '10 minutes to pick the replacement',
    },
  ];
}

/** A protocol's farm plan: derived from its record, or the honest plan when its token exists. */
export function farmSteps(p: SnapshotProtocol, age: number | null, trapKind: string | null): FarmStep[] {
  if (trapKind !== null) return flaggedSteps(p, trapKind);
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm ${p.name} with, and keep its seed phrase offline; one wallet per protocol keeps a sybil screen from linking your farms together.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Make one qualifying action each week — a deposit, a borrow, a swap, a claim or a vote, whichever ${p.name} counts — from the same wallet, at irregular times of day.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity appears in more than one weekly snapshot; points ledgers and allocation snapshots punish hit-and-run wallets first.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open ${p.name}'s own points or rewards page and claim only from the link the protocol itself publishes; never follow a claim link from a reply, a DM or a search ad.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction hash in a farm log, so you can prove the history, repeat the position next season, or unwind it cleanly if the protocol changes its terms.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The one risk that matters most for this row, from its own figures. */
export function primaryRisk(p: SnapshotProtocol, source: 'learned' | 'fallback' | 'capture', capture: number | null, age: number | null, trapKind: string | null): string {
  if (trapKind !== null) return `Its token already exists (${trapKind}): any implied launch value is a coverage artefact, not an opportunity.`;
  if (source === 'capture') {
    const revMultiple = capture !== null && capture > 0 ? Math.round(1 / capture) : null;
    return `Curator: the TVL is other protocols' deposits, and this curator keeps about ${capture !== null ? (capture * 100).toFixed(1) : '?'}% of the fees they earn${revMultiple !== null ? ` — the fees run roughly ${revMultiple}x the revenue it keeps` : ''}. A multiple learned from protocols that keep their whole fee stream would overstate it by about that ratio, so the board prices the capture, not the deposits.`;
  }
  if (p.category === 'RWA') return 'RWA: the TVL is off-chain assets on a ledger; a token would price the issuer\'s legal structure as much as the assets, and several peers\' tokens price that at a steep discount.';
  if (typeof p.change_7d === 'number' && p.change_7d <= -15) return `TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in the snapshot's week: if the outflow is a single vault or whale leaving, the base this value is priced on is still shrinking.`;
  if (age !== null && age > 1825) return 'Five-plus years with no token: the base rate says protocols that old usually stay tokenless by choice, which is why its P(launch) is cut even though its record is long.';
  if (source === 'fallback') return `Thin peer set: fewer than ${MODEL.min_peers} live-token protocols share its category, so the multiple is the all-protocol median — the widest band on the board applies.`;
  if (p.chains.length <= 1) return 'Single-chain: the whole TVL sits on one chain, so one chain-level incident or one rival launch there reprices the row at once.';
  return 'The implied value is a peer multiple applied to TVL, not a forecast: the band on this row is the peer multiples\' own spread, and the launch itself is weighed separately in P(launch).';
}

// ---------------------------------------------------------------------------
// The board and the dashboard's data.
// ---------------------------------------------------------------------------

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  token_status: 'pre-token' | 'already-trading';
  implied_value_usd: number;
  implied_band_usd: [number, number];
  launch_probability: number;
  expected_value_usd: number;
  model: {
    multiple: number;
    multiple_source: 'learned' | 'fallback' | 'capture';
    peer_count: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    capture: number | null;
  };
  primary_risk: string;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the page shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
}

/** Everything the dashboard renders. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  crosscheck_date: string;
  model_version: string;
  model: typeof MODEL;
  stats: {
    protocols: number;
    watchlist_size: number;
    board_size: number;
    early_size: number;
    learning_set: number;
    overall_median_multiple: number;
    chain_slope: number;
    chain_applied: boolean;
    typical_capture: number;
    total_implied_usd: number;
    total_ev_usd: number;
    validation: Validation;
  };
  traps: { slug: string; kind: string; evidence: string }[];
  excluded_stablecoin: { slug: string; name: string; evidence: string };
  curators: { slug: string; name: string; fees1y: number; revenue1y: number; capture: number }[];
  rows: BoardRow[];
  live: LiveRow[];
}

const trapBySlug = new Map(TOKEN_TRAPS.map((t) => [t.slug, t]));

/** Build the board and the dashboard's data from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const basis = learnPricing(learningSet(snapshot));
  const rates = launchBaseRates(snapshot);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watch = new Set(snapshot.watchlist);

  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (chosen.has(p.slug)) continue;
    if (!isPreToken(p) || isProductOfTokenised(p)) continue;
    if (p.slug === EXCLUDED_STABLECOIN.slug) continue;
    chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const trap = trapBySlug.get(p.slug) ?? null;
    const { multiple, source, peers, bandLow, bandHigh, capture } = multipleFor(p, basis);
    const { growthPct, growthMult, maturityMult, age } = adjustments(p, snapshot.as_of);
    const chainMult = Math.abs(basis.chainSlope) >= MODEL.chain_slope_min ? Math.exp(basis.chainSlope * Math.min(Math.max(0, p.chains.length - 1), 9)) : 1;
    const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * maturityMult * chainMult));
    const band: [number, number] = [
      Math.max(1, Math.round(p.tvl_usd * bandLow * growthMult * maturityMult * chainMult)),
      Math.max(1, Math.round(p.tvl_usd * bandHigh * growthMult * maturityMult * chainMult)),
    ];
    const { p: prob, signal } = launchProbability(p, snapshot.as_of, rates);
    const ev = Math.round(prob * implied);
    return { p, trap, multiple, source, peers, capture, growthPct, growthMult, maturityMult, age, implied, band, prob, ev, signal };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.age,
    on_watchlist: watch.has(s.p.slug),
    token_status: s.trap !== null ? 'already-trading' : 'pre-token',
    implied_value_usd: s.implied,
    implied_band_usd: s.band,
    launch_probability: s.prob,
    expected_value_usd: s.ev,
    model: {
      multiple: round4(s.multiple),
      multiple_source: s.source,
      peer_count: s.peers,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      capture: s.capture,
    },
    primary_risk: primaryRisk(s.p, s.source, s.capture, s.age, s.trap !== null ? s.trap.kind : null) + (s.signal !== null ? ` Launch signal: ${s.signal}` : ''),
    farm_steps: farmSteps(s.p, s.age, s.trap !== null ? s.trap.kind : null).map(stepText),
  }));

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => hasToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.category !== 'CEX')
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || (a.slug < b.slug ? -1 : 1))
    .slice(0, 24)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!, change_7d: p.change_7d }));

  const curators = Object.entries(CURATOR_FEES)
    .map(([slug, f]) => ({ slug, name: index.get(slug)?.name ?? slug, fees1y: f.fees1y, revenue1y: f.revenue1y, capture: f.capture }))
    .sort((a, b) => b.fees1y - a.fees1y);

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    crosscheck_date: CROSSCHECK_DATE,
    model_version: MODEL_VERSION,
    model: MODEL,
    stats: {
      protocols: snapshot.protocols.length,
      watchlist_size: snapshot.watchlist.length,
      board_size: board.length,
      early_size: board.filter((r) => !r.on_watchlist).length,
      learning_set: basis.learningSetSize,
      overall_median_multiple: round4(basis.overall.median),
      chain_slope: round4(basis.chainSlope),
      chain_applied: Math.abs(basis.chainSlope) >= MODEL.chain_slope_min,
      typical_capture: TYPICAL_CAPTURE,
      total_implied_usd: board.reduce((a, r) => a + r.implied_value_usd, 0),
      total_ev_usd: board.reduce((a, r) => a + r.expected_value_usd, 0),
      validation: validateModel(snapshot),
    },
    traps: TOKEN_TRAPS.map((t) => ({ slug: t.slug, kind: t.kind, evidence: t.evidence })),
    excluded_stablecoin: EXCLUDED_STABLECOIN,
    curators,
    rows: board,
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'a slug appears on the board twice';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row shares one implied value';
  for (const r of board) {
    if (r.name.length === 0) return `${r.slug} has no name`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
