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

test('decimal rate cards preserve exact monthly and annual boundaries', () => {
  const flat = { commit: 5000, text: 1000, audio: 0, video: 0, units: 1, spike: 1, caching: 0 };
  for (const [routing, textFrontier, textFast, expected] of [
    [2, 4.26, 3.76, 0.85], [5, 5.23, 0.63, 1], [2, 5.78, 4.28, 1.15],
  ]) {
    const { result } = run('streaming', { ...flat, routing, textFrontier, textFast });
    assert.equal(result.status.id, 'healthy');
    assert.equal(result.utilization, expected);
    if (expected === 1) {
      assert.equal(result.breachMonth, null);
      assert.equal(result.overageSpend, 0);
    }
  }
});

test('a half expansion seat rounds up before billing', () => {
  const { result } = run('streaming', { seats: 110, units: 2 });
  assert.equal(result.months[1].activeSeats, 114);
  assert.equal(result.months[1].seatSpend, 6840);
});

test('equal rate cards cannot create negative savings or claim routing is off', () => {
  const { inputs, result } = run('streaming', {
    text: 2000, textFast: 0.1, textFrontier: 0.1, audio: 0, video: 0, routing: 18, caching: 0,
  });
  assert.equal(result.savings, 0);
  assert.match(buildPlaybook(inputs, result)[2].text, /18% routing/);
});

test('midyear right-sizing accounts for late overages and honors the commit floor', () => {
  const { inputs, result } = run('enterprise-rollout');
  const bill = (commit) => result.months.slice(6).reduce((sum, row) =>
    sum + commit + Math.max(0, row.usage - commit) * inputs.overage, 0);
  assert.ok(bill(39500) > bill(50000));
  close(bill(50000) - bill(46500), 5839.64);
  assert.match(buildPlaybook(inputs, result)[1].text, /\$46,500\/mo.*\$5,840/);
  const zero = run('streaming', { commit: 5000, textFrontier: 0, audioFrontier: 0, videoFrontier: 0 });
  assert.equal(zero.result.savingsPct, 0);
  assert.doesNotMatch(buildPlaybook(zero.inputs, zero.result)[1].text, /\$0\/mo/);
});

test('step-ups stay within the adjustable commit range even at peak demand', () => {
  const { inputs, result } = run('streaming', {
    commit: 250000, audio: 500000, audioFrontier: 5, routing: 0, caching: 0, spike: 4,
  });
  assert.equal(result.breachMonth, 1);
  assert.equal(recommendRestructure(inputs, result).newCommit, null);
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
