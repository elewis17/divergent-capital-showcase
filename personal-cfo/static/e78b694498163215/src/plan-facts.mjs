// One definition per concept (production audit, Dec 18). Every screen that shows payoff dates,
// coverage, the display horizon or reserves reads them from here, so two screens can't disagree.

import { countedSpending, datedPosition, monthLabel, payoffBridge, payoffTarget } from './engine.mjs';
import { businessPlan } from './money.mjs';
import { formatMoney, formatMonth } from './format.mjs';

const finite = Number.isFinite;

// ---------- Horizon (audit item 7) ----------
// Screens show a rolling 60 months from the forecast's first dated month. Anything later is
// model-only and says so; the model horizon in Settings is never a headline.
export const DISPLAY_MONTHS = 60;
export const displayStart = data => (data?.flow ? data.flow.start ?? 0 : 0);
export const extrapolated = (data, month) => finite(month) && month >= displayStart(data) + DISPLAY_MONTHS;
export const EXTRAPOLATED = 'extrapolated · beyond the 60-month forecast';

// ---------- Month close (task #444) ----------
// Says which close the forecast opens on. The month in progress is always forecast.
export function closeNote(data) {
  const f = data?.flow;
  if (!f?.openingDate || f.partial || !f.today) return '';
  const last = new Date(f.openingDate + 'T00:00:00Z');
  last.setUTCDate(0);
  const closed = formatMonth(last.toISOString().slice(0, 7));
  // With an older close, every month since it is forecast, not only this one.
  return f.openingDate.slice(0, 7) < f.today.slice(0, 7) ? 'Forecast since the ' + closed + ' close'
    : formatMonth(f.today.slice(0, 7)) + ' is forecast · from ' + closed + ' close';
}

// ---------- Payoff (audit items 1 and 2) ----------
// Bonus treatment, the same on every payoff surface: expected bonuses are left out. Only bonus
// and refund deposits already recorded with a date and a net amount count, once, in their month.
export const BONUS_NOTE = 'Excludes expected bonuses. Only bonus deposits already recorded with a date and net amount count.';

// Year-end W-2 (#249): the net bonus rate is what was actually withheld over gross pay for that year.
// No W-2, or figures that do not make sense, means no rate. It never falls back to a guess.
export function w2NetRate(w2) {
  if (!w2) return null;
  const parts = [w2.federal, w2.state, w2.socialSecurity, w2.medicare];
  if (![w2.gross, ...parts].every(v => Number.isFinite(v) && v >= 0) || !(w2.gross > 0) || !Number.isInteger(w2.year)) return null;
  const withheld = parts.reduce((n, v) => n + v, 0);
  return withheld > w2.gross ? null : 1 - withheld / w2.gross;
}
export const bonusNote = data => data?.flow?.expectedBonus
  ? 'Includes expected net bonus · W-2 ' + data.flow.expectedBonus.year + '. Bonus deposits already recorded for the same month are never counted twice.'
  : BONUS_NOTE;

export function payoffFacts(data, baseline) {
  const target = payoffTarget(data);
  const bridge = payoffBridge(data, baseline);
  const label = month => month == null ? null : month === -1 ? 'Already funded' : monthLabel(data.asOf, month);
  const projectedMonth = bridge?.crossing ?? null;
  return {
    target: target.month, targetSource: target.source, others: target.others,
    projectedMonth, projected: label(projectedMonth), projectedExtrapolated: extrapolated(data, projectedMonth),
    gapAtTarget: bridge?.targetGap ?? null, monthsOff: bridge?.monthsOffPlan ?? null,
    pending: bridge?.pending ?? null, streams: bridge?.streams ?? null,
    withoutSweeps: label(bridge?.withoutSweeps ?? null), bonusNote: bonusNote(data), bridge
  };
}

// ---------- Coverage (audit item 3) ----------
// One numerator everywhere: rental profit + basement rent + investment distributions, divided by
// household spending. Paychecks and transfers never count. Unknown parts stay unknown and make
// the headline partial instead of counting as zero.
export const COVERAGE_DEFINITION = 'Rental profit, basement rent and investment distributions ÷ household spending. Paychecks and transfers excluded. This is spending coverage, not payoff or independence progress.';

export function coverageFacts(data, baseline) {
  const position = datedPosition(data, baseline) ?? baseline?.current;
  if (!position) return null;
  const business = businessPlan(position);
  const basement = data.flow ? (finite(position.basement) ? { value: position.basement, state: 'recorded' } : { value: null, state: 'unrecorded' })
    : { value: null, state: 'not modeled' };
  const distributions = data.flow?.missingDistribution && !position.investmentCash ? { value: null, state: 'unavailable' }
    : { value: finite(position.investmentCash) ? position.investmentCash : null, state: finite(position.investmentCash) ? 'recorded' : 'unavailable' };
  const rentals = finite(position.rentalCash) ? position.rentalCash : null;
  const missing = [basement.state === 'unrecorded' && 'basement rent', distributions.state === 'unavailable' && 'distributions', rentals == null && 'rental profit'].filter(Boolean);
  return {
    month: position.month, coverage: finite(position.coverage) ? position.coverage : null,
    rentals, basement, distributions, numerator: finite(position.sustainable) ? position.sustainable : null,
    spending: finite(position.normalizedSpending) ? position.normalizedSpending : null,
    businessIncome: business?.income ?? null, businessCosts: business ? business.expenses + business.mortgage + business.fixed : null,
    partial: missing.length > 0, missing, provisional: Boolean(baseline?.provisional), costGaps: costGaps(data)
  };
}

// ---------- Unknown costs (audit item 16) ----------
// Property costs with no evidence run as $0 in the forecast. Any profit or coverage built on them
// is provisional, and every screen says which costs are assumed.
const COST_NAMES = { vacancy: 'vacancy', expenses: 'operating costs', escrow: 'escrow', tax: 'rental tax', capex: 'capital expenses', reserve: 'reserve contribution' };
export function costGaps(data) {
  const rows = data?.flow ? Object.values(data.flow.properties ?? {}).map(p => [p.name, p.missing ?? []])
    : (data?.properties ?? []).map(p => [p.name, Object.keys(COST_NAMES).filter(k => Object.hasOwn(p, k) && !finite(p[k]))]);
  return rows.flatMap(([name, keys]) => keys.filter(k => COST_NAMES[k]).map(k => name + ' · ' + COST_NAMES[k]));
}
export function costGapNote(gaps) {
  return gaps?.length ? 'Provisional · ' + gaps.length + (gaps.length === 1 ? ' cost' : ' costs') + ' assumed zero until there is evidence (' + gaps.join(', ') + ')' : '';
}

// Plain label for a coverage share that never hides a partial numerator.
export function coverageLabel(facts, format) {
  if (!facts || facts.coverage == null) return 'Unknown';
  return format(facts.coverage) + (facts.partial ? ' · partial, ' + facts.missing.join(' and ') + ' not recorded' : '') +
    (facts.costGaps?.length ? ' · provisional, ' + facts.costGaps.length + (facts.costGaps.length === 1 ? ' cost' : ' costs') + ' assumed zero' : '');
}

// ---------- Calendar events (audit item 9) ----------
// One generator for dated events. Each recurring item makes one event per occurrence, and the
// same event from two sources (for example a temporary fee in the register and on the rental)
// shows once. Amounts are the ones the forecast uses, so the calendar never adds anything twice.
export function calendarEvents(data, rows) {
  const names = Object.fromEntries((data.properties ?? []).map(p => [p.id, p.name]));
  const months = new Set(rows.map(r => r.month));
  const seen = new Set(), byMonth = new Map();
  const add = (month, kind, label, amount, key = '') => {
    if (!months.has(month)) return;
    const id = [month, kind, key, Math.round((amount ?? 0) * 100)].join('|');
    if (seen.has(id)) return;
    seen.add(id);
    if (!byMonth.has(month)) byMonth.set(month, []);
    byMonth.get(month).push({ kind, label, amount });
  };
  for (const e of data.events ?? []) {
    const where = names[e.propertyId] ? ' · ' + names[e.propertyId] : '';
    const label = e.type === 'obligation' ? 'Scheduled payment' : e.type === 'spending' ? (e.amount >= 0 ? 'Spending change starts' : 'Spending change ends')
      : e.type === 'rent' ? (e.amount >= 0 ? 'Rent change starts' : 'Temporary fee ends') : e.type === 'capex' ? 'Planned capital expense' : 'Scheduled change';
    add(e.month, e.type, label + where, e.amount, e.propertyId ?? '');
  }
  for (const row of rows) for (const r of row.rentals ?? []) if (r.sweep > 0) add(row.month, 'sweep', 'Quarterly sweep · ' + (r.name ?? 'rental') + ' → Financial Freedom', r.sweep, r.id ?? r.name);
  for (const list of byMonth.values()) list.sort((a, b) => a.label.localeCompare(b.label));
  return byMonth;
}

// ---------- Cash and rent definitions (audit item 12) ----------
// One definition for each cash pool, used by Accounts, Settings and Statements, with subtotals
// that reconcile: household + travel + rental checking = checking; + Financial Freedom = all cash.
export const BASEMENT_RULE = 'Basement rent is business income that goes straight to Financial Freedom. It counts in business profit and coverage, never as household income.';
export function cashPools(data) {
  const entries = data?.flow?.entries ?? [];
  const rentalNames = new Set((data?.propertyCashPlans ?? []).map(p => p.name));
  const pick = test => { const rows = entries.filter(test); return { rows, value: rows.length && rows.every(r => finite(r.value)) ? rows.reduce((n, r) => n + r.value, 0) : rows.length ? null : 0 }; };
  const household = pick(e => e.name === 'Personal' || e.name === 'Expense');
  const travel = pick(e => e.name === 'Travel');
  const rental = pick(e => rentalNames.has(e.name));
  const freedom = pick(e => e.name === 'Financial Freedom');
  const add = (...values) => values.every(v => v != null) ? values.reduce((n, v) => n + v, 0) : null;
  const checking = add(household.value, travel.value, rental.value);
  return {
    lines: [
      { key: 'household', label: 'Household checking', sub: 'Personal + Expense', value: household.value },
      { key: 'travel', label: '+ Travel fund', sub: 'Earmarked', value: travel.value },
      { key: 'rental', label: '+ Rental checking', sub: rental.rows.length + ' propert' + (rental.rows.length === 1 ? 'y' : 'ies') + ' · each keeps its six-month floor', value: rental.value },
      { key: 'checking', label: '= Checking', sub: 'Same as the Accounts total', value: checking, total: true },
      { key: 'freedom', label: '+ Financial Freedom', sub: 'House payoff fund', value: freedom.value },
      { key: 'all', label: '= All cash', sub: '', value: add(checking, freedom.value), total: true }
    ],
    household: household.value, travel: travel.value, rental: rental.value, checking, freedom: freedom.value, all: add(checking, freedom.value)
  };
}

// ---------- Take-home pay (audit item 29) ----------
// One source: the monthly after-tax W-2 amount in Settings. A forecast month can be higher because
// of income growth; screens say so instead of showing an unexplained different number.
export function takeHome(data, position) {
  const base = finite(data?.w2) ? Math.round(data.w2 * 100) / 100 : null;
  const month = finite(position?.w2) ? Math.round(position.w2 * 100) / 100 : base;
  return { base, annual: base == null ? null : Math.round(base * 1200) / 100, month, grown: base != null && month != null && Math.abs(month - base) >= 0.01 };
}

// Said beside any forecast paycheck that differs from the Settings figure; empty when they match.
export function takeHomeNote(data, position) {
  const { base, month, grown } = takeHome(data, position);
  return grown && month !== base ? formatMoney(base, { statement: !Number.isInteger(base) }) + ' in Settings, ' + (month > base ? 'grown' : 'adjusted') + ' for this month' : '';
}

// ---------- Household total (audit item 17) ----------
// One definition: the forecast's monthly household spending. Budget lines are the same rows the
// forecast counts (countedSpending); the bridge shows what the forecast adds on top of them.
const c2 = v => Math.round(v * 100) / 100;
export function householdBridge(data, position) {
  const lines = countedSpending(data?.spending).filter(r => finite(r.amount));
  const budget = lines.length ? c2(lines.reduce((n, r) => n + r.amount, 0)) : null;
  const irregular = finite(data?.irregular) ? c2(data.irregular / 12) : null;
  const home = position?.home ? c2((position.home.principal ?? 0) + (position.home.interest ?? 0)) : 0;
  const total = finite(position?.normalizedSpending) ? c2(position.normalizedSpending) : null;
  const growth = total != null && budget != null && irregular != null ? c2(total - budget - irregular - home) : null;
  const rows = [
    ['Budget lines', budget, 'Spending categories in Settings'],
    ['Irregular allowance', irregular, 'Annual irregular spending ÷ 12'],
    ['Home loan principal + interest', home, 'Primary mortgage payment'],
    ['Growth and dated spending changes', growth, 'Spending growth since today plus Calendar spending events']];
  return { budget, irregular, home, growth, total, rows, other: growth == null ? null : c2(irregular + home + growth) };
}

// ---------- Payoff fund roll-forward (audit items 18 and 21) ----------
// Opening fund + deposits + interest = closing fund at your target month, and
// closing fund + shortfall = loan balance at that month. The loan balance is what payoff needs;
// the fixed savings goal in Settings is shown beside it, never mixed into the sum.
export function fundRollforward(data, baseline, bridge = payoffBridge(data, baseline)) {
  if (!bridge?.schedule?.length || !finite(bridge.saved)) return null;
  const owner = payoffTarget(data).month;
  const live = bridge.schedule.filter(r => !r.freed);
  if (!live.length) return null;
  const targetIndex = owner ? live.findIndex(r => monthLabel(data.asOf, r.month) === owner) : -1;
  const rows = targetIndex >= 0 ? live.slice(0, targetIndex + 1) : live;
  const end = rows.at(-1);
  const flowRows = Object.hasOwn(rows[0], 'transfer');
  const transfers = flowRows ? rows.map(r => r.transfer) : rows.map(r => baseline?.forecasts?.base?.find(b => b.month === r.month)?.payoffTransfer);
  const total = list => list.every(finite) ? c2(list.reduce((n, v) => n + v, 0)) : null;
  const deposits = [['Paycheck savings', total(transfers)]];
  if (flowRows) deposits.push(['Basement rent', total(rows.map(r => r.basement ?? 0))], ['Quarterly sweeps', total(rows.map(r => r.sweeps ?? 0))], ['Dated bonuses and refunds', total(rows.map(r => r.events ?? 0))]);
  const opening = c2(bridge.saved), closing = c2(end.saved);
  const added = deposits.every(([, v]) => v != null) ? c2(deposits.reduce((n, [, v]) => n + v, 0)) : null;
  // Interest is what's left once deposits are counted; on the bank-ledger path it's also summed directly.
  const interest = flowRows && rows.every(r => finite(r.earned)) ? total(rows.map(r => r.earned)) : added == null ? null : c2(closing - opening - added);
  const loan = c2(end.debt);
  return {
    month: monthLabel(data.asOf, end.month), atTarget: targetIndex >= 0, funded: bridge.crossing != null && bridge.crossing <= end.month,
    opening, deposits, interest, closing, adds: added != null && interest != null && Math.abs(opening + added + interest - closing) < 0.02,
    loan, shortfall: c2(Math.max(0, loan - closing)), extra: c2(Math.max(0, closing - loan)),
    principalPaid: finite(bridge.principal) ? c2(bridge.principal - loan) : null, fixedGoal: finite(data.mortgageSavings?.target) ? data.mortgageSavings.target : null
  };
}
