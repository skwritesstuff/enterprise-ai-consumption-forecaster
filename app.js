/**
 * app.js — state, URL sync, rendering and user actions.
 *
 * One-way data flow: every interaction builds a new `state` and calls
 * `update()`, which re-runs the pure model and repaints from the result.
 * All text reaches the page through `textContent`; nothing is parsed as HTML.
 */
import {
  BANDS, FIELDS, MONTHS, PRESETS, bandPct, buildMemo, buildPlaybook, buildQuery, count, forecast,
  normalizeInputs, parseQuery, pct, presetInputs, summarizeInputs, times, usd,
} from './model.js';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

/* ── Safe DOM helpers ───────────────────────────────────────────────────── */

function el(tag, { className, scope } = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (scope) node.scope = scope;
  node.append(...children); // strings become text nodes
  return node;
}

/** Skip no-op writes so live regions only announce real changes. */
function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

/** Wrap figures in tabular-numeral spans: "saves $1,200 (51%)" → text + span + … */
const FIGURE = /(\$\d+(?:,\d{3})*(?:\/mo)?|\d+(?:\.\d+)?[%x]|Month \d+)/;
const withFigures = (text) =>
  text.split(FIGURE).map((part, index) => (index % 2 ? el('span', { className: 'num' }, part) : part));

/* ── State & URL ────────────────────────────────────────────────────────── */

let state = parseQuery(window.location.search);
let result = forecast(state.inputs);
let urlTimer;

const scenarioQuery = () => buildQuery(state.presetId, state.inputs);
const isCustomized = () => scenarioQuery() !== `?preset=${state.presetId}`;
const scenarioName = () => PRESETS[state.presetId].name + (isCustomized() ? ' (customized)' : '');
const scenarioUrl = () => new URL(scenarioQuery(), window.location.origin + window.location.pathname).href;

function update(nextState) {
  state = nextState;
  onAfterPrint(); // a snapshot of the previous scenario must never print
  result = forecast(state.inputs);
  render();
}

function selectPreset(presetId) {
  clearTimeout(urlTimer);
  update({ presetId, inputs: presetInputs(presetId) });
  if (window.location.search !== scenarioQuery()) window.history.pushState(null, '', scenarioQuery());
}

function changeField(key, rawValue) {
  update({ ...state, inputs: normalizeInputs({ ...state.inputs, [key]: rawValue }, state.inputs) });
  // Debounced: browsers rate-limit history writes during a slider drag.
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => window.history.replaceState(null, '', scenarioQuery()), 200);
}

/* ── Controls ───────────────────────────────────────────────────────────── */

const FIELD_LABELS = {
  seats: (v) => count(v),
  seatPrice: (v) => `${usd(v)}/seat/mo`,
  commit: (v) => `${usd(v)}/mo`,
  overage: (v) => times(v),
  text: (v) => `${count(v)}M tokens/mo`,
  audio: (v) => `${count(v)} min/mo`,
  video: (v) => `${count(v)} hrs/mo`,
  routing: (v) => `${v}%`,
  caching: (v) => `${v}%`,
  spike: (v) => times(v, 1),
  spikeMonth: (v) => `Month ${v}`,
};

const controls = $$('[data-field]');

function initControls() {
  for (const input of controls) {
    const { field } = input.dataset;
    if (input.type !== 'radio') {
      const { min, max, step } = FIELDS[field];
      Object.assign(input, { min, max, step });
    }
    // Number boxes commit on change, so typing "12" is not clamped at "1".
    const eventName = input.type === 'range' ? 'input' : 'change';
    input.addEventListener(eventName, () => changeField(field, input.value));
  }
  $('#controls').addEventListener('submit', (event) => event.preventDefault());
}

function renderControls() {
  for (const input of controls) {
    const { field } = input.dataset;
    const value = state.inputs[field];
    if (input.type === 'radio') {
      input.checked = Number(input.value) === value;
      continue;
    }
    input.value = value;
    if (input.type === 'range') {
      const { min, max } = FIELDS[field];
      const label = FIELD_LABELS[field](value);
      input.style.setProperty('--fill', `${((value - min) / (max - min)) * 100}%`);
      input.setAttribute('aria-valuetext', label);
      setText($(`[data-output="${field}"]`), label);
    }
  }
  for (const button of $$('[data-preset]')) {
    button.setAttribute('aria-pressed', String(button.dataset.preset === state.presetId));
  }
}

/* ── Dashboard ──────────────────────────────────────────────────────────── */

const METER_MAX = 1.5; // the utilization meter runs from 0% to 150%

/** "2 months before year-end", or what is left when the pool lasts. */
function exhaustionNote() {
  if (result.exhaustionMonth === null) return `${usd(result.unusedCommit)} left at Month ${MONTHS}`;
  const early = MONTHS - result.exhaustionMonth;
  return early === 0 ? 'In the final month' : `${early} month${early > 1 ? 's' : ''} before year-end`;
}

function renderKpis() {
  const { inputs } = state;
  const seatAcv = result.committedAcv - result.annualCommit;
  const text = {
    scenario: PRESETS[state.presetId].name,
    scenarioUrl: scenarioUrl(),
    committedAcv: usd(result.committedAcv),
    seatAcv: `${usd(seatAcv)} seats`,
    annualCommit: usd(result.annualCommit),
    annualPool: `${usd(result.annualCommit)} annual API pool`,
    committedTcv: `${usd(result.committedTcv)} over ${inputs.term} mo`,
    committedRunRate: `${usd(result.committedRunRate)}/mo`,
    totalSpend: usd(result.totalSpend),
    overageSpend: `${usd(result.overageSpend)} overage`,
    expansionSeatSpend: `${usd(result.expansionSeatSpend)} expansion seats`,
    totalSpendDelta: `${pct(result.totalSpend / result.committedAcv - 1)} above committed ACV`,
    savings: usd(result.savings),
    savingsPct: `${pct(result.savingsPct)} below frontier-only`,
    savingsPctOnly: pct(result.savingsPct),
    savingsSplit: `${usd(result.naiveUsage)} to ${usd(result.usage)}`,
    utilization: bandPct(result.utilization),
    usage: `${usd(result.usage)} of API usage`,
    exhaustion: result.exhaustionMonth === null ? 'None' : `Month ${result.exhaustionMonth}`,
    exhaustionNote: exhaustionNote(),
  };
  for (const node of $$('[data-text]')) setText(node, text[node.dataset.text]);
  $('[data-customized]').hidden = !isCustomized();

  const status = $('[data-status]');
  status.dataset.status = result.status.id;
  setText(status, result.status.label);

  const meter = $('[data-meter]');
  meter.dataset.meter = result.status.id;
  const position = (ratio) => `${Math.min(ratio / METER_MAX, 1) * 100}%`;
  meter.style.setProperty('--fill', position(result.utilization));
  meter.style.setProperty('--band-start', position(BANDS.healthy));
  meter.style.setProperty('--band-end', position(BANDS.expansion));

  const badge = $('[data-breach-badge]');
  badge.hidden = result.exhaustionMonth === null;
  if (!badge.hidden) setText(badge, `Commit exhausted · Month ${result.exhaustionMonth}`);
}

function renderDetails() {
  $('[data-playbook]').replaceChildren(...buildPlaybook(state.inputs, result).map(({ title, text }) =>
    el('li', {}, el('h3', {}, title), el('p', {}, ...withFigures(text)))));

  $('[data-monthly]').replaceChildren(...result.months.map((row) => el('tr', {},
    el('th', { scope: 'row' }, `M${row.month}`),
    ...[count(row.activeSeats), usd(row.seatSpend), usd(row.usage), bandPct(row.poolUsed), usd(row.poolRemaining), usd(row.overage), usd(row.total)]
      .map((value) => el('td', {}, value)))));

  $('[data-print-inputs]').replaceChildren(...summarizeInputs(state.inputs).map(([label, value]) =>
    el('div', {}, el('dt', {}, label), el('dd', {}, value))));
}

/* ── Charts ─────────────────────────────────────────────────────────────── */

const SCREEN_THEME = {
  surface: '#111827', ink: '#e5e7eb', muted: '#94a3b8', grid: '#1f2937',
  seats: '#64748b', commit: '#38bdf8', unused: 'rgba(56, 189, 248, 0.18)', overage: '#f59e0b',
  naive: '#64748b', savings: '#10b981',
};
const PRINT_THEME = {
  surface: '#ffffff', ink: '#111827', muted: '#4b5563', grid: '#e5e7eb',
  seats: '#94a3b8', commit: '#0284c7', unused: 'rgba(2, 132, 199, 0.16)', overage: '#d97706',
  naive: '#94a3b8', savings: '#059669',
};
const MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

let theme = SCREEN_THEME;
let forecastChart;
let inferenceChart;

const axisUsd = (value) => (value >= 1e6 ? `$${value / 1e6}M` : value >= 1000 ? `$${value / 1000}K` : `$${value}`);

/** Dashed reference line across the full plot at the committed monthly run-rate. */
const commitLinePlugin = {
  id: 'commitLine',
  afterDatasetsDraw({ ctx, chartArea, scales }) {
    const y = scales.y.getPixelForValue(result.committedRunRate);
    ctx.save();
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(chartArea.left, y);
    ctx.lineTo(chartArea.right, y);
    ctx.stroke();
    ctx.restore();
  },
};

/** Dollar label at the tip of each horizontal bar. */
const barLabelPlugin = {
  id: 'barLabel',
  afterDatasetsDraw(chart) {
    const { ctx } = chart;
    ctx.save();
    ctx.fillStyle = theme.ink;
    ctx.font = `600 13px ${MONO}`;
    ctx.textBaseline = 'middle';
    chart.getDatasetMeta(0).data.forEach((bar, index) => {
      ctx.fillText(usd(chart.data.datasets[0].data[index]), bar.x + 8, bar.y);
    });
    ctx.restore();
  },
};

const STACK = [
  { key: 'seatSpend', label: 'Seats', color: 'seats' },
  { key: 'committedUsage', label: 'Committed API usage', color: 'commit' },
  { key: 'expiredCommit', label: 'Unused commit, expiring', color: 'unused' },
  { key: 'overage', label: 'Overage', color: 'overage' },
];

/** Round only the topmost visible segment of each stack. */
function stackRadius({ dataIndex, datasetIndex }) {
  const row = result.months[dataIndex];
  const top = STACK.findLastIndex(({ key }) => row?.[key] > 0);
  return datasetIndex === top ? { topLeft: 4, topRight: 4 } : 0;
}

function createCharts() {
  const { Chart } = window;
  if (!Chart) {
    for (const holder of $$('.chart')) {
      holder.replaceChildren(el('p', { className: 'notice' },
        'The chart library could not load. All figures remain available in the cards and the monthly detail table.'));
    }
    return;
  }

  Chart.defaults.font.family = 'Inter, system-ui, sans-serif';
  Chart.defaults.font.size = 12;
  Chart.defaults.maintainAspectRatio = false;
  Chart.defaults.plugins.legend.display = false; // the HTML legend is accessible and wraps
  Chart.defaults.animation.duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 250;
  Object.assign(Chart.defaults.plugins.tooltip, {
    backgroundColor: '#0b0f17', borderColor: '#334155', borderWidth: 1, padding: 12, cornerRadius: 8,
    titleColor: '#f1f5f9', bodyColor: '#cbd5e1', footerColor: '#f1f5f9', footerFont: { weight: '500' },
    bodySpacing: 5, footerSpacing: 5, footerMarginTop: 8, boxPadding: 5, usePointStyle: true,
  });

  forecastChart = new Chart($('#forecast-chart'), {
    type: 'bar',
    data: {
      labels: result.months.map((row) => `M${row.month}`),
      datasets: STACK.map(({ label }) => ({
        label, data: [], stack: 'spend', maxBarThickness: 34, categoryPercentage: 0.78, barPercentage: 0.9,
        borderRadius: stackRadius, borderSkipped: false, borderWidth: { top: 2 },
      })),
    },
    options: {
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { font: { family: MONO }, maxRotation: 0 } },
        y: { stacked: true, border: { display: false }, ticks: { font: { family: MONO }, maxTicksLimit: 6, callback: axisUsd } },
      },
      plugins: {
        tooltip: {
          filter: (item) => item.raw > 0,
          callbacks: {
            title: ([item]) => (item ? `Month ${item.dataIndex + 1}` : ''),
            label: (item) => {
              const row = result.months[item.dataIndex];
              const { key, label } = STACK[item.datasetIndex];
              const note = { seatSpend: ` (${count(row.activeSeats)} seats)`, overage: ` (at ${times(state.inputs.overage)})` }[key] ?? '';
              return `${label}: ${usd(item.raw)}${note}`;
            },
            footer: ([item]) => {
              if (!item) return '';
              const row = result.months[item.dataIndex];
              return [
                `Total: ${usd(row.total)}`,
                `Committed run-rate: ${usd(result.committedRunRate)}`,
                `API usage at rate card: ${usd(row.usage)}`,
                `Annual pool used to date: ${bandPct(row.poolUsed)} (${usd(row.poolRemaining)} left)`,
              ];
            },
          },
        },
      },
    },
    plugins: [commitLinePlugin],
  });

  inferenceChart = new Chart($('#inference-chart'), {
    type: 'bar',
    data: {
      labels: ['Frontier-only', 'Routed + cached'],
      datasets: [{ data: [], maxBarThickness: 40, borderRadius: { topRight: 4, bottomRight: 4 }, borderSkipped: false }],
    },
    options: {
      indexAxis: 'y',
      scales: {
        x: { display: false, beginAtZero: true },
        y: { grid: { display: false }, border: { display: false } },
      },
      plugins: {
        tooltip: {
          callbacks: {
            label: (item) => (item.dataIndex === 0
              ? `${usd(item.raw)} a year`
              : `${usd(item.raw)} a year, ${usd(result.savings)} (${pct(result.savingsPct)}) saved`),
          },
        },
      },
    },
    plugins: [barLabelPlugin],
  });
}

function renderCharts(mode) {
  if (!forecastChart) return;
  forecastChart.data.datasets.forEach((dataset, index) => {
    const { key, color } = STACK[index];
    dataset.data = result.months.map((row) => row[key] || null); // null draws no sliver for $0
    dataset.backgroundColor = theme[color];
    dataset.borderColor = theme.surface;
  });
  const { x, y } = forecastChart.options.scales;
  x.ticks.color = theme.muted;
  x.border.color = theme.grid;
  y.ticks.color = theme.muted;
  y.grid.color = theme.grid;
  y.suggestedMax = result.committedRunRate * 1.05;
  forecastChart.canvas.setAttribute('aria-label',
    `Stacked bars of monthly spend. Month 1 totals ${usd(result.months[0].total)}; Month 12 totals ${usd(result.finalMonth.total)}. `
    + `Committed run-rate is ${usd(result.committedRunRate)} a month. Full figures are in the monthly detail table.`);
  forecastChart.update(mode);

  inferenceChart.data.datasets[0].data = [result.naiveUsage, result.usage];
  inferenceChart.data.datasets[0].backgroundColor = [theme.naive, theme.savings];
  inferenceChart.options.layout.padding = { right: usd(result.naiveUsage).length * 8 + 12 }; // bar-tip label
  inferenceChart.options.scales.x.max = Math.max(result.naiveUsage, 1);
  inferenceChart.options.scales.y.ticks.color = theme.ink;
  inferenceChart.canvas.setAttribute('aria-label',
    `Annual inference cost: ${usd(result.naiveUsage)} frontier-only, ${usd(result.usage)} routed and cached.`);
  inferenceChart.update(mode);
}

function render() {
  renderControls();
  renderKpis();
  renderDetails();
  renderCharts();
}

/* ── Actions ────────────────────────────────────────────────────────────── */

let toastTimer;
function toast(message) {
  const node = $('[data-toast]');
  node.textContent = message;
  node.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('visible'), 2600);
}

/** Clipboard API first; hidden-textarea fallback for blocked or insecure contexts. */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const previousFocus = document.activeElement;
    const area = el('textarea', { className: 'copy-buffer' });
    area.value = text;
    document.body.append(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    previousFocus?.focus();
    return copied;
  }
}

async function copyWithToast(text, successMessage) {
  toast(await copyText(text) ? successMessage : 'Copy was blocked by the browser. Check clipboard permissions.');
}

const ACTIONS = {
  'copy-summary': () => copyWithToast(buildMemo(scenarioName(), state.inputs, result, scenarioUrl()), 'Deal summary copied'),
  'copy-link': () => copyWithToast(scenarioUrl(), 'Scenario link copied'),
  print: printSheet,
};

/**
 * Printing uses static images, because Safari and Firefox can print a live
 * canvas blank or clipped. Each chart is repainted at sheet size in the light
 * theme, captured as a PNG, then put straight back; print CSS shows the image
 * in place of the canvas, so the screen never changes.
 */
const PRINT_SIZES = [[() => forecastChart, 700, 185], [() => inferenceChart, 340, 165]];

function resizeCharts(printing) {
  theme = printing ? PRINT_THEME : SCREEN_THEME;
  for (const [getChart, width, height] of PRINT_SIZES) {
    const chart = getChart();
    chart.stop(); // drop any running animation, so the next paint is final
    chart.options.devicePixelRatio = printing ? 3 : undefined;
    if (printing) chart.resize(width, height);
    else chart.resize();
  }
  renderCharts('none');
}

function removeSnapshots() {
  for (const image of $$('.print-chart')) image.remove();
  for (const holder of $$('.chart')) holder.classList.remove('has-snapshot');
}

function takeSnapshots() {
  if (!forecastChart) return [];
  removeSnapshots();
  resizeCharts(true);
  const images = PRINT_SIZES.map(([getChart]) => {
    const chart = getChart();
    const image = el('img', { className: 'print-chart' });
    image.alt = chart.canvas.getAttribute('aria-label');
    image.decoding = 'sync';
    image.src = chart.toBase64Image();
    chart.canvas.after(image);
    chart.canvas.parentElement.classList.add('has-snapshot');
    return image;
  });
  resizeCharts(false);
  return images;
}

/** The button can wait for the images to decode; Ctrl/Cmd+P relies on `beforeprint`. */
let snapshotsReady = false;
async function printSheet() {
  await Promise.allSettled(takeSnapshots().map((image) => image.decode()));
  snapshotsReady = true;
  window.print();
}

function onBeforePrint() {
  if (!snapshotsReady) takeSnapshots();
}

function onAfterPrint() {
  snapshotsReady = false;
  removeSnapshots();
}

/* ── Boot ───────────────────────────────────────────────────────────────── */

initControls();
createCharts();
render();
window.history.replaceState(null, '', scenarioQuery());

for (const button of $$('[data-preset]')) {
  button.addEventListener('click', () => selectPreset(button.dataset.preset));
}
for (const button of $$('[data-action]')) {
  button.addEventListener('click', ACTIONS[button.dataset.action]);
}
window.addEventListener('popstate', () => update(parseQuery(window.location.search)));
window.addEventListener('beforeprint', onBeforePrint);
window.addEventListener('afterprint', onAfterPrint);
document.fonts?.ready.then(() => renderCharts('none')); // canvas text needs the web fonts
