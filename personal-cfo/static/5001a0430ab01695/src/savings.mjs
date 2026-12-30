// Savings rate (task #363, founder-approved definition, Dec 30). The last 12 full months:
// money added to the payoff fund, split by source, less withdrawals, plus the Roth 401(k)
// contribution and the employer match, divided by after-tax household income with the Roth
// contribution and match added to it too. Every payoff-fund posting lands on exactly one line.
// A missing piece stays unknown and marks the figure partial. It never counts as $0.
import { sweepPlan } from './engine.mjs';
import { tagFor } from './money.mjs';
import { rowKey } from './merchant-rules.mjs';
import { monthAt, performance } from './performance.mjs';
import { formatMonth } from './format.mjs';

export const PAYOFF_FUND = 'Financial Freedom';
const CHECKING = ['Personal', 'Expense', 'Personal & Travel'];
const finite = Number.isFinite;
const cents = value => Math.round(Number(value) * 100);
const words = row => [row.description, row.bankName, row.category].filter(Boolean).join(' ');
const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

// ---------- Owner-entered retirement inputs ----------
// Its own fields. The forecast's `contribution` comes out of take-home pay and is not used here.
export function normalizeSavingsInputs(input) {
  const read = (value, max, label) => {
    if (value == null || String(value).trim() === '') return null;
    const n = Number(String(value).replace(/[$,%\s,]/g, ''));
    if (!finite(n) || n < 0 || n > max) throw Error(label);
    return n;
  };
  return {
    grossPay: read(input?.grossPay, 1e8, 'Enter gross pay as a yearly dollar amount.'),
    rothPercent: read(input?.rothPercent, 100, 'Enter the Roth percent between 0 and 100.'),
    matchPercent: read(input?.matchPercent, 100, 'Enter the match percent between 0 and 100.')
  };
}
export const savingsInputs = data => data?.savingsInputs ?? data?.financialProfile?.savingsInputs ?? {};

// ---------- Payoff fund postings ----------
function fundPostings(data) {
  const ledger = data.ledger ?? {};
  const account = row => (row.account && ledger.bankMapping?.[row.account]) || row.name;
  const posted = (ledger.rows ?? []).filter(row => !row.pending && row.kind !== 'balance' && finite(Number(row.value)) &&
    row.value != null && !ledger.hiddenRows?.[rowKey(row)]);
  const seen = new Set();
  return { account, posted, fund: posted.filter(row => account(row) === PAYOFF_FUND && !(row.id && seen.has(row.id)) && (seen.add(row.id), true))
    .sort((a, b) => String(a.date).localeCompare(String(b.date))) };
}

function classifier(data, { account, posted }) {
  const used = new Set();
  const events = [...(data.ledger?.events ?? []), ...(data.flow?.payments ?? []).filter(p => !p.expected)];
  const rentals = new Set((data.propertyCashPlans ?? []).map(p => p.name));
  // The same amount leaving another of your accounts within 3 days, as a transfer. Each sending
  // row explains one deposit only.
  function sender(row) {
    const found = posted.filter(o => !used.has(o) && account(o) !== PAYOFF_FUND && account(o) !== 'Other · review' &&
      cents(o.value) === -cents(row.value) && days(o.date, row.date) <= 3 &&
      (o.kind === 'move' || tagFor(o, data).source === 'move' || /transfer|xfer/i.test(words(o))));
    if (!found.length || new Set(found.map(account)).size > 1) return null;
    const best = found.sort((a, b) => days(a.date, row.date) - days(b.date, row.date))[0];
    used.add(best);
    return best;
  }
  return row => {
    const tag = tagFor(row, data);
    // Money out is always a withdrawal, even a "principal and interest" payment. Only money in earns.
    if (Number(row.value) > 0) return { key: 'withdrawals' };
    if (/interest/i.test(words(row) + ' ' + (tag.category ?? ''))) return { key: 'interest' };
    const from = sender(row);
    const windfall = /\bbonus\b|\btax refund\b|\birs\b|\btreas(?:ury)? .*(?:tax|ref)/i.test(words(row) + ' ' + (from ? words(from) : '')) ||
      events.some(e => /bonus|refund/i.test(e.kind ?? '') && cents(e.amount) === -cents(row.value) && days(e.date, row.date) <= 5);
    if (windfall) return { key: 'windfall' };
    const source = from && account(from);
    if (source && rentals.has(source)) return { key: 'sweep', property: source };
    if (source && CHECKING.includes(source)) return { key: 'transfer' };
    if (source) return { key: 'other', property: source };
    if (tag.category && /basement/i.test(tag.category) || /business rental|rental income/i.test(tag.category ?? '') && (tag.budget === 'Business' || !rentals.has(tag.budget)))
      return { key: 'basement' };
    if (rentals.has(tag.budget) && /rent/i.test(tag.category ?? '')) return { key: 'sweep', property: tag.budget };
    return { key: 'unmatched' };
  };
}

export function savingsRate(data, { today, planData = data, baseline = null }) {
  const from = monthAt(today, -12) + '-01';
  const to = new Date(Date.parse(monthAt(today, 0) + '-01') - 86400000).toISOString().slice(0, 10);
  const within = row => row.date >= from && row.date <= to;
  const book = fundPostings(data);
  const classify = classifier(data, book);
  const deposits = book.fund.filter(within).map(row => ({ row, ...classify(row) }));

  const report = performance(data, { from, to });
  const activity = [...Object.values(report.lines).flat().map(i => i.row), ...deposits.map(d => d.row)];
  const months = new Set(activity.map(row => row.date.slice(0, 7))).size;

  // Money in is negative in the ledger, so savings are the negated sum.
  const total = list => list.length ? -list.reduce((n, d) => n + cents(d.row.value), 0) / 100 : null;
  const of = (key, property) => deposits.filter(d => d.key === key && (property === undefined || d.property === property));
  const named = key => [...new Set(of(key).map(d => d.property))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  // Moved from savings you already had, or from an unknown place: shown, never counted as saved.
  const counted = d => d.key !== 'other' && d.key !== 'unmatched';
  const line = (key, label, list) => ({ key, label, value: total(list), counted: key !== 'other' && key !== 'unmatched' });
  const interestByMonth = [...of('interest').reduce((map, d) => map.set(d.row.date.slice(0, 7), (map.get(d.row.date.slice(0, 7)) ?? 0) - cents(d.row.value)), new Map())];
  const lines = [
    line('transfer', 'Transfers to savings account', of('transfer')),
    line('basement', 'Basement rent · direct deposit', of('basement')),
    ...(named('sweep').length ? named('sweep').map(p => line('sweep', 'Rental sweep · ' + p, of('sweep', p))) : [line('sweep', 'Rental sweeps', [])]),
    line('windfall', 'Bonus and tax refunds', of('windfall')),
    line('interest', 'Interest earned', of('interest')),
    ...named('other').map(p => line('other', 'Moved from ' + p, of('other', p))),
    ...(of('unmatched').length ? [line('unmatched', 'Not matched to a source', of('unmatched'))] : []),
    line('withdrawals', 'Withdrawals', of('withdrawals'))
  ];
  if (interestByMonth.length > 1) {
    const interest = lines.find(l => l.key === 'interest');
    interest.first = interestByMonth[0][1] / 100;
    interest.latest = interestByMonth.at(-1)[1] / 100;
  }
  const cashSaved = total(deposits.filter(counted));

  const sumRows = list => list?.length ? -list.reduce((n, i) => n + cents(i.row.value), 0) / 100 : null;
  const income = { salary: sumRows(report.lines.salary), other: sumRows(report.lines.other), business: report.postedProfit, total: sumRows(report.lines.income) };

  const inputs = savingsInputs(data);
  const share = percent => finite(inputs.grossPay) && finite(percent) ? Math.round(inputs.grossPay * percent * (months || 12) / 12) / 100 : null;
  const roth = share(inputs.rothPercent), match = share(inputs.matchPercent);

  const partial = [];
  const started = book.fund[0]?.date;
  if (!deposits.length) partial.push('No payoff fund transactions in these months');
  else if (started.slice(0, 7) > from.slice(0, 7)) partial.push('Payoff fund records start ' + formatMonth(started.slice(0, 7)));
  if (months && months < 12) partial.push('Only ' + months + ' of 12 months have posted activity');
  if (of('unmatched').length) partial.push('Some deposits are not matched to a source and are left out');
  if (report.unresolved) partial.push(report.unresolved + (report.unresolved === 1 ? ' transaction needs' : ' transactions need') + ' review');
  const paid = new Set((report.lines.salary ?? []).map(i => i.row.date.slice(0, 7))).size;
  // Savings cover every month with records, pay only the months it posted in. Say which way that leans.
  const payGap = paid < months ? { paid, months } : null;
  if (payGap) partial.push('Payroll is posted in ' + paid + ' of ' + months + ' months');
  if (roth == null) partial.push('Roth 401(k) is not recorded');
  if (match == null) partial.push('Employer match is not recorded');

  const retirement = (roth ?? 0) + (match ?? 0);
  const saved = cashSaved == null ? null : (cents(cashSaved) + cents(retirement)) / 100;
  const denominator = income.total == null ? null : (cents(income.total) + cents(retirement)) / 100;
  const rate = saved != null && denominator > 0 ? saved / denominator : null;

  // Still in rental checking above each floor. It has not reached the payoff fund, so it is not counted.
  const notYetSaved = (baseline ? sweepPlan(planData, baseline) : []).map(p => ({ name: p.name,
    balance: finite(p.balance) ? p.balance : null, floor: finite(p.floor) ? p.floor : null,
    excess: finite(p.balance) && finite(p.floor) ? Math.max(0, cents(p.balance) - cents(p.floor)) / 100 : null }));

  return { from, to, months, period: formatMonth(from.slice(0, 7)) + ' – ' + formatMonth(to.slice(0, 7)),
    lines, cashSaved, roth, match, saved, income, denominator, rate, payGap: rate == null ? null : payGap, partial, notYetSaved };
}
