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
 *           reasoning tokens (weighted toward reasoning-heavy work)
 *   audio — $ per realtime minute
 *   video — $ per hour of video / vision analysed
 */
export const DEFAULT_RATES = Object.freeze({
  textFrontier: 45,
  textFast: 6,
  audioFrontier: 0.1,
  audioFast: 0.03,
  videoFrontier: 1.8,
  videoFast: 0.45,
});

/** Share of each workload's cost that is repeatable context, so can be cached. */
export const CACHEABLE_SHARE = Object.freeze({ text: 0.6, audio: 0.25, video: 0.3 });

/** Discount applied to a cacheable unit when it hits the prompt cache. */
export const CACHE_DISCOUNT = 0.75;

/** Seat and API adoption added by each business unit beyond the first. */
export const ADOPTION_PER_ADDED_UNIT = 0.35;

/** Annual commit-utilization thresholds that drive the status pill. */
export const HEALTHY_BAND = Object.freeze({ min: 0.85, max: 1.15 });

/* ── Input schema: the single source of truth for limits, steps, defaults ── */

export const FIELDS = Object.freeze({
  seats: { min: 50, max: 5000, step: 10 },
  seatPrice: { min: 30, max: 100, step: 1 },
  commit: { min: 5000, max: 250000, step: 500 },
  overage: { min: 1.05, max: 1.4, step: 0.05 },
  term: { options: [12, 24, 36] },
  text: { min: 10, max: 2000, step: 10 },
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
      text: 180, audio: 45000, video: 3200, routing: 55, caching: 40,
      spike: 2.8, spikeMonth: 4, units: 2,
    },
  },
  'digital-native': {
    name: 'Digital-Native Scale-Up',
    inputs: {
      seats: 300, seatPrice: 60, commit: 35000, overage: 1.25, term: 12,
      text: 850, audio: 20000, video: 400, routing: 60, caching: 45,
      spike: 2.2, spikeMonth: 5, units: 3,
    },
  },
  'broadcast-ops': {
    name: 'Live Venue & Broadcast Ops',
    inputs: {
      seats: 150, seatPrice: 65, commit: 22000, overage: 1.2, term: 24,
      text: 300, audio: 35000, video: 2400, routing: 50, caching: 35,
      spike: 1.8, spikeMonth: 6, units: 2,
    },
  },
  'enterprise-rollout': {
    name: 'Multi-Unit Enterprise Rollout',
    inputs: {
      seats: 1500, seatPrice: 55, commit: 50000, overage: 1.2, term: 24,
      text: 1100, audio: 60000, video: 500, routing: 65, caching: 50,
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

/** Usage above the monthly commit bills at list × the overage multiplier. */
const overageCharge = (usage, commit, multiplier) => Math.max(0, usage - commit) * multiplier;

const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

export function utilizationStatus(utilization) {
  if (utilization < HEALTHY_BAND.min) return { id: 'under', label: 'Under-Utilized · Drive Adoption' };
  if (utilization <= HEALTHY_BAND.max) return { id: 'healthy', label: 'Healthy Commit Band' };
  return { id: 'breach', label: 'Restructure / Expansion Trigger' };
}

/**
 * Twelve-month forecast. Commercial assumptions:
 *   • the API commit is take-or-pay and trues up monthly (no rollover)
 *   • the spike is a step change held through Month 12 — the conservative case
 *   • expansion seats bill at the contracted seat price as they activate
 */
export function forecast(inputs) {
  const base = monthlyInferenceCost(inputs);
  const contractedSeats = inputs.seats * inputs.seatPrice;

  const months = Array.from({ length: MONTHS }, (_, index) => {
    const month = index + 1;
    const adoption = adoptionFactor(month, inputs.units);
    const demand = adoption * (month >= inputs.spikeMonth ? inputs.spike : 1);
    const activeSeats = Math.round(phasedQuantity(inputs.seats, month, inputs.units));
    const seatSpend = activeSeats * inputs.seatPrice;
    const usage = snapBoundary(base.optimized * demand, inputs.commit);
    const overage = overageCharge(usage, inputs.commit, inputs.overage);
    return {
      month,
      activeSeats,
      seatSpend,
      usage,
      naiveUsage: snapBoundary(base.naive * demand, inputs.commit),
      utilization: usage / inputs.commit,
      committedUsage: Math.min(usage, inputs.commit),
      unusedCommit: Math.max(0, inputs.commit - usage),
      overage,
      total: seatSpend + inputs.commit + overage,
    };
  });

  const annualCommit = inputs.commit * MONTHS;
  const committedRunRate = contractedSeats + inputs.commit;
  const usage = sum(months, 'usage');
  const naiveUsage = sum(months, 'naiveUsage');
  const utilization = snapBoundary(snapBoundary(usage / annualCommit, HEALTHY_BAND.min), HEALTHY_BAND.max);
  const savings = naiveUsage - usage;

  return {
    months,
    committedRunRate,
    committedAcv: committedRunRate * MONTHS,
    committedTcv: committedRunRate * inputs.term,
    annualCommit,
    totalSpend: sum(months, 'total'),
    overageSpend: sum(months, 'overage'),
    expansionSeatSpend: sum(months, 'seatSpend') - contractedSeats * MONTHS,
    unusedCommit: sum(months, 'unusedCommit'),
    usage,
    naiveUsage,
    savings,
    savingsPct: naiveUsage > 0 ? savings / naiveUsage : 0,
    utilization,
    naiveUtilization: naiveUsage / annualCommit,
    status: utilizationStatus(utilization),
    // Demand never falls within the year, so every month after this one breaches too.
    breachMonth: months.find((row) => row.usage > inputs.commit)?.month ?? null,
    peak: months[MONTHS - 1],
  };
}

/* ── Commercial recommendation ──────────────────────────────────────────── */

function apiBill(months, commit, multiplier) {
  return months.reduce((total, { usage }) => total + commit + overageCharge(usage, commit, multiplier), 0);
}

// Start at the current commitment. Keep it on ties and honor the rate-card limits.
function bestCommit(months, current, multiplier, direction) {
  let best = { commit: current, spend: apiBill(months, current, multiplier) };
  const { min, max, step } = FIELDS.commit;
  for (let commit = current + direction * step; commit >= min && commit <= max; commit += direction * step) {
    const spend = apiBill(months, commit, multiplier);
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

/**
 * Pair a 0.10x overage step-down (floor 1.05x) with the commit level that
 * minimizes the buyer's bill from the breach month to year-end. Today's commit
 * is one of the candidates, so the proposal never costs the buyer more.
 * `newCommit` is null when no step-up beats the current commit.
 */
export function recommendRestructure(inputs, result) {
  const ask = concession(inputs);
  const newOverage = Math.max(FIELDS.overage.min, Number((inputs.overage - 0.1).toFixed(2)));
  const hold = { ask, newOverage, newCommit: null };
  if (result.breachMonth === null) return hold;

  const affected = result.months.filter((row) => row.month >= result.breachMonth);
  const best = bestCommit(affected, inputs.commit, newOverage, 1);
  if (best.commit === inputs.commit) return hold;

  return {
    ask,
    newOverage,
    newCommit: best.commit,
    commitIncrease: best.commit - inputs.commit,
    addedAcv: (best.commit - inputs.commit) * MONTHS,
    buyerSavings: apiBill(affected, inputs.commit, inputs.overage) - best.spend,
  };
}

/* ── Formatting ─────────────────────────────────────────────────────────── */

const usdFormat = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 0,
});
const numberFormat = new Intl.NumberFormat('en-US');

export const usd = (value) => usdFormat.format(Math.round(value) || 0);
export const pct = (ratio) => `${Math.round(ratio * 100)}%`;
export const count = (value) => numberFormat.format(value);
export const times = (value, digits = 2) => `${value.toFixed(digits)}x`;

/* ── Executive narrative ────────────────────────────────────────────────── */

function timingBullet(inputs, result) {
  const { status, breachMonth, months, peak } = result;
  const burn = `${pct(result.utilization)} of commit across Year 1`;

  if (status.id === 'under') {
    const gap = result.annualCommit * HEALTHY_BAND.min - result.usage;
    const crossing = breachMonth
      ? `Burn does not cross the commit until Month ${breachMonth}.`
      : `Burn never crosses the commit; it peaks at ${pct(peak.utilization)} in Month ${peak.month}.`;
    return {
      title: 'Adoption gap',
      text: `Usage averages ${burn}, leaving ${usd(result.unusedCommit)} of prepaid API spend unused. `
        + `${crossing} Reaching the ${pct(HEALTHY_BAND.min)} floor takes another ${usd(gap / MONTHS)}/mo of usage.`,
    };
  }
  if (breachMonth === null) {
    return {
      title: 'No breach forecast',
      text: `Usage averages ${burn} and peaks at ${pct(peak.utilization)} in Month ${peak.month}, `
        + `so the ${usd(inputs.commit)}/mo commit holds all year.`,
    };
  }
  const crossing = months[breachMonth - 1];
  return {
    title: `Commit breach in Month ${breachMonth}`,
    text: `Burn reaches ${usd(crossing.usage)} against the ${usd(inputs.commit)} commit in Month ${breachMonth} `
      + `(${pct(crossing.utilization)}) and averages ${burn}. At ${times(inputs.overage)}, that is `
      + `${usd(result.overageSpend)} of unbudgeted overage by Month ${MONTHS}.`,
  };
}

function restructureBullet(inputs, result) {
  const play = recommendRestructure(inputs, result);
  const stepDown = play.newOverage < inputs.overage
    ? `step overage down from ${times(inputs.overage)} to ${times(play.newOverage)}`
    : `hold overage at the ${times(inputs.overage)} floor`;

  if (result.status.id === 'under') {
    // A mid-year change can only save money on the six remaining monthly true-ups.
    const remaining = result.months.slice(MONTHS / 2);
    const best = bestCommit(remaining, inputs.commit, inputs.overage, -1);
    const savings = apiBill(remaining, inputs.commit, inputs.overage) - best.spend;
    const review = best.commit < inputs.commit
      ? `If demand tracks the forecast, offer ${usd(best.commit)}/mo for Months 7–12 in exchange for ${play.ask}. `
        + `At the current overage rate, that saves the buyer ${usd(savings)} over those six months.`
      : 'No lower commit in the modeled range reduces the bill for Months 7–12.';
    return {
      title: 'Drive adoption before upselling',
      text: `Use spare capacity for onboarding and review demand after Month 6. ${review}`,
    };
  }
  if (play.newCommit === null) {
    const next = result.breachMonth === null
      ? 'No overage is forecast. Review the commitment if demand changes.'
      : play.newOverage < inputs.overage
        ? `Offer to ${stepDown} in exchange for ${play.ask}.`
        : 'Overage is already at the modeled floor.';
    return {
      title: 'Protect the commit',
      text: `Keep the commit at ${usd(inputs.commit)}/mo within the modeled range. ${next}`,
    };
  }

  const window = result.breachMonth < MONTHS
    ? `from Month ${result.breachMonth} to Month ${MONTHS}`
    : `in Month ${MONTHS}`;
  return {
    title: result.status.id === 'breach' ? 'Restructure ahead of the breach' : 'Pre-wire a commit step-up',
    text: `Effective Month ${result.breachMonth}, raise the commit by ${usd(play.commitIncrease)} to ${usd(play.newCommit)}/mo `
      + `and ${stepDown}, in exchange for ${play.ask}. The buyer pays ${usd(play.buyerSavings)} less ${window}; `
      + `the seller adds ${usd(play.addedAcv)} of annualized commit.`,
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
      + `(${pct(result.savingsPct)}). Without both, usage would run at ${pct(result.naiveUtilization)} of commit.`,
  };
}

/** Three executive bullets: timing, commercial play, unit economics. */
export function buildPlaybook(inputs, result) {
  return [timingBullet(inputs, result), restructureBullet(inputs, result), economicsBullet(inputs, result)];
}

/** One line per input group; shared by the printed sheet and the memo. */
export function summarizeInputs(inputs) {
  return [
    ['Commercial', `${count(inputs.seats)} seats at ${usd(inputs.seatPrice)}/mo, ${usd(inputs.commit)}/mo API commit, `
      + `${times(inputs.overage)} overage, ${inputs.term}-month term`],
    ['Workload', `${count(inputs.text)}M text tokens, ${count(inputs.audio)} audio minutes, `
      + `${count(inputs.video)} video hours per month`],
    ['Optimization', `${inputs.routing}% routed to fast tier, ${inputs.caching}% cache hit rate`],
    ['Stress test', `${times(inputs.spike, 1)} usage from Month ${inputs.spikeMonth}, `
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
    `- Commit utilization: ${pct(result.utilization)} (${result.status.label})`,
    '',
    'DEAL-DESK PLAYBOOK',
    ...buildPlaybook(inputs, result).map(({ title, text }, index) => `${index + 1}. ${title}. ${text}`),
    '',
    `Live scenario: ${url}`,
    DISCLAIMER,
  ].join('\n');
}
