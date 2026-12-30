// The savings rate bridge (task #363). One list of rows, shared by Plan and Ask Alfred.
import { formatMoney, formatPercent } from '../../src/format.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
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
      ['Income for the rate', money(s.denominator), '', true]]]
  ];
}

export const savingsHeadline = s => s.rate == null ? 'Savings rate pending' :
  percent(s.rate) + ' savings rate' + (s.partial.length ? ' · partial' : '');

// A negative (shown in parentheses) is red.
const red = value => value.startsWith('(') ? ' class="neg"' : '';
const rows = list => list.map(([label, value, note, strong]) => '<div class="savings-line' + (strong ? ' strong' : '') + '"><span>' + escape(label) +
  (note ? '<small>' + escape(note) + '</small>' : '') + '</span><b' + red(value) + '>' + escape(value) + '</b></div>').join('');

export function savingsSection(s, url) {
  const headline = s.rate == null ? 'Pending' : percent(s.rate);
  return '<section id="savings"><h3>Savings rate</h3><h2' + red(headline) + '>' + escape(headline) + '</h2>' +
    '<small>' + escape((s.partial.length ? 'Partial · ' : '') + 'Last 12 full months · ' + s.period) + '</small>' +
    (s.partial.length ? '<ul class="savings-gaps">' + s.partial.map(p => '<li>' + escape(p) + '</li>').join('') + '</ul>' : '') +
    '<details><summary>Full breakdown</summary>' +
    savingsGroups(s).map(([title, list]) => '<h4>' + escape(title) + '</h4>' + rows(list)).join('') + '</details>' +
    (s.notYetSaved.length ? '<details><summary>Not yet saved · rental checking above floor</summary>' +
      rows(s.notYetSaved.map(p => [p.name, money(p.excess, 'Unknown'), 'Balance ' + money(p.balance, 'unknown') + ' · floor ' + money(p.floor, 'unknown')])) +
      '<small>Estimate. Not counted until it reaches the payoff fund.</small></details>' : '') +
    '<a class="linkrow" href="' + escape(url('/settings#savings-inputs')) + '">Gross pay, Roth % and match %<b>›</b></a></section>';
}
