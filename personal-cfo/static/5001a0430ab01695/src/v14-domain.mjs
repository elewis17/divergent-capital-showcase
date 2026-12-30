// Approved v14: scoped read models over the existing transaction pipeline.
// This module never mutates imported records, tags, rules, balances or forecast inputs.
import {budgetActivity, categoriesByBudget, householdPlan, periodActivity, retirementPosting, savedBudgets} from './money.mjs';
import {rowKey, merchantKey} from './merchant-rules.mjs';
import {monthAt} from './performance.mjs';

const cents = value => Math.round(value * 100);
const sum = values => values.reduce((total, value) => total + cents(value), 0) / 100;
const easternDay = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'America/New_York'}).format(new Date());
export const validMonth = value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value ?? '');
export function validDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}
export function monthRange(month) {
  if (!validMonth(month)) throw Error('Choose a valid month.');
  return {from: month + '-01', to: new Date(Date.parse(monthAt(month, 1) + '-01') - 86400000).toISOString().slice(0, 10)};
}

export function calendarCategoryEnabled(data, category) {
  const selected = data?.ledger?.calendarCategories ?? {};
  if (Object.hasOwn(selected, category)) return selected[category] === true;
  return /^(utilities|bills & utilities|internal transfers?|transfers?|credit card payments?)$/i.test(category ?? '');
}

export function monthlyBudgetFacts(data, month, today = data?.flow?.today ?? easternDay()) {
  const monthBounds = monthRange(month);
  if (!validDay(today)) throw Error('Choose a valid observation date.');
  const range = {...monthBounds, to: [monthBounds.to, today].sort()[0]};
  const ledger = data?.ledger ?? {};
  const current = budgetActivity(data, range);
  const plan = householdPlan(data, null);
  const targets = new Map([...plan.bills, ...plan.spending].map(row => [row.name, row.amount]));
  const monthly = savedBudgets(ledger, month);
  for (const [category, value] of Object.entries(monthly)) {
    if (Number.isFinite(value) && value >= 0) targets.set(category, value);
  }
  const actual = new Map(current.lines.filter(line => !line.property).map(line => [line.category, line]));
  const coverage = ledger.coverage ?? {};
  // Imports can prove individual purchases without establishing full-month
  // coverage. Keep those subtotals inspectable but out of the average.
  const history=Array.from({length:6},(_,i)=>monthAt(month,i-6))
    .filter(prior=>prior<today.slice(0,7)).map(prior=>{
      const {activity,lines}=budgetActivity(data,monthRange(prior));
      const complete=coverage[prior]==='complete' &&
        !activity.some(item=>['review','credit'].includes(item.group));
      return {month:prior,complete,lines:new Map(lines.filter(line=>!line.property).map(line=>[line.category,line.amount]))};
    });
  const covered=history.filter(h=>h.complete).map(h=>h.month);
  const cutoff = ledger.coverageThrough?.[month];
  const completeThrough = coverage[month] === 'complete' ||
    (validDay(cutoff) && cutoff.startsWith(month) && cutoff >= range.to && range.to >= range.from);
  const available = current.activity.some(item => item.row.kind !== 'balance');
  const invalid = item => item.row.value == null || !Number.isFinite(Number(item.row.value));
  const unresolved = current.activity.filter(item => item.group === 'review' || item.group === 'credit' || invalid(item)).length;
  const invalidSpending = current.activity.some(item => !item.property && ['business','spending'].includes(item.group) && invalid(item));
  const rows = [...new Set([...targets.keys(), ...actual.keys()])].sort().map(category => {
    const line = actual.get(category);
    const budget = targets.get(category) ?? null;
    const spent = line?.amount ?? (available && completeThrough ? 0 : null);
    const records=history.map(entry=>({month:entry.month,complete:entry.complete,
      amount:entry.lines.get(category)??(entry.complete?0:null)}));
    const values=records.filter(entry=>entry.complete);
    return {category, budget, spent,
      budgetSource: Object.hasOwn(monthly, category) ? 'Saved monthly target' : targets.has(category) ? 'Existing household plan' : null,
      remaining: spent != null && budget != null ? (cents(budget) - cents(spent)) / 100 : null,
      used: spent != null && budget > 0 ? spent / budget : null,
      average: values.length ? sum(values.map(value => value.amount)) / values.length : null,
      transactions: current.activity.filter(item=>!item.property && ['business','spending'].includes(item.group) && item.tag.category===category)
        .map(({row})=>({date:row.date,label:row.description||category,account:row.name,value:row.value})),
      covered: values.length, history: records, count: line?.count ?? 0};
  });
  const knownTotal = available && !invalidSpending ? sum([...actual.values()].map(line => line.amount)) : null;
  return {month, range, rows, available, completeThrough, covered, unresolved, knownTotal,
    total: unresolved ? null : knownTotal,
    budget: rows.length && rows.every(row => row.budget != null) ? sum(rows.map(row => row.budget)) : null};
}

export function calendarFacts(data, month, today = data?.flow?.today ?? easternDay(), category = '') {
  const bounds = monthRange(month);
  if (!validDay(today)) throw Error('Choose a valid observation date.');
  const through = [bounds.to, today].sort()[0];
  const all = periodActivity(data, {from: '0001-01-01', to: today});
  const monthly = periodActivity(data, {...bounds, to: through});
  const eligible = item => validDay(item.row.date) && Number.isFinite(item.row.value) &&
    !item.tag.nonCash && !item.tag.unmatchedLoan && !['review', 'credit', 'held'].includes(item.group);
  const permitted = item => calendarCategoryEnabled(data, item.tag.category) && (!category || item.tag.category === category);
  const transfers = all.filter(item => eligible(item) && item.group === 'transfer');
  const peers = item => transfers.filter(other => other.row !== item.row && other.row.name !== item.row.name &&
    cents(other.row.value) === -cents(item.row.value) && Math.abs(Date.parse(other.row.date) - Date.parse(item.row.date)) <= 3 * 86400000);
  const consumed = new Set();
  const posted = [];
  for (const item of monthly.filter(item => eligible(item) && permitted(item))) {
    let pair = null;
    if (item.group === 'transfer') {
      const candidates = peers(item);
      if (candidates.length === 1 && peers(candidates[0]).length === 1) pair = candidates[0];
      // Prefer the outgoing side when it is visible, even over a month boundary.
      if (pair && item.row.value < 0 && pair.row.date >= bounds.from && pair.row.date <= through && permitted(pair)) continue;
      const key = [rowKey(item.row), ...(pair ? [rowKey(pair.row)] : [])].sort().join('|');
      if (consumed.has(key)) continue;
      consumed.add(key);
    }
    posted.push({id: rowKey(item.row), date: item.row.date,
      label: item.row.description || item.tag.category, category: item.tag.category,
      account: item.row.name, amount: item.group === 'transfer' ? 0 : -item.row.value,
      movement: -item.row.value, transfer: item.group === 'transfer', expected: false,
      paired: Boolean(pair), pairedId: pair ? rowKey(pair.row) : null, row: item.row});
  }
  const expected = [];
  const ids = new Set();
  for (const item of data?.ledger?.calendarSchedules ?? []) {
    if (item.approved !== true || !item.id || ids.has(item.id) || !validDay(item.date) ||
      !Number.isFinite(item.amount) || item.date < today || !item.date.startsWith(month) ||
      !item.category || !item.account || item.account === 'Retirement' || !calendarCategoryEnabled(data, item.category) ||
      category && item.category !== category) continue;
    ids.add(item.id);
    // An explicit dated occurrence already posted at the same boundary is not still expected.
    if (posted.some(row => row.date === item.date && row.account === item.account &&
      row.category === item.category && cents(row.movement) === cents(item.amount) &&
      merchantKey(row.label) === merchantKey(item.label))) continue;
    expected.push({id: item.id, date: item.date, label: item.label || item.category,
      category: item.category, account: item.account, amount: item.transfer ? 0 : item.amount,
      movement: item.amount, transfer: item.transfer === true, expected: true, source: item.source ?? 'Approved schedule'});
  }
  const items = [...posted, ...expected].sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
  const categories = [...new Set([...Object.values(categoriesByBudget(data,(data?.ledger?.rows??[]).filter(row=>!retirementPosting(row,data)))).flat(),
    ...all.map(item => item.tag.category).filter(Boolean)])].sort();
  return {month, items, categories, days: Map.groupBy(items, item => item.date),
    recordedTotal: sum(posted.map(item => item.amount)), expectedTotal: sum(expected.map(item => item.amount))};
}
