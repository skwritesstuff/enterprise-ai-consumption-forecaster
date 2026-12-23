import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FIELDS, PRESETS, buildMemo, buildPlaybook, buildQuery, effectiveRate, forecast,
  normalizeInputs, parseQuery, presetInputs, recommendRestructure, sanitizeField, utilizationStatus,
} from '../model.js';

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} ≉ ${expected}`);
const run = (presetId, overrides = {}) => {
  const inputs = normalizeInputs(overrides, presetInputs(presetId));
  return { inputs, result: forecast(inputs) };
};

test('every preset survives sanitizing unchanged (values sit on the slider steps)', () => {
  for (const id of Object.keys(PRESETS)) {
    assert.deepEqual(normalizeInputs(presetInputs(id), presetInputs(id)), presetInputs(id));
  }
});

test('default preset is comfortable before the spike, then breaches in Month 4', () => {
  const { result } = run('streaming');
  assert.ok(result.months[2].utilization < 1);
  assert.equal(result.breachMonth, 4);
  assert.ok(result.months[3].utilization > 1.15);
  assert.equal(result.status.id, 'breach');
});

test('presets cover all three utilization states', () => {
  const states = Object.keys(PRESETS).map((id) => run(id).result.status.id);
  assert.deepEqual(states, ['breach', 'breach', 'healthy', 'under']);
});

test('effective rate matches a hand calculation', () => {
  // (0.45 × 45 + 0.55 × 6) × (1 − 0.4 × 0.6 × 0.75) = 23.55 × 0.82
  close(effectiveRate(45, 6, 0.55, 0.4, 0.6), 19.311);
});

test('monthly spend reconciles to the annual figures', () => {
  for (const id of Object.keys(PRESETS)) {
    const { inputs, result } = run(id);
    for (const row of result.months) {
      close(row.seatSpend + row.committedUsage + row.unusedCommit + row.overage, row.total);
      close(row.overage, Math.max(0, row.usage - inputs.commit) * inputs.overage);
    }
    close(result.committedAcv + result.expansionSeatSpend + result.overageSpend, result.totalSpend);
    close(result.usage + result.savings, result.naiveUsage);
  }
});

test('no routing, caching, spike or expansion gives a flat, unsaved year', () => {
  const { result } = run('streaming', { routing: 0, caching: 0, spike: 1, units: 1 });
  close(result.savings, 0);
  close(result.months[0].usage, result.months[11].usage);
  assert.equal(result.expansionSeatSpend, 0);
});

test('status thresholds: 85% and 115% are both inside the healthy band', () => {
  assert.equal(utilizationStatus(0.8499).id, 'under');
  assert.equal(utilizationStatus(0.85).id, 'healthy');
  assert.equal(utilizationStatus(1.15).id, 'healthy');
  assert.equal(utilizationStatus(1.1501).id, 'breach');
});

test('restructure steps the commit up without ever costing the buyer more', () => {
  const { inputs, result } = run('streaming');
  const play = recommendRestructure(inputs, result);
  assert.ok(play.newCommit > inputs.commit && play.newCommit <= result.peak.usage + 500);
  assert.equal(play.newOverage, 1.15);
  assert.ok(play.buyerSavings > 0);

  // Re-price the proposal independently of the engine.
  const bill = (commit, rate) => result.months.slice(3)
    .reduce((total, { usage }) => total + commit + Math.max(0, usage - commit) * rate, 0);
  close(bill(18000, 1.25) - bill(play.newCommit, 1.15), play.buyerSavings);
  assert.ok(bill(play.newCommit, 1.15) <= bill(play.newCommit + 500, 1.15));
  assert.ok(bill(play.newCommit, 1.15) <= bill(play.newCommit - 500, 1.15));
});

test('restructure proposes nothing when usage never crosses the commit', () => {
  const { inputs, result } = run('streaming', { commit: 100000 });
  assert.equal(result.breachMonth, null);
  assert.equal(recommendRestructure(inputs, result).newCommit, null);
});

test('query strings round-trip and stay minimal', () => {
  assert.equal(buildQuery('streaming', presetInputs('streaming')), '?preset=streaming');
  const { inputs } = run('digital-native', { seats: 750, overage: 1.1, spike: 3.3, textFast: 2.5 });
  const query = buildQuery('digital-native', inputs);
  assert.equal(query, '?preset=digital-native&seats=750&overage=1.1&spike=3.3&textFast=2.5');
  assert.deepEqual(parseQuery(query), { presetId: 'digital-native', inputs });
});

test('hostile or malformed query values fall back or clamp', () => {
  const base = presetInputs('streaming');
  assert.equal(parseQuery('?preset=__proto__').presetId, 'streaming');
  assert.equal(parseQuery('?preset=constructor').presetId, 'streaming');
  const { inputs } = parseQuery('?seats=<script>&commit=1e99&term=13&spike=&routing=-5&units=NaN');
  assert.equal(inputs.seats, base.seats);
  assert.equal(inputs.commit, FIELDS.commit.max);
  assert.equal(inputs.term, base.term);
  assert.equal(inputs.spike, base.spike);
  assert.equal(inputs.routing, 0);
  assert.equal(inputs.units, base.units);
});

test('sanitizing snaps to the step without float dust', () => {
  assert.equal(sanitizeField('overage', 1.2, 1.25), 1.2);
  assert.equal(sanitizeField('overage', '1.17', 1.25), 1.15);
});

test('a fast-tier rate can never exceed its frontier rate', () => {
  assert.equal(run('streaming', { textFrontier: 5, textFast: 9 }).inputs.textFast, 5);
});

test('narrative stays finite and well-formed at every corner of the input space', () => {
  const keys = Object.keys(FIELDS);
  const edges = (key) => FIELDS[key].options ?? [FIELDS[key].min, FIELDS[key].max];
  for (let i = 0; i < 4000; i += 1) {
    // Deterministic pseudo-random corner selection.
    const raw = Object.fromEntries(keys.map((key, k) => {
      const choices = edges(key);
      return [key, choices[Math.floor(Math.abs(Math.sin(i * 31 + k * 17)) * 1e4) % choices.length]];
    }));
    const inputs = normalizeInputs(raw, presetInputs('streaming'));
    const result = forecast(inputs);
    assert.equal(buildPlaybook(inputs, result).length, 3);
    assert.ok((recommendRestructure(inputs, result).buyerSavings ?? 0) >= 0);
    assert.doesNotMatch(buildMemo('Corner', inputs, result, 'https://example.com'), /NaN|Infinity|undefined|null|\$-|-\$/);
  }
});
