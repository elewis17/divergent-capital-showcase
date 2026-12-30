// The savings rate bridge (task #363), as Ask Alfred lists it.
import { formatMoney, formatPercent } from '../../src/format.mjs';

// Accounting style, like the other Plan tables: a negative figure is shown in parentheses.
const signed = value => value < 0 ? '(' + formatMoney(-value) + ')' : formatMoney(value);
const percent = rate => rate < 0 ? '(' + formatPercent(-rate) + ')' : formatPercent(rate);
const money = (value, empty = 'Not recorded') => value == null ? empty : signed(value);

// [label, value, note, strong]
export function savingsGroups(s) {
  const row = l => [l.label, money(l.value, 'None posted'),
    l.latest == null ? '' : 'First month ' + formatMoney(l.first) + ' · latest ' + formatMoney(l.latest)];
  const fund = s.lines.filter(l => l.counted).map(row);
  const left = s.lines.filter(l => !l.counted).map(row);
  const months = s.months && s.months < 12 ? ' · ' + s.months + ' months' : '';
  return [
    ['Added to the payoff fund · actual', [...fund, ['Cash saved', money(s.cashSaved), '', true]]],
    ...(left.length ? [['In the fund, not counted · actual', left]] : []),
    ['Retirement · estimate', [
      ['Roth 401(k) · yours', money(s.roth), 'Gross pay × Roth %' + months],
      ['Employer match', money(s.match), 'Gross pay × match %' + months],
      ['529', 'Not recorded'], ['HSA', 'Not recorded'],
      ['Total saved', money(s.saved), '', true]]],
    ['Divided by after-tax household income', [
      ['Take-home pay · W-2', money(s.income.salary, 'None posted'), 'Actual'],
      ['Interest + other', money(s.income.other, 'None posted'), 'Actual'],
      ['Business profit', money(s.income.business, 'None posted'), 'Actual · rent and basement after property costs'],
      ['Roth 401(k) added back', money(s.roth), 'Estimate'],
      ['Employer match added', money(s.match), 'Estimate'],
      ['Income for the rate', money(s.denominator), '', true]]],
    ...(s.notYetSaved.length ? [['Not yet saved · rental checking above floor · estimate', s.notYetSaved.flatMap(p => [
      [p.name, money(p.excess, 'Unknown'), 'Not counted until it reaches the payoff fund'],
      [p.name + ' · balance', money(p.balance, 'Unknown')], [p.name + ' · floor', money(p.floor, 'Unknown')]])]] : [])
  ];
}

export const savingsHeadline = s => s.rate == null ? 'Savings rate pending' :
  percent(s.rate) + ' savings rate' + (s.payGap ? ' · likely high' : s.partial.length ? ' · partial' : '');
