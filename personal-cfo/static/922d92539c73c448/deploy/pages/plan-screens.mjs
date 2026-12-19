// Plan tab (wireframe 3.8): coverage bridge, payoff card, sweeps. Every figure comes from
// src/plan-facts.mjs, the same source Today, Budget, Forecast and the payoff page use.

import { sweepPlan } from '../../src/engine.mjs';
import { formatMoney, formatMonth, formatPercent } from '../../src/format.mjs';
import { costGaps, COVERAGE_DEFINITION, EXTRAPOLATED, costGapNote, coverageFacts, coverageLabel, payoffFacts } from '../../src/plan-facts.mjs';
import { card, line } from './money-screens.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const perMonth = value => value == null ? 'Unknown' : Math.round(value) === 0 ? '$0 · assumed zero' : formatMoney(value) + '/mo';
const month = value => value ? formatMonth(value) : 'Pending';

export function coverageBridge(data, baseline) {
  const c = coverageFacts(data, baseline);
  if (!c) return card('Coverage bridge', '<p class="copy">Unknown. The rental and spending forecast isn\'t ready. Check Settings.</p>');
  const part = (value, state) => state === 'recorded' ? perMonth(value) : state === 'not modeled' ? 'Not modeled' : 'Unknown · ' + state;
  return card('Coverage bridge', [
    // Muse finding 5 on task #250: only name what the income actually includes.
    line('Business income', (costGaps(data).some(g => / · vacancy$/.test(g)) ? 'Rent, before a vacancy allowance (assumed zero, not recorded)' : 'Rent after vacancy') + (c.distributions.state === 'recorded' ? ' + distributions' : ' · distributions ' + c.distributions.state) +
      (c.basement.state === 'recorded' ? ' + basement rent' : ' · basement rent ' + c.basement.state), perMonth(c.businessIncome)),
    line('Business costs', 'Expenses, mortgage with escrow, capital and reserves', c.businessCosts == null ? 'Unknown' : perMonth(-c.businessCosts)),
    line('Business profit', 'What coverage counts', perMonth(c.numerator), null, true),
    '<details class="m-nest"><summary>What makes up business profit</summary>' +
      line('· Rental profit', '', perMonth(c.rentals)) +
      line('· Basement rent', 'Deposits straight to Financial Freedom', part(c.basement.value, c.basement.state)) +
      line('· Investment distributions', '', part(c.distributions.value, c.distributions.state)) + '</details>',
    line('Household total', 'Spending, including irregular costs', perMonth(c.spending)),
    line('Coverage', [c?.partial ? 'Partial · ' + c.missing.join(' and ') + ' not recorded' : '', costGapNote(c?.costGaps)].filter(Boolean).join(' · '), c?.coverage == null ? 'Unknown' : formatPercent(c.coverage), null, true)].join('') +
    '<p class="copy">' + escape(COVERAGE_DEFINITION) + (c.provisional ? ' Provisional until the forecast inputs are verified.' : '') + '</p>');
}

export function payoffCard(data, baseline, url) {
  const p = payoffFacts(data, baseline);
  const gap = p.gapAtTarget == null ? null : p.gapAtTarget > 0 ? formatMoney(p.gapAtTarget) + ' still short at your target' : 'Funded by your target';
  const timing = p.monthsOff == null ? null : p.monthsOff === 0 ? 'On your target' : Math.abs(p.monthsOff) + ' months ' + (p.monthsOff > 0 ? 'after' : 'before') + ' your target';
  const body = '<div class="m-dates"><div><small>Your target</small><b>' + escape(month(p.target)) + '</b></div>' +
    '<div><small>Projected</small><b>' + escape(p.pending || p.projectedMonth == null ? 'Pending' : p.projected === 'Already funded' ? p.projected : month(p.projected)) + '</b></div></div>' +
    '<p class="copy">' + escape([p.pending, timing, gap, p.projectedExtrapolated && EXTRAPOLATED].filter(Boolean).join(' · ') || 'Projection pending.') + '</p>' +
    (p.others.length ? '<p class="copy">Other recorded dates, not your target: ' + escape(p.others.map(([label, m]) => label + ' ' + formatMonth(m)).join(' · ')) + '</p>' : '') +
    '<p class="copy">If paycheck savings stay as planned. ' + escape(p.bonusNote) + '</p>';
  return '<a class="m-card m-tap" href="' + escape(url('/decisions/payoff') + '#fund-rollforward') + '"><h2 class="eyebrow">Payoff · mortgage payoff</h2>' + body +
    '<span class="m-more">Payoff fund roll-forward and bridge</span></a>';
}

export function sweepsCard(data, baseline) {
  const plans = sweepPlan(data, baseline);
  const rows = plans.map(p => line(p.name + ' · excess above 6-month floor', p.safe > 0 && p.month != null ? 'Next ' + formatMoney(p.safe) : p.floor == null ? 'Floor unknown · reconcile property checking' : 'Nothing above the floor yet', 'Quarterly'));
  rows.push(line('Basement rent', 'Straight to Financial Freedom' + (data.flow && data.flow.basement == null ? ' · not recorded yet' : ''), 'No floor'));
  return card('Sweeps', rows.join(''));
}

export function planScreen({ data, baseline, url }) {
  return '<div class="money">' + coverageBridge(data, baseline) + payoffCard(data, baseline, url) + sweepsCard(data, baseline) + '</div>';
}
