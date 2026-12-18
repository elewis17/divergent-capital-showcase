// One definition per concept (production audit, Dec 18). Every screen that shows payoff dates,
// coverage, the display horizon or reserves reads them from here, so two screens can't disagree.

import { datedPosition, monthLabel, payoffBridge, payoffTarget } from './engine.mjs';
import { businessPlan } from './money.mjs';

const finite = Number.isFinite;

// ---------- Horizon (audit item 7) ----------
// Screens show a rolling 60 months from the forecast's first dated month. Anything later is
// model-only and says so; the model horizon in Settings is never a headline.
export const DISPLAY_MONTHS = 60;
export const displayStart = data => (data?.flow ? data.flow.start ?? 0 : 0);
export const extrapolated = (data, month) => finite(month) && month >= displayStart(data) + DISPLAY_MONTHS;
export const EXTRAPOLATED = 'extrapolated · beyond the 60-month forecast';

// ---------- Payoff (audit items 1 and 2) ----------
// Bonus treatment, the same on every payoff surface: expected bonuses are left out. Only bonus
// and refund deposits already recorded with a date and a net amount count, once, in their month.
export const BONUS_NOTE = 'Excludes expected bonuses. Only bonus deposits already recorded with a date and net amount count.';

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
    withoutSweeps: label(bridge?.withoutSweeps ?? null), bonusNote: BONUS_NOTE, bridge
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
    partial: missing.length > 0, missing, provisional: Boolean(baseline?.provisional)
  };
}

// Plain label for a coverage share that never hides a partial numerator.
export function coverageLabel(facts, format) {
  if (!facts || facts.coverage == null) return 'Unknown';
  return format(facts.coverage) + (facts.partial ? ' · partial, ' + facts.missing.join(' and ') + ' not recorded' : '');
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
