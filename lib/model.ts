// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// A protocol is pre-token when its DefiLlama record carries no market cap, no CoinGecko id and no
// symbol. Those protocols are the radar's subject; protocols that already trade are kept in a
// separate set, because their value is the market's and not a model's.
//
// Every pre-token row is scored by one function of the snapshot's own figures:
//
//   implied = tvl_usd x peer_multiple(category) x maturity(age_days) x momentum(change_7d)
//
//   peer_multiple: per category, the median of mcap_usd/tvl_usd over the protocols that already
//     trade in that category, each ratio clamped to [0.01, 10] so one legacy pool cannot set it,
//     then shrunk toward the snapshot-wide median by that category's peer count:
//         (n * category_median + 3 * market_median) / (n + 3)
//
//   maturity: 0.5 at the protocol's first listed day, rising linearly to 1.0 at four years
//     (1461 days): plainly, a protocol that has run four years with no token has proved more than
//     one listed last week. An unknown listed_at takes the snapshot's median pre-token age and is
//     marked "not recorded" wherever it is shown; it is never treated as an old protocol.
//
//   momentum: 1 + clamp(change_7d, -50, 150) / 100 x 0.5, so a week's growth moves the value by at
//     most half its own size, and one blow-off week cannot carry the board.
//
// No protocol name is ever special-cased: the same function scores every row.

/** One protocol record: exactly the ten fields the sealed snapshot carries. */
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

/** The model's constants: stated on the page, used unchanged by every row. */
export interface ModelParams {
  peer_floor: number;
  peer_cap: number;
  peer_prior: number;
  maturity_start: number;
  maturity_years: number;
  momentum_weight: number;
  momentum_floor: number;
  momentum_cap: number;
}

export const MODEL: ModelParams = {
  peer_floor: 0.01,
  peer_cap: 10,
  peer_prior: 3,
  maturity_start: 0.5,
  maturity_years: 4,
  momentum_weight: 0.5,
  momentum_floor: -50,
  momentum_cap: 150,
};

export const MODEL_VERSION = 'radar-2';

/** The maturities' full-credit age in whole days: four years, 365.25 days each. */
export const MATURITY_DAYS = Math.round(MODEL.maturity_years * 365.25);

/** One category's peer evidence: how many live peers, their raw median ratio, the multiple used. */
export interface PeerStat {
  n: number;
  raw_median: number;
  multiple: number;
}

/** The peer evidence for the whole snapshot, computed once per run. */
export interface PeerTable {
  market: PeerStat;
  categories: Record<string, PeerStat>;
  live_count: number;
}

/** One row of board.json, plus the fields the page shows beside the gate's required shape. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: null;
  listed_at: string | null;
  gecko_id: null;
  symbol: null;
  token_status: 'pre-token';
  age_days: number | null;
  age_recorded: boolean;
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    peer_n: number;
    peer_raw_median: number;
    peer_source: 'category' | 'market';
    maturity_multiplier: number;
    momentum_multiplier: number;
    momentum_pct: number;
  };
  farm_steps: string[];
}

/** The compact row the dashboard renders: the same numbers, no gate-only fields. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  age_recorded: boolean;
  implied_value_usd: number;
  peer_multiple: number;
  peer_n: number;
  peer_raw_median: number;
  maturity_multiplier: number;
  momentum_multiplier: number;
  /** The row's farm plan, so the page can render it without board.json. */
  farm_steps: string[];
}

/** A protocol that already trades: its market cap is a fact, and it is never ranked. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the page needs: the board, the live set, and the model that made them. */
export interface RadarData {
  as_of: string;
  floor_usd: number;
  model_version: string;
  model: {
    peer_floor: number;
    peer_cap: number;
    peer_prior: number;
    maturity_start: number;
    maturity_days: number;
    momentum_weight: number;
    momentum_floor: number;
    momentum_cap: number;
  };
  market_median: number;
  market_peers: number;
  age_median: number;
  watchlist_size: number;
  watchlist_covered: number;
  watchlist: string[];
  board_size: number;
  early_size: number;
  live_size: number;
  pre_token_total: number;
  products_set_aside: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else the fallback. */
function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Six decimals, so the page can repeat the arithmetic and land on the same dollar. */
export function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/** Clamp into [lo, hi]. */
function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** The median of a list, or null when it is empty. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Whole days from the snapshot date back to the protocol's first listed day; null when unknown. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether the protocol's record carries no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version marker: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** The house's product rule: a wrapped, staked, bridged or exchange product of a token that trades. */
const PRODUCT_CATEGORIES = new Set(['CEX', 'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;

/**
 * Whether the board may rank the protocol: it records no token, and it is not a wrapped, staked,
 * bridged or exchange product of a token that already trades (the same product rule the snapshot's
 * watchlist applies, so the radar never asks what a wrapper's own token would be worth).
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (PRODUCT_CATEGORIES.has(p.category ?? '')) return false;
  if (VERSIONED.test(p.name) || PRODUCT_WORD.test(p.name) || EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** A map of the snapshot's protocols by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/**
 * The peer table: for every category with trading protocols, the median market-cap/TVL ratio of
 * those protocols (each ratio clamped), shrunk toward the snapshot-wide median by peer count.
 * The snapshot-wide median is the market's own base rate, so a category with three peers cannot
 * claim a multiple the market has never paid.
 */
export function buildPeerTable(snapshot: Snapshot, model: ModelParams = MODEL): PeerTable {
  const live = snapshot.protocols.filter((p) => !isPreToken(p) && p.category !== 'CEX');
  const ratios: number[] = [];
  const byCategory = new Map<string, number[]>();
  for (const p of live) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = clamp(p.mcap_usd / p.tvl_usd, model.peer_floor, model.peer_cap);
    ratios.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = byCategory.get(key);
    if (list === undefined) byCategory.set(key, [ratio]);
    else list.push(ratio);
  }
  const marketRaw = median(ratios) ?? 0.25;
  const market: PeerStat = { n: ratios.length, raw_median: round6(marketRaw), multiple: round6(marketRaw) };
  const categories: Record<string, PeerStat> = {};
  for (const [key, list] of byCategory) {
    const raw = median(list) ?? marketRaw;
    const multiple = (list.length * raw + model.peer_prior * marketRaw) / (list.length + model.peer_prior);
    categories[key] = { n: list.length, raw_median: round6(raw), multiple: round6(multiple) };
  }
  return { market, categories, live_count: live.length };
}

/** The peer evidence for one protocol's category, falling back to the market's own median. */
export function peerFor(p: SnapshotProtocol, peers: PeerTable): { stat: PeerStat; source: 'category' | 'market' } {
  const key = p.category ?? 'Uncategorised';
  const found = peers.categories[key];
  return found === undefined ? { stat: peers.market, source: 'market' } : { stat: found, source: 'category' };
}

/** The median age of the snapshot's pre-token protocols whose first listed day is recorded. */
export function medianAge(snapshot: Snapshot): number {
  const ages: number[] = [];
  for (const p of snapshot.protocols) {
    if (!isRankable(p)) continue;
    const age = ageDays(snapshot.as_of, p.listed_at);
    if (age !== null) ages.push(age);
  }
  return Math.round(median(ages) ?? 365);
}

/** One protocol's three multipliers and its implied value, in the same order the page repeats them. */
export function impliedFor(
  p: SnapshotProtocol,
  peers: PeerTable,
  asOf: string,
  ageMedian: number,
  model: ModelParams = MODEL,
): {
  implied: number;
  age: number | null;
  ageRecorded: boolean;
  peer: PeerStat;
  peerSource: 'category' | 'market';
  maturity: number;
  momentum: number;
  momentumPct: number;
} {
  const age = ageDays(asOf, p.listed_at);
  const ageUsed = age ?? ageMedian;
  const maturity = model.maturity_start + (1 - model.maturity_start) * (clamp(ageUsed, 0, MATURITY_DAYS) / MATURITY_DAYS);
  const momentumPct = clamp(num(p.change_7d, 0), model.momentum_floor, model.momentum_cap);
  const momentum = 1 + (momentumPct / 100) * model.momentum_weight;
  const { stat, source } = peerFor(p, peers);
  const implied = Math.max(1, Math.round(p.tvl_usd * stat.multiple * round6(maturity) * round6(momentum)));
  return {
    implied,
    age,
    ageRecorded: age !== null,
    peer: stat,
    peerSource: source,
    maturity: round6(maturity),
    momentum: round6(momentum),
    momentumPct,
  };
}

// ---------------------------------------------------------------- farm plans

/** The chain a plan names first, or a neutral phrase when the record names none. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one position takes, by the protocol's own TVL tier. */
export function capitalFor(tvl: number): number {
  if (tvl >= 5_000_000_000) return 2500;
  if (tvl >= 1_000_000_000) return 1000;
  if (tvl >= 250_000_000) return 500;
  if (tvl >= 50_000_000) return 250;
  return 100;
}

/** How long a position must stay open, from the protocol's age with no token. */
export function holdDaysFor(age: number | null): number {
  if (age === null) return 60;
  if (age < 180) return 90;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}

/** A gas estimate in the words of the chain the plan uses first. */
function gasFor(chain: string): string {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return '$6-15 per transaction';
  if (c === 'solana') return 'under $0.01 per transaction';
  if (c === 'polygon') return '$0.02-0.10 per transaction';
  if (c === 'avalanche') return '$0.05-0.30 per transaction';
  if (c === 'bsc' || c === 'bnb chain') return '$0.20-0.50 per transaction';
  if (c === 'tron') return '$1-2 per transaction';
  if (['arbitrum', 'optimism', 'base', 'linea', 'scroll', 'zksync era', 'blast', 'mantle', 'mode', 'metis', 'polygon zkevm', 'taiko', 'op mainnet', 'unichain', 'ink'].includes(c)) {
    return '$0.10-0.60 per transaction';
  }
  return '$1-3 per transaction';
}

/** The category's main action, as a step a reader can follow. */
function primaryAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${n} on ${chain} and keep the receipt token in the same wallet.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged') || c.includes('liquidity manager')) return `Add $${capital} of liquidity to ${n}'s deepest ${chain} pool, paired with that pool's own quote asset.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC into ${chain} through ${n} and keep the bridged receipt.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of ${chain}'s native asset through ${n} and hold the liquid receipt.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('synthetic') || c.includes('options') || c.includes('basis')) return `Deposit $${capital} of USDC as margin on ${n} and keep the account active with one small position.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${n} and place three small positions in markets you already follow.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${n} vault on ${chain} and keep the vault shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${n} on ${chain}.`;
  if (c.includes('rwa')) return `Buy $${capital} of ${n}'s yield asset on ${chain} and hold it in the wallet.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${n} on ${chain} and keep the policy.`;
  if (c.includes('index')) return `Mint $${capital} of ${n}'s index on ${chain} and hold the basket.`;
  if (c.includes('launchpad')) return `Stake $${capital} on ${n}'s launchpad and commit to one project in its queue.`;
  if (c.includes('payment') || c.includes('card')) return `Move $${capital} of USDC through ${n}'s payment rail on ${chain} and keep the account warm.`;
  if (c.includes('farm')) return `Deposit $${capital} into ${n}'s farm on ${chain} and keep the LP receipt.`;
  if (c.includes('chain')) return `Bridge $${capital} into ${n} and put the funds to work in one of its native apps.`;
  return `Deposit $${capital} of USDC into ${n} on ${chain} and keep the position open.`;
}

/** A second action that spreads the position instead of doubling the same risk. */
function secondAction(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Borrow at most 30% of the deposit back as a stable asset, keep it in the wallet, and never re-supply it into the same market.`;
  if (c.includes('dex') || c.includes('yield')) return `Split the position: half in the deepest pair, half in a stable pair, so one out-of-range week does not end the farm.`;
  if (c.includes('bridge') || c.includes('chain')) return `Put the bridged funds to work in one app on ${chain} rather than leaving them parked in the bridge.`;
  if (c.includes('staking') || c.includes('restak')) return `Keep the liquid receipt in the wallet; use it as collateral only if you can state the liquidation rule in one sentence.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Open one hedge no larger than a third of the margin, so a drawdown closes a position and not the account.`;
  return `Hold a quarter of the capital back as gas and top-up reserve instead of committing all of it on day one.`;
}

/** One step as the gate reads it: the action, then its cost and its time. */
function formatStep(action: string, cost: string, time: string): string {
  let s = `${action} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 597)}...`;
  if (s.length < 20) s = `${s} Keep a written record of it.`;
  return s;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. The capital tier
 * comes from the protocol's TVL, the hold window from its age with no token, the gas from its
 * first chain and the action from its category: no name is ever special-cased.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = chainOf(p);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const growth = p.change_7d;
  const trend = growth === null ? 'the snapshot records no seven-day change, so treat the trend as unknown' : `its TVL moved ${growth > 0 ? '+' : ''}${growth.toFixed(1)}% in the snapshot's week`;
  const multi = p.chains.length > 1 ? ` It records ${p.chains.length} chains: start on ${chain} and do not spread across more than two.` : '';
  return [
    formatStep(
      `Open a wallet used only for this ${p.name} farm and write its seed phrase down offline before you send anything.${multi}`,
      '$0 to create',
      '5 minutes',
    ),
    formatStep(
      `Send $${capital} of USDC to the wallet on ${chain}, keeping about $15 back for gas at ${gas}.`,
      `$${capital + 15} moved, of which $${capital} is the position`,
      '10 minutes for a first bridge',
    ),
    formatStep(`${primaryAction(p, capital, chain)}`, `$${capital} at risk plus about ${gas}`, '15 minutes to set up'),
    formatStep(secondAction(p, chain), 'no new capital beyond the $15 gas reserve', '10 minutes'),
    formatStep(
      `Make one qualifying action a week for ${hold} days, such as a deposit, a borrow, a swap or a governance vote, so the activity lands in more than one snapshot.`,
      'about $2-6 of gas a week',
      `10 minutes a week, ${hold} days in all`,
    ),
    formatStep(
      `Read the protocol's own dashboard before acting: ${trend}. If TVL falls by a quarter from the snapshot's figure, withdraw half and re-read the plan.`,
      '$0 to check',
      '10 minutes a week',
    ),
    formatStep(
      `Claim nothing from a direct message: open ${p.name}'s docs from a search result you typed yourself, claim only on the domain those docs name, then log the wallet, dates and exit rule.`,
      'no fee to claim, and never pay one',
      '15 minutes at the end',
    ),
  ];
}

// ---------------------------------------------------------------- board

/** Everything the board's rows are built from, computed once. */
export interface BoardContext {
  peers: PeerTable;
  ageMedian: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelParams = MODEL): BoardRow[] {
  const peers = buildPeerTable(snapshot, model);
  const ageMedian = medianAge(snapshot);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The watchlist is the floor, never the ceiling: every other pre-token protocol the rules allow
  // is scored too, because the radar exists to find the ones the list does not name yet.
  for (const p of snapshot.protocols) if (isRankable(p) && !chosen.has(p.slug)) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => ({ p, m: impliedFor(p, peers, snapshot.as_of, ageMedian, model) }));
  scored.sort((a, b) => b.m.implied - a.m.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: null,
    listed_at: s.p.listed_at,
    gecko_id: null,
    symbol: null,
    token_status: 'pre-token',
    age_days: s.m.age,
    age_recorded: s.m.ageRecorded,
    implied_value_usd: s.m.implied,
    model: {
      peer_multiple: s.m.peer.multiple,
      peer_n: s.m.peer.n,
      peer_raw_median: s.m.peer.raw_median,
      peer_source: s.m.peerSource,
      maturity_multiplier: s.m.maturity,
      momentum_multiplier: s.m.momentum,
      momentum_pct: round6(s.m.momentumPct),
    },
    farm_steps: farmSteps(s.p, s.m.age),
  }));
}

/** The protocols that already trade: their market caps are facts, so they never enter the ranking. */
export function liveProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => !isPreToken(p));
}

/** The live-token protocols, by market cap: shown apart from the ranking, never in it. */
export function liveRows(snapshot: Snapshot, limit = 24): LiveRow[] {
  return liveProtocols(snapshot)
    .filter((p) => p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, limit)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    age_days: row.age_days,
    age_recorded: row.age_recorded,
    implied_value_usd: row.implied_value_usd,
    peer_multiple: row.model.peer_multiple,
    peer_n: row.model.peer_n,
    peer_raw_median: row.model.peer_raw_median,
    maturity_multiplier: row.model.maturity_multiplier,
    momentum_multiplier: row.model.momentum_multiplier,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelParams = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const peers = buildPeerTable(snapshot, model);
  const live = liveRows(snapshot);
  const preTokenTotal = snapshot.protocols.filter(isPreToken).length;
  const slugs = new Set(board.map((r) => r.slug));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model: {
      peer_floor: model.peer_floor,
      peer_cap: model.peer_cap,
      peer_prior: model.peer_prior,
      maturity_start: model.maturity_start,
      maturity_days: MATURITY_DAYS,
      momentum_weight: model.momentum_weight,
      momentum_floor: model.momentum_floor,
      momentum_cap: model.momentum_cap,
    },
    market_median: peers.market.multiple,
    market_peers: peers.market.n,
    age_median: medianAge(snapshot),
    watchlist_size: snapshot.watchlist.length,
    watchlist_covered: snapshot.watchlist.filter((s) => slugs.has(s)).length,
    watchlist: snapshot.watchlist.slice(),
    board_size: board.length,
    early_size: board.filter((r) => !snapshot.watchlist.includes(r.slug)).length,
    live_size: liveProtocols(snapshot).length,
    pre_token_total: preTokenTotal,
    products_set_aside: preTokenTotal - board.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

// ---------------------------------------------------------------- gate checks and output

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, and the gate takes 100 to 4000`;
  const seen = new Set<string>();
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) {
    if (seen.has(r.slug)) return `${r.slug} appears twice`;
    seen.add(r.slug);
    if (!known.has(r.slug)) return `${r.slug} is not a snapshot protocol`;
    if (!Number.isSafeInteger(r.rank) || r.rank < 1) return `${r.slug} has rank ${r.rank}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.implied_value_usd > 1e14) return `${r.slug} has implied value past 1e14`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (typeof s !== 'string' || s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${typeof s === 'string' ? s.trim().length : 'no'} characters`;
  }
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `rank ${i + 1} carries more value than rank ${i}`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row carries the same implied value';
  const missing = snapshot.watchlist.filter((s) => !seen.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const outside = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  if (outside < 60) return `only ${outside} rows are outside the watchlist`;
  return null;
}

/** The dashboard's whole dataset as one script: no fetch, no network, one assignment. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)}\n`;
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
    if (typeof p.slug !== 'string' || p.slug.length === 0 || typeof p.name !== 'string' || p.name.length === 0) throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug or a name`);
    if (typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd) || p.tvl_usd < 0) throw new SnapshotError(`snapshot.json's protocol ${i} lacks a TVL`);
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
  const watchlist = o.watchlist as string[];
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist };
}
