import { datedPosition, cashSplit, evaluate, monthLabel, sweepTransfers } from '../../src/engine.mjs';
import { formatDate, formatMoney, formatMonth, formatPercent } from '../../src/format.mjs';
import { masterDataTotals } from '../../src/master-data.mjs';
import { alfredHome } from '../../src/environment.mjs';
import { payoffBridge as fundingEstimate } from '../../src/engine.mjs';
import { answerAlfred, classifyQuestion, independenceFacts, topics } from './alfred-answers.mjs';
import { symbols } from './alfred-icons.mjs';
import { pageUrl, subnav } from './routes.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const icon = name => '<svg aria-hidden="true"><use href="#' + name + '"/></svg>';
const tabs = { today: ['Today', 'today'], money: ['Money', 'wallet'], plan: ['Plan', 'plan'] };
const row = (label, sub, value, href) => '<a class="linkrow" href="' + escape(href) + '"><span><strong>' +
  escape(label) + '</strong><small>' + escape(sub) + '</small></span><b>' + escape(value) + '</b>' + icon('next') + '</a>';
const moneyCents = value => formatMoney(value / 100);
const signed = value => (value > 0 ? '+' : '') + moneyCents(value);
const formatScheduleDay = day => formatDate(day).split(',')[0];
const attr = (category, ref) => category === 'Savings' ? 'To savings' : category === 'W-2' ? 'Paycheck' : (ref ?? category);
const cardDueNote = 'The scheduled payment does not establish the card due date or the amount due.';

export function compareTransfer(sample, { late = false, protect = false } = {}) {
  const floor = sample.floor ?? 300000;
  const before = sample.calendar.filter(entry => !late || entry.category !== 'Dividend');
  const getBalances = (rows, adjustment) => {
    let balance = sample.checking;
    return rows.map(entry => {
      const cents = entry.amount + (entry.category === 'Savings' ? adjustment : 0);
      balance += cents;
      return { ...entry, balance, amount: cents };
    });
  };
  const first = getBalances(before, 0);
  const reduction = Math.max(0, floor - Math.min(...first.map(entry => entry.balance)));
  const entries = protect ? getBalances(before, reduction) : first;
  const low = entries.reduce((minimum, entry) => entry.balance < minimum.balance ? entry : minimum);
  return { entries, low, gap: Math.max(0, floor - low.balance), reduction };
}

function trend(history) {
  const min = Math.min(...history.map(point => point[1]));
  const max = Math.max(...history.map(point => point[1]));
  const start = Date.parse(history[0][0]);
  const end = Date.parse(history.at(-1)[0]);
  const coordinates = history.map(([date,cents]) => [
    5 + 990 * (Date.parse(date) - start) / (end - start),
    91 - 81 * (cents - min) / (max - min)
  ]);
  const line = coordinates.map(([x,y], i) => (i ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2)).join(' ');
  return '<figure class="plot" aria-label="Sample wealth rose from ' + moneyCents(history[0][1]) + ' to ' +
    moneyCents(history.at(-1)[1]) + '"><svg aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none">' +
    '<defs><linearGradient id="shade" x2="0" y2="1"><stop stop-color="var(--dc-accent)" stop-opacity=".2"/><stop offset="1" stop-color="var(--dc-accent)" stop-opacity="0"/></linearGradient></defs>' +
    '<path d="' + line + ' V100 H5 Z" stroke="none" fill="url(#shade)"/><path d="' + line +
    '" stroke="var(--dc-accent)" stroke-width="2.35" vector-effect="non-scaling-stroke"/></svg>' +
    '<figcaption class="flex axis"><span>Jan</span><span>Apr</span><span>Jul</span><span>Oct</span><span>Dec</span></figcaption></figure>';
}

function moneyView(records, sample, url, banking) {
  const accounts = sample ? sample.accounts : records?.sections?.find(section => section.id === 'position')?.rows ?? [];
  return '<div class="columns"><section class="rail"><h2>Account balances</h2><p class="copy">' + (sample ? 'Fictional closing balances' : 'Recorded in Master Data') + '</p><div class="shortcuts">' +
    (banking ? row('Connect Bank','Manage accounts with Plaid','',url('/inputs#banking')) : '') +
    (accounts.length ? accounts.map(([ , name, value]) => sample ? '<div class="account-row"><span>' + escape(name) + '</span><b>' + formatMoney(value) + '</b></div>' : row(name,'Saved balance',formatMoney(value),url('/master-data'))).join('') :
      row('Master Data','No saved account balances','Pending',url('/master-data'))) +
    '</div></section><section class="book"><h2>Transactions</h2>' +
    (sample ? '<label class="finder"><span class="sr-only">Search sample transactions</span><input type="search" data-ledger-search placeholder="Find a transaction"></label>' +
      sample.december.toReversed().map(entry => '<details class="transaction" data-transaction><summary><span>' +
      escape(entry.description) + '<small>' + formatDate(entry.date) + (entry.review ? ' · Review' : '') +
      '</small></span><b>' + signed(Object.values(entry.legs)[0]) + '</b></summary><dl>' +
      Object.entries(entry.legs).map(([account, cents]) => '<div><dt>' + escape(account.replaceAll('_',' ')) + '</dt><dd>' +
      formatMoney(cents / 100, { statement: true }) + '</dd></div>').join('') +
      '</dl>' + (entry.review ? '<p>' + escape(entry.review) + '</p>' : '') + '</details>').join('') + '<p data-empty hidden>No matching transactions.</p>' :
      '<p class="extra">Transaction history is pending. Your account balances and current planning inputs are available above.</p>') +
    '</section></div>';
}

function independenceBrief({ data, baseline, alternatives, sample, url }) {
  const { status, title, basis, first, constraint, decision } = independenceFacts(data, { baseline, alternatives });

  return '<section class="fi-brief" aria-labelledby="fi-title"><header class="fi-head"><h2 id="fi-title">Financial independence</h2>' +
    (sample ? '<p class="sub">Fictional forecast inputs · Separate from the example cash calendar</p>' : '') +
    '</header><div class="fi-readings"><div class="fi-date"><p class="sub">' + escape(basis) + '</p>' +
    '<p class="fi-value' + (status === 'Ready' ? '' : ' warning') + '">' + escape(title) + '</p>' +
    (first ? '<p class="copy">First 100% coverage in this scenario · ' +
      escape(first) + '</p>' : '') + '</div>' +
    '<div><h3>What determines the date</h3><p>' + escape(constraint) + '</p></div>' +
    '<div><h3>What could move it</h3>' + (decision ? '<p><strong>' + escape(decision.name) + '</strong></p>' +
      '<p class="copy">' + escape(decision.date + ' · ' + decision.impact) + '</p>' :
      '<p class="copy">' + (status === 'Ready' ? 'No costed decision improves this forecast.' :
        'Decision ranking is pending verification.') + '</p>') + '</div></div>' +
    '<details><summary>How long the income must last ' + icon('down') + '</summary>' +
    '<p>From the candidate month, employment income stops. The model tests spending, liquidity, required reserves and commitments every month through the end of the forecast.</p></details>' +
    '<div class="fi-links"><a href="' + url('/forecast') + '">Full forecast ' + icon('next') +
    '</a><a href="' + (decision ? url('/decisions?type=' + decision.type) : url('/decisions')) + '">Decision Lab ' + icon('next') +
    '</a><a href="' + url('/decisions/payoff') + '">Mortgage payoff ' + icon('next') +
    '</a>' + (status !== 'Ready' ? '<a href="' + url('/confidence') + '">Data confidence ' + icon('next') + '</a>' : '') +
    '</div></section>';
}

function monthlyWindow(data, baseline, now = new Date()) {
  const current = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  const rows = (baseline.forecasts?.base ?? []).filter(r =>
    data.environment !== 'live' || monthLabel(data.asOf, r.month) >= current).slice(0, 12);
  if(data.flow){
    const window=(baseline.forecasts.base??[]).slice(data.flow.start,data.flow.start+60);
    return {rows:window,low:window.find(r=>Number.isFinite(r.afterReserves)&&Math.round(r.afterReserves*100)<0),complete:window.length===60&&window.every(r=>Number.isFinite(r.afterReserves))};
  }
  const valid = rows.filter(r => Number.isFinite(r.cash) && Number.isFinite(r.reservedCash));
  const low = valid.find(r => Math.round(r.cash * 100) < Math.round(r.reservedCash * 100));
  return { rows, low, complete: rows.length > 0 && valid.length === rows.length };
}

export function cashBrief(data, baseline, url, now) {
  const { rows, low, complete } = monthlyWindow(data, baseline, now);
  const label = month => formatMonth(monthLabel(data.asOf, month));
  const title = data.flow&&data.flow.asset==null?'Emergency reserve · Unrecorded':low ? 'Projected reserve gap · ' + label(low.month) :
    complete ? 'Monthly cash outlook' : 'Cash forecast pending';
  const copy = data.flow&&data.flow.asset==null?'The emergency balance is missing. Review the recorded account to calculate the gap.':low ? formatMoney((Math.round(low.reservedCash * 100) - Math.round(low.cash * 100)) / 100, { statement: true }) +
      ' below the household reserve requirement at month-end.' :
    complete ? 'No projected month-end household reserve gap from ' + label(rows[0].month) + ' through ' + label(rows.at(-1).month) + '.' :
    'Review the forecast dates, cash balance and reserve inputs.';
  return '<a class="brief' + (low ? '' : ' neutral-brief') + '" href="' +
    url(data.flow&&data.flow.asset==null?'/inputs#ledger':low || complete ? '/?tab=plan#cash-calendar' : data.flow?'/inputs#ledger':'/inputs#assumptions') + '"><span class="label">' +
    icon('clock') + (baseline.provisional ? 'Provisional · ' : '') + 'Monthly forecast' + icon('go') +
    '</span><span class="lead">' + escape(title) + '</span><span class="copy">' + escape(copy) + '</span></a>';
}

export function monthlyCalendar(data, baseline, url, now) {
  const { rows, low, complete } = monthlyWindow(data, baseline, now);
  const heading = data.flow && data.flow.asset==null ? 'Emergency reserve · Unrecorded. Review the emergency balance to calculate the gap.' : data.flow?.partial?'Mid-month statements need remaining transactions before forecasting':low ? 'First projected reserve shortfall · ' + formatMonth(monthLabel(data.asOf, low.month))
    : complete ? 'No month-end reserve shortfall in this period' : 'Monthly forecast pending';
  const schedule=data.flow?fundingEstimate(data,baseline)?.schedule:null;
  const details = rows.map(r => {
    const fund=schedule?.find(item=>item.month===r.month);
    const entries = data.flow ? [['Opening Personal + Expense',r.opening.cash],['Take-home pay',r.w2],['Expense transfer · internal',data.flow.expense],['Travel allocation',data.flow.travel==null?null:-data.flow.travel],['Distributions',data.flow.missingDistribution?null:r.investmentCash],['Draws',r.draw],['Spending',-r.spending],['Contributions',-r.contribution],['Obligations',-r.obligations],['Sale',r.saleProceeds],['Payoff transfer',-r.payoffTransfer],['Closing cash',r.cash],['Emergency asset',r.reserveAsset],['Emergency floor',r.emergencyTarget],['Household holdback',r.reserveAsset==null?null:r.reservedCash],['After reserves',r.afterReserves],['Basement → payoff fund',r.basement],['Quarterly sweeps → payoff fund',r.sweeps],...r.rentals.map(item=>[escape(item.name)+' · closing after sweep',item.closing]),['Spending coverage',formatPercent(r.coverage)],['Payoff scenario · fund',fund?.saved],['Payoff scenario · gap',fund?.gap],['First payment avoided',fund?.freed||null],...r.payments.map(p=>[p.date+' → payoff fund',p.amount])] : [['Opening cash', r.opening.cash], ['Take-home pay', r.w2],
      ['Net rentals', r.rentalCash], ['Distributions', r.investmentCash], ['Draws', r.draw],
      ['Sale proceeds', r.saleProceeds], ['Spending including debt', -r.spending],
      ['Obligations', -r.obligations], ['Contributions', -r.contribution], ['Payoff savings transfer', -r.payoffTransfer], ['Closing cash', r.cash],
      ['Cash needed for reserves', r.reservedCash], ['After reserves', r.cash - r.reservedCash]];
    return '<details><summary><span>' + escape(formatMonth(monthLabel(data.asOf, r.month))) +
      ((data.flow?data.flow.asset!=null&&r.afterReserves!=null&&Math.round(r.afterReserves*100)<0:Math.round(r.cash * 100) < Math.round(r.reservedCash * 100)) ? ' · Shortfall' : '') + '</span><strong>' + formatMoney(data.flow?r.afterReserves:r.cash) +
      '</strong></summary><dl>' + entries.map(([label, value]) => '<div><dt>' + label +
      '</dt><dd>' + (typeof value==='string'?escape(value):formatMoney(value)) + '</dd></div>').join('') + '</dl></details>';
  });
  const body=data.flow?details.slice(0,12).join('')+'<details><summary>Months 13–60</summary>'+details.slice(12).join('')+'</details>':details.join('');
  return '<section class="book" id="cash-calendar" ><h2>Cash calendar</h2><p>' + escape(heading) +
    '</p><p class="extra">' + (baseline.provisional ? 'Provisional · ' : '') +
    'Month-end checking less required household holdback. First 12 months shown, then months 13–60. A dated checking forecast needs opening balances and scheduled obligations.</p>' +
    body + '</section>';
}

function planView(data, forecastResult, sample, url) {
  const { baseline } = forecastResult;
  const independence = independenceBrief({ data, ...forecastResult, sample, url });
  const forecast = '<div class="shortcuts">' +
    row('Adjust the plan','Spending, income and reserve inputs','',url('/inputs')) +
    (baseline.confidence.status==='Ready' ? row('Data Confidence','Check assumptions and missing records','',url('/confidence')) : '') +
    row('Master Data','Review recorded values','',url('/master-data')) + '</div>';
  const current = data.flow?datedPosition(data,baseline):baseline.current;
  if (!sample) return independence + '<div class="columns"><section class="rail"><h2>Household plan</h2><p class="copy">Forecast · monthly spending</p><div class="sum">' +
    formatMoney(current?.normalizedSpending) + '</div>' + forecast +
    '</section>' + monthlyCalendar(data, baseline, url) + '</div>';
  return independence + '<div class="columns"><section class="rail"><h2>Checking forecast</h2>' +
    '<div class="segments" role="group" aria-label="Savings transfer"><button type="button" data-protect="no" aria-pressed="true">As scheduled</button><button type="button" data-protect="yes" aria-pressed="false">Keep the floor</button></div>' +
    '<label class="toggle"><input data-late type="checkbox"> Dividend arrives late</label><div class="result" data-result aria-live="polite"></div>' +
    forecast + '</section><section class="book"><h2>Coming up</h2><p class="copy">Fictional scheduled movements · ' + cardDueNote + '</p><dl data-calendar></dl></section></div>' + monthlyCalendar(data, baseline, url);
}

// Today (wireframe 3.1): coverage ring, net worth, one Needs Attention card, quiet links.
// Every figure comes from the household data (fictional in UAT); unknown stays unknown.
const ringStops = [[0, [224, 122, 107]], [.5, [224, 168, 62]], [.75, [201, 209, 61]], [1, [61, 220, 151]]];
function ringColor(t) {
  const k = ringStops.findIndex(([at]) => at >= t);
  if (k <= 0) return 'rgb(' + ringStops[0][1] + ')';
  const [a, from] = ringStops[k - 1], [b, to] = ringStops[k];
  const f = (t - a) / (b - a);
  return 'rgb(' + from.map((c, n) => Math.round(c + (to[n] - c) * f)).join(',') + ')';
}
// Drawn as 1% arc pieces so the colour follows the ring clockwise (red low, green at 100%).
// No inline styles: the Pages CSP blocks them.
export function coverageRing(coverage) {
  const known = Number.isFinite(coverage);
  const filled = known ? Math.max(0, Math.min(1, coverage)) : 0;
  const r = 78, point = t => [90 + r * Math.sin(2 * Math.PI * t), 90 - r * Math.cos(2 * Math.PI * t)].map(v => v.toFixed(2));
  let arcs = '';
  const pieces = Math.round(filled * 100);
  for (let n = 0; n < pieces; n++) {
    const [x1, y1] = point(n / 100), [x2, y2] = point(Math.min(filled, (n + 1.4) / 100));
    arcs += '<path d="M' + x1 + ' ' + y1 + 'A' + r + ' ' + r + ' 0 0 1 ' + x2 + ' ' + y2 + '" stroke="' + ringColor((n + .5) / 100) + '"/>';
  }
  if (pieces) {
    const [x, y] = point(Math.max(0, filled - .001));
    arcs = '<circle cx="90" cy="10" r="6" fill="' + ringColor(0) + '"/>' + arcs + '<circle cx="' + x + '" cy="' + y + '" r="6" fill="' + ringColor(filled) + '"/>';
  }
  return '<svg class="ring" viewBox="0 0 180 180" role="img" aria-label="Spending coverage ' + escape(known ? formatPercent(coverage) : 'unknown') + '">' +
    '<circle class="ring-track" cx="90" cy="90" r="78"/><g class="ring-fill">' + arcs + '</g>' +
    '<text class="ring-value" x="90" y="92" text-anchor="middle">' + escape(known ? formatPercent(coverage) : 'Unknown') + '</text>' +
    '<text class="ring-label" x="90" y="116" text-anchor="middle">spending coverage</text></svg>';
}

function coverageCard(data, baseline, url) {
  const r = datedPosition(data, baseline);
  const known = Number.isFinite(r?.coverage);
  const month = r ? ' (' + formatMonth(monthLabel(data.asOf, r.month)) + ')' : '';
  const sentence = known ? 'Rentals and investments cover ' + formatPercent(r.coverage) + ' of monthly spending without paychecks' + month + '.' +
    (baseline.provisional || data.rentalStart ? ' Provisional.' : '') : 'Coverage is unknown. Check spending and rental inputs.';
  return '<section class="today-card coverage-card" id="coverage-today">' + coverageRing(r?.coverage) +
    '<p class="copy">' + escape(sentence) + '</p><a class="flow-link" href="' + url('/money-flow') + '">See Money Flow →</a></section>';
}

function netWorthCard(records, sample) {
  if (sample) {
    const wealth = sample.history.at(-1)[1];
    return '<section class="today-card wealth" id="net-worth"><div class="flex"><strong>Net worth</strong><small>Year to date</small></div>' +
      '<div class="sum">' + moneyCents(wealth) + '</div><div class="change"><span class="gain">' + icon('arrow') +
      signed(wealth - sample.history[0][1]) + '</span><small>Estimate · fictional sample</small></div>' + trend(sample.history) + '</section>';
  }
  const total = records?.sections ? masterDataTotals(records).estimatedNetWorth : null;
  return '<section class="today-card wealth" id="net-worth"><div class="flex"><strong>Net worth</strong><small>Estimate · Master Data</small></div>' +
    '<div class="sum">' + (total == null ? 'Unknown' : formatMoney(total)) + '</div>' +
    '<p class="extra">Saved assets and property equity. The year-to-date chart is pending a reconciled balance history.</p></section>';
}

function cashLeft(data, baseline) {
  const split = cashSplit(data);
  const position = data.flow ? datedPosition(data, baseline) : baseline.current;
  return split.liquid == null || position?.availableCash == null ? 'Pending' : formatMoney(position.availableCash);
}

// Candidate rows in priority order. The card shows two plus "Cash left after reserves"
// (three rows at most); anything else sits behind "more", never dropped.
function attentionItems(data, baseline, sample, url, now) {
  const items = [];
  const add = (label, detail, value, path) => items.push([label, detail, value, path]);
  if (sample) {
    const { low, gap } = compareTransfer(sample);
    if (gap) add('A ' + moneyCents(gap) + ' gap before payday', 'Projected low ' + formatScheduleDay(low.date) + ', below the sample floor', 'Review', '/calendar');
    const review = sample.december.filter(entry => entry.review).length;
    if (review) add(review + (review === 1 ? ' transaction' : ' transactions') + ' to review', 'Fictional sample activity', 'Review', '/?tab=money');
    return items;
  }
  const flow = data.flow, current = flow ? datedPosition(data, baseline) : null;
  if (flow && flow.asset == null) add('Emergency reserve unrecorded', 'Record the balance so the gap can be worked out', 'Fix', '/inputs#reserves');
  else {
    const { low, complete } = monthlyWindow(data, baseline, now);
    if (low) add('Projected reserve gap · ' + formatMonth(monthLabel(data.asOf, low.month)), 'Below the household reserve at month-end',
      formatMoney((Math.round(low.reservedCash * 100) - Math.round(low.cash * 100)) / 100), '/calendar');
    else if (current?.reserveGap > 0) add('Emergency reserve gap', 'Still needed to reach the six-month target', formatMoney(current.reserveGap), '/inputs#reserves');
    else if (!complete && !flow) add('Cash forecast pending', 'Review the forecast dates, cash balance and reserve inputs', 'Review', '/inputs#assumptions');
  }
  if (!flow) return items;
  const transfers = sweepTransfers(data, baseline);
  const due = transfers.filter(t => t.status === 'due');
  if (due.length) add(due.length === 1 ? 'Transfer due · ' + due[0].name : due.length + ' transfers due', 'Move to Financial Freedom · the app doesn\'t move money', 'Review', '/decisions/payoff');
  for (const p of current?.rentals ?? []) if (p.cash < 0) add(p.name, 'Net rent below costs', formatMoney(p.cash), '/money-flow');
  if (flow.paired.pending.length) add('Reconcile activity', 'One-time or unmatched rows', String(flow.paired.pending.length), '/inputs#ledger');
  const old = data.ledger?.history?.at(-1);
  const oracle = fundingEstimate(data, baseline);
  for (const [key, label, value] of [['crossing', 'Funding estimate moved', oracle?.crossing], ['fi', 'Durable independence moved', baseline.durable]])
    if (old?.[key] && old[key] !== monthLabel(data.asOf, value)) add(label, 'Was ' + old[key] + ' at the last ledger close', monthLabel(data.asOf, value) ?? 'Unknown', '/forecast');
  if (current && old?.spending != null && old.spending !== current.normalizedSpending)
    add('Spending plan changed', 'Compared with the last review', formatMoney(current.normalizedSpending - old.spending), '/inputs#ledger');
  const planned = transfers.filter(t => t.status !== 'due' && t.status !== 'done');
  if (planned.length) add(planned.length + (planned.length === 1 ? ' planned transfer' : ' planned transfers') + ' this quarter', 'Quarterly sweeps to Financial Freedom', 'Review', '/decisions/payoff');
  return items;
}

export function needsAttention(data, baseline, sample, url, now) {
  const items = attentionItems(data, baseline, sample, url, now);
  const shown = items.slice(0, 2), more = items.slice(2);
  const line = ([label, detail, value, path]) => row(label, detail, value, url(path));
  return '<section class="today-card attention" id="needs-attention"><h2 class="eyebrow">Needs attention</h2>' +
    (items.length ? '' : '<p class="copy">Nothing needs your attention right now.</p>') + shown.map(line).join('') +
    row('Cash left after reserves', 'Before upcoming bills', cashLeft(data, baseline), url('/inputs#cash')) +
    (more.length ? '<details class="more"><summary>' + more.length + ' more</summary>' + more.map(line).join('') + '</details>' : '') + '</section>';
}

function todayView({ data, baseline, records, sample, url }) {
  const quiet = [['Account ledger', '/inputs#ledger'], ['Master Data', '/master-data'], ['Cockpit', '/cockpit'], ['Walkthrough', '/?guide=1']];
  return '<div class="today-grid">' + coverageCard(data, baseline, url) + netWorthCard(records, sample) + needsAttention(data, baseline, sample, url) + '</div>' +
    '<div class="guide-links quiet-links" role="navigation" aria-label="More">' + quiet.map(([label, path]) => '<a href="' + url(path) + '">' + label + '</a>').join('') + '</div>';
}

// Money and Plan screens that the builder package adds. Each phase replaces its
// placeholder with the real screen; until then the screen says where things are today.
const screens = {
  transactions: ['money', 'Transactions', 'Every transaction with its budget and category tag.', [['Accounts', '/?tab=money']], 'task #185'],
  budget: ['money', 'Budget', 'Business first, then household, then total cash flow.', [['Money Flow', '/money-flow']], 'task #185'],
  spending: ['money', 'Spending', 'Spending by your budget categories over time.', [['Accounts', '/?tab=money']], 'task #185'],
  safe: ['money', 'Safe to spend', 'What is safe to spend, what is reserved, and why.', [['Plan', '/?tab=plan']], 'task #185'],
  statements: ['money', 'Statements', 'Balance sheet, income statement and cash flow.', [['Master Data', '/master-data']], 'task #186'],
  calendar: ['plan', 'Calendar', '', [], '']
};

export function alfredReview({ base, tab, screen, stub, data, sample, signedIn }) {
  if (Object.hasOwn(screens, screen ?? '')) return screenReview({ base, screen, data, sample, signedIn });
  const active = Object.hasOwn(tabs, tab ?? '') ? tab : 'today';
  const url = path => pageUrl(base, path);
  const href = key => url('/?tab=' + key);
  const records = stub.masterData();
  // The sample ledger and the existing fictional planning inputs use different snapshots.
  const forecastResult = active === 'plan'
    ? evaluate(data, null, Object.values(stub.decisions?.()?.entries ?? {}))
    : active === 'today' ? evaluate(data) : null;
  const view = active === 'today' ? todayView({ data, baseline: forecastResult.baseline, records: sample ? null : records, sample, url }) :
    active === 'money' ? moneyView(sample ? null : records, sample, url, signedIn && stub.bank && data.flow) : planView(data, forecastResult, sample, url);
  const name = tabs[active][0];
  const stamp = sample ? 'Example · Dec 13, 2026' : [records?.effectiveDate && 'Records · ' + records.effectiveDate,
    data.snapshotAsOf && 'Rentals · ' + data.snapshotAsOf.slice(0,10)].filter(Boolean).join(' · ');
  const content = '<div class="mast"><h1>' +
    name + '</h1>' + (stamp ? '<span class="date">' + escape(stamp) + '</span>' : '') + '<span id="mode">' +
    (sample ? 'Fictional UAT' : 'Your household') + '</span></div>' + view;
  return alfredShell({base,active,sub:active==='today'?null:active==='money'?'accounts':'plan',signedIn,sample,content});
}

function screenReview({ base, screen, data, sample, signedIn }) {
  const [active, name, purpose, links, task] = screens[screen];
  const url = path => pageUrl(base, path);
  const mast = '<div class="mast"><h1>' + escape(name) + '</h1><span id="mode">' + (sample ? 'Fictional UAT' : 'Your household') + '</span></div>';
  const body = screen === 'calendar' ? monthlyCalendar(data, evaluate(data).baseline, url) :
    '<section class="book pending-screen"><h2>Coming next</h2><p>' + escape(purpose) + '</p><p class="copy">This screen is being built (' +
    escape(task) + '). Nothing here is estimated or filled in yet.</p><div class="shortcuts">' +
    links.map(([label, path]) => row(label, 'Where this lives today', '', url(path))).join('') + '</div></section>';
  return alfredShell({ base, active, sub: screen, signedIn, sample, content: mast + body });
}

// Pinned under the toolbar on Money and Plan screens only (builder package §4).
function subNav(url, active, sub) {
  const items = subnav[active];
  if (!items) return '';
  return '<div class="subnav-bar"><div class="subnav" role="navigation" aria-label="' + tabs[active][0] + ' sections">' + items.map(([key, label, path]) =>
    '<a href="' + escape(url(path)) + '"' + (key === sub ? ' aria-current="page"' : '') + '>' + label + '</a>').join('') + '</div></div>';
}

export function alfredShell({base,active,sub,signedIn,sample,content=''}) {
  const url = path => pageUrl(base, path);
  const href = key => url('/?tab=' + key);
  const start = symbols + '<a class="skip" href="#main">Skip to briefing</a><header><div class="bar"><a class="home" href="' +
    escape(alfredHome) + '">' + icon('home') + 'Home</a><a class="brand" href="' + href('today') +
    '">Personal CFO</a><button id="theme" class="icon" aria-label="Switch theme"></button>' +
    (signedIn ? '<button type="button" data-sign-out>Sign out</button>' : '<a href="' + url('/sign-in') + '">Sign in</a>') + '</div></header>' +
    subNav(url, active, sub) + '<div class="frame">' +
    '<nav aria-label="Personal CFO">' + Object.entries(tabs).map(([key, [text, svg]]) => '<a href="' + href(key) + '"' +
    (key === active ? ' aria-current="page"' : '') + '>' + icon(svg) + text + '</a>').join('') +
    '<button class="ask" type="button" aria-haspopup="dialog" aria-controls="ask-alfred" data-alfred-ask>' + icon('alfred') + 'Ask Alfred</button></nav><main id="main">';
  return start + content + '</main></div>' +
    '<dialog id="ask-alfred" aria-labelledby="alfred-title"><div class="cap"><button class="icon" data-alfred-close aria-label="Close">' +
    icon('close') + '</button></div><div class="alfred-questions"><h2 id="alfred-title">Ask Alfred</h2>' +
    '<p class="copy">' + (sample ? 'Answers from fictional records only' : 'Answers from your saved data only') + ' · Read-only answers</p>' +
    '<form data-alfred-question><label for="alfred-question">Ask about your plan</label><div class="question-input">' +
    '<input id="alfred-question" name="question" type="text" maxlength="240" autocomplete="off" required placeholder="What is my independence date?">' +
    '<button type="submit" aria-label="Show answer">' + icon('go') + '</button></div></form>' +
    '<div class="suggested-questions" aria-label="Suggested questions">' +
    Object.entries(topics).map(([key, title]) => '<button type="button" data-answer-topic="' + key + '">' + escape(title) + '</button>').join('') +
    '</div><div class="alfred-answer" role="status" aria-live="polite" aria-atomic="true" data-alfred-answer></div></div></dialog>';
}

function bindAlfredQuestions(document, { base, data, stub, sample }) {
  let forecast;
  const dialog = document.getElementById('ask-alfred');
  const form = dialog.querySelector('[data-alfred-question]');
  const output = dialog.querySelector('[data-alfred-answer]');
  const url = path => pageUrl(base, path);
  const node = (tag, value) => {
    const element = document.createElement(tag);
    element.textContent = value;
    return element;
  };
  function answer(topic) {
    // Reuse the records the authenticated router has already loaded. No external
    // search, model call, browser storage, or additional data access is needed.
    if (topic && topic !== 'cash') forecast ??= evaluate(data, null, Object.values(stub.decisions?.()?.entries ?? {}));
    const result = answerAlfred(topic, { data, forecast, records: sample ? null : stub.masterData(),
      fictional: Boolean(sample), url, sample });
    output.replaceChildren(node('h3', result.title));
    if (result.basis) {
      const basis = node('p', result.basis);
      basis.className = 'sub';
      output.append(basis);
    }
    output.append(node('p', result.explanation));
    if (result.facts.length) {
      const facts = document.createElement('dl');
      for (const [label, value] of result.facts) {
        const row = document.createElement('div');
        row.append(node('dt', label), node('dd', value));
        facts.append(row);
      }
      output.append(facts);
    }
    if (result.sources.length) {
      output.append(node('h4', 'Sources'));
      const sources = node('ul', '');
      for (const { label, href } of result.sources) {
        const link = node('a', label);
        link.href = href;
        const item = node('li', '');
        item.append(link);
        sources.append(item);
      }
      output.append(sources);
    }
    const follow = node('button','Ask a follow-up');
    follow.type='button';
    follow.onclick=()=>{form.elements.question.focus();form.elements.question.select();};
    output.append(follow);
    output.scrollIntoView({ block: 'nearest' });
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    answer(classifyQuestion(form.elements.question.value));
  });
  for (const button of dialog.querySelectorAll('[data-answer-topic]')) {
    button.onclick = () => answer(button.dataset.answerTopic);
  }
}

export function bindAlfred(document, { base, data, stub, sample }) {
  // Desktop wireframes put the sub-navigation under the page title instead of under
  // the toolbar. CSS shows one copy per width, so only one is ever in the page outline.
  const pinned = document.querySelector('.subnav-bar .subnav');
  const head = document.querySelector('main .mast, main .screen-head');
  if (pinned && head && !document.querySelector('.subnav.inline')) {
    const inline = pinned.cloneNode(true);
    inline.classList.add('inline');
    head.after(inline);
  }
  const dialog = document.getElementById('ask-alfred');
  const ask = document.querySelector('[data-alfred-ask]');
  ask.onclick = () => {
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('input').focus();
  };
  dialog.querySelector('[data-alfred-close]').onclick = () => dialog.close();
  dialog.onclose = () => ask.focus();
  bindAlfredQuestions(document, { base, data, stub, sample });
  bindTheme(document);
  const search = document.querySelector('[data-ledger-search]');
  if (search) search.oninput = () => {
    const matches = [...document.querySelectorAll('[data-transaction]')].filter(item => {
      item.hidden = !item.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
      return !item.hidden;
    });
    document.querySelector('[data-empty]').hidden = matches.length > 0;
  };
  const result = document.querySelector('[data-result]');
  if (!result || !sample) return;
  const checkbox = document.querySelector('[data-late]');
  const buttons = document.querySelectorAll('[data-protect]');
  let protect = false;
  function refresh() {
    const { entries, low, gap } = compareTransfer(sample, { late: checkbox.checked, protect });
    result.innerHTML = '<span class="sub">' + (protect || checkbox.checked ? 'Hypothetical' : 'Forecast') + ' · ' +
      formatScheduleDay(low.date) + ' low</span><b>' + moneyCents(low.balance) + '</b><span class="' +
      (gap ? 'warning' : 'quiet') + '">' + (gap ? moneyCents(gap) + ' below your ' + moneyCents(sample.floor ?? 300000) + ' floor' :
        'At your ' + moneyCents(sample.floor ?? 300000) + ' floor · No extra cushion') + '</span>';
    document.querySelector('[data-calendar]').innerHTML = entries.map(entry => '<div><dt>' +
      formatScheduleDay(entry.date) + ' · ' + attr(entry.category) + '<br><small>' + signed(entry.amount) +
      '</small></dt><dd>' + moneyCents(entry.balance) + '</dd></div>').join('');
    for (const button of buttons) button.setAttribute('aria-pressed', String((button.dataset.protect === 'yes') === protect));
  }
  checkbox.onchange = refresh;
  for (const button of buttons) button.onclick = () => {
    protect = button.dataset.protect === 'yes';
    refresh();
  };
  refresh();
}


export function bindTheme(document){
  const theme = document.querySelector('#theme');
  function setTheme(next) {
    document.documentElement.dataset.theme = next;
    theme.setAttribute('aria-label', next === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    theme.innerHTML = icon('sun');
  }
  let preferred = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  try { preferred = localStorage.getItem('dc-theme') === 'light' ? 'light' : localStorage.getItem('dc-theme') === 'dark' ? 'dark' : preferred; } catch {}
  setTheme(preferred);
  window.addEventListener('storage',event=>{
    if(event.key==='dc-theme' && ['dark','light'].includes(event.newValue)) setTheme(event.newValue);
  });
  theme.onclick = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try { localStorage.setItem('dc-theme', next); } catch {}
  };
}
