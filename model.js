/**
 * model.js — pure calculation engine.
 *
 * No DOM, no globals, no I/O: every export is a constant or a pure function,
 * so the whole model can be read (and unit-tested) on its own.
 *
 * All rates are ILLUSTRATIVE. They are calibrated to make the presets
 * instructive, not to reproduce any vendor's price list. Override them in the
 * rate-card panel, or edit DEFAULT_RATES below.
 */

export const MONTHS = 12;

/* ── Illustrative rate card ─────────────────────────────────────────────── */

/**
 * List price per unit, by model tier.
 *   text  — $ per 1M tokens, one blended rate across input, output and
 *           reasoning tokens (the frontier tier is a reasoning model)
 *   audio — $ per realtime minute
 *   video — $ per hour of video / vision analysed
 */
export const DEFAULT_RATES = Object.freeze({
  textFrontier: 15,
  textFast: 2,
  audioFrontier: 0.09,
  audioFast: 0.03,
  videoFrontier: 2.5,
  videoFast: 0.6,
});

/** Share of each workload's cost that is repeatable context, so can be cached. */
export const CACHEABLE_SHARE = Object.freeze({ text: 0.6, audio: 0.25, video: 0.3 });

/** Discount applied to a cacheable unit when it hits the prompt cache. */
export const CACHE_DISCOUNT = 0.75;

/** Seat and API adoption added by each business unit beyond the first. */
export const ADOPTION_PER_ADDED_UNIT = 0.35;

/**
 * Year-1 utilization bands for a pool that lasts the year. Exhausting the pool
 * overrides them: see `riskStatus`.
 */
export const BANDS = Object.freeze({ healthy: 0.75, expansion: 0.95 });

/* ── Input schema: the single source of truth for limits, steps, defaults ── */

export const FIELDS = Object.freeze({
  seats: { min: 50, max: 5000, step: 10 },
  seatPrice: { min: 30, max: 100, step: 1 },
  commit: { min: 5000, max: 250000, step: 500 },
  overage: { min: 1.05, max: 1.4, step: 0.05 },
  term: { options: [12, 24, 36] },
  text: { min: 10, max: 10000, step: 10 },
  audio: { min: 0, max: 500000, step: 1000 },
  video: { min: 0, max: 10000, step: 50 },
  routing: { min: 0, max: 85, step: 1 },
  caching: { min: 0, max: 80, step: 1 },
  spike: { min: 1, max: 4, step: 0.1 },
  spikeMonth: { min: 2, max: 10, step: 1 },
  units: { options: [1, 2, 3] },
  textFrontier: { min: 0, max: 200, step: 0.01 },
  textFast: { min: 0, max: 200, step: 0.01 },
  audioFrontier: { min: 0, max: 5, step: 0.001 },
  audioFast: { min: 0, max: 5, step: 0.001 },
  videoFrontier: { min: 0, max: 100, step: 0.01 },
  videoFast: { min: 0, max: 100, step: 0.01 },
});

/** Each fast-tier rate is capped at the frontier rate it is routed away from. */
const TIER_PAIRS = [
  ['textFast', 'textFrontier'],
  ['audioFast', 'audioFrontier'],
  ['videoFast', 'videoFrontier'],
];

export const DEFAULT_PRESET = 'streaming';

export const PRESETS = Object.freeze({
  streaming: {
    name: 'Streaming & Media Network',
    inputs: {
      seats: 500, seatPrice: 60, commit: 18000, overage: 1.25, term: 12,
      text: 360, audio: 45000, video: 3200, routing: 55, caching: 40,
      spike: 2.8, spikeMonth: 4, units: 2,
    },
  },
  'digital-native': {
    name: 'Digital-Native Scale-Up',
    inputs: {
      seats: 300, seatPrice: 60, commit: 35000, overage: 1.25, term: 12,
      text: 2100, audio: 20000, video: 400, routing: 60, caching: 45,
      spike: 2.2, spikeMonth: 5, units: 3,
    },
  },
  'broadcast-ops': {
    name: 'Live Venue & Broadcast Ops',
    inputs: {
      seats: 150, seatPrice: 65, commit: 22000, overage: 1.2, term: 24,
      text: 750, audio: 35000, video: 2400, routing: 50, caching: 35,
      spike: 1.8, spikeMonth: 6, units: 2,
    },
  },
  'enterprise-rollout': {
    name: 'Multi-Unit Enterprise Rollout',
    inputs: {
      seats: 1500, seatPrice: 55, commit: 50000, overage: 1.2, term: 24,
      text: 2900, audio: 60000, video: 500, routing: 65, caching: 50,
      spike: 1.6, spikeMonth: 5, units: 3,
    },
  },
});

/* ── Input handling ─────────────────────────────────────────────────────── */

/** Clamp to the field's range and snap to its step. Bad input → fallback. */
export function sanitizeField(key, raw, fallback) {
  const field = FIELDS[key];
  const text = String(raw ?? '').trim();
  const value = Number(text);
  if (text === '' || !Number.isFinite(value)) return fallback;
  if (field.options) return field.options.includes(value) ? value : fallback;

  const clamped = Math.min(field.max, Math.max(field.min, value));
  const snapped = field.min + Math.round((clamped - field.min) / field.step) * field.step;
  return Number(Math.min(field.max, snapped).toFixed(3)); // drop float dust (1.2000000000000002)
}

export function presetInputs(presetId) {
  return { ...PRESETS[presetId].inputs, ...DEFAULT_RATES };
}

/** Merge raw values over a base state; anything invalid keeps the base value. */
export function normalizeInputs(raw, base) {
  const inputs = {};
  for (const key of Object.keys(FIELDS)) inputs[key] = sanitizeField(key, raw[key], base[key]);
  for (const [fast, frontier] of TIER_PAIRS) inputs[fast] = Math.min(inputs[fast], inputs[frontier]);
  return inputs;
}

/** `?preset=streaming&seats=750` → { presetId, inputs }. Unknown keys are ignored. */
export function parseQuery(search) {
  const params = new URLSearchParams(search);
  const requested = params.get('preset');
  const presetId = Object.hasOwn(PRESETS, requested ?? '') ? requested : DEFAULT_PRESET;
  return { presetId, inputs: normalizeInputs(Object.fromEntries(params), presetInputs(presetId)) };
}

/** Inverse of parseQuery: the preset plus only the fields that differ from it. */
export function buildQuery(presetId, inputs) {
  const params = new URLSearchParams({ preset: presetId });
  const base = presetInputs(presetId);
  for (const key of Object.keys(FIELDS)) {
    if (inputs[key] !== base[key]) params.set(key, String(inputs[key]));
  }
  return `?${params}`;
}

/* ── Forecast ───────────────────────────────────────────────────────────── */

/**
 * Cost per unit after routing and caching:
 *
 *   blended   = (1 − routing) × frontier + routing × fast
 *   effective = blended × (1 − hitRate × cacheableShare × cacheDiscount)
 */
export function effectiveRate(frontier, fast, routing, hitRate, cacheableShare) {
  // Equal tier prices must give exactly zero routing savings.
  const blended = frontier - routing * (frontier - fast);
  return blended * (1 - hitRate * cacheableShare * CACHE_DISCOUNT);
}

/** Month-1 inference cost at rate card: frontier-only vs. routed + cached. */
export function monthlyInferenceCost(inputs) {
  const routing = inputs.routing / 100;
  const hitRate = inputs.caching / 100;
  const workloads = [
    [inputs.text, inputs.textFrontier, inputs.textFast, CACHEABLE_SHARE.text],
    [inputs.audio, inputs.audioFrontier, inputs.audioFast, CACHEABLE_SHARE.audio],
    [inputs.video, inputs.videoFrontier, inputs.videoFast, CACHEABLE_SHARE.video],
  ];
  let naive = 0;
  let optimized = 0;
  for (const [volume, frontier, fast, cacheable] of workloads) {
    naive += volume * frontier;
    optimized += volume * effectiveRate(frontier, fast, routing, hitRate, cacheable);
  }
  return { naive, optimized };
}

/**
 * Added units phase in linearly: none of their adoption in Month 1, all of it
 * by Month 12. Two units therefore run from 1.00x to 1.35x across the year.
 */
export function adoptionFactor(month, units) {
  return phasedQuantity(1, month, units);
}

// Multiply by the integer percentage before dividing so a half seat rounds up.
function phasedQuantity(quantity, month, units) {
  const scale = 100 * (MONTHS - 1);
  const increase = Math.round(100 * ADOPTION_PER_ADDED_UNIT) * (units - 1) * (month - 1);
  return quantity * (scale + increase) / scale;
}

// Remove floating-point noise at contractual boundaries without rounding usage to dollars.
function snapBoundary(value, boundary) {
  return Math.abs(value - boundary) <= 16 * Number.EPSILON * boundary ? boundary : value;
}

const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

/**
 * Worst case first: a pool that runs out is a breach whatever the average says,
 * so a "Healthy" pill can never sit beside an exhaustion badge.
 */
export function riskStatus(utilization, exhaustionMonth) {
  if (exhaustionMonth !== null) return { id: 'breach', label: 'Breach / Restructure Risk' };
  if (utilization < BANDS.healthy) return { id: 'under', label: 'Under-Utilized' };
  if (utilization <= BANDS.expansion) return { id: 'healthy', label: 'Healthy' };
  return { id: 'expansion', label: 'Expansion Ready' };
}

/**
 * Twelve-month forecast on an annual drawdown pool. Commercial assumptions:
 *   • the pool is 12 × the monthly commit; usage draws it down in order, so a
 *     quiet month carries its balance forward to a busy one
 *   • usage bills at list × the overage multiplier only once the pool is empty
 *   • any balance left after Month 12 expires, and is charged to that month
 *   • the traffic spike is a sustained step change, held through Month 12
 *   • expansion seats bill at the contracted seat price as they activate
 */
export function forecast(inputs) {
  const base = monthlyInferenceCost(inputs);
  const contractedSeats = inputs.seats * inputs.seatPrice;
  const annualCommit = inputs.commit * MONTHS;
  let cumulativeUsage = 0;

  const months = Array.from({ length: MONTHS }, (_, index) => {
    const month = index + 1;
    const adoption = adoptionFactor(month, inputs.units);
    const demand = adoption * (month >= inputs.spikeMonth ? inputs.spike : 1);
    const activeSeats = Math.round(phasedQuantity(inputs.seats, month, inputs.units));
    const seatSpend = activeSeats * inputs.seatPrice;
    const usage = snapBoundary(base.optimized * demand, inputs.commit);

    const poolBefore = Math.max(0, annualCommit - cumulativeUsage);
    cumulativeUsage = snapBoundary(cumulativeUsage + usage, annualCommit);
    const poolRemaining = Math.max(0, annualCommit - cumulativeUsage);
    const committedUsage = poolBefore - poolRemaining;
    // Only the part of the month that the pool could not cover bills as overage.
    const overageUsage = cumulativeUsage > annualCommit ? usage - committedUsage : 0;
    const overage = overageUsage * inputs.overage;
    const expiredCommit = month === MONTHS ? poolRemaining : 0;

    return {
      month,
      activeSeats,
      seatSpend,
      usage,
      naiveUsage: snapBoundary(base.naive * demand, inputs.commit),
      cumulativeUsage,
      poolUsed: cumulativeUsage / annualCommit,
      poolRemaining,
      committedUsage,
      expiredCommit,
      overage,
      total: seatSpend + committedUsage + expiredCommit + overage,
    };
  });

  const committedRunRate = contractedSeats + inputs.commit;
  const usage = cumulativeUsage;
  const naiveUsage = sum(months, 'naiveUsage');
  const utilization = Object.values(BANDS).reduce(snapBoundary, usage / annualCommit);
  const savings = naiveUsage - sum(months, 'usage');
  const exhaustionMonth = months.find((row) => row.cumulativeUsage > annualCommit)?.month ?? null;

  return {
    months,
    committedRunRate,
    committedAcv: committedRunRate * MONTHS,
    committedTcv: committedRunRate * inputs.term,
    annualCommit,
    totalSpend: sum(months, 'total'),
    overageSpend: sum(months, 'overage'),
    expansionSeatSpend: sum(months, 'seatSpend') - contractedSeats * MONTHS,
    unusedCommit: months[MONTHS - 1].poolRemaining,
    usage,
    naiveUsage,
    savings,
    savingsPct: naiveUsage > 0 ? savings / naiveUsage : 0,
    utilization,
    naiveUtilization: naiveUsage / annualCommit,
    exhaustionMonth,
    status: riskStatus(utilization, exhaustionMonth),
    finalMonth: months[MONTHS - 1],
  };
}

/* ── Commercial recommendation ──────────────────────────────────────────── */

/** What a year of API usage costs against a pool, at a given overage multiplier. */
function apiBill(usage, pool, multiplier) {
  return pool + Math.max(0, usage - pool) * multiplier;
}

/**
 * Cheapest monthly commit for the buyer, searching away from the current one in
 * $500 steps. `direction` is +1 for a step-up and −1 for a right-size. Keeps the
 * current commit on ties and never leaves the adjustable commit range.
 */
function bestCommit({ usage, current, multiplier, direction, poolFor }) {
  let best = { commit: current, spend: apiBill(usage, poolFor(current), multiplier) };
  const { min, max, step } = FIELDS.commit;
  for (let commit = current + direction * step; commit >= min && commit <= max; commit += direction * step) {
    const spend = apiBill(usage, poolFor(commit), multiplier);
    if (spend < best.spend - 1e-6) best = { commit, spend };
  }
  return best;
}

/** What the seller asks for in return: a longer term first, then another unit. */
function concession({ term, units }) {
  if (term < 36) return `a ${term + 12}-month term`;
  if (units < 3) return `adding business unit ${units + 1} to the agreement`;
  return 'an early 36-month renewal';
}

const annualPool = (commit) => commit * MONTHS;

/**
 * The commercial move for each status, always priced from the buyer's side:
 *
 *   breach    → step-up:    enlarge this year's pool before it runs out
 *   expansion → next-year:  size Year 2 to the Month 12 run-rate
 *   under     → right-size: lower the commit for Months 7–12 only
 *   healthy   → hold
 *
 * Step-ups also take 0.10x off the overage multiplier (floor 1.05x). Today's
 * commit is always a candidate, so `buyerSavings` is never negative; if nothing
 * beats it the play is `hold` and `newCommit` is null.
 */
export function recommendRestructure(inputs, result) {
  const { commit, overage } = inputs;
  const ask = concession(inputs);
  const newOverage = Math.max(FIELDS.overage.min, Number((overage - 0.1).toFixed(2)));
  const hold = { play: 'hold', ask, newOverage, newCommit: null, buyerSavings: 0 };

  if (result.status.id === 'healthy') return hold;

  if (result.status.id === 'under') {
    // Months 1–6 are already billed at the current commit; only the rest can change.
    const half = MONTHS / 2;
    const poolFor = (candidate) => half * commit + half * candidate;
    const best = bestCommit({ usage: result.usage, current: commit, multiplier: overage, direction: -1, poolFor });
    if (best.commit === commit) return hold;
    return {
      ...hold,
      play: 'right-size',
      newOverage: overage,
      newCommit: best.commit,
      buyerSavings: apiBill(result.usage, result.annualCommit, overage) - best.spend,
    };
  }

  const isBreach = result.status.id === 'breach';
  const usage = isBreach ? result.usage : result.finalMonth.usage * MONTHS;
  const best = bestCommit({ usage, current: commit, multiplier: newOverage, direction: 1, poolFor: annualPool });
  if (best.commit === commit) return hold;
  return {
    ...hold,
    play: isBreach ? 'step-up' : 'next-year',
    newCommit: best.commit,
    addedAcv: annualPool(best.commit - commit),
    buyerSavings: apiBill(usage, result.annualCommit, overage) - best.spend,
  };
}

/* ── Formatting ─────────────────────────────────────────────────────────── */

const usdFormat = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 0,
});
const numberFormat = new Intl.NumberFormat('en-US');

export const usd = (value) => usdFormat.format(Math.round(value) || 0);
export const pct = (ratio) => `${Math.round(ratio * 100)}%`;

/** Whole percent, unless rounding would appear to cross a status threshold: 74.6%, 100.2%. */
export function bandPct(ratio) {
  const rounded = Math.round(ratio * 100) / 100;
  const faithful = [BANDS.healthy, BANDS.expansion, 1]
    .every((edge) => Math.sign(ratio - edge) === Math.sign(rounded - edge));
  return faithful ? pct(ratio) : `${(ratio * 100).toFixed(1)}%`;
}

export const count = (value) => numberFormat.format(value);
export const times = (value, digits = 2) => `${value.toFixed(digits)}x`;

/* ── Executive narrative ────────────────────────────────────────────────── */

function timingBullet(inputs, result) {
  const { status, exhaustionMonth, unusedCommit } = result;
  const pool = `${usd(result.annualCommit)} annual pool`;
  const drawn = `Usage draws down ${bandPct(result.utilization)} of the ${pool}`;

  if (status.id === 'breach') {
    const left = MONTHS - exhaustionMonth;
    const timing = left === 0 ? 'the final month' : `${left} month${left > 1 ? 's' : ''} before year-end`;
    return {
      title: `Commit exhausted in Month ${exhaustionMonth}`,
      text: `Cumulative usage passes the ${pool} in Month ${exhaustionMonth}, ${timing}, and finishes Year 1 at `
        + `${bandPct(result.utilization)}. Everything past the pool bills at ${times(inputs.overage)}: `
        + `${usd(result.overageSpend)} of unbudgeted overage.`,
    };
  }
  if (status.id === 'under') {
    const gap = (result.annualCommit * BANDS.healthy - result.usage) / MONTHS;
    return {
      title: 'Adoption gap',
      text: `${drawn}, leaving ${usd(unusedCommit)} to expire after Month ${MONTHS}. `
        + `Reaching the ${pct(BANDS.healthy)} healthy floor takes another ${usd(gap)}/mo of usage.`,
    };
  }
  if (status.id === 'healthy') {
    return {
      title: 'Pool lasts the year',
      text: `${drawn}, with no overage and ${usd(unusedCommit)} of headroom at Month ${MONTHS}.`,
    };
  }
  const runRate = result.finalMonth.usage / inputs.commit;
  return {
    title: 'Pool fully used, no overage',
    text: `${drawn}, with ${usd(unusedCommit)} left at Month ${MONTHS}. `
      + (runRate > 1
        ? `Month ${MONTHS} usage alone runs at ${pct(runRate)} of the monthly commit, so a repeat year would exhaust the pool early.`
        : `Month ${MONTHS} usage stays within the monthly commit, so the pool can absorb a repeat year.`),
  };
}

function restructureBullet(inputs, result) {
  const { play, ask, newOverage, newCommit, buyerSavings, addedAcv } = recommendRestructure(inputs, result);
  const stepDown = newOverage < inputs.overage
    ? `step overage down from ${times(inputs.overage)} to ${times(newOverage)}`
    : `hold overage at the ${times(inputs.overage)} floor`;

  if (play === 'step-up') {
    const deadline = result.exhaustionMonth > 1 ? `Before Month ${result.exhaustionMonth}` : 'At signing';
    return {
      title: 'Restructure ahead of the breach',
      text: `${deadline}, raise the commit from ${usd(inputs.commit)} to ${usd(newCommit)}/mo `
        + `(a ${usd(annualPool(newCommit))} pool) and ${stepDown}, in exchange for ${ask}. `
        + `The buyer pays ${usd(buyerSavings)} less in Year 1; the seller adds ${usd(addedAcv)} of annual commit.`,
    };
  }
  if (play === 'next-year') {
    return {
      title: 'Expand for Year 2',
      text: `For Year 2, raise the commit from ${usd(inputs.commit)} to ${usd(newCommit)}/mo and ${stepDown}, `
        + `in exchange for ${ask}. If usage holds at the Month ${MONTHS} level, the buyer pays ${usd(buyerSavings)} less than `
        + `on current terms; the seller adds ${usd(addedAcv)} of annual commit.`,
    };
  }
  if (result.status.id === 'under') {
    const review = play === 'right-size'
      ? `If demand tracks the forecast, offer ${usd(newCommit)}/mo for Months 7–12 in exchange for ${ask}. `
        + `Unused balance from the first half carries over, so the buyer pays ${usd(buyerSavings)} less in Year 1, net of any overage.`
      : 'No lower commit in the modeled range reduces the Year-1 bill.';
    return {
      title: 'Drive adoption before upselling',
      text: `Use spare capacity for onboarding and review demand after Month 6. ${review}`,
    };
  }

  let next = 'No overage is forecast. Review the commitment if demand changes.';
  if (result.status.id === 'breach') {
    next = newOverage < inputs.overage
      ? `Offer to ${stepDown} in exchange for ${ask}.`
      : 'Overage is already at the modeled floor.';
  }
  return {
    title: 'Protect the commit',
    text: `Keep the commit at ${usd(inputs.commit)}/mo within the modeled range. ${next}`,
  };
}

function economicsBullet(inputs, result) {
  if (result.savings === 0) {
    return {
      title: 'No rate-card savings',
      text: `At ${inputs.routing}% routing and ${inputs.caching}% cache hits, both scenarios cost `
        + `${usd(result.usage)} a year. Check tier prices and cache eligibility.`,
    };
  }
  return {
    title: 'Unit economics for the CTO and CFO',
    text: `Routing ${inputs.routing}% of traffic to the fast tier with a ${inputs.caching}% cache hit rate cuts annual `
      + `inference from ${usd(result.naiveUsage)} to ${usd(result.usage)}, saving ${usd(result.savings)} `
      + `(${pct(result.savingsPct)}). Without both, usage would reach ${pct(result.naiveUtilization)} of the annual pool.`,
  };
}

/** Three executive bullets: timing, commercial play, unit economics. */
export function buildPlaybook(inputs, result) {
  return [timingBullet(inputs, result), restructureBullet(inputs, result), economicsBullet(inputs, result)];
}

/** One line per input group; shared by the printed sheet and the memo. */
export function summarizeInputs(inputs) {
  return [
    ['Commercial', `${count(inputs.seats)} seats at ${usd(inputs.seatPrice)}/mo, ${usd(inputs.commit)}/mo API commit (${usd(annualPool(inputs.commit))} annual pool), `
      + `${times(inputs.overage)} overage, ${inputs.term}-month term`],
    ['Workload', `${count(inputs.text)}M text tokens, ${count(inputs.audio)} audio minutes, `
      + `${count(inputs.video)} video hours per month`],
    ['Optimization', `${inputs.routing}% routed to fast tier, ${inputs.caching}% cache hit rate`],
    ['Stress test', `${times(inputs.spike, 1)} sustained traffic spike from Month ${inputs.spikeMonth}, `
      + `${inputs.units} business unit${inputs.units > 1 ? 's' : ''}`],
  ];
}

export const DISCLAIMER = 'Illustrative enterprise AI rate-card model — adjust inputs to any vendor\'s published pricing.';

/** Plain-text deal memo for the clipboard. */
export function buildMemo(scenarioName, inputs, result, url) {
  return [
    'ENTERPRISE AI DEAL SUMMARY',
    `Scenario: ${scenarioName}`,
    '',
    'DEAL STRUCTURE',
    ...summarizeInputs(inputs).map(([label, value]) => `- ${label}: ${value}`),
    '',
    'YEAR-1 FORECAST',
    `- Committed ACV: ${usd(result.committedAcv)} (${inputs.term}-month TCV ${usd(result.committedTcv)})`,
    `- Projected total spend: ${usd(result.totalSpend)} (overage ${usd(result.overageSpend)}, expansion seats ${usd(result.expansionSeatSpend)})`,
    `- Routing + caching savings: ${usd(result.savings)} (${pct(result.savingsPct)} vs. frontier-only)`,
    `- Commit utilization: ${bandPct(result.utilization)} (${result.status.label})`,
    `- Commit exhaustion: ${result.exhaustionMonth ? `Month ${result.exhaustionMonth}` : 'none in Year 1'}`,
    '',
    'DEAL-DESK PLAYBOOK',
    ...buildPlaybook(inputs, result).map(({ title, text }, index) => `${index + 1}. ${title}. ${text}`),
    '',
    `Live scenario: ${url}`,
    DISCLAIMER,
  ].join('\n');
}
