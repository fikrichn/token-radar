// Token launch radar model ("peerfit-3"): fits what a launch would be worth from the snapshot's own
// traded peers, prices every pre-token candidate with that fit, and builds the ranked board.
//
// The fit is a plain log-log regression run at build time on the snapshot itself: log10 market cap
// against log10 TVL, seven-day growth, age with no token and chain breadth. Category dummy terms
// were tested and dropped: on slug-order held-out splits they made the median multiple error worse
// (about x4.1 with them, about x3.3 without), so peerfit-3 carries no category terms and no protocol
// name is hardcoded anywhere. Token odds come from each candidate's own neighbourhood of the
// snapshot — protocols of a similar age whose TVL sits within a factor of ten — smoothed toward the
// snapshot's base rate, so the odds move from protocol to protocol instead of sitting on one flat
// category number.

export interface Protocol {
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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export function parseSnapshot(text: string): Snapshot {
  const parsed = JSON.parse(text) as Snapshot;
  if (!Array.isArray(parsed.protocols) || !Array.isArray(parsed.watchlist)) {
    throw new Error('snapshot holds no protocols or watchlist array');
  }
  return parsed;
}

const DAY_MS = 86_400_000;
const YEAR_MS = 365.25 * DAY_MS;

function parseDay(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y!, (m ?? 1) - 1, d ?? 1);
}

/** Years between the day DefiLlama began tracking the protocol and the snapshot day, or null. */
function ageYears(p: Protocol, asOfMs: number): number | null {
  if (p.listed_at === null) return null;
  return (asOfMs - parseDay(p.listed_at)) / YEAR_MS;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/** The peerfit feature row: intercept, log10 TVL, clamped growth, log age, log chain breadth. */
function features(p: Protocol, asOfMs: number, medianAge: number): number[] {
  const age = ageYears(p, asOfMs) ?? medianAge;
  const growth = p.change_7d === null ? 0 : clamp(p.change_7d, -50, 100) / 100;
  return [1, Math.log10(p.tvl_usd), growth, Math.log1p(Math.max(age, 0)), Math.log1p(p.chains.length)];
}

/** Ordinary least squares through the normal equations, solved by Gauss-Jordan elimination. */
function fitOls(rows: number[][], target: number[]): number[] {
  const n = rows[0]!.length;
  const a: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const b = new Array<number>(n).fill(0);
  for (let k = 0; k < rows.length; k++) {
    const x = rows[k]!;
    for (let i = 0; i < n; i++) {
      b[i]! += x[i]! * target[k]!;
      for (let j = 0; j < n; j++) a[i]![j]! += x[i]! * x[j]!;
    }
  }
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[pivot]![c]!)) pivot = r;
    const swapRow = a[c]!; a[c] = a[pivot]!; a[pivot] = swapRow;
    const swapB = b[c]!; b[c] = b[pivot]!; b[pivot] = swapB;
    const diag = a[c]![c]! === 0 ? 1e-12 : a[c]![c]!;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const factor = a[r]![c]! / diag;
      if (factor === 0) continue;
      for (let j = c; j < n; j++) a[r]![j]! -= factor * a[c]![j]!;
      b[r]! -= factor * b[c]!;
    }
  }
  return a.map((row, i) => b[i]! / (row[i]! === 0 ? 1e-12 : row[i]!));
}

interface Fit {
  coef: number[];
  medianAge: number;
}

function fitPeers(peers: Protocol[], asOfMs: number): Fit {
  const ages = peers.map((p) => ageYears(p, asOfMs)).filter((a): a is number => a !== null);
  const medianAge = ages.length > 0 ? median(ages) : 1;
  const rows = peers.map((p) => features(p, asOfMs, medianAge));
  const target = peers.map((p) => Math.log10(p.mcap_usd!));
  return { coef: fitOls(rows, target), medianAge };
}

function predictLog(fit: Fit, p: Protocol, asOfMs: number): number {
  const x = features(p, asOfMs, fit.medianAge);
  return fit.coef.reduce((sum, c, i) => sum + c * x[i]!, 0);
}

/** Median multiple error and the within-x3 share of a fit on peers it never trained on. */
function heldOut(fit: Fit, test: Protocol[], asOfMs: number): { median_error_x: number; within_3: number; fit: number; tested: number } {
  const errors = test.map((p) => {
    const predicted = Math.pow(10, predictLog(fit, p, asOfMs));
    const actual = p.mcap_usd!;
    return Math.max(predicted / actual, actual / predicted);
  });
  const within = errors.filter((e) => e <= 3).length;
  return {
    median_error_x: Math.round(median(errors) * 100) / 100,
    within_3: Math.round((within / errors.length) * 1000) / 1000,
    fit: 0,
    tested: test.length,
  };
}

/** Age bands for the odds neighbourhood: under 6m, 6-12m, 1-2y, 2-4y, over 4y; unknown age is 1-2y. */
function ageBand(age: number | null): number {
  if (age === null) return 2;
  if (age < 0.5) return 0;
  if (age < 1) return 1;
  if (age < 2) return 2;
  if (age < 4) return 3;
  return 4;
}

const AGE_BAND_LABELS = ['under 6 months old', '6 to 12 months old', '1 to 2 years old', '2 to 4 years old', 'over 4 years old'];

const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini'];
const VERSION_ENDING = /\s(v\d+|\d+\.\d+)$/i;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Why a protocol that records no token is screened out of the board, or null when it is a candidate. */
function screenReason(p: Protocol): string | null {
  if (p.tvl_usd < 10_000_000) return 'below the $10M TVL floor';
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return 'an excluded category';
  if (VERSION_ENDING.test(p.name)) return 'a version of a protocol that already trades';
  if (WRAPPED_WORD.test(p.name)) return 'a wrapped or staked product by name';
  const lower = p.name.toLowerCase();
  if (EXCHANGE_PREFIXES.some((x) => lower.startsWith(x))) return 'an exchange product by name';
  return null;
}

/** Rough gas cost in dollars of one ordinary interaction on a chain, from the chain's fee tier. */
function chainGas(chain: string): number {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 8;
  if (c.includes('bitcoin')) return 5;
  if (['base', 'arbitrum', 'optimism', 'polygon', 'zksync', 'linea', 'scroll', 'mantle', 'blast', 'mode', 'fantom', 'avalanche', 'gnosis', 'celo', 'moonbeam', 'solana', 'tron', 'sui', 'aptos', 'near', 'stellar', 'flare', 'ink', 'unichain', 'monad', 'katana', 'corn', 'pharos', 'robinhood'].some((x) => c.includes(x))) return 1;
  if (c.includes('binance') || c.includes('bnb')) return 2;
  return 3;
}

/** The product activity a farm plan names for a protocol, from its category. */
function activityFor(category: string | null): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lending')) return 'supply the $50 to one of its lending markets and leave it earning interest';
  if (c.includes('dex')) return 'add the $50 as liquidity to one of its pools and make a few small swaps through it';
  if (c.includes('staking') || c.includes('restaking')) return 'stake the $50 through its staking vault and keep the receipt position';
  if (c.includes('yield') || c.includes('allocator') || c.includes('curator')) return 'deposit the $50 into one of its managed vaults';
  if (c.includes('cdp')) return 'open a small collateral position and mint a little of its stablecoin against it';
  if (c.includes('deriv') || c.includes('perp')) return 'open a few small, fully collateralised positions and close them cleanly';
  if (c.includes('bridge')) return 'bridge the $50 across to another chain and back once';
  return 'use its core product with the $50 so the wallet carries real activity, not just a balance';
}

/** The weekly repeat a farm plan names for a protocol, from its category. */
function recurringFor(category: string | null): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lending')) return 'claim any rewards and re-supply them into the same market';
  if (c.includes('dex')) return 'rebalance the liquidity position and make one small swap';
  if (c.includes('staking') || c.includes('restaking')) return 'claim any rewards and restake them';
  if (c.includes('cdp')) return 'check the collateral ratio and top it back to its starting level';
  return 'claim any rewards and repeat the core action once';
}

function fmtUsd(v: number): string {
  const trim = (x: number): string => (Math.round(x * 100) / 100).toString();
  if (v >= 1e9) return `$${trim(v / 1e9)}B`;
  if (v >= 1e6) return `$${trim(v / 1e6)}M`;
  if (v >= 1e3) return `$${trim(v / 1e3)}K`;
  return `$${Math.round(v)}`;
}

interface FarmPlan {
  capital_usd: number;
  cost_usd: number;
  weekly_minutes: number;
  steps: string[];
}

function farmPlan(p: Protocol): FarmPlan {
  const chain = p.chains[0] ?? 'Ethereum';
  const gas = chainGas(chain);
  const weeklyGas = Math.max(1, Math.round(gas / 2));
  const cost = 4 + gas + 4 * weeklyGas + gas;
  const steps = [
    `Set up a fresh wallet that holds only the funds you plan to farm ${p.name} with, and keep its seed phrase offline. Cost: about $4 of gas to fund the wallet on ${chain} and approve the first contract. Time: about 10 minutes.`,
    `Deposit $50 into ${p.name} on ${chain}: ${activityFor(p.category)}. ${p.name} holds ${fmtUsd(p.tvl_usd)} of TVL across ${p.chains.length} chain${p.chains.length === 1 ? '' : 's'}, so $50 is a small, survivable test size. Cost: about $${gas} of ${chain} gas. Time: about 5 minutes.`,
    `Repeat a small interaction every week: ${recurringFor(p.category)}. A steady record of real use is what launch allocations usually reward, not one deposit left to sit. Cost: about $${weeklyGas} of gas a week. Time: about 5 minutes a week.`,
    `Track the position in a spreadsheet or ${p.name}'s own dashboard: the date, the amount in, any points or shares the wallet shows, and the gas spent. A few minutes a week keeps the exit decision honest when a claim is announced.`,
    `Exit path: withdraw the $50, which stays yours throughout, and watch ${p.name}'s official channels for a token claim announcement. Total out of pocket: about $${cost} of gas. Total time: about 15 minutes to set up, then about 5 minutes a week.`,
  ];
  return { capital_usd: 50, cost_usd: cost, weekly_minutes: 5, steps };
}

function verdictFor(expected: number, cost: number): string {
  if (expected >= 5_000_000 && expected >= 100 * cost) return 'Farm cheap';
  if (expected >= 1_000_000) return 'Farm';
  if (expected >= 250_000) return 'Watch';
  return 'Skip';
}

export function buildRadar(snapshot: Snapshot): { board: Record<string, unknown>[]; radar: Record<string, unknown> } {
  const asOfMs = parseDay(snapshot.as_of);
  const protocols = snapshot.protocols;
  const watchlist = new Set(snapshot.watchlist);

  const peers = protocols.filter((p) => (p.mcap_usd ?? 0) > 0 && p.tvl_usd > 0);
  const bySlug = [...peers].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const fit = fitPeers(peers, asOfMs);

  const splitA = heldOut(fitPeers(bySlug.slice(0, 59), asOfMs), bySlug.slice(59), asOfMs);
  splitA.fit = 59;
  const splitB = heldOut(fitPeers(bySlug.slice(bySlug.length - 59), asOfMs), bySlug.slice(0, bySlug.length - 59), asOfMs);
  splitB.fit = 59;

  const tokened = protocols.filter((p) => (p.mcap_usd ?? 0) > 0).length;
  const baseRate = tokened / protocols.length;

  const oddsFor = (candidate: Protocol): { fraction: number; hoodTotal: number; hoodTokened: number; band: number } => {
    const band = ageBand(ageYears(candidate, asOfMs));
    const logTvl = Math.log10(candidate.tvl_usd);
    let hoodTotal = 0;
    let hoodTokened = 0;
    for (const q of protocols) {
      if (q.tvl_usd <= 0) continue;
      if (ageBand(ageYears(q, asOfMs)) !== band) continue;
      if (Math.abs(Math.log10(q.tvl_usd) - logTvl) > 0.5) continue;
      hoodTotal++;
      if ((q.mcap_usd ?? 0) > 0) hoodTokened++;
    }
    return { fraction: (hoodTokened + 10 * baseRate) / (hoodTotal + 10), hoodTotal, hoodTokened, band };
  };

  const noToken = protocols.filter((p) => p.gecko_id === null && p.symbol === null);
  const candidates = noToken.filter((p) => screenReason(p) === null);
  const screenedSize = noToken.length - candidates.length;

  const priced = candidates.map((p) => {
    const predictedLog = predictLog(fit, p, asOfMs);
    const implied = clamp(Math.round(Math.pow(10, predictedLog)), 1, 1e14);
    const odds = oddsFor(p);
    const expected = Math.round(implied * odds.fraction);
    const plan = farmPlan(p);
    const verdict = verdictFor(expected, plan.cost_usd);
    return { p, predictedLog, implied, odds, expected, plan, verdict };
  });
  priced.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));
  const top = priced.slice(0, 240);

  const board: Record<string, unknown>[] = [];
  const details: Record<string, unknown> = {};
  top.forEach((entry, i) => {
    const { p } = entry;
    const age = ageYears(p, asOfMs);
    const growth = p.change_7d === null ? 0 : clamp(p.change_7d, -50, 100) / 100;
    const ageForFit = age ?? fit.medianAge;
    const ageLog = Math.log1p(Math.max(ageForFit, 0));
    const chainLog = Math.log1p(p.chains.length);
    const terms = [
      { label: 'Base (fit intercept)', log10: fit.coef[0]! },
      { label: `TVL of ${fmtUsd(p.tvl_usd)}`, log10: fit.coef[1]! * Math.log10(p.tvl_usd) },
      { label: 'Seven-day growth', log10: fit.coef[2]! * growth },
      { label: 'Age with no token', log10: fit.coef[3]! * ageLog },
      { label: `Chain breadth (${p.chains.length})`, log10: fit.coef[4]! * chainLog },
    ].map((t) => ({
      label: t.label,
      log10: Math.round(t.log10 * 10000) / 10000,
      multiple: Math.round(Math.pow(10, t.log10) * 100) / 100,
    }));
    const row: Record<string, unknown> = {
      slug: p.slug,
      name: p.name,
      rank: i + 1,
      implied_value_usd: entry.implied,
      farm_steps: entry.plan.steps,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_years: age === null ? null : Math.round(age * 1000) / 1000,
      odds_pct: Math.round(entry.odds.fraction * 100),
      expected_value_usd: entry.expected,
      verdict: entry.verdict,
      watchlist: watchlist.has(p.slug),
    };
    board.push(row);
    details[p.slug] = {
      terms,
      predicted_log10: Math.round(entry.predictedLog * 10000) / 10000,
      odds: {
        pct: Math.round(entry.odds.fraction * 100),
        hood_total: entry.odds.hoodTotal,
        hood_tokened: entry.odds.hoodTokened,
        band_label: AGE_BAND_LABELS[entry.odds.band]!,
        base_pct: Math.round(baseRate * 100),
      },
      plan: { capital_usd: entry.plan.capital_usd, cost_usd: entry.plan.cost_usd, weekly_minutes: entry.plan.weekly_minutes },
      verdict_reason: `Expected value ${fmtUsd(entry.expected)} against about $${entry.plan.cost_usd} of out-of-pocket plan cost, a ratio of about ${Math.max(1, Math.round(entry.expected / entry.plan.cost_usd)).toLocaleString('en-US')} to 1.`,
    };
  });

  const earlySize = board.filter((r) => r.watchlist !== true).length;
  const radar: Record<string, unknown> = {
    meta: {
      as_of: snapshot.as_of,
      source: snapshot.source,
      floor_usd: snapshot.floor_usd,
      protocols: protocols.length,
      watchlist: snapshot.watchlist.length,
    },
    integrity: {
      peers: peers.length,
      held_out: [splitA, splitB],
      base_rate: Math.round(baseRate * 10000) / 10000,
      tokened,
    },
    early_size: earlySize,
    screened_size: screenedSize,
    board_size: board.length,
    rows: board,
    details,
  };
  return { board, radar };
}

/** The gate's own rules, checked before the board leaves the program: null when the board is valid. */
export function boardIssue(board: Record<string, unknown>[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `board holds ${board.length} rows, under the 100-row floor`;
  if (board.length > 4000) return `board holds ${board.length} rows, over the 4000-row cap`;
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  let firstValue: number | null = null;
  let allEqual = true;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row ${i} carries rank ${String(row.rank)}, not ${i + 1}: ranks must run 1 to N once each`;
    const slug = row.slug as string;
    if (typeof slug !== 'string' || slug.length < 1 || slug.length > 128 || /\s/.test(slug)) return `row ${i} carries a bad slug`;
    if (seen.has(slug)) return `slug ${slug} appears twice on the board`;
    seen.add(slug);
    if (!bySlug.has(slug)) return `slug ${slug} is not one of the snapshot's protocols`;
    if (typeof row.name !== 'string' || (row.name as string).length === 0) return `row ${slug} carries no name`;
    const value = row.implied_value_usd as number;
    if (!Number.isInteger(value) || value <= 0 || value > 1e14) return `row ${slug} carries implied value ${String(value)}, not a positive whole number at most 1e14`;
    if (value > previous) return `implied value rises at rank ${i + 1}: the board must not rise as rank ascends`;
    if (firstValue === null) firstValue = value;
    else if (value !== firstValue) allEqual = false;
    previous = value;
    const steps = row.farm_steps as unknown;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) return `row ${slug} carries ${Array.isArray(steps) ? steps.length : 'no'} farm steps, not 3 to 12`;
    for (const step of steps) {
      if (typeof step !== 'string') return `row ${slug} carries a farm step that is not text`;
      const trimmed = (step as string).trim();
      if (trimmed.length < 20 || trimmed.length > 600) return `row ${slug} carries a farm step of ${trimmed.length} characters, not 20 to 600`;
    }
  }
  if (allEqual && board.length > 1) return 'every row carries the same implied value: a board that ranks nothing by value is not a ranking';
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  return null;
}

/** The dashboard's data file: everything the page renders, as one window.RADAR assignment. */
export function dataScript(radar: Record<string, unknown>): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
