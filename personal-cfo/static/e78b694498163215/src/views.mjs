import { allocationReview, datedPosition, payoffBridge, payoffTarget, sweepPlan, floorHold, sweepTransfers, assumptions, countedSpending, loans, monthLabel, mortgageSavingsProgress, propertyCashAvailability, rentalFields, scenarios } from './engine.mjs';
import { payoffCoverage, payoffMonthLabel, payoffProjection, payoffTimeline } from '../assets/payoff.mjs';
import { alfredHome } from './environment.mjs';
import { formatMoney, formatMonthly, formatPercent } from './format.mjs';
import { masterDataTotals } from './master-data.mjs';
import { BASEMENT_RULE, cashPools, takeHome, householdBridge, fundRollforward, BONUS_NOTE, bonusNote, COVERAGE_DEFINITION, DISPLAY_MONTHS, EXTRAPOLATED, costGapNote, costGaps, coverageFacts, coverageLabel, displayStart, extrapolated } from './plan-facts.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const e = escape;
const words = value => value.replace(/[A-Z]/g, c => ' ' + c.toLowerCase()).replace(/^./, c => c.toUpperCase());
// Display formatting comes from format.mjs (CF-9): whole dollars everywhere except statement figures.
const money = value => formatMoney(value);
// Audit item 29: take-home with cents shows them, so the month × 12 line multiplies out (#228).
const exactPay = value => formatMoney(value, { statement: !Number.isInteger(value) });
function coverageNote(data,baseline,current,costs=true){
  if(!current) return '';
  const reason=baseline.provisional || data.rentalStart ? ' Provisional · Based on forecast inputs and rental estimates.' : '';
  return '<p class="muted">'+e(date(data.asOf,current.month))+' · '+e(COVERAGE_DEFINITION)+reason+'</p>'+(costs?costNote(data):'');
}
// Task #215: coverage built on costs with no evidence says so, and names them.
function costNote(data){
  const note=costGapNote(costGaps(data));
  return note?'<p class="muted">'+e(note)+'</p>':'';
}
const pct = value => formatPercent(value);
// Audit items 28 and 29: money amounts show to the cent, not as raw floats. Rates (below 1) keep
// their precision, and whole numbers stay as they are.
const shown = (value, type) => type === 'number' && Number.isFinite(value) && !Number.isInteger(value) && Math.abs(value) >= 1 ? Math.round(value * 100) / 100 : value;
// Audit item 28: rates are stored as decimals (0.051). The input keeps that format so saving
// doesn't change, and a hint under it reads it as a percent.
const rateField = name => /(rate|return|growth|yield|change|vacancy)$/i.test(name.split('.').at(-1));
// Muse finding #261-5: every rate gets a hint, worded for what it is. A tax rate isn't "a year".
const rateUnit = name => { const last = name.split('.').at(-1); return /tax/i.test(last) ? ' tax' : /vacancy/i.test(last) ? ' of rent' : /change$/i.test(last) ? ' a year, added to the base return' : ' a year'; };
function field(name, label, value, type = 'number') {
  const hint = type === 'number' && rateField(name) && Number.isFinite(value) && Math.abs(value) < 1 ? `<small class="rate-hint">= ${e((Math.round(value * 10000) / 100).toString())}%${e(rateUnit(name))}</small>` : '';
  return `<label>${e(label)}<input name="${e(name)}" data-type="${type}" type="${type}" value="${e(shown(value, type))}"${type === 'number' ? ' step="any" placeholder="Enter value"' : ''}>${hint}</label>`;
}
function select(name, label, value, entries) {
  return `<label>${e(label)}<select name="${e(name)}"><option value="">Choose…</option>${entries.map(([key, title]) => `<option value="${e(key)}"${key === value ? ' selected' : ''}>${e(title)}</option>`).join('')}</select></label>`;
}
const grid = body => `<div class="fields">${body}</div>`;
const section = (title, body) => `<section class="panel"><h2>${title}</h2>${body}</section>`;
const csrf = token => `<input type="hidden" name="csrf" value="${e(token)}">`;
const summary = (pairs, rich = false) => `<dl>${pairs.map(([k, v]) => `<div><dt>${e(k)}</dt><dd>${v == null || v === '' ? 'Pending' : rich ? v : e(v)}</dd></div>`).join('')}</dl>`;
// Four tabs, each with its child screens (CF-2). A child screen keeps its parent tab current on
// the phone, shows a back link, and sits indented under the parent in the desktop sidebar.
// Children marked `contextual` only appear in the sidebar while you're on them.
const navTree = [
  { href: '/', label: 'Cockpit', screen: 'Cockpit', icon: 'cockpit', children: [
    { href: '/money-flow', label: 'Money Flow' }, { href: '/confidence', label: 'Data Confidence' },
    { href: '/review-states', label: 'Review UAT states', contextual: true }] },
  { href: '/forecast', label: 'Forecast', screen: 'Forecast', icon: 'forecast', children: [] },
  { href: '/decisions', label: 'Decisions', screen: 'Decision Lab', icon: 'decisions', children: [
    { href: '/decisions/payoff', label: 'Payoff plan' }, { href: '/decisions/preview', label: 'Decision preview', contextual: true }] },
  { href: '/inputs', label: 'Settings', screen: 'Settings', icon: 'inputs', children: [
    { href: '/master-data', label: 'Master Data' }] }
];
const icons = {
  cockpit: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 15l3-3 2 2 3-5"/>',
  forecast: '<path d="M4 19V5M4 19h16M7 15l4-4 3 2 5-6"/>',
  decisions: '<path d="M6 5v6m0 0v8m0-8h7l5-5m-5 5 5 5M15 6h3v3m-3 7h3v-3"/>',
  inputs: '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M8 8h8m-8 4h8m-8 4h5"/>'
};
const icon = name => `<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
export const homeLink = href => `<a class="quiet directory-home" href="${href}" aria-label="Home to the Alfred directory">Home</a>`;
export const directoryHomeLink = homeLink(alfredHome);
// `current` is this screen's route; `parent` is the tab it belongs to when it's a child screen.
export function layout(title, body, token, current = '/', subtitle = '', preview = true, parent = null) {
  const tab = parent ?? current;
  const here = href => href === current ? ' aria-current="page"' : '';
  const link = (item, selected) => `<a href="${item.href}"${selected}>${icon(item.icon)}<span>${item.label}</span></a>`;
  const bottomNav = `<nav class="bottom-nav" aria-label="Personal CFO">${navTree.map(item => link(item, item.href === tab ? ' aria-current="page"' : '')).join('')}</nav>`;
  const sideNav = `<nav class="side-nav" aria-label="Personal CFO">${navTree.map(item => {
    const children = item.children.filter(child => !child.contextual || child.href === current);
    const open = parent && item.href === parent ? ' class="is-parent"' : '';
    return `<a href="${item.href}"${here(item.href) || open}>${icon(item.icon)}<span>${item.label}</span></a>` +
      (children.length ? `<div class="side-children">${children.map(child => `<a href="${child.href}"${here(child.href)}><span>${child.label}</span></a>`).join('')}</div>` : '');
  }).join('')}</nav>`;
  const parentItem = parent && navTree.find(item => item.href === parent);
  const back = parentItem ? `<a class="back-link" href="${parentItem.href}"><span aria-hidden="true">‹</span> ${e(parentItem.screen)}</a>` : '';
  const brand = `<span class="brand-mark" aria-hidden="true">✦</span><span><b>Personal CFO</b>${token ? `<small class="preview-label">${preview ? 'UAT · Fictional data' : 'Owner only'}</small>` : ''}</span>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="dark"><title>${e(title)} · Personal CFO${preview ? ' UAT' : ''}</title><link rel="stylesheet" href="/assets/app.css"><script type="module" src="/assets/forms.js" data-bind-cfo-forms></script><script defer src="/assets/design.js"></script></head>
  <body class="${token ? 'authenticated' : 'locked'}"><a class="skip" href="#main">Skip to content</a><div class="shell">
    ${token ? `<aside class="desktop-sidebar">${sideNav}</aside>` : ''}
    <main id="main" tabindex="-1">
    <div class="app-header"><div class="app-header-lead">${directoryHomeLink}${token ? `<a class="brand" href="/">${brand}</a>` : `<span class="brand">${brand}</span>`}</div>
      ${token ? `<div class="app-header-actions"><form method="post" action="/sign-out">${csrf(token)}<button class="quiet">Sign out</button></form></div>` : ''}
    </div>
    <header class="screen-head">${back}<div><h1>${e(title)}</h1>${subtitle ? `<p>${e(subtitle)}</p>` : ''}</div></header>${body}</main>${token ? bottomNav : ''}
  </div></body></html>`;
}
export function signIn(token, notice = '', google = false) {
  return layout('Personal CFO', `<section class="panel login"><p>Private. Owner sign-in required.</p>${notice ? `<p role="alert">${e(notice)}</p>` : ''}<form method="post" action="/sign-in">${csrf(token)}
  <label>Email<input autocomplete="username" name="email" type="email" required></label>
  <label>Password<input autocomplete="current-password" name="password" type="password" required></label><button>Sign in</button></form>${google ? `<form method="post" action="/sign-in" class="oauth">${csrf(token)}<button name="provider" value="google">Continue with Google</button></form>` : ''}</section>`);
}
function eventSchedule(data) {
  const applied = (data.events ?? []).map(row => [
    (data.asOf && Number.isInteger(row.month) ? shortMonth(monthLabel(data.asOf,row.month)) : 'Date pending') + ' · ' + row.type,
    money(row.amount) + (['obligation','capex'].includes(row.type) ? ' once' : ' monthly change')
  ]);
  const sources = (data.planningContext?.events ?? []).map(([,name,timing,impact,status]) => {
    const matched = data.asOf && data.events?.some(r => Number.isInteger(r.month) && r.type === 'obligation' && r.amount === impact &&
      [monthLabel(data.asOf,r.month), shortMonth(monthLabel(data.asOf,r.month)), date(data.asOf,r.month)].includes(String(timing).replace('.', '')));
    return [name + ' · ' + timing, [matched ? 'In forecast' : 'Register only', status,
      typeof impact === 'number' ? money(impact) : impact].filter(Boolean).join(' · ')];
  });
  return '<div class="event-list"><h3>Scheduled cash flows</h3>' +
    (applied.length ? summary(applied) : '<p>No confirmed cash events.</p>') +
    (sources.length ? '<h3>Master Data · ' + e(data.planningContext.asOf) + '</h3>' + summary(sources) +
      '<p>Register only keeps targets, gross income and unresolved rental changes outside the baseline.</p>' : '') + '</div>';
}

// Audit items 18 and 21: the fund rolls forward and the bridge adds up to the loan balance.
function rollforwardPanel(data, baseline, b) {
  const r = fundRollforward(data, baseline, b);
  if (!r) return pendingRollforward(data);
  const when = (r.atTarget ? 'your target, ' : r.funded ? 'funding, ' : 'the end of the projection, ') + shortMonth(r.month);
  return '<h3 id="fund-rollforward">Payoff fund · ' + e(when) + '</h3>' + summary([
    ['Opening fund', money(r.opening)],
    ...r.deposits.map(([name, value]) => ['+ ' + name, value == null ? 'Unknown' : money(value)]),
    ['+ Interest earned', r.interest == null ? 'Unknown' : Math.abs(r.interest) < 0.005 && b.annualYield == null ? '$0 · no savings rate recorded' : money(r.interest)],
    ['= Closing fund', money(r.closing) + (r.adds ? '' : ' · parts don\'t add up yet, some are unknown')],
    [r.extra > 0 ? '− More than the loan' : '+ Still short', money(r.extra > 0 ? r.extra : r.shortfall)],
    ['= Loan balance at ' + shortMonth(r.month), money(r.loan) + (r.principalPaid != null ? ' · after ' + money(r.principalPaid) + ' of scheduled principal' : '')],
    ...(r.fixedGoal != null ? [['Fixed savings goal · Settings', money(r.fixedGoal) + ' · for reference only. Payoff needs the loan balance above.']] : [])
  ]);
}

// Muse finding 1 on task #261: when the bridge can't be worked out yet, still show the payoff
// fund roll-forward, with what's known and what each pending line is waiting on. Never a guess.
export function pendingRollforward(data) {
  const fund = data.flow?.fund?.value ?? data.mortgageSavings?.balance;
  const missing = [
    data.flow && data.flow.basement == null && 'basement rent',
    data.flow?.entries && data.flow.entries.some(r => ['Personal','Expense'].includes(r.name) && r.value == null) && 'opening Personal + Expense balance',
    !Number.isFinite(fund) && 'Financial Freedom balance'
  ].filter(Boolean);
  const why = missing.length ? 'Waiting on ' + missing.join(', ') : 'Waiting on loan and rental evidence';
  return '<h3 id="fund-rollforward">Payoff fund · roll-forward pending</h3>' + summary([
    ['Opening fund', Number.isFinite(fund) ? money(fund) : 'Unknown · not recorded'],
    ['+ Paycheck savings', 'Pending'], ['+ Basement rent', data.flow?.basement == null ? 'Pending · not recorded' : 'Pending'],
    ['+ Quarterly sweeps', 'Pending'], ['+ Interest earned', 'Pending'],
    ['= Closing fund', 'Pending'], ['= Loan balance at your target', 'Pending']
  ]) + '<p class="muted">' + e(why) + '. Record it in <a href="/inputs#cash-plans">Settings</a> and each line fills in. Pending lines are not counted as zero.</p>';
}

function bridgePanel(data, baseline) {
  const b = payoffBridge(data,baseline);
  if (!b) return pendingRollforward(data);
  const at = month => month === -1 ? 'Already funded' : date(data.asOf,month) + beyondNote(data, month);
  const step = b.schedule.find(r => r.freed > 0);
  const owner = payoffTarget(data);
  const target = b.target ?? owner.month;
  const delta = b.monthsOffPlan;
  const facts = coverageFacts(data, baseline);
  const panels = '<p>' + e(COVERAGE_DEFINITION) + '</p>' + summary([
    ...(data.flow?[
      ['Basement rent → Financial Freedom · no reserve',b.basement==null?'Not recorded':money(b.basement)],
      ['Distributions',data.flow.missingDistribution?'Unavailable · excluded':money(b.distributions)],
      ['Rental snapshot',data.snapshotAsOf?.slice(0,10)??'Unavailable'],
      ['Household inputs carried from',data.planningContext?.asOf??data.asOf]
    ]:[]),
    ['Coverage · ' + at(facts?.month ?? b.month ?? data.rentalStart ?? 0), coverageLabel(facts, pct)],
    ['Coverage after payoff (what-if)', pct(b.totalAfter)],
    ['Rental net plus distributions', money(b.rent) + ' + ' + (data.flow?.missingDistribution&&!b.distributions?'Unavailable':money(b.distributions))],
    ['Monthly spending including irregular costs', money(b.spending)],
    ['Spending with escrow retained', money(b.residual)],
    ['Conservative scenario coverage (what-if)', pct(b.conservative)],
    ['Conservative durable date', baseline.provisional ? 'Pending verification' : b.durable == null ? 'Not reached in forecast' : at(b.durable)]
  ]);
  const milestones = b.schedule.length ? '<h3>Plan vs actual · payoff</h3>' + [b.scheduleNote,b.sweepNote].filter(Boolean).map(note=>'<p>'+e(note)+'</p>').join('') + summary([
    ['Opening principal', money(b.principal)], ['Dedicated savings', money(b.saved)], ['Net mortgage exposure', money(b.gap)],
    ['Transfer per month', money(data.mortgageSavings.monthlyTransfer)],
    ['Savings evidence', b.fundDate || data.flow?.fund?.date || data.basis?.['mortgageSavings.balance']?.asOf || data.financialProfile?.asOf || data.planningContext?.asOf || 'Date pending'],
    ['Savings yield', b.annualYield == null ? '0% assumed · no rate recorded' : pct(b.annualYield) + ' · ' + (data.mortgageSavings.annualYield != null ? 'Settings' : 'historical estimate')],
    ['Your target' + (owner.source ? ' · ' + owner.source : ''), shortMonth(target) || 'Pending'],
    ['Projected payoff', at(b.crossing)],
    ['Still short at your target', b.targetGap == null ? 'Outside projection' : money(b.targetGap)],
    ...owner.others.map(([label, month]) => [label + ' · not your target', shortMonth(month)]),
    ['Bonuses', bonusNote(data)],
    ['Timing vs target', delta == null ? 'Pending' : delta === 0 ? 'On target' : Math.abs(delta) + ' months ' + (delta > 0 ? 'later' : 'earlier')],
    ['First payment avoided if paid off', step ? at(step.month) + ' · ' + money(step.freed) : 'Beyond projection'],
    ['Share of take-home saved before → after', pct(data.w2 > 0 ? data.mortgageSavings.monthlyTransfer / data.w2 : null) + ' → ' + pct(step?.rate)],
    ['Funding check', data.flow && (data.flow.partial||data.flow.unknownReserves||data.flow.asset==null||data.flow.liquid==null)?'Unrecorded · Review the emergency balance and checking records.':baseline.forecasts.base.some(r => r.month <= (b.crossing ?? Infinity) && r.cash < r.reservedCash)
      ? 'Transfer plan falls below reserves' : 'No projected household reserve breach before funding']
  ]) + rollforwardPanel(data, baseline, b) + '<p>Settings · ' + e(data.asOf) + '. Interest accrues before monthly deposits. Funding assumes planned transfers. Redirecting principal and interest starts with the first avoided payment. This scenario leaves the loan in the baseline.</p>' +
    '<details><summary>Monthly balance and savings</summary><div class="table" tabindex="0"><table><thead><tr><th>Month</th><th>Debt</th><th>Saved</th><th>Gap</th><th>Freed</th></tr></thead><tbody>' +
    b.schedule.slice(0,60).map(r => '<tr><th>' + e(at(r.month)) + '</th>' + [r.debt,r.saved,r.gap,r.freed].map(n => '<td>' + money(n) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div></details>' : pendingRollforward(data) + '<p>Supply a reconciled loan, dedicated savings and monthly transfer to estimate funding.</p>';
  const goals = (data.planningContext?.goals ?? []).map(([,name,target,age]) => {
    const comparison = /payoff|mortgage/i.test(name) && b.schedule.length ? at(b.crossing)
      : /independence/i.test(name) && !baseline.provisional && b.durable != null ? at(b.durable) : 'Milestone evidence pending';
    return [name, [target, age != null ? 'Age ' + age : '', comparison].filter(Boolean).join(' · ')];
  });
  return '<section class="panel" id="coverage-bridge"><h2>Coverage before and after payoff</h2>' + panels +
    '<p>The payoff comparison holds income flat and removes only primary principal and interest. The conservative forecast also tests liquidity and reserves.</p>' +
    button('Trace rental income','/money-flow') + milestones + (data.flow ? oracle(data,b,at) : '') + (goals.length ?
      '<details><summary>Master Data goals and current projection</summary>' + summary(goals) + '</details>' : '') + '</section>';
}

function oracle(data,b,at){
  if(!b.options) return b.pending?'<p>'+e(b.pending)+'</p>':'';
  return '<h3>Payoff funding · contribution bridge</h3><p>Estimate only. '+e(bonusNote(data))+' Direct deposits and property sweeps never enter unrestricted checking. Missing rates and contributions remain unknown.</p>'+
    summary([['Dedicated principal coverage',pct(b.principal>0?b.saved/b.principal:null)],
      ['Contribution bridge','Opening fund + deposits + interest = closing fund, then closing fund + shortfall = loan balance. See "Payoff fund" above.'],
      ['Conservative funding month',at(b.downside)],['Without sweeps',at(b.withoutSweeps)],['Without bonus',at(b.withoutBonus)],
      ...b.options.map(o=>[pct(o.rate)+' scenario only · additional savings',money(o.extra)+' · '+at(o.crossing)+' · conservative cash margin if checking funds it '+money(o.margin)])])+
    '<details><summary>Invest or retain payoff savings</summary><p>Same starting fund until the baseline crossing. Hypothetical total return less tax on positive gains, compared with savings yield. No withdrawals or transfers. Investment value can fall.</p>'+summary(b.investments.map(i=>[i.name,i.delta==null?'Verify return, tax, savings yield and crossing':money(i.delta)+' difference over '+i.n+' months · '+(i.restricted?'Check access restrictions':'Market risk')]))+'</details>'+
    '<details><summary>Amortization and deposits</summary>'+b.schedule.slice(0,60).map(r=>'<h4>'+e(at(r.month))+'</h4>'+summary([
      ['Opening debt',money(r.opening)],['Interest',money(r.interest)],['Principal',money(r.principal)],['Ending debt',money(r.debt)],['Paycheck',money(r.transfer)],['Basement',money(r.basement)],['Sweeps',money(r.sweeps)],...r.payments.map(p=>[p.kind+' · '+p.date,money(p.amount)]),['Yield',b.annualYield==null?'Unavailable':money(r.earned)],['Savings',money(r.saved)],['Coverage',pct(r.coverage)]
    ])).join('')+'</details>';
}

function reservePanel(data,baseline,settings=false){
  const f=data.flow,r=datedPosition(data,baseline);
  if(!f||!r) return '';
  const funded=baseline.forecasts.base.slice(f.start).find(m=>m.reserveGap===0);
  // Settings folds the panel like the sections around it; other screens keep it open.
  const panel=body=>settings
    ? '<details class="panel" id="household-reserve"><summary>Household reserve</summary><div class="stack">'+body+'</div></details>'
    : '<section class="panel"><h2>Household reserve</h2>'+body+'</section>';
  if(settings && f.asset==null){
    const review=f.entries.some(row=>row.name==='Other · review' && Number.isFinite(row.value)) ||
      data.ledger?.observations?.some(o=>o.name==='Other · review');
    const action=review?'Check whether “Other · review” is the emergency fund.':'Match the emergency fund to its existing balance in the account ledger.';
    return panel(summary([
      ['Emergency fund','No separate balance identified'],['Required floor · six months of spending',money(r.emergencyTarget)],
      ['Funding gap','Needs the emergency balance'],['First funded month','Needs the funding gap and a contribution schedule'],
      ['Personal + Expense before reserves',money(f.liquid)],['Travel earmark',money(f.entries[2].value)]
    ])+'<p>'+e(action)+'</p>'+button('Review account sources','/inputs#ledger'));
  }
  return panel(summary([

    ['Recorded emergency asset',f.asset==null?'Unrecorded':money(f.asset)],['Required floor · six months of spending',money(r.emergencyTarget)],
    ['Funding gap',f.asset==null || r.reserveGap==null?'Unknown':r.reserveGap===0?'$0 · fully funded':money(r.reserveGap)],['First funded month',f.asset==null?'Unknown':funded?date(data.asOf,funded.month)+beyondNote(data,funded.month):'Outside projection'],
    ['Cash left after reserves',money(r.availableCash)]])+'<p>Property checking and its floors are separate. Travel and payoff funds are earmarked. '+(f.asset==null?'The emergency balance is missing. Review the recorded account to calculate the gap.':'')+'</p><details><summary>Checking and travel balances</summary>'+summary([
      ['Personal + Expense + Travel',money(f.gross)],['Travel earmark',money(f.entries[2].value)],['Personal + Expense',money(f.liquid)]
    ])+'</details>'+button('Review account sources','/inputs#ledger'));
}

function propertyChecking(data,baseline) {
    const plans=sweepPlan(data,baseline);
    const transfers=sweepTransfers(data,baseline);
    const row=datedPosition(data,baseline);
    const total=plans.length && plans.every(p=>Number.isFinite(p.balance))?plans.reduce((s,p)=>s+p.balance,0):null;
    return '<section class="panel"><h2>Property checking</h2><p>Each rental account keeps six months of expenses, averaged over the last 12 months. The mortgage payment counts, wherever it is paid from. That money is reserved: not available to spend, and only touched if it has to be. Later months are estimates that roll forward with projected costs. With under 12 reconciled months in a row the floor is provisional: the latest six reconciled months, else recorded monthly expenses, else modeled costs. No transfers executed. Basement deposits bypass property reserves.</p>'+
      summary([['Master Data rental cash',money(data.flow.rentalSubtotal)],['Modeled checking total',money(total)],['Difference · verify matching dates',money(total==null||data.flow.rentalSubtotal==null?null:total-data.flow.rentalSubtotal)]])+
      plans.map(p=>{
        const r=row?.rentals.find(x=>x.name===p.name);
        const posted=Object.values(data.flow.properties).find(x=>x.name===p.name)?.balance;
        // The excess and transfers come from the forecast. Say so when it differs from the posted balance.
        const rolled=Number.isFinite(p.balance)&&p.balance!==posted, later=rolled||posted<p.floor?' · from forecast estimate':'';
        const t=transfers.find(x=>x.name===p.name);
        return '<h3>'+e(p.name)+'</h3>'+summary([['Opening evidence',p.asOf??'Unknown'],['Balance',money(posted)],...(rolled?[['Forecast balance · estimate, not posted',money(p.balance)]]:[]),['Floor',money(p.floor)],['Reserved · not available to spend',money(floorHold(posted,p.floor)?.reserved)],['Excess'+(rolled?later:''),money(p.excess)],['Next quarter end',date(data.asOf,p.month)],['Projected quarterly transfer'+later,money(p.safe)],['Transfer to Financial Freedom'+later,!t?'Nothing due':t.status==='due'?'Due now · move '+money(t.amount)+' by hand':t.status==='done'?'Done · '+t.date:'Next · '+date(data.asOf,t.month)],['Last matched sweep',p.last?p.last.date+' · '+money(p.last.value):'Unrecorded'],
        ['Scheduled rent',money(r?.rent)],['Floor evidence',p.floorBasis==='year'?(p.floorEstimated?'Estimate · 12 months':'12 reconciled statements'):'Provisional · under 12 reconciled months in a row · '+(p.history.length?'six statements':p.average==null?'modeled':'Settings estimate')],...(p.estimateNote?[['Floor includes estimate',p.estimateNote]]:[]),['Last collected rent',p.closed.length?p.closed.at(-1).month+' · '+money(p.closed.at(-1).collected):'Unavailable until reconciled'],['Vacancy',p.missing.includes('vacancy')?'Unavailable':money(r?.vacancy)],['Operating costs',p.missing.includes('expenses')?'Unavailable':money(r?.expenses)],['Escrow',p.missing.includes('escrow')?'Unavailable':money(r?.escrow)],['Interest',money(r?.interest)],['Principal',money(r?.principal)],['Capital expenses',p.missing.includes('capex')?'Unavailable':money(r?.capex)],['Reserve contribution',p.missing.includes('reserve')?'Unavailable':money(r?.reserve)],['Rental tax',p.missing.includes('tax')?'Unavailable':money(r?.tax)],['Net after costs',money(r?.cash)],['Assumed zero · verify',p.missing.join(', ')||'None']]);
      }).join('')+'</section>';
}

function sweepPanel(data,baseline) {
  if(data.flow && baseline) return reservePanel(data,baseline)+propertyChecking(data,baseline);
  if (!baseline) return '';
  const plans = sweepPlan(data,baseline);
  return plans.length ? '<section class="panel"><h2>Property checking</h2><p>Each floor protects at least six months of operating costs, escrow and debt service. The estimate also checks future conservative balances. No transfers are scheduled.</p>' +
    plans.map(r => '<h3>' + e(r.name) + '</h3>' + summary([['Balance',money(r.balance)],['Protected floor · provisional',money(r.floor)],
      ['Current excess',money(r.excess)],['Possible transfer after future reserves',money(r.safe)],
      ['Earliest possible transfer',r.month == null ? 'Hold · verify reserves' : date(data.asOf,r.month)]])).join('') + '</section>' : '';
}

function planningNotes(data) {
  const plan = data.planningContext;
  if (!plan) return '';
  const group = (title, rows) => rows.length ? '<h3>' + e(title) + '</h3><ul>' +
    rows.map(row => '<li>' + e(row.slice(1).filter(v => v != null).join(' · ')) + '</li>').join('') + '</ul>' : '';
  return '<details class="panel"><summary>Planning references · Master Data · ' + e(plan.asOf) + '</summary>' +
    '<p>Annual gross pay and rental estimates are comparison figures. The monthly forecast uses net pay and rental distributions.</p>' +
    summary([...plan.income.map(r => [r[1] + ' · annual', money(r[3])]),
      ['Gross compensation', money(plan.grossCompensation)], ['Monthly rental estimate', money(plan.rentalNet)],
      ['Full mortgage payment', money(plan.payment)], ['Monthly escrow', money(plan.escrow)], ['Master Data target month', plan.mortgageTarget]]) +
    '<p>Only dated, quantified cash movements enter the schedule. Targets and scenarios stay separate.</p>' +
    group('Event register', plan.events) + group('Goals', plan.goals) + group('Decision rules', plan.rules) + '</details>';
}

const forecastBasis = { kind: 'forecast', source: 'Personal CFO calculation engine' };
const basisLabels = { actual: 'Owner-confirmed', estimate: 'Estimate', assumption: 'Assumption', forecast: 'Forecast' };
const date = (asOf, month) => month == null || !asOf ? 'Date pending' : new Intl.DateTimeFormat('en-US', {
  month: 'long', year: 'numeric', timeZone: 'UTC'
}).format(new Date(monthLabel(asOf, month) + '-01T00:00:00Z'));
const chip = kind => kind && basisLabels[kind] ? `<span class="chip ${kind}">${basisLabels[kind]}</span>` : '';
// A date built on assumed or unconfirmed inputs (#94). Links to the list of what's assumed.
const provisionalChip = state => state?.durable != null && state.confidence?.status === 'Needs verification'
  ? '<a class="chip estimate" href="/confidence">Provisional · based on assumed values</a>' : '';
const button = (text, href, tone = '') => `<a class="btn ${tone}" href="${e(href)}">${e(text)}</a>`;
const statusText = {
  Ready: 'Every critical input is owner-confirmed or an actual, and current.',
  'Needs verification': 'Figures exist, but some are assumed or not confirmed yet. Dates are provisional until they are.',
  'Not yet credible': 'Critical information is missing. No date is shown.'
};
const confidenceLink = (baseline, data, link = true) => `<${link ? 'a' : 'div'} class="confidence-bar" data-status="${e(baseline.confidence.status)}"${link ? ' href="/confidence"' : ''}>
  <span class="confidence-state"><span aria-hidden="true">◆</span> ${e(baseline.confidence.status)}</span>
  <span class="confidence-source">${e(syncCopy(data))}</span>${link ? '<span class="confidence-more">Data confidence <span aria-hidden="true">→</span></span>' : ''}
</${link ? 'a' : 'div'}>`;

// Audit item 20: a source shows a readable date, says what DealStack is, and warns when it's old.
// Muse finding #256-6: one age limit everywhere. It's the Settings value, or 45 days (the
// forecast's own default) until it's set.
export const DEFAULT_MAX_AGE_DAYS = 45;
export function sourceDate(iso, maxAgeDays = DEFAULT_MAX_AGE_DAYS, now = Date.now()) {
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  const hasTime = /T\d{2}:\d{2}/.test(iso);
  const when = new Date(hasTime ? iso : iso.slice(0, 10) + 'T12:00:00Z');
  const text = new Intl.DateTimeFormat('en-US', hasTime ? { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }
    : { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(when);
  const days = Math.floor((now - when.getTime()) / 86400000);
  return text + (days > maxAgeDays ? ' · stale, ' + days + ' days old' : days >= 0 ? ' · ' + (days === 0 ? 'today' : days + (days === 1 ? ' day' : ' days') + ' old') : '');
}
function syncCopy(data) {
  const age = data.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  if (data.rentalStatus === 'connected' && data.snapshotAsOf) return 'DealStack property records · ' + sourceDate(data.snapshotAsOf, age);
  if (data.rentalStatus === 'connected') return 'DealStack property records · snapshot available';
  if (data.lastRentalSnapshot) return 'DealStack property records disconnected · last snapshot ' + (sourceDate(data.lastRentalSnapshot, age) ?? data.lastRentalSnapshot);
  return 'DealStack property records disconnected · snapshot unavailable';
}

function traceViews(asOf) {
  const dialogs = [];
  function control(name, display, { basis, formula, href, linkLabel, stale, breakdown, note = '' } = {}) {
    const id = 'trace-' + (dialogs.length + 1);
    const met = basis === forecastBasis ? { ...basis, asOf } : basis;
    dialogs.push(`<dialog class="trace-sheet" id="${id}" aria-labelledby="${id}-title">
      <div class="sheet-top"><h2 id="${id}-title">${e(name)}</h2><form method="dialog"><button class="quiet" aria-label="Close">Close</button></form></div>
      <p class="trace-value">${e(display + note)} ${chip(met?.kind)}${stale ? ' <span class="chip estimate">Stale</span>' : ''}</p>
      ${summary([['Source', met?.source || 'Source not recorded'], ['As of', met?.asOf || 'Source date not recorded'], ['How it’s calculated', formula || 'Recorded input.']])}
      ${breakdown?.length ? '<h3>By property</h3>' + summary(breakdown) : ''}
      ${met?.kind === 'forecast' ? '<p class="muted">Forecast produced by the calculation engine.</p>' : ''}
      ${href ? button(linkLabel || 'Review input', href) : ''}
    </dialog>`);
    return `<button type="button" class="trace-control" data-dialog="${id}" aria-label="Trace ${e(name)}"><strong>${e(display)}</strong> ${chip(met?.kind)}${stale ? ' <span class="chip estimate">Stale</span>' : ''} <span aria-hidden="true">›</span></button>`;
  }
  return { control, sheets: () => dialogs.join('') };
}

function changeBanner(change) {
  if (!change?.parts?.length) return '';
  return `<aside class="change-banner" role="status" data-change="${e(change.id)}">
    <p>${change.parts.map(e).join(' · ')}</p><div>${button('View forecast', '/forecast')} <button type="button" class="quiet" data-dismiss-change>Dismiss</button></div>
  </aside>`;
}

// Task #206: a date past the 60-month forecast says so wherever it's claimed.
const beyondNote = (data, month) => data && extrapolated(data, month) ? ' · ' + EXTRAPOLATED : '';
export function dates(result, asOf, data = null) {
  return [
    ['First crossing · forecast' + (result.confidence.status === 'Ready' ? '' : ' (unverified)'),
      result.first != null && asOf ? monthLabel(asOf, result.first) + beyondNote(data, result.first) : result.confidence.status === 'Ready' ? 'Not reached in forecast' : 'Pending forecast inputs'],
    ['Durable independence · forecast' + (result.durable != null && result.confidence?.status === 'Needs verification' ? ' (provisional)' : ''),
      result.durable != null ? monthLabel(asOf, result.durable) + beyondNote(data, result.durable)
      : result.confidence.status === 'Ready' ? 'No durable date in this forecast' : 'Pending verification']
  ];
}

// The headline's color comes from its status, never from the element (CF-5, DS-V1):
// a forecast date is accent, needs verification is amber, not yet credible is danger, no date is plain text.
function dateHeadline(state, asOf, data = null) {
  if (state.durable != null) return { text: date(asOf, state.durable) + (data && extrapolated(data, state.durable) ? ' · ' + EXTRAPOLATED : ''), status: 'forecast' };
  if (state.confidence?.status === 'Needs verification') return { text: 'Date needs verification', status: 'attention' };
  if (state.confidence?.status === 'Not yet credible') return { text: 'Not yet credible', status: 'danger' };
  return { text: 'No durable date in this forecast', status: 'none' };
}
const statusHeadline = (headline, extra = '') => `<p class="headline" data-status="${headline.status}"${extra}>${e(headline.text)}</p>`;
function milestone(state, asOf, qualified, data = null) {
  if (state.first == null) return '';
  const label = qualified ? 'First 100% crossing' : 'Unverified milestone';
  return `<div class="milestone"><span aria-hidden="true">◆</span><p><strong>${label} · ${e(date(asOf, state.first) + beyondNote(data, state.first))}</strong><span>${qualified && state.durable == null ? 'Does not pass the durability test.' : 'First month with at least 100% coverage.'}</span></p></div>`;
}
function dateTimeline(state, asOf, horizon, preview = false, data = null) {
  const x = month => `${2 + 96 * Math.max(0, Math.min(1, month / Math.max(1, horizon - 1)))}%`;
  return `<figure class="timeline" aria-label="${preview ? 'Alternative' : 'Conservative forecast'} timeline">
    <p class="timeline-durable">Durable · ${e(date(asOf, state.durable) + beyondNote(data, state.durable))}</p>
    <svg height="27" aria-hidden="true"><line x1="2%" y1="14" x2="98%" y2="14" class="axis"/><line x1="2%" y1="14" x2="${x(state.durable)}" y2="14" class="progress"/>
    <circle cx="2%" cy="14" r="4" class="start-dot"/>
    ${state.first == null ? '' : `<svg x="${x(state.first)}" y="14" overflow="visible" class="cross-dot"><path d="M 0,-5 5,0 0,5 -5,0 Z"/></svg>`}
    <circle cx="${x(state.durable)}" cy="14" r="9" class="timeline-glow"/><circle cx="${x(state.durable)}" cy="14" r="5" class="durable-dot"/></svg>
    <figcaption><span>Forecast start</span>${state.first == null ? '' : `<span class="gold">◆ First crossing · ${e(date(asOf, state.first) + beyondNote(data, state.first))}</span>`}</figcaption>
  </figure>`;
}

function comparisonState(baseline, result) {
  if (!result || result.status !== 'Costed') return 'Incomplete';
  if (baseline.confidence.status !== 'Ready') return result.relativeMonths == null ? 'Unverified comparison'
    : 'Unverified comparison · ' + (result.relativeMonths === 0 ? 'No change' : Math.abs(result.relativeMonths) + ' months ' + (result.relativeMonths > 0 ? 'sooner' : 'later'));
  if (result.alternative.durable == null) return 'No durable date';
  if (baseline.durable == null) return 'Reaches a durable date';
  const difference = baseline.durable - result.alternative.durable;
  return difference === 0 ? 'No improvement' : `${Math.abs(difference)} months ${difference > 0 ? 'sooner' : 'later'}`;
}

const question = (number, label) => `<h2 class="question"><span>${number}</span> ${e(label)}</h2>`;
function ring(coverage, label = 'Coverage') {
  const value = pct(coverage);
  const fill = Math.max(0, Math.min(1, coverage));
  // Audit item 25: own class names, so Today's ring styles can't fill this arc solid.
  return `<svg class="ring cockpit-ring" viewBox="0 0 136 136" role="img" aria-label="${e(value + ' ' + label.toLowerCase())}">
    <circle class="ring-track" cx="68" cy="68" r="55" fill="none" stroke-width="9"/>
    <circle class="ring-arc" cx="68" cy="68" r="55" fill="none" stroke-width="9" pathLength="100" stroke-dasharray="${fill * 100} 100" transform="rotate(-90 68 68)"/>
    <text x="68" y="67" text-anchor="middle" class="ring-number">${e(value)}</text>
    <text x="68" y="84" text-anchor="middle" class="ring-label">${e(label.toUpperCase())}</text>
  </svg>`;
}
const help = '<p>From the candidate month, W-2 income is removed. Spending, liquidity above the reserve floor, required reserves, and ongoing obligations must hold for every later month.</p>';
const durabilityHelp = () => `<details class="panel"><summary>How the durability test works</summary>${help}</details>`;
const heroBackdrop = `<svg class="hero-net" viewBox="0 0 800 560" preserveAspectRatio="none" aria-hidden="true">
  <g class="hero-lines"><path d="M-20 90L180 60 340 130 520 84 700 150 830 110 M-20 300L150 250 330 330 540 270 700 340 830 300 M-20 480L200 430 420 500 640 440 830 490 M180 60L150 250 200 430 M340 130L330 330 420 500 M520 84L540 270 640 440"/></g>
  <g class="hero-nodes"><circle cx="180" cy="60" r="2.5"/><circle cx="340" cy="130" r="2.5"/><circle cx="520" cy="84" r="2.5"/><circle cx="330" cy="330" r="2.5"/><circle cx="540" cy="270" r="2.5"/><circle cx="420" cy="500" r="2.5"/></g>
</svg>`;

function savingsSummary(plan, progress, flow, evidence = '') {
  return summary([
    [plan.estimatedBalance ? 'Financial Freedom balance (estimated)' : 'Financial Freedom balance', money(plan.balance) + evidence],
    ['Mortgage payoff savings goal', money(plan.target)],
    ['Remaining to save', money(progress.remaining)],
    ...(progress.transfers != null ? [['Monthly transfers to goal before bonus or refund', String(progress.transfers)]] : []),
    ...(!flow && progress.withDeposits != null ? [['Monthly transfers if planned deposits arrive', String(progress.withDeposits)]] : [])
  ]);
}

// Cockpit only: fold the budget rows away like 'Cash, reserves and reinvestment'.
// The household-cost line above already carries the total.
function cockpitBudget(position) {
  const rows = recordedBudget(position);
  return rows ? `<details class="coverage-detail"><summary>Budget details</summary>${rows}</details>` : '';
}

function recordedBudget(position) {
  const pairs = [
    ['Monthly take-home pay', position?.employmentIncome],
    ['Recorded monthly spending', position?.recordedSpending],
    ['Irregular expenses, monthly equivalent', position?.monthlyIrregular],
    ['Total monthly household budget', position?.monthlyBudget],
    ['Household emergency reserve target', position?.householdEmergencyTarget],
    ['Financial Freedom transfer', position?.savingsTransfer],
    ['Pay left after recorded spending and savings', position?.remainingAfterTransfer],
    ['Recorded unrestricted cash', position?.recordedCash]
  ].filter(([, value]) => value != null);
  return pairs.length ? summary(pairs.map(([label, value]) => [label, money(value)])) : '';
}

function estimatedRentalCoverage(data, position, masterData) {
  if (!Array.isArray(masterData?.sections)) return null;
  const { monthlyRentalNetEstimate, monthlyPrincipalInterest } = masterDataTotals(masterData);
  if (monthlyRentalNetEstimate == null) return null;

  const mortgageInBudget = countedSpending(data.spending).some(row => row.includesPrimaryMortgage);
  const noMortgage = data.homeDebt === null || data.homeDebt?.balance === 0;
  const mortgage = mortgageInBudget || noMortgage ? 0 : data.homeDebt?.payment ?? monthlyPrincipalInterest;
  const budget = Number.isFinite(position?.monthlyBudget) && Number.isFinite(mortgage) && mortgage >= 0
    ? position.monthlyBudget + mortgage : null;
  const coverage = budget > 0 ? Math.max(0, monthlyRentalNetEstimate) / budget : null;
  return { rent: monthlyRentalNetEstimate, budget, coverage, mortgage };
}

function plannedSavings(data) {
  const progress = mortgageSavingsProgress(data.mortgageSavings);
  const targetMonth = data.financialProfile?.mortgage?.targetMonth;
  const plan = data.mortgageSavings;
  const monthIndex = value => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7));
  const months = targetMonth && data.financialProfile.asOf ? monthIndex(targetMonth) - monthIndex(data.financialProfile.asOf) : null;
  const targetBalance = months > 0 && plan?.monthlyTransfer != null ? plan.balance + months * plan.monthlyTransfer : null;
  return progress ? section('Financial Freedom', savingsSummary(data.mortgageSavings, progress,data.flow) +
    (targetBalance != null ? summary([['Savings by ' + targetMonth + ' at the current transfer rate', money(targetBalance)]]) +
      '<p class="muted">Uses the monthly transfer alone, before interest or extra deposits. See the payoff plan for the declining principal estimate.</p>' : '') +
    button('Review savings and property reserves', '/inputs#cash-plans')) : '';
}

function ownerFinancialProfile(data) {
  const profile = data.financialProfile;
  if (!profile) return '';
  const { mortgage, cash, investments, income, goals } = profile;
  const birth = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(goals.birthMonth ?? '');
  const target = age => birth ? 'Age ' + age + ' · ' + date((Number(birth[1]) + age) + '-' + birth[2], 0) : 'Age ' + age;
  return section('Financial plan · owner estimates', `
    <p class="muted">Figures as of ${e(profile.asOf)}.</p>
    ${summary([
      ['Cash across household and rental accounts', money(cash.total)],
      ['Financial Freedom, included in total cash', money(cash.financialFreedom)],
      ['Employer stock', money(investments.ups)],
      ['Retirement accounts', money(investments.retirement)],
      ['Retirement exposure', investments.retirementExposure?.join(', ')],
      ['Employer retirement plan', investments.employerPlan],
      ['Planned investment withdrawals', investments.plannedWithdrawals ? 'Planned' : 'None reported'],
      ['Historical real estate equity', money(investments.realEstateEquity)],
      ['Gross W-2 base salary', money(income.salary)],
      ['Typical annual gross bonus', money(income.bonus)],
      ['Typical gross compensation', money(income.salary + income.bonus)],
      ['Combined annual savings and investing estimate', money(income.annualSavings)]
    ])}
    <h3>Goals</h3>${summary([
      ['Primary mortgage estimated principal', money(mortgage.balance)],
      ['Primary mortgage rate', pct(mortgage.annualRate)],
      ['Full monthly mortgage payment', money(mortgage.fullPayment)],
      ['Target mortgage payoff month', mortgage.targetMonth],
      ['Financial independence target', target(goals.independenceAge)],
      ['Free cash flow target · ' + target(goals.freeCashFlowAge), money(goals.annualFreeCashFlow)],
      ['Of that, target income from productive assets', money(goals.annualProductiveIncome)],
      ['Long-term projection target', target(goals.wealthProjectionAge)]
    ])}
    <p class="muted">Goal amounts and ages are planning targets. Projected cash flow needs the loan and recurring income details in Data Confidence.</p>
  `);
}

// One payoff calculation for the payoff plan screen and the Cockpit's question 3 line, so the two
// can never disagree. Display only: the math lives in assets/payoff.mjs and engine.mjs.
function payoffFigures(data, masterData) {
  const profile = data.financialProfile;
  const recordedPrincipal = masterData?.sections?.find(section => section.id === 'mortgage')?.rows?.find(row => row[0] === 'L01')?.[2];
  const principal = data.homeDebt === null ? 0 : data.homeDebt?.balance ?? profile.mortgage?.balance ?? recordedPrincipal;
  const balance = data.mortgageSavings?.balance ?? profile.cash?.financialFreedom;
  const savedTarget = data.mortgageSavings?.target;
  const goal = savedTarget > 0 ? savedTarget : principal ?? balance + profile.payoff.remaining;
  const progress = mortgageSavingsProgress({ balance, target: goal });
  const funded = progress && principal !== 0 ? Math.min(1, balance / goal) : null;
  const plan = { ...profile.payoff, target: payoffTarget(data).month ?? profile.payoff.target, remaining: principal === 0 ? 0 : progress?.remaining ?? profile.payoff.remaining };
  // Expected bonuses are excluded by default (BONUS_NOTE); the toggle below can add them as a what-if.
  const projection = payoffProjection({ ...plan, bonusAnnual: 0 });
  return { profile, principal, balance, savedTarget, goal, progress, funded, plan, projection };
}
const shortMonth = month => month ? new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(month + '-01T00:00:00Z')) : null;
function payoffLine(data, masterData) {
  if (!data.financialProfile?.payoff) return '';
  if(data.flow) return button('View dated payoff plan','/decisions/payoff');
  const { principal, balance, goal, projection } = payoffFigures(data, masterData);
  if (principal === 0) return '';
  const estimate = shortMonth(projection.date);
  return `<a class="payoff-line" href="/decisions/payoff"><span>Payoff plan in progress · ${e(money(balance))} of ${e(money(goal))} set aside · target ${e(shortMonth(payoffTarget(data).month) ?? 'pending')} · projected ${e(estimate ?? 'pending')} · excludes expected bonuses</span> ${chip('estimate')} <span aria-hidden="true">→</span></a>`;
}

export function payoffPlan({ data, baseline, masterData }, token) {
  const preview = data.environment !== 'live';
  // Audit item 35: the payoff page is Plan's detail, so it says so and links back.
  // Muse finding #254-2: Forecast is one tap away from the payoff detail too.
  const back = '<a class="quiet-link m-back" href="/?tab=plan">← Back to Plan</a> <a class="quiet-link" href="/forecast">See the Forecast →</a>';
  if(data.flow) return layout('Payoff plan',back+confidenceLink(baseline,data)+bridgePanel(data,baseline)+sweepPanel(data,baseline),token,'/decisions/payoff','',preview,'/decisions');
  if (!data.financialProfile?.payoff) return layout('Payoff plan', back + section('No payoff plan yet',
    '<p>Add the mortgage and payoff savings details in Settings to see when the payoff could be funded.</p>' +
    button('Open Settings', '/inputs#cash-plans')) + bridgePanel(data, baseline), token, '/decisions/payoff', '', preview, '/decisions');
  const { profile, principal, balance, savedTarget, goal, funded, plan, projection } = payoffFigures(data, masterData);
  const track = payoffTimeline(plan, projection.date);
  const coverage = payoffCoverage(principal, balance);
  const { purchasePrice, originalPrincipal } = data.homePurchase ?? {};
  const purchaseEquity = purchasePrice > 0 && Number.isFinite(principal) ? purchasePrice - principal : null;
  const purchaseCovered = purchaseEquity != null && Number.isFinite(balance) ? purchaseEquity + Math.min(balance, principal) : null;
  const purchaseProgress = purchaseCovered == null ? null : Math.max(0, purchaseCovered / purchasePrice);
  const principalReduction = originalPrincipal > 0 && Number.isFinite(principal) ? originalPrincipal - principal : null;
  const budget = baseline.position;
  const toggle = (name, title, detail, on = true) => `<label class="payoff-toggle"><span><strong>${e(title)}</strong><small>${e(detail)}</small></span><input type="checkbox" name="${name}"${on ? ' checked' : ''}></label>`;
  return layout('Payoff plan', `${back}${confidenceLink(baseline, data)}${bridgePanel(data,baseline)}
    <div class="cockpit-hero payoff-plan" data-payoff-plan data-principal="${e(principal)}" data-dedicated="${e(balance)}" data-payoff-start="${e(plan.start)}" data-payoff-target="${e(plan.target)}" data-payoff-remaining="${e(plan.remaining)}" data-payoff-transfer="${e(plan.salary)}" data-payoff-rentals="${e(plan.rentalAnnual)}" data-payoff-bonus="${e(plan.bonusAnnual)}">
      ${heroBackdrop}
      <div class="hero-in">
        <section class="hero-section" id="funding-position">
          ${question(1, 'Where am I now?')}
          <div class="${purchaseProgress == null && funded == null ? '' : 'coverage'}">
            ${purchaseProgress != null ? ring(purchaseProgress, 'Home covered') : funded == null ? '' : ring(funded, 'Savings funded')}
            <div>
              ${purchaseProgress == null ? '' : `<p class="coverage-lead"><strong>${e(money(Math.max(0, purchaseCovered)))} of ${e(money(purchasePrice))}</strong>
                <span class="muted">covered by equity at purchase price and payoff savings</span> ${chip('estimate')}</p>`}
              ${purchasePrice > 0 ? `<details class="coverage-detail home-purchase"><summary>Home purchase and mortgage details</summary>${summary([
                ['Purchase price', money(purchasePrice)],
                ...(originalPrincipal > 0 ? [['Original mortgage at purchase', money(originalPrincipal)]] : []),
                ...(Number.isFinite(principal) ? [['Current mortgage principal', money(principal)]] : []),
                ...(principalReduction == null ? [] : [['Net principal reduction', money(principalReduction) + ' · ' + pct(principalReduction / originalPrincipal)]]),
                ...(purchaseEquity == null ? [] : [['Equity at purchase price', money(purchaseEquity)]])
              ])}</details>` : ''}
              ${coverage ? `<h2 class="payoff-savings-heading">Mortgage principal covered by savings</h2>
              <p class="coverage-lead"><strong>${e(pct(coverage.current))}</strong> · ${e(money(balance))} set aside against ${e(money(principal))} outstanding</p>
              <p class="muted">Dedicated payoff savings divided by outstanding principal. Home equity and other savings are excluded. <a href="/inputs#cash-plans">Review savings</a> · <a href="/inputs#mortgage">Review principal</a></p>
              <details class="coverage-detail"><summary>What if I use more savings?</summary>
              <p>Include only additional cash after protecting reserves. Exclude amounts already set aside. This comparison leaves the loan, saved Settings and funding timeline unchanged.</p>
              ${grid(field('extraSavings', 'Additional savings available', null) + field('coverageTarget', 'Optional target coverage (%)', null))}
              <p role="status" data-payoff-scenario></p></details>` : ''}
              <h2 class="payoff-savings-heading">Payoff savings</h2>
              <p class="coverage-lead">${principal === 0 ? 'Mortgage balance is paid off.' : funded == null
                ? `<strong>${e(money(plan.remaining))}</strong> <span class="muted">estimated funding gap</span>`
                : `<strong>${e(money(balance))} of ${e(money(goal))}</strong> <span class="muted">set aside toward the payoff ${savedTarget > 0 ? 'savings goal' : 'estimate'}</span> ${chip('estimate')}`}</p>
              ${summary([
                ['Left to save', money(plan.remaining)],
                ['Monthly funding pace', `<strong class="accent" data-payoff-monthly>${e(money(projection.monthly))}</strong>`],
                ...[['Take-home pay', budget?.employmentIncome], ['Household budget', budget?.monthlyBudget]]
                  .filter(([, value]) => Number.isFinite(value))
                  .map(([label, value]) => [label, `<strong>${e(formatMonthly(value))}</strong>`])
              ], true)}
            </div>
          </div>
          <div class="actions">${button('See Money Flow →', '/money-flow')}${button('Review Master Data →', '/master-data', 'ghost')}</div>
        </section>
        <section class="hero-section" id="payoff-timing">
          ${question(2, 'When could I fund the payoff?')}
          <p class="date-context">Fixed savings goal · contribution scenario</p>
          <p class="headline" data-payoff-date aria-live="polite">${e(payoffMonthLabel(projection.date))}</p>
          <figure class="timeline payoff-timeline" aria-label="Mortgage funding timeline">
            <p class="timeline-durable" data-payoff-finish-label>${projection.date ? 'Estimated funding · ' + e(payoffMonthLabel(projection.date)) : 'Funding gap remains'}</p>
            <svg height="27" aria-hidden="true">
              <line x1="${track.start}" y1="14" x2="97%" y2="14" class="axis"/>
              <line x1="${track.start}" y1="14" x2="${track.finish ?? track.start}" y2="14" class="progress" data-payoff-line/>
              <circle cx="${track.start}" cy="14" r="4" class="start-dot"/>
              ${track.target ? `<svg x="${track.target}" y="14" overflow="visible" class="cross-dot" data-payoff-marker><path d="M 0,-5 5,0 0,5 -5,0 Z"/></svg>` : ''}
              <g data-payoff-point visibility="${projection.date ? 'visible' : 'hidden'}">
                <circle cx="${track.finish ?? track.start}" cy="14" r="9" class="timeline-glow" data-payoff-glow/>
                <circle cx="${track.finish ?? track.start}" cy="14" r="5" class="durable-dot" data-payoff-finish/>
              </g>
            </svg>
            <figcaption><span>Plan start · ${e(payoffMonthLabel(plan.start))}</span><span class="gold">◆ Target · ${e(payoffMonthLabel(plan.target))}</span></figcaption>
          </figure>
          <p class="date-note">${chip('forecast')} Estimate based on the funding sources below. ${e(BONUS_NOTE)}</p>
          <div class="milestone"><span aria-hidden="true">◆</span><p><strong>${e(payoffMonthLabel(plan.target))} target</strong><span>Still to fund by target: <b data-payoff-gap>${e(money(projection.targetGap))}</b></span></p></div>
          <div class="actions">${button('Open independence forecast →', '/forecast')}</div>
        </section>
        <section class="hero-section" id="payoff-controls">
          ${question(3, 'What changes the date?')}
          <div class="lever payoff-controls">
            <h3 class="lever-heading">Mortgage funding plan</h3>
            <p class="lever-sub">Switch a funding source on or off to update the timeline.</p>
            ${toggle('transfer', 'W-2 transfer', money(plan.salary) + ' per month')}
            ${toggle('rentals', 'Rental surplus after reserves', money(plan.rentalAnnual) + ' per year once reserves are funded')}
            ${toggle('bonus', 'Add expected bonus (what-if)', money(plan.bonusAnnual) + ' per year, averaged monthly · off by default because expected bonuses are excluded', false)}
            <details class="coverage-detail"><summary>Refund, reserve timing, and calculation</summary>
              ${grid(field('rentalDelay', 'Months before rental surplus is available', 0) + field('refund', 'One-time tax refund applied to payoff', null) + field('refundMonth', 'Refund month', null, 'month'))}
              <p class="muted small">Contributions start the following month. The estimate uses the stated savings rates. It excludes principal payments, savings interest, and refunds without an amount and month.</p>
            </details>
          </div>
          <div class="actions">${button('Open Decision Lab →', '/decisions', 'primary')}</div>
        </section>
      </div>
      <script type="module" src="/assets/payoff.mjs"></script>
    </div>
    <details class="panel payoff-details"><summary>Plan details</summary>
      ${recordedBudget(baseline.position)}
      ${ownerFinancialProfile(data)}
    </details>`, token, '/decisions/payoff', 'Mortgage funding estimate. Kept separate from durable financial independence.', preview, '/decisions');
}

export function masterDataPage(records, totals, token, saved = false) {
  if (!records) return layout('Master Data', section('No master records loaded', '<p>Open Settings to review the forecast records.</p>' +
    button('Open Settings', '/inputs')), token, '/master-data', '', false, '/inputs');
  // Mortgage and rental performance tie to statements, so every money figure in those two sections
  // shows cents; every other section is whole dollars (CF-9, DS-F2). Never mixed within a section.
  const statementSections = ['mortgage', 'rental-performance'];
  const statement = value => formatMoney(value, { statement: true, missing: 'Needs statement' });
  const display = (value, column, cents) => value == null || value === '' ? 'Pending verification'
    : column.type === 'currency' ? (cents ? statement(value) : money(value)) : String(value);
  const computedColumn = {
    properties: ['Annual rent', totals.annualRentByProperty],
    accounts: ['Balance from Financial Position', totals.balancesByAsset]
  };
  const groups = records.sections.map(group => {
    const computed = computedColumn[group.id];
    const cents = statementSections.includes(group.id);
    return `<details class="panel" id="${e(group.id)}">
    <summary><strong>${e(group.title)}</strong> · ${group.rows.length} rows</summary>
    <div class="table record-table" tabindex="0"><table><thead><tr>${group.columns.map(column => `<th scope="col">${e(column.label)}</th>`).join('')}${computed ? `<th scope="col">${e(computed[0])}</th>` : ''}</tr></thead>
    <tbody>${group.rows.map(row => `<tr>${row.map((value, index) => `<td data-label="${e(group.columns[index].label)}">${e(display(value, group.columns[index], cents))}</td>`).join('')}${computed ? `<td data-label="${e(computed[0])}">${e(money(computed[1][row[0]]))}</td>` : ''}</tr>`).join('')}</tbody></table></div>
    ${group.id === 'mortgage' ? summary([
      ['Annual PITI', statement(totals.annualPiti)], ['Estimated monthly escrow', statement(totals.monthlyEscrow)],
      ['Implied monthly principal and interest', statement(totals.monthlyPrincipalInterest)],
      ['Annual principal and interest avoided after payoff', statement(totals.annualPrincipalInterest)]
    ]) : ''}
    ${group.id === 'rental-performance' ? summary([
      ['Monthly gross rental revenue', statement(totals.monthlyGrossRent)],
      ['Implied monthly expenses and debt service', statement(totals.impliedMonthlyRentalCosts)],
      ['Estimated monthly net rental cash flow', statement(totals.monthlyRentalNetEstimate)]
    ]) : ''}
    ${group.note ? `<p class="muted">${e(group.note)}</p>` : ''}
    <details><summary>Edit ${e(group.title)}</summary>
      <form data-json method="post" action="/master-data">${csrf(token)}
        <input type="hidden" name="section" value="${e(group.id)}"><input type="hidden" name="revision" value="${e(records.revision)}">
        ${group.rows.map((row, rowIndex) => `<fieldset><legend>${e(row[0])}</legend>${grid(row.map((value, columnIndex) => {
          if (group.rowIds && columnIndex === 0) return '';
          const column = group.columns[columnIndex];
          return field(`cell.${rowIndex}.${columnIndex}`, column.label, value, column.type === 'text' ? 'text' : 'number');
        }).join(''))}</fieldset>`).join('')}
        <div class="form-actions"><button class="btn primary">Save section</button><p data-form-status role="status"></p></div>
      </form>
    </details>
  </details>`;
  }).join('');
  return layout('Master Data', `
    ${saved ? '<p class="notice" role="status">Section saved.</p>' : ''}
    <section class="panel">
      <h2>Financial master records</h2><p class="metric-label">Estimated net worth · partial, card balances not recorded</p><strong class="primary-value">${e(money(totals.estimatedNetWorth))}</strong><p class="muted">Effective ${e(records.effectiveDate)} · Revision ${e(records.revision)}</p>
      ${summary([
        ['Cash in Master Data (A01 + A02)', money(totals.cash)], ['Total financial assets', money(totals.financialAssets)],
        ['Annual gross compensation', money(totals.grossCompensation)],
        ['Monthly gross rent', money(totals.monthlyGrossRent)], ['Annual gross rent', money(totals.annualGrossRent)],
        ['Implied annual rental costs', money(totals.impliedAnnualRentalCosts)]
      ])}
      <div class="actions">${button('Download JSON', '/master-data.json')}${button('Open Settings', '/inputs', 'ghost')}</div>
      <p class="muted">Totals recalculate from the saved records. Use Settings to review figures before applying them to the forecast.</p>
    </section>
    <div class="stack payoff-details">${groups}</div>`, token, '/master-data', '', false, '/inputs');
}

// Keep the original forecast timeline intact. Current summaries start when
// rental evidence starts, even when the saved plan predates publication.
export function cockpit({ data, baseline, alternatives = [], change, masterData }, token) {
  const current = datedPosition(data, baseline);
  const estimate = current ? null : estimatedRentalCoverage(data, baseline.position, masterData);
  // One coverage number everywhere: the shared numerator, never a rentals-only estimate.
  const facts = current ? coverageFacts(data, baseline) : null;
  const coverage = facts?.coverage;
  const part = (value, state) => value == null ? (state === 'not modeled' ? 'Not modeled' : 'Not recorded') : money(value);
  const traces = traceViews(data.snapshotMonth && data.rentalStart ? data.snapshotMonth : data.asOf);
  const figure = (name, value, formula) => traces.control(name, money(value), { basis: forecastBasis, formula, href: '/money-flow' });
  const best = baseline.confidence.status === 'Ready' && alternatives.find(({ result }) => result.status === 'Costed' && result.alternative.durable != null && baseline.durable != null && result.alternative.durable < baseline.durable);
  const timing = best ? Object.fromEntries(types)[best.type] : '';
  const coverageText = current ? `<p class="coverage-lead"><b>${e(money(current.sustainable))}</b> <span class="muted">of</span> <b>${e(money(current.normalizedSpending))}</b> <span class="muted">covered each month</span> ${chip('forecast')}</p>`
    : estimate ? `<p class="coverage-lead"><b>${e(money(estimate.rent))}</b> <span class="muted">net rent per month</span> ${chip('estimate')}</p>
      <p class="muted">From <a href="/master-data">Master Data</a>${masterData.effectiveDate ? ` · ${e(masterData.effectiveDate)}` : ''}.
      ${estimate.coverage == null ? 'Coverage needs a complete household budget.' : `Household costs used for coverage: ${e(money(estimate.budget))}/month${estimate.mortgage > 0 ? ', including primary mortgage principal and interest' : ''}.`}</p>`
    : '<p class="coverage-lead"><b>Recorded household budget</b></p><p class="muted">Investment coverage needs verified rental cash flow and investment income.</p>';
  const position = current ? summary([
    ['Rentals (distributable)', figure('Rental cash flow', current.rentalCash, 'Rent less expenses, escrow, debt service, reserves, capital expenditures, and income taxes.')],
    ['Basement rent', part(facts?.basement.value, facts?.basement.state)],
    ['Investment distributions', facts?.distributions.value == null ? part(null) : figure('Investment distributions', current.investmentCash, 'After-tax distributable income across investment accounts.')],
    ['Coverage', e(coverageLabel(facts, pct))],
    ['Monthly gap remaining', figure('Monthly gap', current.gap, 'Household spending less sustainable investment cash flow, floored at zero.')],
    ['Annual gap', figure('Annual gap', current.annualGap, 'Monthly gap times 12.')],
    ['Free cash above reserve floor', figure('Available cash', current.availableCash, 'Unrestricted cash after earmarking the unfunded portion of household reserve targets.')]
  ], true) + `<details class="coverage-detail"><summary>Cash, reserves and reinvestment</summary>${summary([
    ['Available to reinvest', figure('Reinvestment capital', current.reinvestment, 'Cash flow left after spending and commitments.')],
    ['Required reserves', figure('Required reserves', data.flow?current.reserveFloor:current.totalReserveTarget, 'Household and occupied property reserve targets.')],
    ['Unrestricted cash', traces.control('Unrestricted cash', money(current.opening.cash), { basis: data.basis?.cash, href: '/inputs#cash' })]
  ], true)}</details>` : cockpitBudget(baseline.position);
  const dateCopy = baseline.durable != null ? 'Passes the durability test for the rest of the model run. Anything past the 60-month forecast is model-only.'
    : baseline.confidence.status === 'Ready' ? 'Binding constraint · ' + (baseline.constraint ?? 'None identified.')
      : statusText[baseline.confidence.status];
  return layout('Cockpit', `${changeBanner(change)}${confidenceLink(baseline, data)}
  <div class="cockpit-hero">${heroBackdrop}<div class="hero-in">
    <section class="hero-section" id="coverage" aria-label="Current financial position">${question(1, 'Where am I now?')}
      ${coverageNote(data,baseline,current,false)}
      ${data.rentalStart ? '<p class="muted">From ' + e(date(data.asOf, data.rentalStart)) + ' · first published rental month</p>' : ''}
      ${data.allRentalsExcluded ? '<p>Coverage pending rental allocation</p>' : ''}
      ${Number.isFinite(coverage) ? `<div class="coverage">${ring(coverage, 'Coverage')}<div>${coverageText}${position}</div></div>` : `<div>${coverageText}${position}</div>`}
      <div class="actions">${button('See Money Flow →', '/money-flow')}${button('Review the inputs →', '/inputs', 'ghost')}</div>
    </section>
    <section class="hero-section" id="durable-date">${question(2, 'When can investments durably support my family?')}
      <div id="baseline-timeline">
        <p class="date-context">Durable independence · forecast · Conservative scenario</p>
        ${statusHeadline(dateHeadline(baseline, data.asOf, data))}
        ${baseline.durable == null ? '' : dateTimeline(baseline, data.asOf, data.horizon, false, data)}
        <p class="date-note">${baseline.durable == null ? '' : chip('forecast') + ' ' + provisionalChip(baseline) + ' '} ${e(dateCopy)}</p>
        ${milestone(baseline, data.asOf, baseline.confidence.status === 'Ready', data)}
      </div>
      ${best ? `<div id="alternative-timeline" hidden>
        <p class="date-context">Durable independence date · ${e(timing)} preview</p>
        <p class="headline" data-status="forecast">${e(date(data.asOf, best.result.alternative.durable) + beyondNote(data, best.result.alternative.durable))}</p>
        ${dateTimeline(best.result.alternative, data.asOf, data.horizon, true, data)}
        <p class="date-note">${chip('forecast')} ${e(comparisonState(baseline, best.result))} in the conservative scenario</p>
        ${milestone(best.result.alternative, data.asOf, true, data)}
      </div>` : ''}
      <div class="actions">${button('Open Forecast →', '/forecast')}<button type="button" class="quiet" data-dialog="durability-note">How the durability test works</button></div>
    </section>
    <section class="hero-section" id="decision-lever">${question(3, 'Which decision would move the date?')}
      ${best ? `<button type="button" class="lever" data-alternative-toggle aria-pressed="false" aria-controls="baseline-timeline alternative-timeline">
          <span class="lever-heading"><strong>${e(timing)}</strong><span class="rank-badge">Best costed · ${e(comparisonState(baseline, best.result))}</span></span>
          <span class="lever-sub"><b>${e(date(data.asOf, baseline.durable) + beyondNote(data, baseline.durable))} → ${e(date(data.asOf, best.result.alternative.durable) + beyondNote(data, best.result.alternative.durable))}</b> · Preview on the timeline</span>
        </button>
        ${summary([
          ['Capital · Funding', e(money(best.result.capital) + ' · ' + fundingName(best.result.funding))],
          ['Annual distributable cash-flow change', `<strong${best.result.annualDelta > 0 ? ' class="accent"' : ''}>${best.result.annualDelta > 0 ? '+' : ''}${e(money(best.result.annualDelta))}</strong>`],
          ['Household reserve floor', e(money(best.result.reserveFloor))]
        ], true)}`
        : (baseline.confidence.status === 'Ready'
          ? '<h3>No costed decision moves the date sooner.</h3><p class="muted">Cost the incomplete decisions or adjust an alternative to compare again.</p>'
          : '<h3>Decision timing needs a verified baseline.</h3>') + payoffLine(data, masterData)}
      <div class="actions">${button('Compare decisions →', '/decisions', 'primary')}</div>
    </section>
  </div></div>
  <dialog class="trace-sheet" id="durability-note" aria-labelledby="durability-note-title"><div class="sheet-top"><h2 id="durability-note-title">How the durability test works</h2><form method="dialog"><button class="quiet">Close</button></form></div>${help}</dialog>
  <div class="dashboard-detail">
    ${baseline.forecasts.base ? `<section class="panel"><h2>Coverage over time</h2>${coverageChart(data.flow?baseline.forecasts.base.slice(data.flow.start,data.flow.start+60):baseline.forecasts.base, baseline.scenarioDates.base, data)}
      ${button('View scenarios', '/forecast')}</section>` : durabilityHelp()}
    ${baseline.confidence.issues.length ? `<section class="panel attention"><h2>Needs attention</h2><ul>${baseline.confidence.issues.slice(0, 5).map(x => `<li><a href="${e(x.href)}">${e(x.label)}</a><small>${e(x.reason)}</small></li>`).join('')}</ul>${baseline.confidence.issues.length > 5 ? `<p class="muted"><a href="/confidence">${baseline.confidence.issues.length - 5} more in Data Confidence</a></p>` : ''}</section>`
      : `<section class="panel"><h2>Money Flow</h2><p class="muted">Trace investment cash flow through to household spending.</p>${button('Open Money Flow', '/money-flow')}</section>`}
  </div>${traces.sheets()}${guideLauncher(data.environment !== 'live')}`, token, '/', '', data.environment !== 'live');
}

function coverageChart(rows, dates, data = {}) {
  rows = rows.slice(0, DISPLAY_MONTHS); // Task #206: no chart draws past the 60-month forecast.
  const min = Math.min(0, ...rows.map(row => row.coverage ?? 0));
  const max = Math.max(1.25, ...rows.map(row => row.coverage ?? 0));
  const x = month => 32 + 528 * (month-(rows[0]?.month??0)) / Math.max(1, rows.length - 1);
  const y = coverage => 168 - 144 * (coverage - min) / (max - min);
  let connected = false;
  const path = rows.map(row => {
    if (row.coverage == null) { connected = false; return ''; }
    const point = (connected ? 'L' : 'M') + x(row.month).toFixed(2) + ' ' + y(row.coverage).toFixed(2);
    connected = true;
    return point;
  }).join(' ');
  const mark = (month, cls, label) => month == null || rows.find(r=>r.month===month)?.coverage == null ? ''
    : `<circle class="${cls}" cx="${x(month)}" cy="${y(rows.find(r=>r.month===month).coverage)}" r="5"><title>${label}</title></circle>`;
  // Audit item 6: label both axes, and say when a claimed date falls outside the chart.
  const ticks = [0, 0.5, 1, max > 1.5 ? Math.floor(max * 2) / 2 : null].filter(t => t != null && t >= min && t <= max && t !== 1)
    .map(t => `<text class="chart-label tick" x="2" y="${(y(t) + 4).toFixed(2)}">${Math.round(t * 100)}%</text>`).join('');
  // A label every 12 months (Muse finding 7 on task #250), plus the last month.
  const picks = rows.filter((row, i) => i % 12 === 0 || i === rows.length - 1).filter((row, i, all) => i === all.length - 1 || all.length < 2 || rows.indexOf(all.at(-1)) - rows.indexOf(row) >= 6);
  // Task #205: a phone only fits every other label, so the rest are marked minor and hidden there.
  const minor = i => i > 0 && i < picks.length - 1 && (i % 2 === 1 || picks.length - 1 - i < 2);
  const xLabels = data.asOf ? picks.map((row, i) => `<text class="chart-label x-label"${minor(i) ? ' data-minor' : ''} x="${x(row.month).toFixed(2)}" y="192" text-anchor="${i === 0 ? 'start' : i === picks.length - 1 ? 'end' : 'middle'}">${e(shortMonth(monthLabel(data.asOf, row.month)))}</text>`).join('') : '';
  const last = rows.at(-1)?.month;
  const beyond = [['First 100% crossing', dates?.first], ['Durable independence', dates?.durable]].filter(([, m]) => m != null && last != null && m > last)
    .map(([name, m]) => `<p class="muted chart-beyond">${e(name)} · ${e(date(data.asOf, m))} · beyond this chart · ${e(EXTRAPOLATED)}</p>`).join('');
  return `<div class="coverage-chart-box"><svg class="coverage-chart" viewBox="-40 0 628 200" role="img" aria-label="Investment coverage over time with a 100 percent reference line">
    <path class="axis" d="M32 24V168H560"/>${ticks}${xLabels}<line class="threshold" x1="32" x2="560" y1="${y(1)}" y2="${y(1)}"/><text class="chart-label tick" x="2" y="${(y(1) + 4).toFixed(2)}">100%</text>
    <path class="progress" d="${path}" fill="none"/>${mark(dates?.first, 'cross-dot', 'First crossing')}${mark(dates?.durable, 'durable-dot', 'Durable independence')}${dates?.durable == null ? mark(dates?.constraintMonth, 'constraint-dot', 'Binding constraint') : ''}
  </svg></div>${beyond}`;
}

export function forecast({ data, baseline, scenario = 'base', change }, token) {
  const all=baseline.forecasts[scenario];
  // Audit item 7: every screen shows the rolling 60-month forecast. Later months are model-only.
  const rows=all?.slice(displayStart(data),displayStart(data)+DISPLAY_MONTHS);
  const budget = !rows && recordedBudget(baseline.position);
  const savings = !rows && plannedSavings(data);
  const state = { ...baseline.scenarioDates?.[scenario], confidence: baseline.confidence };
  const traces = traceViews(data.asOf);
  const traceMonth = (name, month) => month == null || !all?.[month] ? '' : `<div class="month-detail"><span>${e(name)}</span>${traces.control(name, date(data.asOf, month), {
    note: beyondNote(data, month),
    basis: forecastBasis, formula: `${pct(all[month].coverage)} coverage · ${money(all[month].sustainable)} sustainable cash flow · ${money(all[month].reserveFloor)} household reserve floor · ${money(all[month].obligations)} obligations`, href: '/money-flow'
  })}${extrapolated(data, month) ? '<small class="muted month-note">' + e(EXTRAPOLATED) + '</small>' : ''}</div>`;
  const selected = scenarios.map(name => `<a href="/forecast?scenario=${name}"${name === scenario ? ' aria-current="page"' : ''}>${words(name)}</a>`).join('');
  const cards = `${planningNotes(data)}<section class="panel"><h2>Assumptions</h2>${summary(assumptions.map(k => [assumptionLabel(k), traces.control(assumptionLabel(k), pct(data.assumptions?.[scenario]?.[k]), {
    basis: { kind: 'assumption', source: 'Saved scenario inputs', asOf: data.asOf }, href: '/inputs#assumptions'
  })]), true)}${button('Edit assumptions', '/inputs#assumptions')}</section>`;
  const datesCard = `<div class="forecast-dates">
    <div class="forecast-date">
      <p class="date-context">Durable independence date ${state.durable != null ? chip('forecast') + ' ' + provisionalChip(state) : ''}</p>
      ${statusHeadline(dateHeadline(state, data.asOf, data))}
    </div>
    <div class="forecast-date forecast-crossing">
      <p class="date-context">First crossing · Milestone only</p>
      ${statusHeadline(state.first != null ? { text: date(data.asOf, state.first) + (extrapolated(data, state.first) ? ' · ' + EXTRAPOLATED : ''), status: 'milestone' } : rows ? { text: 'Not reached', status: 'none' } : { text: 'Pending', status: 'attention' })}
    </div>
  </div>`;
  return layout('Forecast', `${changeBanner(change)}${confidenceLink(baseline, data)}
    <section class="panel forecast-panel" id="coverage-chart">
      <nav class="segments" aria-label="Forecast scenario">${selected}</nav>
      ${datesCard}
      ${baseline.confidence.status === 'Needs verification' ? '<p class="callout">Confirm inputs to verify the forecast.</p>' : ''}
      ${state.durable == null && state.constraint && baseline.confidence.status === 'Ready' ? `<p class="callout">Binding constraint · ${e(state.constraint)}</p>` : ''}
      ${rows ? `${coverageChart(rows, state, data)}<p class="legend"><span class="gold">◆ First 100% crossing</span><span class="accent">● Durable independence date</span></p>${costNote(data)}
        ${traceMonth('First 100% crossing', state.first)}${traceMonth('Durable independence', state.durable)}
        ${traceMonth('Binding constraint month', state.durable == null && baseline.confidence.status === 'Ready' ? state.constraintMonth : null)}
        <details><summary>View as table</summary><div class="table" tabindex="0"><table><thead><tr><th scope="col">Month</th><th scope="col">Coverage</th><th scope="col">Reserve floor</th></tr></thead>
        <tbody>${rows.map(row => `<tr><th scope="row">${e(date(data.asOf, row.month))}</th><td>${pct(row.coverage)}</td><td>${e(money(row.reserveFloor))}</td></tr>`).join('')}</tbody></table></div></details>`
        : `<p class="muted">Investment coverage needs verified rental cash flow and investment income.</p>${button('Review data confidence', '/confidence')}`}
      <div class="actions">${button('See Money Flow', '/money-flow', 'ghost')}</div>
    </section>
    ${budget || savings ? `<div class="dashboard-detail">${budget ? section('Recorded monthly budget', budget + button('Review income and expenses', '/inputs#income')) : ''}${savings || ''}</div>` : ''}
    <section class="panel"><h2>Payoff and sweeps</h2><p>The payoff bridge, target and projected dates live on one page so they can't drift apart.</p>${button('Open payoff detail →', '/decisions/payoff')}</section>
    <section class="panel"><h2>Forecast events</h2>${eventSchedule(data)}</section>
    <div class="forecast-grid">${cards}${durabilityHelp()}</div>${traces.sheets()}`, token, '/forecast',
      'Compare coverage and financial independence under three sets of assumptions.', data.environment !== 'live');
}

const assumptionLabel = k => ({ rentGrowth: 'Rental growth adjustment', expenseGrowth: 'Property expense growth adjustment', returnChange: 'Investment return adjustment', incomeGrowth: 'Income growth', spendingGrowth: 'Spending growth' })[k];

export function confidenceScreen({ data, baseline }, token) {
  const groups = [
    ['Employment income', ['w2'], /employment income/i, '/inputs#income'],
    ['Forecast assumptions', [], /forecast start|horizon|verification age|scenario|conservative|^base |optimistic|rental and expense growth/i, '/inputs#assumptions'],
    ['Rental snapshot', [], /dealstack rental snapshot/i, '/inputs#dealstack'],
    ['Household spending', ['spending', 'irregular'], /spending|irregular/i, '/inputs#spending'],
    ['Tax treatment', [], /tax/i, '/inputs#tax'],
    ['Mortgage balances, rates and payoffs', ['homeDebt'], /mortgage/i, '/inputs#mortgage'],
    ['Reserve levels and balances', ['reserves'], /reserve/i, '/inputs#reserves'],
    ['Cash and liquidity', ['cash'], /cash|liquidity/i, '/inputs#cash'],
    ['Investments and contributions', [], /distribution|draw|investment account|monthly contribution|expected return| balance$/i, '/inputs#investments'],
    ['Upcoming expenses and changes', [], /known events|scheduled|acquisition month/i, '/inputs#events'],
    ['Other inputs to review', [], /.*/, '/inputs']
  ];
  const remaining = new Set(baseline.confidence.issues);
  return layout('Data confidence', `${confidenceLink(baseline, data, false)}<p class="confidence-summary">${e(statusText[baseline.confidence.status])}</p>
    <details class="panel"><summary>How to read these labels</summary>
      <dl class="legend"><dt>Actual</dt><dd>Recorded activity.</dd><dt>Estimate</dt><dd>An approximate value.</dd>
      <dt>Provisional</dt><dd>A projection that relies on inputs you haven’t confirmed.</dd>
      <dt>Unrecorded</dt><dd>A required input is missing.</dd><dt>Unknown</dt><dd>There is insufficient evidence to calculate a result.</dd>
      <dt>Pending</dt><dd>A review or update is in progress.</dd></dl></details>
    <div class="review-grid">${groups.map(([label, keys, match, href]) => {
      const issues = [...remaining].filter(item => match.test(item.label));
      for (const issue of issues) remaining.delete(issue);
      const evidence = [...keys.map(key => data.basis?.[key]),
        ...(label === 'Tax treatment' ? (data.properties ?? []).map(p => p.basis?.tax) : []),
        ...(label === 'Investments and contributions' ? (data.accounts ?? []).map(a => data.basis?.['accounts.' + a.id + '.distribution']) : [])].filter(Boolean);
      if (!issues.length && !evidence.length) return '';
      return `<section class="panel"><h2>${e(label)}</h2>
        ${issues.length ? `<ul class="review-list">${issues.map(item => `<li><b>${item.missing ? 'Missing' : item.assumed ? 'Assumed' : item.estimated ? 'Estimate' : /stale/i.test(item.reason) ? 'Stale' : 'Needs verification'}</b><p>${e(item.label)} · ${e(item.reason)}</p>${button(item.href.startsWith('https://') ? 'Open in DealStack' : 'Review in Settings', item.href === '/inputs' ? href : item.href)}</li>`).join('')}</ul>`
        : `<p>${e(basisLabels[evidence[0].kind] || 'Source recorded')}</p>${button('Review in Settings', href)}`}
        ${evidence.length ? `<ul class="evidence">${[...new Set(evidence.map(r => `<li>${chip(r.kind)} ${e(r.source || 'No source recorded')} · ${e(r.asOf || 'No date recorded')}</li>`))].join('')}</ul>` : ''}
      </section>`;
    }).join('')}</div><p class="muted footer-note">A figure counts only when you confirm it against a source (owner-confirmed), or it arrives from DealStack as an actual.</p>`, token, '/confidence', '', data.environment !== 'live', '/');
}

export function moneyFlow({ data, baseline, property }, token) {
  const offset = data.rentalStart ?? 0;
  const row = datedPosition(data, baseline);
  const budget = !row && recordedBudget(baseline.position);
  const traces = traceViews(offset ? data.snapshotMonth : data.asOf);
  const ownerRentals = data.financialProfile?.rentals;
  const grossRent = ownerRentals?.reduce((sum, item) => sum + item.monthlyRent, 0);
  const margins = (ownerRentals ?? []).filter(item => !item.sharedWithHousehold).flatMap(item => {
    const plan = data.propertyCashPlans?.find(plan => plan.name === item.checkingPlan);
    return Number.isFinite(plan?.monthlyExpenses) ? [[item.name, money(item.monthlyRent - plan.monthlyExpenses) + ' / mo']] : [];
  });
  const expectedRent = ownerRentals?.length ? section('Current gross rent · owner-reported', summary([
    ...ownerRentals.map(item => [item.name, money(item.monthlyRent) + ' / mo']),
    ['Total recurring gross rent', money(grossRent) + ' / mo'],
    ['Annual recurring gross rent', money(grossRent * 12)],
    ...ownerRentals.filter(item => item.temporaryFee).map(item => [
      item.name + ' temporary pet fee', money(item.temporaryFee.monthlyAmount) + ' / mo through ' + item.temporaryFee.through
    ])
  ]) + (margins.length ? '<h3>Rent less recorded property costs</h3>' + summary(margins) +
    '<p class="muted">Uses current reported rent and historical expenses. Vacancy, reserve contributions, and rental income taxes still need to be verified.</p>' : '') +
    (ownerRentals.some(item => item.sharedWithHousehold)
      ? '<p class="muted">Reconcile shared household mortgage and expenses before calculating rental profit.</p>' : '')) : '';
  const history = data.rentalHistory?.properties?.length ? section('Rental activity in Rocket Money', `
    <p class="muted">${e(data.rentalHistory.period)}. These are historical entries. Current rent and property distributions need a verified DealStack snapshot.</p>
    <div class="dashboard-detail">${data.rentalHistory.properties.map(item => `<div>
      <h3>${e(item.name)}</h3>${summary([
        ['Recorded deposits labeled rent', item.rentCredits ? money(item.rentCredits) : 'No deposits explicitly labeled rent'],
        ['Recorded mortgage and operating expenses', money(item.expenses)]
      ])}${item.review ? `<p class="muted">${e(item.review)}</p>` : ''}
    </div>`).join('')}</div>`) : '';
  if (!row) return layout('Money Flow', `${confidenceLink(baseline, data)}
    <div class="stack">
      ${expectedRent || section('Investment cash-flow verification pending',
        '<p>Net rental and investment income appears after verification.</p>' + button('Review missing inputs', '/confidence'))}
      ${budget ? section('Recorded monthly budget', budget) : ''}
      ${history}
      ${plannedSavings(data)}
    </div>`, token, '/money-flow', '', data.environment !== 'live', '/');
  const rentals = property ? row.rentals.filter(item => item.id === property) : row.rentals;
  const record = property ? data.properties.find(item => item.id === property) : null;
  const rentalTotal = key => rentals.reduce((total, item) => total + item[key], 0);
  const sum = (name, value, detail, inputName, metric = inputName) => [name, value, {
    breakdown: rentals.map(item => {
      const p = data.properties.find(p => p.id === item.id);
      const amount = metric === 'mortgage' ? item.principal + item.interest :
        metric === 'costs' ? item.capex + item.reserve : item[metric];
      const keys = metric === 'costs' ? ['capex', 'reserve'] : inputName ? [inputName] : [];
      const sources = keys.map(k => {
        const basis = p?.basis?.[k];
        const missing = k === 'mortgage' ? !Array.isArray(p?.mortgages) && p?.mortgage === undefined : !Number.isFinite(p?.[k]);
        return missing ? k + ' assumed zero · source missing' :
          [k, basis?.source || (p[k] === 0 ? 'zero reported · verify' : 'DealStack'), basis?.asOf || data.snapshotAsOf?.slice(0,10)].filter(Boolean).join(' · ');
      });
      return [item.name, [money(amount), ...sources].filter(Boolean).join(' · ')];
    }),
    basis: record?.basis?.[inputName] ?? forecastBasis,
    formula: detail + (data.snapshotAsOf ? ' DealStack snapshot · ' + data.snapshotAsOf.slice(0, 10) :
      data.rentalIssue ? ' ' + data.rentalIssue : ''), href: record?.href || '/inputs#dealstack', linkLabel: record?.href ? 'Open in DealStack' : 'Review rental source', stale: data.rentalStatus === 'stale' },
    // Muse findings #256-7 and #261-7: a zero built only on missing inputs says "assumed zero".
    Math.round(value) === 0 && inputName && rentals.length && rentals.every(item => { const p = data.properties.find(x => x.id === item.id);
      return inputName === 'mortgage' ? !Array.isArray(p?.mortgages) && p?.mortgage === undefined : !Number.isFinite(p?.[inputName]); }) ? '$0 · assumed zero, not recorded' : undefined];
  const flow = [
    sum('Gross rental revenue', rentalTotal('rent'), 'Rent for the selected properties.', 'rent'),
    sum('Vacancy', -rentalTotal('vacancy'), 'Separate vacancy loss only. Missing values assume no additional loss beyond reported rent.', 'vacancy'),
    sum('Operating expenses', -rentalTotal('expenses'), 'Operating expenses, excluding escrowed taxes and insurance.', 'expenses'),
    sum('Escrowed taxes and insurance', -rentalTotal('escrow'), 'Included once in the rental waterfall.', 'escrow'),
    sum('Net operating income', rentalTotal('noi'), 'Rent less vacancy, operating expenses and escrow.', null, 'noi'),
    sum('Debt service (principal & interest)', -rentalTotal('principal') - rentalTotal('interest'), 'Scheduled principal and interest, excluding escrow.', 'mortgage'),
    sum('Capital expenditures & required reserves', -rentalTotal('capex') - rentalTotal('reserve'), 'Capital costs and required reserve contributions.', null, 'costs'),
    sum('Income taxes', -rentalTotal('tax'), 'Applicable rental income taxes.', 'tax'),
    sum('Distributable rental cash flow', rentalTotal('cash'), 'Net operating income less debt service, capital expenses, reserves, and taxes.', null, 'cash')
  ];
  if(!property && data.flow) flow.push(['Basement rent → Financial Freedom',row.basement,{basis:{kind:'estimate',source:'Household rental · no reserve floor',asOf:data.financialProfile?.asOf},formula:'Direct deposit. Excludes shared home mortgage already in household spending.',href:'/inputs#ledger'}]);
  if (!property) flow.push(
    ['Investment distributions', data.flow?.missingDistribution && !row.investmentCash?null:row.investmentCash, { basis: forecastBasis, formula: 'After-tax distributable income from brokerage accounts. ' + (data.accounts ?? []).map(a =>
      a.name + ' · ' + (data.basis?.['accounts.' + a.id + '.distribution']?.source || (a.mode === 'draw' ? 'Withdrawals shown separately' : a.distribution ? 'Settings' : 'Zero assumed · verify distributions'))).join(' / '), href: '/inputs#investments' }],
    ['Sustainable investment cash flow', row.sustainable, { basis: forecastBasis, formula: 'Distributable rental cash flow plus basement rent and investment distributions.' }],
    ['Household spending', -row.normalizedSpending, { basis: data.basis?.spending ?? forecastBasis, formula: 'Spending categories plus the monthly irregular allowance and primary mortgage principal and interest.', href: '/inputs#spending' }],
    // Audit item 26: a shortfall is money missing, so it shows as negative, like spending.
    ['Monthly shortfall', Number.isFinite(row.gap) ? -row.gap : null, { basis: forecastBasis, formula: 'Household spending less sustainable investment cash flow, floored at zero. Paychecks cover it.' },
      row.gap === 0 ? '$0 · fully funded' : null]
  );
  const selectProperty = row.rentals.length > 1 ? `<nav class="segments" aria-label="Rental property">
    <a href="/money-flow"${!property ? ' aria-current="page"' : ''}>All properties</a>${row.rentals.map(x => `<a href="/money-flow?property=${encodeURIComponent(x.id)}"${x.id === property ? ' aria-current="page"' : ''}>${e(x.name)}</a>`).join('')}</nav>` : '';
  const max = Math.max(1, ...flow.map(([, value]) => Number.isFinite(value)?Math.abs(value):0));
  return layout('Money Flow', `${confidenceLink(baseline, data)}${selectProperty}${data.snapshotMonth ? '<p>Rental snapshot · ' + e(data.snapshotMonth) + ' · ' + e(data.rentalNotice) + '</p>' : ''}<div class="forecast-grid"><section class="panel waterfall"><h2>${record ? e(record.name) : 'Monthly waterfall · forecast'}</h2>
    ${flow.map(([name, value, source, text]) => `<div class="waterfall-row"><div><span>${e(name)}</span><meter min="0" max="${max}" value="${Math.abs(value)}" aria-hidden="true"></meter></div>${traces.control(name, text ?? money(value), source)}</div>`).join('')}
    <p class="muted">Escrowed taxes and insurance are counted once.</p></section>
    <section class="panel"><h2>Forecast summary</h2>${coverageNote(data,baseline,row)}${summary([
      ['Current spending coverage', data.allRentalsExcluded || data.rentalStatus === 'unavailable' ? 'Pending rental evidence' : pct(row.coverage)], ...dates(baseline, data.asOf, data)
    ])}
    ${data.properties?.map(p => `<div class="property-link"><b>${e(p.name)}</b>${p.href ? button('Open in DealStack', p.href) : ''}${p.decisionHref ? button('Open decision memo', p.decisionHref) : ''}</div>`).join('') ?? ''}
    ${button('Back to Cockpit', '/cockpit')}</section></div>${data.flow&&!property?'<div class="actions">'+button('Household and property reserves →', '/inputs#reserves', 'ghost')+'</div>':''}${traces.sheets()}`, token, '/money-flow', 'How investment cash flow covers living expenses.', data.environment !== 'live', '/');
}
const kinds = [['actual', 'Owner-confirmed'], ['estimate', 'Estimate'], ['assumption', 'Assumption']];
const evidence = (path, data = {}, label = 'Input basis') => `<fieldset class="evidence"><legend>${e(label)}</legend>${grid(select(path + '.kind', 'Basis', data.kind, kinds) + field(path + '.source', 'Source or estimate method', data.source, 'text') + field(path + '.asOf', 'Source date', data.asOf, 'date'))}<label class="confirmation"><input type="checkbox" name="${e(path)}.reconfirm" value="yes">${data.reviewRequired ? 'I reviewed the imported categories and confirm this estimate' : 'Confirm source for changed values'}</label>
${data.reviewRequired ? '<p>Imported estimate pending review.</p>' : ''}</fieldset>`;
const debtControls = (prefix, debt) => grid([
  field(prefix + '.balance', 'Outstanding principal', debt?.balance),
  field(prefix + '.annualRate', 'Annual interest rate (decimal)', debt?.annualRate),
  field(prefix + '.payment', 'Monthly principal and interest', debt?.payment),
  field(prefix + '.payoffMonth', 'Loan schedule end month, from amortization, not your payoff target (0 = forecast start)', debt?.payoffMonth)
].join(''));
// Audit item 10: required is never below the six-month floor, and a blank balance leaves the gap
// unknown instead of counting as zero.
// Audit item 22: the floor is months × that month's household spending, so it grows with
// spending growth. Settings shows the same rule the forecast and Calendar use.
function floorLine(data, baseline) {
  if (!baseline) return '';
  const rows = baseline?.forecasts?.base ?? [];
  const now = datedPosition(data, baseline) ?? baseline?.current;
  const months = data.emergencyReserveMonths;
  if (!now || !Number.isFinite(now.normalizedSpending) || !Number.isFinite(months)) return '';
  const later = rows.find(r => r.month === now.month + 12);
  const floor = v => months * Math.max(0, v);
  const set = (data.reserves ?? []).filter(r => /emergency/i.test(r.kind ?? r.name ?? '')).reduce((n, r) => n + (Number(r.target) || 0), 0);
  return '<p class="muted" id="floor-rule">Floor = ' + months + ' × this month\'s household spending (' + e(money(now.normalizedSpending)) + ') = ' + e(money(floor(now.normalizedSpending))) +
    (later && Number.isFinite(later.normalizedSpending) ? '. It grows with spending: ' + e(money(floor(later.normalizedSpending))) + ' in 12 months' : '') +
    (set > 0 ? '. If the emergency target you set here is higher (' + e(money(set)) + '), the forecast uses that instead' : '') + '. Calendar and Forecast use the same rule.</p>';
}

// Audit item 17: Settings shows the same household total Budget and Forecast use, and how the
// budget lines above add up to it.
function householdTotalLine(data, baseline) {
  if (!baseline) return '';
  const b = householdBridge(data, datedPosition(data, baseline) ?? baseline.current);
  if (b.total == null) return '';
  // Muse finding 1 on task #256: round each part to whole dollars so the parts add up to the
  // rounded total exactly. The last known part takes the rounding difference.
  const total = Math.round(b.total);
  const parts = b.rows.map(([name, value]) => [name, value == null ? null : Math.round(value)]);
  const lastKnown = parts.map(([, v]) => v != null).lastIndexOf(true);
  if (parts.every(([, v]) => v != null) && lastKnown >= 0) parts[lastKnown][1] += total - parts.reduce((n, [, v]) => n + v, 0);
  const show = v => v == null ? 'unknown' : v === 0 ? '$0 · assumed zero' : money(v);
  return '<p class="muted" data-household-total="' + total + '">Household total in the forecast this month · ' + e(money(total)) + ' = ' +
    parts.map(([name, value]) => e(name.toLowerCase()) + ' ' + e(show(value))).join(' + ') + '. Budget shows the same total.</p>';
}
// Task #211: Settings shows the balance, date and source Money > Accounts uses. Typed fields are only displayed, never changed.
function booked(data, name, typed) {
  const entry = data.flow?.entries?.find(x => x.name === name);
  // A typed-only balance keeps its existing display.
  if (!Number.isFinite(entry?.value) || (entry.source === 'Settings' && !data.ledger?.balances?.[name])) return null;
  const from = entry.source ?? 'Recorded';
  const source = from.startsWith('Plaid') ? 'Plaid · ' + (entry.dateBasis === 'retrieved' || /retrieved/.test(from) ? 'retrieved' : 'as of') : from + ' · as of';
  return { value: entry.value,
    note: (entry.date ? ' · ' + source + ' ' + (sourceDate(entry.date, data.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS) ?? entry.date) : ' · ' + from) +
      (Number.isFinite(typed) && typed !== entry.value ? ' · typed in Settings ' + money(typed) : '') };
}
// Task #247: one balance for a rental everywhere it's shown or held against its floor, the posted
// one that Accounts lists. The property plan's figure only stands in when nothing is posted.
function rentalBalance(p, data) {
  const posted = data.flow?.properties?.[p.id]?.balance;
  if (Number.isFinite(posted)) return posted;
  const plan = (data.propertyCashPlans ?? []).find(c => c.name === (p.profileName ?? p.name) || c.name === p.name);
  return Number.isFinite(plan?.balance) ? plan.balance : p.reserveBalance;
}
// Audit item 14: balance (with its source and date) is shown apart from the floor, and the floor is
// the forecast's own number, so Settings and Forecast can't disagree.
function propertyReserveLine(p, data, baseline) {
  const linked = data.flow?.properties?.[p.id]?.plan;
  const plan = (data.propertyCashPlans ?? []).find(c => linked ? c.name === linked : c.name === (p.profileName ?? p.name) || c.name === p.name);
  const swept = baseline ? sweepPlan(data, baseline)?.find?.(x => x.name === p.name || x.id === p.id) : null;
  const floor = swept?.floor;
  const target = Number.isFinite(floor) ? floor : p.reserveTarget;
  const book = plan && booked(data, plan.name, plan.balance);
  const balance = rentalBalance(p, data);
  const asOf = data.flow?.properties?.[p.id]?.asOf ?? p.basis?.reserveBalance?.asOf ?? data.financialProfile?.asOf;
  return (Number.isFinite(balance) ? 'Checking ' + money(balance) + (book?.value === balance ? book.note : (asOf ? ' · as of ' + (sourceDate(asOf, data.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS) ?? asOf) : '')) : 'Checking balance not recorded') +
    ' · floor ' + (Number.isFinite(target) ? money(target) + (Number.isFinite(floor) ? ' (forecast)' : ' (DealStack target)') : 'pending') +
    (Number.isFinite(balance) && Number.isFinite(target) ? (balance >= target ? ' · ' + money(balance - target) + ' above the floor' : ' · ' + money(target - balance) + ' below the floor') : '');
}
// Task #247: what is held at each floor, in a paragraph so it wraps on a phone.
function propertyHoldNote(p, data, baseline) {
  const swept = baseline ? sweepPlan(data, baseline)?.find?.(x => x.name === p.name || x.id === p.id) : null;
  const hold = floorHold(rentalBalance(p, data), swept?.floor);
  return hold ? '<p class="muted">' + e(p.name) + ' · ' + e(money(hold.reserved)) + ' reserved, not available to spend' +
    (swept.floorBasis !== 'year' ? ' · provisional floor, under 12 reconciled months in a row' : '') +
    (swept.estimateNote ? ' · ' + swept.estimateNote : '') + '</p>' : '';
}
export function reserveStatus(r, floor) {
  const emergency = (r.kind || (/^emergency/i.test(r.name ?? '') ? 'emergency' : '')) === 'emergency';
  const target = Number.isFinite(r.target) ? r.target : null;
  const required = emergency && Number.isFinite(floor) ? Math.max(target ?? 0, floor) : target;
  const balance = Number.isFinite(r.balance) ? r.balance : null;
  const gap = required == null || balance == null ? null : Math.max(0, required - balance);
  return '<p class="muted reserve-status">Required ' + e(required == null ? 'unknown' : money(required) + (emergency && required === floor ? ' · six-month floor' : '')) +
    ' · current ' + e(balance == null ? 'not recorded' : money(balance)) + ' · gap ' + e(gap == null ? 'unknown until the current balance is recorded' : gap === 0 ? '$0 · fully funded' : money(gap)) + '</p>';
}
function list(key, rows, row) {
  return `<div class="collection" data-collection="${key}"><div class="rows">${rows.map((value, index) => row(key + '.' + index, value)).join('')}</div>
  <template>${row(key + '.__index__', {})}</template><button type="button" class="quiet" data-add>Add row</button></div>`;
}
const editable = (body) => `<div class="entry">${body}<button type="button" class="quiet" data-remove>Remove row</button></div>`;
const values = accounts => (accounts ?? []).map(a => [a.id, a.name]);
const debtState = debt => debt === null ? 'none' : debt ? 'active' : '';
const mortgageOptions = [['none', 'Confirmed no mortgage'], ['active', 'Mortgage recorded']];
const eventTypes = [['obligation', 'One-time committed obligation'], ['spending', 'Household spending step'], ['rent', 'Property rent step'], ['expense', 'Property expense step'], ['tax', 'Property tax step'], ['capex', 'One-time property capital expenditure']];
function inputSection(id, title, content) {
  return `<section class="panel" id="${id}"><h2>${e(title)}</h2>${content}</section>`;
}
function spendingRow(prefix, row, id = '') {
  const source = row.evidence || {};
  const isMortgage = /mortgage/i.test(row.name ?? '');
  const isMisc = /^(misc|miscellaneous)$/i.test(row.name ?? '');
  return `<details class="entry spending-row"${id ? ` id="${e(id)}"` : ''}${row.name ? '' : ' open'}><summary>
    <span><strong>${e(row.name || 'New category')}</strong><small>${e(source.source || 'Source not recorded')}${source.asOf ? ' · ' + e(source.asOf) : ''}</small></span>
    <span><strong>${e(money(row.amount))}</strong> ${chip(source.kind)}</span></summary>
    <div class="entry-body">
      ${grid(field(prefix + '.name', 'Category', row.name, 'text') + field(prefix + '.amount', 'Monthly amount', row.amount) +
        select(prefix + '.review', 'Treatment', row.review, [['included', 'Include in spending'], ['pending', 'Needs review'], ['excluded', 'Exclude from spending'], ['keep', 'Keep both with a note']]) +
        select(prefix + '.classification', 'Type of entry', row.classification, [['category', 'Household expense'], ['card-payment', 'Credit card payment'], ['escrow-duplicate', 'Possible duplicate escrow']]) +
        field(prefix + '.note', 'Review note', row.note, 'text'))}
      ${row.classification === 'card-payment' ? '<p>Cards are payment methods. Purchases are counted once.</p>' : ''}
      ${row.classification === 'escrow-duplicate' ? '<p class="callout">Possible duplicate escrow. Remove it, or document why these are separate amounts.</p><button type="button" class="btn quiet" data-review="excluded">Remove duplicate</button>' : ''}
      ${isMortgage ? `<div class="callout"><p>Escrowed taxes and insurance are included once, in Mortgage.</p>${field(prefix + '.escrow', 'Monthly escrow included in Mortgage', row.escrow)}
        <label class="confirmation"><input type="checkbox" name="${e(prefix)}.includesPrimaryMortgage" value="yes"${row.includesPrimaryMortgage ? ' checked' : ''}>Includes primary mortgage principal and interest</label></div>`
        : `<input type="hidden" name="${e(prefix)}.includesPrimaryMortgage" value="${row.includesPrimaryMortgage ? 'yes' : ''}">`}
      ${isMisc ? '<p class="muted">Review the largest items against your source. Edit the category to assign an amount elsewhere.</p>' : ''}
      ${evidence(prefix + '.evidence', source, 'Owner-confirmed requires a source.')}
      <div class="actions"><button type="button" class="btn" data-review="confirm">Confirm against source</button>
      <button type="button" class="btn quiet" data-review="estimate">${isMisc ? 'Keep in Misc as estimate' : 'Keep as estimate'}</button>
      <button type="button" class="quiet" data-remove>Remove row</button></div>
      <p class="muted" data-review-status role="status"></p>
    </div></details>`;
}

// Audit item 27: one row and one status per field. The same field can come from two checks
// ("assumed 0%" and "unavailable"); keep one row and the stronger status (missing beats assumed).
const reviewRank = reason => /missing|invalid|unavailable|unrecorded|not recorded/i.test(reason ?? '') ? 2 : /assum/i.test(reason ?? '') ? 1 : 0;
export function dedupeReview(items) {
  const byKey = new Map();
  for (const item of items) {
    const key = String(item.label ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
    const prior = byKey.get(key);
    if (!prior || reviewRank(item.reason) > reviewRank(prior.reason)) byKey.set(key, prior ? { ...item, href: prior.href || item.href } : item);
  }
  return [...byKey.values()];
}

export function inputs(data, token, notice = '', change = null, baseline = null) {
  const basis = data.basis ?? {};
  const rows = data.spending ?? [];
  const pending = row => row.review === 'pending';
  const included = new Set(countedSpending(rows));
  const groups = {
    pending: rows.filter(pending),
    included: rows.filter(row => included.has(row)).sort((a, b) =>
      Number(/mortgage/i.test(b.name)) - Number(/mortgage/i.test(a.name)) || Number(/^misc/i.test(a.name)) - Number(/^misc/i.test(b.name))),
    excluded: rows.filter(row => !pending(row) && !included.has(row))
  };
  const total = baseline?.position?.recordedSpending ?? null;
  const status = [groups.included.filter(r => r.evidence?.kind === 'actual').length, groups.included.filter(r => r.evidence?.kind === 'estimate').length];
  const misc = groups.included.find(row => /^misc/i.test(row.name));
  let index = 0;
  const reviewId = row => 'review-spending-' + groups.pending.indexOf(row);
  const group = (title, list) => list.length
    ? `<h3>${e(title)}</h3>${list.map(row => spendingRow('spending.' + index++, row, list === groups.pending ? reviewId(row) : '')).join('')}` : '';
  // CF-8: what needs attention comes first. Pending spending rows, then the forecast's own confidence
  // issues (which already include a stale DealStack snapshot); each item links to where it's fixed.
  const confidenceIssues = baseline?.confidence?.issues ?? [];
  const reviewItems = dedupeReview([
    ...groups.pending.map(row => ({ label: row.name || 'New category', reason: 'Imported spending row to include or exclude', href: '#' + reviewId(row) })),
    ...confidenceIssues.filter(issue => !issue.estimated).map(issue => ({ label: issue.label, reason: issue.reason, href: issue.href })),
    ...(data.rentalStatus === 'stale' && !confidenceIssues.some(issue => issue.href === '/inputs#dealstack')
      ? [{ label: 'DealStack rental snapshot', reason: data.rentalIssue || 'Stale snapshot needs verification.', href: '#dealstack' }] : [])
  ]);
  const reviewQueue = reviewItems.length
    ? `<details class="panel attention review-queue" id="needs-review"><summary id="needs-review-title">Review inputs (${reviewItems.length})</summary>
      <ul>${reviewItems.map(item => `<li><a href="${e(item.href)}">${e(item.label)}</a><small>${e(item.reason?.replace(/^Assumed \$0 until the ledger fills it$/, 'Assumed zero · unconfirmed'))}</small></li>`).join('')}</ul></details>`
    : '';
  const accounts = list('accounts', data.accounts ?? [], (p, r) => editable(`<input type="hidden" name="${p}.id" value="${e(r.id)}">` + grid(
      field(p + '.name', 'Account name', r.name, 'text') + field(p + '.balance', 'Balance', r.balance) +
      select(p + '.mode', 'Cash-flow model', r.mode, [['distribution', 'Distributable income'], ['draw', 'Total-return draw']]) +
      field(p + '.distribution', 'Monthly gross distribution', r.distribution) + field(p + '.drawRate', 'Annual draw rate (decimal)', r.drawRate) +
      field(p + '.startMonth', 'Earliest draw (months from start)' + (r.accessNote ? ' · ' + r.accessNote : ''), r.startMonth) + field(p + '.annualReturn', 'Annual return (decimal)', r.annualReturn) + field(p + '.taxRate', 'Effective tax rate (decimal)', r.taxRate)) +
      ['balance', 'distribution', 'drawRate', 'annualReturn', 'taxRate'].map(k =>
        evidence(p + '.evidence.' + k, basis['accounts.' + r.id + '.' + k], words(k) + ' basis')).join('')));
  const mortgageSavings = data.mortgageSavings ?? {};
  const savingsBook = booked(data, 'Financial Freedom', mortgageSavings.balance);
  const shownSavings = savingsBook ? { ...mortgageSavings, balance: savingsBook.value, estimatedBalance: false } : mortgageSavings;
  const payoffProgress = mortgageSavingsProgress(shownSavings);
  const pay = takeHome(data, baseline ? datedPosition(data, baseline) ?? baseline.current : null);
  const householdEmergencyTarget = (baseline&&datedPosition(data,baseline))?.emergencyTarget ?? baseline?.position?.householdEmergencyTarget;
  const cashPlanFields = (prefix, plan) => {
    const position = propertyCashAvailability(plan);
    return editable(grid(
      field(prefix + '.name', 'Property', plan.name, 'text') +
      field(prefix + '.balance', 'Checking balance', plan.balance) +
      field(prefix + '.monthlyExpenses', 'Typical monthly property expenses', plan.monthlyExpenses) +
      field(prefix + '.reserveMonths', 'Months of expenses to keep', plan.reserveMonths) +
      field(prefix + '.transfer', 'Planned transfer to savings', plan.transfer) +
      field(prefix + '.expensesSource', 'Property expense source', plan.expensesSource, 'text')
    ) + (data.flow ? '' : position ? summary([
      ['Reserve floor', money(position.floor)],
      ['Cash above the reserve floor', money(position.available)],
      ['Balance after planned transfer', position.afterTransfer == null ? 'No transfer entered' : money(position.afterTransfer)]
    ]) + (position.preservesFloor === false ? '<p class="callout">This transfer would leave checking below the reserve floor.</p>' : '')
      : '<p class="muted">Enter the checking balance, monthly expenses and reserve months to calculate available cash.</p>'));
  };
  const inputGroup = (id, title, content) => `<details class="panel input-disclosure" id="${id}"${id === 'spending' ? ' open' : ''}>
    <summary>${e(title)}</summary><div class="stack">${content}</div>
  </details>`;
  return layout('Settings', `${changeBanner(change)}${notice && !change ? `<p class="notice" role="status">${e(notice)}</p>` : ''}
  ${planningNotes(data)}
  ${baseline?reservePanel(data,baseline,true):''}
  ${reviewQueue}
  ${data.estimated?.length ? '<details class="panel"><summary>Estimated inputs · ' + data.estimated.length + '</summary>' +
    data.estimated.map(item => '<p>' + e(item.label) + ' · ' + e(item.reason) + '</p>').join('') + '</details>' : ''}
  <nav class="segments input-navigation" aria-label="Input shortcuts"><a href="#spending">Spending review</a><a href="#income">Income</a><a href="#cash-plans">Savings</a><a href="#events">Scheduled events</a><a href="/master-data">Master Data</a></nav>
  <form class="stack" data-json action="/inputs" method="post">${csrf(token)}
  ${inputGroup('spending', 'Household spending', `<div class="section-lead"><strong>${total == null ? 'Spending total pending' : e(money(total)) + ' / mo'}</strong><span class="muted">${status[0]} owner-confirmed · ${status[1]} estimates</span></div>
    <p>Review imports before counting them. Card payments are excluded and escrow is entered once.</p>
    ${householdTotalLine(data, baseline)}
    ${misc && total ? `<p class="muted">Misc is ${pct(misc.amount / total)} of spending. Review the largest items.</p>` : ''}
    ${rows.length ? '' : '<p>No spending yet. Add categories or import a summary.</p>'}
    <div class="collection" data-collection="spending"><div class="rows">
      ${group('Needs review', groups.pending)}${group('Included in spending', groups.included)}${group('Excluded from spending', groups.excluded)}</div>
      <template>${spendingRow('spending.__index__', {})}</template><button type="button" class="quiet" data-add>Add category</button></div>
    ${evidence('basis.spending', basis.spending, 'Spending total basis')}
    ${grid(field('irregular', 'Annual irregular spending', data.irregular) + field('irregularMonth', 'Annual expense month (0 = spread across the year)', data.irregularMonth))}
    ${evidence('basis.irregular', basis.irregular, 'Irregular spending basis')}`)}
  ${inputGroup('income', 'Income', grid(field('w2', 'Monthly after-tax W-2 income', data.w2)) + (pay.base != null ? '<p class="muted take-home">Take-home · ' + e(exactPay(pay.base)) + ' a month × 12 = ' + e(exactPay(pay.annual)) + ' a year. This is the one take-home figure every screen uses' + (pay.grown ? '; forecast months grow it with income growth (' + e(money(pay.month)) + ' in the current forecast month)' : '') + '.</p>' : '') + evidence('basis.w2', basis.w2, 'Income basis'))}
  ${inputGroup('cash', 'Cash & liquidity', grid(field('cash', 'Recorded household cash', data.cash)) + (data.flow ? '<h3>How the totals add up</h3>' + summary(cashPools(data).lines.map(l => [l.label + (l.sub ? ' · ' + l.sub : ''), l.value == null ? 'Unknown' : money(l.value)])) + '<p class="muted">' + e(BASEMENT_RULE) + '</p>' : '') + (baseline?.current ? summary([['Liquid after payoff allocation',money(datedPosition(data,baseline)?.opening.cash)],['After reserves',money(datedPosition(data,baseline)?.availableCash)]]) : '') + evidence('basis.cash', basis.cash, 'Unrestricted cash basis'))}
  ${inputGroup('mortgage', 'Primary residence mortgage', select('homeDebtState', 'Mortgage status', debtState(data.homeDebt), mortgageOptions) +
    debtControls('homeDebt', data.homeDebt) + evidence('basis.homeDebt', basis.homeDebt, 'Mortgage basis'))}
  ${inputGroup('investments', 'Investments', '<p>One cash-flow model per account.</p>' + accounts +
    grid(field('contribution', 'Committed monthly investment contribution', data.contribution) +
      select('contributionAccount', 'Contribution account', data.contributionAccount, values(data.accounts))))}
  ${inputGroup('reserves', 'Reserves', `<p>Emergency floor · at least 6 months of household spending${householdEmergencyTarget != null ? ' · ' + e(money(householdEmergencyTarget)) : ''}.</p>${floorLine(data, baseline)}
    ${data.properties?.length ? '<h3>Property reserves · DealStack</h3>' + summary(data.properties.map(p => [p.name, propertyReserveLine(p, data, baseline)])) + data.properties.map(p => propertyHoldNote(p, data, baseline)).join('') + '<p class="muted">Checking balance, date and source match Money &gt; Accounts; a different typed value is shown beside it. The floor is six months of that property\'s expenses, the same number the forecast and sweeps use. Anything above the floor is swept quarterly.</p>' : ''}
    <p>Emergency targets include the spending floor above. A blank funded balance stays unconfirmed.</p>
    <p>Enter reserve balances separately from unrestricted cash. Enter property targets in DealStack.</p>
    ${list('reserves', data.reserves ?? [], (p, r) => editable(grid(field(p + '.name', 'Reserve name', r.name, 'text') +
      select(p + '.kind', 'Reserve type', r.kind || (/^emergency/i.test(r.name ?? '') ? 'emergency' : ''), [['emergency', 'Emergency'], ['other', 'Other required reserve']]) +
      field(p + '.balance', 'Current balance (blank = not recorded)', r.balance) + field(p + '.target', 'Required balance (blank or 0 uses the six-month floor)', r.target)) +
      reserveStatus(r, householdEmergencyTarget) + evidence(p + '.evidence', r.evidence, 'Reserve evidence')))}
    ${evidence('basis.reserves', basis.reserves, 'Household reserves basis')}
    ${data.flow && baseline ? '<details><summary>Property checking detail</summary>' + propertyChecking(data, baseline) + '</details>' : ''}`)}
  ${inputGroup('cash-plans', 'Savings and property cash', `
    <h3>Financial Freedom</h3>
    ${grid(field('mortgageSavings.balance', 'Savings balance', mortgageSavings.balance) +
      field('mortgageSavings.target', 'Mortgage payoff savings goal', mortgageSavings.target) +
      field('mortgageSavings.monthlyTransfer', 'Monthly savings transfer', mortgageSavings.monthlyTransfer) +
      field('mortgageSavings.bonusDeposit', 'Expected bonus deposit', mortgageSavings.bonusDeposit) +
      field('mortgageSavings.taxRefundDeposit', 'Expected tax refund deposit', mortgageSavings.taxRefundDeposit))}
    ${payoffProgress ? savingsSummary(shownSavings, payoffProgress, data.flow, savingsBook?.note) : ''}
    <p>Annual amounts are references only. Approve dated net deposits in the account ledger. The fixed goal differs from the declining loan balance.</p>
    <h3>Property checking</h3>
    <p>Checking plans are evidence. Forecast transfers use the quarterly excess above each floor. Count mortgage and escrow once.</p>
    ${list('propertyCashPlans', data.propertyCashPlans ?? [], cashPlanFields)}`)}
  ${inputGroup('assumptions', 'Assumptions', grid(field('asOf', 'Forecast start', data.asOf, 'month') +
    field('horizon', 'Model horizon (months) · screens show 60 months, later dates are marked extrapolated', data.horizon) + field('maxAgeDays', 'Maximum source age (days)', data.maxAgeDays)) +
    (data.forecastDraftSettings ? '<p>Provisional settings are prefilled for blank fields. Enter annual rates as decimals and edit the inputs to replace the defaults.</p>'
      : '<p>Enter annual rates as decimals. Conservative values and the horizon remain owner inputs.</p>') +
    '<p>Zero adjustment keeps the original property or investment rate. A missing underlying rate is still an estimate.</p>' +
    scenarios.map(name => `<fieldset><legend>${words(name)} ${chip('assumption')}</legend>${grid(assumptions.map(k => field('assumptions.' + name + '.' + k, assumptionLabel(k), data.assumptions?.[name]?.[k])).join(''))}</fieldset>`).join(''))}
  ${inputGroup('tax', 'Tax treatment', '<p>Enter effective tax rates under Investments. DealStack owns rental tax inputs. Unknown tax treatment requires review.</p>' + button('Review investment tax rates', '#investments'))}
  ${inputGroup('events', 'Scheduled events', eventSchedule(data) + list('events', data.events ?? [], (p, r) => editable(grid(select(p + '.type', 'Event type', r.type, eventTypes) +
    field(p + '.month', 'Month offset', r.month) + field(p + '.amount', 'Amount or signed step', r.amount) +
    select(p + '.propertyId', 'Property (for rental events)', r.propertyId, (data.properties ?? []).map(a => [a.id, a.name]))))))}
  ${inputGroup('dealstack', 'DealStack', `${data.snapshotAsOf ? '<p>' + e(['DealStack', data.snapshotMonth, 'as of ' + data.snapshotAsOf.slice(0, 10)].filter(Boolean).join(' · ')) + '</p>' : ''}
    <p>${e(data.rentalStatus === 'connected' ? 'Owner rental snapshot connected.' + (data.rentalNotice ? ' ' + data.rentalNotice + '.' : '') : data.rentalIssue || 'Owner rental snapshot unavailable.')}</p>
    ${data.canConnectDealStack ? button(data.rentalStatus === 'connected' ? 'Reconnect DealStack' : 'Connect DealStack', '/dealstack/connect') : ''}
    ${Number.isInteger(data.publishedCount) ? '<p>Published rentals · ' + data.publishedCount + ' · Included in forecast · ' + data.properties.length + ' · Matched to Master Data · ' + data.properties.filter(p => p.holdingId).length + '</p>' : ''}
    <ul>${(data.properties ?? []).map(p => `<li>${p.href ? button(p.name + ' · Open in DealStack', p.href) : e(p.name)}</li>`).join('')}</ul>`)}
  <div class="form-actions"><button class="btn primary">Save inputs</button><p data-form-status role="status"></p></div></form>${glossary()}`, token, '/inputs', 'Review household inputs and the evidence behind your forecast.', data.environment !== 'live');
}

const types = [['payoff', 'Pay off a mortgage'], ['acquire', 'Acquire another rental'], ['lump', 'Invest a lump sum in brokerage'], ['contribution', 'Increase regular contributions'], ['sell', 'Sell and redeploy a property']];
const fundingName = key => ({ cash: 'Unrestricted cash', surplus: 'Monthly surplus', sale: 'Net sale proceeds' })[key] || 'Funding not selected';

export function decisionEffects(data, baseline, result) {
  if (result?.status !== 'Costed') return `<p class="callout">Incomplete — not ranked. ${e(result?.reason || 'Enter capital, funding source, taxes, transaction costs and opportunity cost.')}</p>`;
  return `<p><strong>${baseline.confidence.status === 'Ready' ? 'Fully costed' : 'Unverified comparison'}</strong> ${chip('forecast')}</p>${summary([
    ...dates(baseline, data.asOf, data).map(([label, v]) => ['Baseline ' + label, v]),
    ...dates(result.alternative, data.asOf, data).map(([label, v]) => ['Alternative ' + label, v]),
    ['Durable date change', comparisonState(baseline, result)],
    [data.rentalStart ? 'Baseline FI coverage · ' + date(data.asOf, data.rentalStart) : 'Baseline current FI coverage', pct(datedPosition(data, baseline)?.coverage)],
    ['Capital required at action', money(result.capital)], ['Added monthly capital', money(result.recurringCapital)],
    ['Funding source', fundingName(result.funding)], ['Minimum funding available across scenarios', money(result.availableFunding)],
    ['Effect of funding choice', result.fundingImpact], ['Estimated tax', money(result.tax)],
    ['Transaction costs', money(result.cost)], ['Net sale proceeds', money(result.proceeds)],
    ['Annual opportunity cost', money(result.opportunityCost)], ['Remaining mortgage interest saved', money(result.interestSaved)],
    ['Annual distributable cash-flow change', money(result.annualDelta)], ['Action-month closing cash change', money(result.liquidityDelta)],
    ['Required household reserve floor', money(result.reserveFloor)], ['Change in property reserve balances', money(result.relevantPropertyReserveChange)],
    ['Property reserves', result.propertyReservesOK ? 'Funded' : 'Below target']
  ])}${result.saleTaxWarning ? '<p>Depreciation recapture has not been modelled.</p>' : ''}`;
}

export function decisions({ data, baseline, decision, alternatives = [], savedDecision = {}, edit = false, change }, token, notice = '') {
  const position = datedPosition(data, baseline);
  const ranked = alternatives.filter(item => item.result.status === 'Costed' && item.result.alternative.durable != null && baseline.confidence.status === 'Ready');
  const best = ranked.find(item => baseline.durable != null && item.result.alternative.durable < baseline.durable);
  const d = savedDecision;
  const resultFor = type => alternatives.find(item => item.type === type)?.result;
  // CF-6: ranked decisions first, best on top, then the ones that still need costs, in their usual order.
  const order = ([type]) => { const rank = ranked.findIndex(item => item.type === type); return rank < 0 ? ranked.length : rank; };
  const blockers = { payoff: 'Loan balance, payoff costs and funding', acquire: 'Purchase price, down payment and property costs',
    lump: 'Investment amount, account and available cash', contribution: 'Monthly increase, account and available surplus',
    sell: 'Sale price, property, taxes and closing costs' };
  const cards = [...types].sort((a, b) => order(a) - order(b)).map(([type, name]) => {
    const result = resultFor(type);
    const status = comparisonState(baseline, result);
    const rank = ranked.findIndex(item => item.type === type);
    return `<article class="panel decision-card${best?.type === type ? ' best' : ''}${result?.status === 'Costed' ? '' : ' incomplete'}">
      <h2>${e(name)}</h2><p class="decision-status">${e(status)}</p>${best?.type === type ? '<span class="rank-badge">Best costed decision</span>' : ''}
      ${result?.status === 'Costed' ? `<meter class="podium" min="0" max="${ranked.length || 1}" value="${rank < 0 ? 0 : ranked.length - rank}" aria-label="Relative rank"></meter>
        ${summary([['Annual cash-flow change', money(result.annualDelta)], ['Capital required', money(result.capital)], ['Property reserves', result.propertyReservesOK ? 'Funded' : 'Below target']])}`
        : `<p class="muted">Incomplete — not ranked. ${e(result?.reason || 'Enter the costs to compare this decision.')}</p>`}
      ${rank < 0 ? '<details><summary>What blocks ranking?</summary><p>' + e(result?.status === 'Costed' ?
        (baseline.confidence.issues.map(i => i.label).join(' · ') || 'No durable date in this scenario') :
        blockers[type] + (result?.reason ? ' · ' + result.reason : '')) + '</p>' + button('Review sources','/confidence') + '</details>' : ''}
      <div class="actions">${type === 'payoff' ? button('Open payoff plan →', '/decisions/payoff') : ''}${button('Review comparison', '/decisions?type=' + type + '&edit=1')}</div></article>`;
  }).join('');
  const table = `<div class="decision-table table" tabindex="0"><table><thead><tr><th scope="col">Alternative</th><th scope="col">Baseline</th><th scope="col">Durable date effect</th><th scope="col">Annual cash-flow change</th><th scope="col">Capital required</th><th scope="col">Reserves</th></tr></thead><tbody>${types.map(([type, name]) => {
    const result = resultFor(type);
    return `<tr><th scope="row"><a href="/decisions?type=${type}&amp;edit=1">${e(name)}</a>${best?.type === type ? '<span class="rank-badge">Best costed decision</span>' : ''}</th>
      <td>${e(dateHeadline(baseline, data.asOf, data).text)}</td><td>${e(comparisonState(baseline, result))}</td><td>${Number.isFinite(result?.annualDelta) ? e(money(result.annualDelta)) : 'Cash-flow estimate needed'}</td><td>${Number.isFinite(result?.capital) ? e(money(result.capital)) : 'Cost estimate needed'}</td><td>${result?.status === 'Costed' ? result.propertyReservesOK ? 'Funded' : 'Below target' : 'Reserve check pending'}</td></tr>`;
  }).join('')}</tbody></table></div>`;
  // Audit item 11: when nothing can be ranked, say exactly what's missing instead of a wall of "Incomplete".
  const notCosted = types.filter(([type]) => resultFor(type)?.status !== 'Costed');
  const forecastIssues = baseline.confidence.status === 'Ready' ? [] : dedupeReview(baseline.confidence.issues ?? []);
  const notReady = ranked.length ? '' : `<section class="panel not-ready" id="decision-blockers"><h2>Not ready to rank yet</h2>
    <p>No decision can be ranked until these are filled in. Nothing here is a recommendation.</p>
    ${forecastIssues.length ? '<h3>Forecast inputs</h3><ul>' + forecastIssues.map(i => '<li><a href="' + e(i.href || '/confidence') + '">' + e(i.label) + '</a> · ' + e(i.reason || 'Needs review') + '</li>').join('') + '</ul>' : ''}
    ${notCosted.length ? '<h3>Decision inputs</h3><ul>' + notCosted.map(([type, name]) => '<li><a href="/decisions?type=' + type + '&amp;edit=1">' + e(name) + '</a> · ' + e(resultFor(type)?.reason || blockers[type]) + '</li>').join('') + '</ul>' : ''}
  </section>`;
  const banner = changeBanner(change) || (notice ? `<p class="notice" role="status">${e(notice)}</p>` : '');
  if (!edit) {
    // FD-5 A: kept, collapsed and clearly hypothetical. It's client-side arithmetic that never feeds the engine.
    const cashFlowWhatIf = data.financialProfile ? `<details class="panel quick-what-if" id="quick-what-if"><summary>Quick what-if</summary><div data-cashflow-what-if class="stack">
      <p class="hypothetical-label">Hypothetical · not part of your forecast</p>
      <p>This adds up the changes you enter. It doesn't move your FI date.</p>
      <p class="muted">Use after-tax amounts. Business income belongs here and stays out of the baseline.</p>
      ${grid(field('employment', 'Change in monthly take-home pay', null) +
        field('retirement', 'Additional monthly retirement or investment contribution', null) +
        field('investment', 'Change in monthly cash income from securities', null) +
        field('rental', 'Change in monthly cash from property after costs and reserves', null) +
        field('business', 'Estimated monthly business cash after costs and taxes', null) +
        field('expenses', 'Change in monthly household expenses', null))}
      <p><strong>Monthly change:</strong> <output data-monthly-change>$0</output> · <strong>Annualized change:</strong> <output data-annual-change>$0</output></p>
    </div></details>` : '';
    const review=data.flow?allocationReview(data,baseline,alternatives):null;
    const allocation=review?section('Next dollar · evidence review',
      '<p>'+ (review.locked?'Ranking paused until cash, reserve balances, property evidence and assumptions reconcile.':'Compare first-year incremental distributable cash after costs, tax and foregone return per dollar committed. This excludes unrealized gains.')+'</p>'+
      review.entries.map(r=>'<details><summary>'+e((r.rank?'#'+r.rank+' · ':'')+r.name)+'</summary><p>'+e(r.exposure)+'</p>'+
        (r.block?'<p>'+e(r.block)+'</p>':'')+summary([
          ['Reserve gap',r.gap,money],['Loan rate',r.contract,pct],['First year net cash return',r.rate,pct],['Cash flow change',r.cashFlow,money],
          ['Tax',r.tax,money],['Liquidity change',r.liquidity,money],['Foregone return',r.opportunity,money],
          [r.contract!=null?'Current monthly interest':'Interest avoided over forecast',r.interest,money],
          ['Months of FI acceleration',r.months,String]
        ].filter(([,v])=>Number.isFinite(v)).map(([k,v,format])=>[k,format(v)]))+'</details>').join('')):'';
    return layout('Decision Lab', `${banner}${confidenceLink(baseline, data)}<section class="panel baseline" id="baseline"><h2>Baseline</h2>${coverageNote(data,baseline,position)}
      ${statusHeadline(dateHeadline(baseline, data.asOf, data))}${baseline.durable == null && baseline.first != null && baseline.confidence?.status === 'Needs verification' ? '<p class="copy" data-verification-note>The durable date can\'t be confirmed yet because data confidence still needs verification. The first-crossing month below is a forecast, not a confirmed date.</p>' : ''}${summary([
        [data.flow&&position?'Coverage · '+date(data.asOf,position.month):data.rentalStart ? 'Coverage · ' + date(data.asOf, data.rentalStart) : 'Coverage today', Number.isFinite(position?.coverage) ? pct(position.coverage) : 'Investment inputs pending'],
        ['Household reserve floor', money(position?.reserveFloor ?? baseline.position?.householdEmergencyTarget)], ...dates(baseline, data.asOf, data)])}</section>
      ${!best ? baseline.confidence.status === 'Ready'
        ? '<p class="callout">No costed decision moves the date sooner. Cost the incomplete decisions or adjust an alternative to compare again.</p>'
        : '<p class="callout">To compare changes to your independence date, complete the baseline inputs in Data confidence.</p>' : ''}
      ${notReady}<div class="decision-grid" id="comparisons">${cards}</div>${allocation}
      <div class="actions">${button('Add rental manually', '/decisions?type=acquire&edit=1', 'primary')}
        ${button('Start from DealStack underwriting', 'https://divergentcapitalllc.com/dealstack/underwrite')}`
        + '</div><p class="muted">Underwriting stays in DealStack. Live prefill requires the owner connection.</p>'
        + `<details class="panel comparison-details"><summary>Compare in a table</summary>${table}</details>${cashFlowWhatIf}`, token, '/decisions', 'Baseline vs. alternatives. Only fully costed decisions are ranked.', data.environment !== 'live');
  }
  const type = d.type || 'acquire';
  const typeName = Object.fromEntries(types)[type];
  const account = ['lump','contribution','sell'].includes(type);
  const property = ['payoff','sell'].includes(type);
  const amountLabel = {acquire:'Cash at closing including initial reserves',lump:'Amount to invest',contribution:'Additional monthly contribution',sell:'Gross sale price'}[type];
  return layout('Decision Lab', `${banner}<div class="actions">${button('Back to comparisons', '/decisions')}</div>
  <div class="editor-grid"><form class="stack" data-json data-preview="/decisions/preview" action="/decisions" method="post">${csrf(token)}
  <div hidden>${select('type','Comparison',type,[[type,typeName]])}</div>
  ${inputSection('capital', 'Your inputs', grid(field('month', 'Action month (0 = forecast start)', d.month) +
    (amountLabel ? field('amount',amountLabel,d.amount) : '') +
    (property ? select('propertyId', 'Existing property', d.propertyId, (data.properties ?? []).map(p => [p.id, p.name])) : '') +
    (type==='payoff' ? select('loanId', 'Mortgage', d.loanId, (data.properties ?? []).flatMap(p => loans(p).map(l => [l.id, p.name + ' · ' + (l.name ?? l.id)]))) : '') +
    (account ? select('accountId', 'Destination investment account', d.accountId, values(data.accounts)) : '')))}
  ${type==='acquire' ? `  <section class="panel" data-decision-acquisition><h2>Acquisition assumptions ${chip('assumption')}</h2>
    ${grid(field('property.name', 'Property name', d.property?.name, 'text') +
      field('property.purchasePrice', 'Purchase price', d.property?.purchasePrice) + field('property.downPayment', 'Down payment', d.property?.downPayment) +
      rentalFields.map(k => field('property.' + k, words(k) + (k.endsWith('Growth') ? ' (annual decimal)' : ' (monthly)'), d.property?.[k])).join('') +
      field('property.reserveBalance', 'Opening funded reserve', d.property?.reserveBalance) + field('property.reserveTarget', 'Required reserve', d.property?.reserveTarget) +
      select('mortgageState', 'Acquisition financing', debtState(d.property?.mortgage), mortgageOptions))}
    ${debtControls('property.mortgage', d.property?.mortgage)}</section>` : ''}
  <details class="panel"><summary>Assumptions carried over</summary><p>Review funding, costs and tax before saving. Enter zero only when confirmed.</p>
  ${inputSection('funding', 'Funding source', grid(select('funding', 'Funding source', d.funding, [['cash', 'Unrestricted cash'], ['surplus', 'Monthly surplus'], ['sale', 'Net sale proceeds']])) +
    '<p class="muted">Free cash after reserve floor · ' + e(money(baseline.current?.availableCash)) + '</p>')}
  ${inputSection('decision-taxes', 'Taxes', grid(field('tax', 'Estimated incremental tax', d.tax) +
    (type==='sell' ? select('recapture', 'Sale tax includes estimated depreciation recapture', d.recapture, [['yes', 'Yes'], ['no', 'No']]) : '')))}
  ${inputSection('costs', 'Transaction costs', grid(field('cost', 'Estimated transaction costs', d.cost)))}
  ${inputSection('opportunity', 'Opportunity cost', grid(field('forgoneReturn', 'Annual return given up (decimal)', d.forgoneReturn)))}
  </details>
  <p>Save comparison updates this scenario only. It never moves money or changes the baseline. Discard leaves your saved plan unchanged.</p>
  ${type === 'payoff' ? '<p>The benefit starts at payoff. The original scheduled payoff is replaced.</p>' : ''}
  ${type === 'sell' ? '<p>On sale, cash flow, debt service, reserves, and the scheduled payoff end. Only net proceeds can be redeployed.</p>' : ''}
  <div class="actions"><button class="btn primary">Save comparison</button>${button('Discard', '/decisions', 'ghost')}</div><p data-form-status role="status"></p>
  </form><aside class="panel" id="decision-effects" aria-live="polite"><h2>Effects</h2><div data-decision-preview>${decisionEffects(data, baseline, decision)}</div></aside></div>`, token, '/decisions', typeName, data.environment !== 'live');
}

function guideLauncher(preview) {
  return '<div class="guide-links"><a href="/?guide=1" data-guide-start>Start guided walkthrough</a>' +
    (preview ? ' <a href="/owner-directory">Owner directory preview</a> <a href="/review-states">Review UAT states</a>' : '') + '</div>';
}

export function ownerDirectory(publicView = false) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Alfred · Directory preview</title><link rel="stylesheet" href="/assets/app.css"></head><body><main>
    <div class="app-header">${directoryHomeLink}</div>
    <header class="screen-head"><h1>Alfred</h1><span class="preview-label">UAT directory preview</span></header>
    <section class="panel"><h2>${publicView ? 'Public applications' : 'Owner directory'}</h2>
    ${button('Real Estate Portfolio', 'https://divergentcapitalllc.com/dealstack/')}
    ${publicView ? '' : `<div class="property-link">${button('Personal CFO', '/', 'primary')}<span class="muted">Private · Owner only</span></div>`}
    </section>${button(publicView ? 'Preview owner directory' : 'Preview signed-out directory', '/owner-directory' + (publicView ? '' : '?view=public'))}
    </main></body></html>`;
}

export function reviewStates(token) {
  return layout('Review UAT states', `<section class="panel"><h2>Preview with fictional inputs</h2>
  <div class="actions">${['ready','verification','missing','disconnected','no-date'].map(key => button(words(key.replace('-', ' ')), '/?review=' + key)).join('')}</div>
  <p class="muted">These review routes never write to your saved inputs.</p></section>`, token, '/review-states', '', true, '/');
}

// Audit item 47: plain definitions for words the screens use without explaining.
export const GLOSSARY = [
  ['DealStack', 'Your real estate app. Property records and rent come from there, so you never type them twice.'],
  ['Register only', 'Tracked in the account list but not counted in cash totals or the forecast.'],
  ['Durable financial independence', 'When investment and rental income keep covering spending for good, without paychecks. Separate from paying off the house.'],
  ['Fixed goal', 'A target amount you set yourself, instead of one the forecast works out.'],
  ['Rebased', 'The forecast restarted from the latest recorded balances, so earlier months no longer carry forward.'],
  ['Evidence unavailable', 'There is no statement, import or record behind this number yet. It is not a confirmed zero.'],
  ['Assumed zero', 'Counted as zero for now because nothing is recorded. It changes once there is evidence.'],
  // Muse finding #250-6: the two words every screen uses for incomplete numbers.
  ['Partial', 'Worked out from what is recorded, with at least one piece missing. The missing piece is named next to it.'],
  ['Pending', 'Not worked out yet, because something it needs is not recorded. Nothing is shown until it is.']
];
export function glossary() {
  return '<details class="panel glossary" id="glossary"><summary>What these words mean</summary><dl>' +
    GLOSSARY.map(([term, meaning]) => '<dt>' + e(term) + '</dt><dd>' + e(meaning) + '</dd>').join('') + '</dl></details>';
}
