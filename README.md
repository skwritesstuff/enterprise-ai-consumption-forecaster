# Enterprise AI Consumption & Expansion Forecaster

Hybrid seat + API/multimodal commit modeling, usage-spike stress testing, and model-routing economics for enterprise AI deals.

**Live:** https://skwritesstuff.github.io/enterprise-ai-consumption-forecaster/

![Forecaster preview](assets/og-preview.png)

Enterprise AI contracts combine predictable seats with unpredictable consumption. This tool shows when projected usage outgrows the commit, what the overage costs, and how to restructure the deal before that happens. It runs entirely in the browser: no backend, no login, no tracking.

> Illustrative enterprise AI rate-card model — adjust inputs to any vendor's published pricing.

## Scenarios

| Preset | Link | Opens on |
| --- | --- | --- |
| Streaming & Media Network (default) | [`?preset=streaming`](https://skwritesstuff.github.io/enterprise-ai-consumption-forecaster/?preset=streaming) | Commit breach in Month 4, 143% utilization |
| Digital-Native Scale-Up | [`?preset=digital-native`](https://skwritesstuff.github.io/enterprise-ai-consumption-forecaster/?preset=digital-native) | Commit breach in Month 5, 116% utilization |
| Live Venue & Broadcast Ops | [`?preset=broadcast-ops`](https://skwritesstuff.github.io/enterprise-ai-consumption-forecaster/?preset=broadcast-ops) | Healthy band, with a late seasonal overage |
| Multi-Unit Enterprise Rollout | [`?preset=enterprise-rollout`](https://skwritesstuff.github.io/enterprise-ai-consumption-forecaster/?preset=enterprise-rollout) | Under-utilized at 78% |

Every input syncs to the URL, so a customized deal is shareable: `?preset=streaming&seats=750&term=24`. Only values that differ from the preset are written. Query values are clamped to each field's range, and invalid ones fall back to the preset.

## How the model works

All the math is in [`model.js`](model.js), as pure functions.

**Inference cost.** Each workload (text, audio, video) has a frontier and a fast-tier rate:

```
blended   = (1 − routing) × frontier + routing × fast
effective = blended × (1 − cache hit rate × cacheable share × 75% cache discount)
```

**Monthly demand.** Month-1 usage grows with expansion and the spike:

```
adoption(m) = 1 + 0.35 × (business units − 1) × (m − 1) / 11
usage(m)    = month-1 cost × adoption(m) × (m ≥ spike month ? spike : 1)
```

**Monthly spend.**

```
overage(m) = max(0, usage(m) − commit) × overage multiplier
spend(m)   = active seats × seat price + commit + overage(m)
```

**Restructure play.** The playbook compares monthly API bills in $500 steps within the $5,000–$250,000 input range. For a step-up, it compares the current and higher commits from the first monthly breach through Month 12, with a 0.10x overage reduction subject to a 1.05x floor. For annual utilization below 85%, it compares the current and lower commits for Months 7–12 at the existing overage rate. It keeps the closest commitment on a tie. Savings cover only the indicated months at modeled usage and exclude any cost of extending the term or adding another unit.

### Assumptions

- The API commit is take-or-pay and trues up monthly, with no rollover.
- The spike is held from its start month through Month 12. This is deliberately conservative.
- Utilization is Year-1 usage divided by the annualized commit: under 85% is under-utilized, 85–115% is healthy, and over 115% triggers a restructure.
- Savings are valued at the rate card, before any overage premium.

### Default rate card

| Workload | Frontier | Fast tier | Cacheable share |
| --- | --- | --- | --- |
| Text / reasoning, per 1M tokens (blended) | $45.00 | $6.00 | 60% |
| Audio / realtime, per minute | $0.10 | $0.03 | 25% |
| Video / vision, per hour | $1.80 | $0.45 | 30% |

These are placeholders calibrated to make the presets instructive. They are not any vendor's prices. Change them in the app under **Rate card and assumptions**, or in `DEFAULT_RATES`.

## Code

| File | Role |
| --- | --- |
| `index.html` | Semantic structure, labels, metadata |
| `styles.css` | Design tokens, layout, one-page print sheet |
| `model.js` | Rate card, presets, forecast, recommendation, narrative (no DOM) |
| `app.js` | State, URL sync, rendering, Chart.js, clipboard and print |
| `tests/model.test.js` | Unit tests for the model, using Node's built-in runner |

There is no build step and nothing to install. Chart.js is pinned and loaded from a CDN with an integrity hash; if it is blocked, every figure still renders. Text is written with `textContent` only, and a Content Security Policy limits scripts to this site and that Chart.js build.

```sh
npm start      # serve at http://localhost:8000 (ES modules need HTTP, not file://)
npm test       # model unit tests
npm run check  # syntax check
```

## Related

- [Token Pruning & Latency Simulator](https://skwritesstuff.github.io/token-pruning-sandbox/)
- [School or Work](https://skwritesstuff.github.io/school-or-work/)
- [seamus.online](https://seamus.online)

Built by Seamus Kelleher. Inter and JetBrains Mono are bundled under the SIL Open Font License (see `assets/fonts`).
