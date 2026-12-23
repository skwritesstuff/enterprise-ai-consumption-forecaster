# Enterprise AI Consumption & Expansion Forecaster

Hybrid seat + API/multimodal commit modeling, usage-spike stress testing, and model-routing economics for enterprise AI deals.

**Live:** https://skwritesstuff.github.io/enterprise-ai-consumption-forecaster/

![Forecaster preview](assets/og-preview.png)

Enterprise AI contracts combine predictable seats with unpredictable consumption. This tool shows the month projected usage exhausts the annual commit, what the overage costs, and how to restructure the deal before that happens. It runs entirely in the browser: no backend, no login, no tracking.

> Illustrative enterprise AI rate-card model — adjust inputs to any vendor's published pricing.

## Scenarios

| Preset | Link | Opens on |
| --- | --- | --- |
| Streaming & Media Network (default) | [`?preset=streaming`](https://skwritesstuff.github.io/enterprise-ai-consumption-forecaster/?preset=streaming) | Breach / Restructure Risk: pool exhausted in Month 10, 140% utilization |
| Digital-Native Scale-Up | [`?preset=digital-native`](https://skwritesstuff.github.io/enterprise-ai-consumption-forecaster/?preset=digital-native) | Expansion Ready: 98% utilization, no overage |
| Live Venue & Broadcast Ops | [`?preset=broadcast-ops`](https://skwritesstuff.github.io/enterprise-ai-consumption-forecaster/?preset=broadcast-ops) | Healthy: 86% utilization, no overage |
| Multi-Unit Enterprise Rollout | [`?preset=enterprise-rollout`](https://skwritesstuff.github.io/enterprise-ai-consumption-forecaster/?preset=enterprise-rollout) | Under-Utilized: 70% utilization, with a right-sizing play |

Every input syncs to the URL, so a customized deal is shareable: `?preset=streaming&seats=750&term=24`. Only values that differ from the preset are written. Query values are clamped to each field's range (text volume tops out at 10,000M tokens a month), and invalid ones fall back to the preset.

## How the model works

All the math is in [`model.js`](model.js), as pure functions.

**Inference cost.** Each workload (text, audio, video) has a frontier and a fast-tier rate:

```
blended   = (1 − routing) × frontier + routing × fast
effective = blended × (1 − cache hit rate × cacheable share × 75% cache discount)
```

**Monthly demand.** Expansion phases in evenly over the year. The Sustained Traffic Spike is a step change, held from its start month through Month 12:

```
adoption(m) = 1 + 0.35 × (business units − 1) × (m − 1) / 11
usage(m)    = month-1 cost × adoption(m) × (m ≥ spike month ? spike : 1)
```

**Annual drawdown pool.** Usage draws down one 12-month pool. A month above the monthly commit is not overage while the pool has a balance:

```
pool         = monthly commit × 12
drawdown(m)  = min(usage(m), pool left before month m)
overage(m)   = (usage(m) − drawdown(m)) × overage multiplier
expired(12)  = pool left after Month 12
spend(m)     = active seats × seat price + drawdown(m) + overage(m) + expired(m)
```

The **commit exhaustion month** is the first month in which cumulative usage exceeds the pool.

**Status.** The worst case comes first, so a deal with overage never reads as healthy:

| Status | Rule |
| --- | --- |
| Breach / Restructure Risk | The pool runs out in any month, whatever the utilization |
| Under-Utilized | No overage, under 75% of the pool used |
| Healthy | No overage, 75–95% used |
| Expansion Ready | No overage, over 95% used |

**Restructure play.** The playbook searches commits in $500 steps within the $5,000–$250,000 input range and picks the lowest buyer bill. Today's commit is always a candidate, so a recommendation never costs the buyer more.

| Status | Recommendation | Savings measured over |
| --- | --- | --- |
| Breach / Restructure Risk | Enlarge this year's pool before it runs out, with overage reduced by 0.10x (floor 1.05x) | Year 1 |
| Expansion Ready | Size the next commit to the Month 12 run-rate, with the same overage reduction | Year 2, if usage holds at the Month 12 level |
| Under-Utilized | Lower the commit for Months 7–12 at the existing overage rate; first-half balance carries over | Year 1 |
| Healthy | Hold the commit | None |

Savings exclude any cost of extending the term or adding another unit.

### Assumptions

- The API commit is a take-or-pay annual pool. Unused balance rolls from month to month and expires after Month 12.
- Expired balance is charged to Month 12, so monthly spend sums to the annual total.
- Holding the spike through Month 12 is deliberately conservative.
- Utilization is Year-1 usage at the rate card divided by the annual pool.
- Savings are valued at the rate card, before any overage premium.

### Default rate card

| Workload | Frontier | Fast tier | Cacheable share |
| --- | --- | --- | --- |
| Frontier Reasoning text, per 1M blended tokens | $15.00 | $2.00 | 60% |
| Realtime Voice audio, per minute | $0.09 | $0.03 | 25% |
| Multimodal Video, per hour | $2.50 | $0.60 | 30% |

These defaults were set in December 2026 and are illustrative. They are not any vendor's quoted prices. Preset commitments are sized for large enterprises, and preset token volumes are calibrated so each one opens on a different status. Change them in the app under **Rate card and assumptions**, or in `DEFAULT_RATES`.

## Code

| File | Role |
| --- | --- |
| `index.html` | Semantic structure, labels, metadata |
| `styles.css` | Design tokens, layout, one-page print sheet |
| `model.js` | Rate card, presets, forecast, recommendation, narrative (no DOM) |
| `app.js` | State, URL sync, rendering, Chart.js, clipboard and print |
| `tests/model.test.js` | Unit tests for the model, using Node's built-in runner |

There is no build step and nothing to install. For printing, each chart is swapped for a static PNG, because Safari and Firefox can print a live canvas blank or clipped. Chart.js is pinned and loaded from a CDN with an integrity hash; if it is blocked, every figure still renders. Text is written with `textContent` only, and a Content Security Policy limits scripts to this site and that Chart.js build.

```sh
npm start      # serve at http://localhost:8000 (ES modules need HTTP, not file://)
npm test       # model unit tests
npm run check  # syntax check
```

## Related

- [Token Pruning & Latency Simulator](https://skwritesstuff.github.io/token-pruning-sandbox/)
- [School or Work](https://skwritesstuff.github.io/school-or-work/)
- [seamus.online](https://seamus.online)

Built by Seamus Kelleher. Poppins, IBM Plex Sans, Epilogue, Inter and JetBrains Mono are bundled under the SIL Open Font License (see `assets/brand-fonts` and `assets/fonts`).
