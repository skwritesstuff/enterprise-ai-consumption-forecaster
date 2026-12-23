import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BANDS, FIELDS, PRESETS, bandPct, buildMemo, buildPlaybook, buildQuery, effectiveRate, forecast,
  normalizeInputs, parseQuery, presetInputs, recommendRestructure, riskStatus, sanitizeField,
} from '../model.js';

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} ≉ ${expected}`);
const run = (presetId, overrides = {}) => {
  const inputs = normalizeInputs(overrides, presetInputs(presetId));
  return { inputs, result: forecast(inputs) };
};

/** Bill for a year of usage, written independently of the engine. */
const bill = (usage, pool, rate) => pool + Math.max(0, usage - pool) * rate;

test('every preset survives sanitizing unchanged (values sit on the slider steps)', () => {
  for (const id of Object.keys(PRESETS)) {
    assert.deepEqual(normalizeInputs(presetInputs(id), presetInputs(id)), presetInputs(id));
  }
});

test('default preset opens on a breach, with the pool exhausted in Month 10', () => {
  const { result } = run('streaming');
  assert.equal(result.status.id, 'breach');
  assert.equal(result.status.label, 'Breach / Restructure Risk');
  assert.equal(result.exhaustionMonth, 10);
  assert.equal(result.utilization.toFixed(3), '1.401');
});

test('each preset demonstrates one status, clear of the band edges', () => {
  const states = Object.keys(PRESETS).map((id) => run(id).result);
  assert.deepEqual(states.map((r) => r.status.id), ['breach', 'expansion', 'healthy', 'under']);
  for (const { utilization } of states) {
    for (const edge of [BANDS.healthy, BANDS.expansion, 1]) assert.ok(Math.abs(utilization - edge) > 0.015);
  }
});

test('presets keep their large-enterprise commitment sizes', () => {
  assert.deepEqual(Object.values(PRESETS).map(({ inputs }) => inputs.commit), [18000, 35000, 22000, 50000]);
});

test('effective rate matches a hand calculation', () => {
  // (0.45 × 15 + 0.55 × 2) × (1 − 0.4 × 0.6 × 0.75) = 7.85 × 0.82
  close(effectiveRate(15, 2, 0.55, 0.4, 0.6), 6.437);
});

test('the pool draws down in order, and spend reconciles month by month', () => {
  for (const id of Object.keys(PRESETS)) {
    const { inputs, result } = run(id);
    let pool = inputs.commit * 12;
    for (const row of result.months) {
      const drawn = Math.min(pool, row.usage);
      pool -= drawn;
      close(row.committedUsage, drawn);
      close(row.poolRemaining, pool);
      close(row.overage, (row.usage - drawn) * inputs.overage);
      close(row.expiredCommit, row.month === 12 ? pool : 0);
      close(row.seatSpend + row.committedUsage + row.expiredCommit + row.overage, row.total);
    }
    close(result.committedAcv + result.expansionSeatSpend + result.overageSpend, result.totalSpend);
    close(bill(result.usage, result.annualCommit, inputs.overage), result.annualCommit + result.overageSpend);
    close(result.usage + result.savings, result.naiveUsage);
  }
});

test('a month over the monthly commit is not overage while the pool has balance', () => {
  const { inputs, result } = run('streaming');
  assert.ok(result.months[3].usage > inputs.commit); // the spike lands in Month 4
  for (const row of result.months.slice(0, 9)) assert.equal(row.overage, 0);
  assert.ok(result.months[9].committedUsage > 0 && result.months[9].overage > 0); // Month 10 is split
  assert.equal(result.months[10].committedUsage, 0);
});

test('the traffic spike is a sustained step and expansion phases in evenly', () => {
  const { result: spike } = run('streaming', { units: 1 });
  close(spike.months[3].usage / spike.months[2].usage, 2.8);
  close(spike.months[11].usage, spike.months[3].usage);
  const { result: growth } = run('streaming', { units: 3, spike: 1 });
  const steps = growth.months.slice(1).map((row, i) => row.usage - growth.months[i].usage);
  for (const step of steps) close(step, steps[0]);
  close(growth.months[11].usage / growth.months[0].usage, 1.7);
});

test('no routing, caching, spike or expansion gives a flat, unsaved year', () => {
  const { result } = run('streaming', { routing: 0, caching: 0, spike: 1, units: 1 });
  close(result.savings, 0);
  close(result.months[0].usage, result.months[11].usage);
  assert.equal(result.expansionSeatSpend, 0);
});

test('status is gated on worst-case risk before average utilization', () => {
  assert.equal(riskStatus(0.7499, null).label, 'Under-Utilized');
  assert.equal(riskStatus(0.75, null).label, 'Healthy');
  assert.equal(riskStatus(0.95, null).label, 'Healthy');
  assert.equal(riskStatus(0.9501, null).label, 'Expansion Ready');
  assert.equal(riskStatus(1, null).label, 'Expansion Ready');
  for (const utilization of [0.5, 0.85, 1, 1.4]) {
    assert.equal(riskStatus(utilization, 12).label, 'Breach / Restructure Risk');
  }
});

test('overage, exhaustion month and breach status always agree', () => {
  for (let text = 10; text <= 10000; text += 90) {
    for (const id of Object.keys(PRESETS)) {
      const { result } = run(id, { text });
      const breach = result.status.id === 'breach';
      assert.equal(breach, result.overageSpend > 0);
      assert.equal(breach, result.exhaustionMonth !== null);
      assert.equal(breach, result.utilization > 1);
      assert.equal(breach, result.unusedCommit === 0 && result.usage !== result.annualCommit);
      const firstOverage = result.months.find((row) => row.overage > 0)?.month ?? null;
      assert.equal(firstOverage, result.exhaustionMonth);
    }
  }
});

test('displayed utilization never rounds across a status threshold', () => {
  assert.equal(bandPct(1.401), '140%');
  assert.equal(bandPct(1.002), '100.2%');
  assert.equal(bandPct(0.746), '74.6%');
  assert.equal(bandPct(0.953), '95.3%');
  assert.equal(bandPct(0.75), '75%');
});

test('decimal rate cards preserve exact band and pool boundaries', () => {
  const flat = { commit: 5000, text: 1000, audio: 0, video: 0, units: 1, spike: 1, caching: 0 };
  for (const [routing, textFrontier, textFast, expected] of [
    // Each pair misses its boundary by float dust unless the engine snaps it.
    [9, 4.02, 1.02, 0.75], [44, 8.38, 0.13, 0.95], [44, 8.63, 0.38, 1], [5, 5.23, 0.63, 1],
  ]) {
    const { result } = run('streaming', { ...flat, routing, textFrontier, textFast });
    assert.equal(result.status.id, expected === 1 ? 'expansion' : 'healthy');
    assert.equal(result.utilization, expected);
    if (expected === 1) {
      assert.equal(result.exhaustionMonth, null);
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

test('Enterprise Rollout right-sizing is a genuine saving inside the commit range', () => {
  const { inputs, result } = run('enterprise-rollout');
  const play = recommendRestructure(inputs, result);
  assert.equal(play.play, 'right-size');
  assert.ok(play.newCommit >= FIELDS.commit.min && play.newCommit < inputs.commit);

  // Months 1–6 stay billed at the current commit; only Months 7–12 change.
  const revised = (commit) => bill(result.usage, 6 * inputs.commit + 6 * commit, inputs.overage);
  const current = bill(result.usage, 12 * inputs.commit, inputs.overage);
  close(current - revised(play.newCommit), play.buyerSavings);
  assert.ok(play.buyerSavings > 0);
  assert.ok(revised(play.newCommit) <= revised(play.newCommit + 500));
  assert.ok(revised(play.newCommit) <= revised(play.newCommit - 500));
  assert.match(buildPlaybook(inputs, result)[1].text, /\$20,000\/mo for Months 7–12.*\$179,363 less/);
});

test('right-sizing honors the commit floor when there is no usage at all', () => {
  const free = { textFrontier: 0, audioFrontier: 0, videoFrontier: 0 };
  const zero = run('streaming', { ...free, commit: 5000 });
  assert.equal(zero.result.savingsPct, 0);
  assert.equal(recommendRestructure(zero.inputs, zero.result).play, 'hold');
  assert.doesNotMatch(buildPlaybook(zero.inputs, zero.result)[1].text, /\$0\/mo/);
  const larger = run('streaming', { ...free, commit: 50000 });
  assert.equal(recommendRestructure(larger.inputs, larger.result).newCommit, 5000);
});

test('step-ups stay within the adjustable commit range even at peak demand', () => {
  const { inputs, result } = run('streaming', {
    commit: 250000, audio: 500000, audioFrontier: 5, routing: 0, caching: 0, spike: 4,
  });
  assert.equal(result.status.id, 'breach');
  assert.equal(recommendRestructure(inputs, result).newCommit, null);
});

test('the step-up lowers the buyer\'s Year-1 bill and is the cheapest option', () => {
  const { inputs, result } = run('streaming');
  const play = recommendRestructure(inputs, result);
  assert.equal(play.play, 'step-up');
  assert.equal(play.newCommit, 25000);
  assert.equal(play.newOverage, 1.15);
  const spend = (commit) => bill(result.usage, 12 * commit, 1.15);
  close(bill(result.usage, 12 * 18000, 1.25) - spend(play.newCommit), play.buyerSavings);
  assert.ok(play.buyerSavings > 0);
  assert.ok(spend(play.newCommit) <= spend(play.newCommit + 500));
  assert.ok(spend(play.newCommit) <= spend(play.newCommit - 500));
});

test('Expansion Ready sizes Year 2 to the Month 12 run-rate', () => {
  const { inputs, result } = run('digital-native');
  const play = recommendRestructure(inputs, result);
  const yearTwo = result.months[11].usage * 12;
  assert.equal(play.play, 'next-year');
  assert.ok(play.newCommit > inputs.commit && play.newCommit <= FIELDS.commit.max);
  close(bill(yearTwo, 12 * inputs.commit, 1.25) - bill(yearTwo, 12 * play.newCommit, 1.15), play.buyerSavings);
});

test('a healthy pool holds its commit', () => {
  const { inputs, result } = run('broadcast-ops');
  assert.equal(result.exhaustionMonth, null);
  assert.equal(recommendRestructure(inputs, result).newCommit, null);
});

test('query strings round-trip and stay minimal', () => {
  assert.equal(buildQuery('streaming', presetInputs('streaming')), '?preset=streaming');
  const { inputs } = run('digital-native', { seats: 750, overage: 1.1, spike: 3.3, textFast: 2.5 });
  const query = buildQuery('digital-native', inputs);
  assert.equal(query, '?preset=digital-native&seats=750&overage=1.1&spike=3.3&textFast=2.5');
  assert.deepEqual(parseQuery(query), { presetId: 'digital-native', inputs });
});

test('the 10,000M text ceiling round-trips and anything above it clamps', () => {
  assert.equal(FIELDS.text.max, 10000);
  const { inputs } = parseQuery('?preset=enterprise-rollout&text=10000');
  assert.equal(inputs.text, 10000);
  assert.equal(buildQuery('enterprise-rollout', inputs), '?preset=enterprise-rollout&text=10000');
  for (const raw of ['10010', '25000', '1e12']) assert.equal(parseQuery(`?text=${raw}`).inputs.text, 10000);
  assert.equal(parseQuery('?text=2500').inputs.text, 2500); // above the old 2,000M ceiling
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
    const play = recommendRestructure(inputs, result);
    assert.ok(play.buyerSavings >= 0);
    if (play.newCommit !== null) {
      assert.ok(play.newCommit >= FIELDS.commit.min && play.newCommit <= FIELDS.commit.max);
      assert.ok(play.buyerSavings > 0);
    }
    assert.doesNotMatch(buildMemo('Corner', inputs, result, 'https://example.com'), /NaN|Infinity|undefined|null|\$-|-\$/);
  }
});
