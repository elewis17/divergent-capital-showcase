// Questions run against the signed-in app's in-memory facts. This module never
// makes network requests or accepts a household ID, access token, or URL.
import { monthLabel } from '../../src/engine.mjs';
import { formatDate, formatMoney, formatMonth, formatPercent } from '../../src/format.mjs';

const checkLabels = {
  obligations: 'Debt and other scheduled obligations', reserves: 'Required reserves',
  liquidity: 'Cash above the reserve floor', spending: 'Household spending coverage',
};
const decisionLabels = {
  payoff: 'Pay off a mortgage', acquire: 'Acquire another rental', lump: 'Invest a lump sum in brokerage',
  contribution: 'Increase regular contributions', sell: 'Sell and redeploy a property',
};

export const topics = {
  independence: 'What’s holding back my financial independence date?',
  decision: 'Which saved decision could move it earlier?',
  coverage: 'How much of my spending is covered?',
  cash: 'How much cash is recorded?',
};

export function classifyQuestion(question) {
  if (typeof question !== 'string' || question.length > 240) return null;
  const q = question.toLowerCase().replace(/[’']/g, '');
  // Prefer an honest miss to answering a different financial question.
  if (/\b(?:transactions?|bank feed|plaid|tax|taxes|trade|trades|interest rate|safe to invest|afford|deployable|should i|guarantee|transfer)\b/.test(q)) return null;
  if (/\b(decision|decisions|scenario|alternative)\b/.test(q) &&
      /\b(earlier|sooner|move|date|improve|best|advance)\b/.test(q)) return 'decision';
  if (/\b(independence|fi date|financially independent|retire|retirement date)\b/.test(q) &&
      /\b(when|holding|date|why|behind|what|how soon|blocking|limit|limits)\b/.test(q)) return 'independence';
  if (/\b(cover|covered|coverage)\b/.test(q) && /\b(spending|expenses|budget|costs)\b/.test(q)) return 'coverage';
  if (/\b(cash|cash balances?)\b/.test(q) && /\b(saved|recorded|record|how much)\b/.test(q)) return 'cash';
  return null;
}

export function independenceFacts(data, { baseline, alternatives }) {
  const status = baseline.confidence.status;
  const scenario = baseline.scenarioDates?.conservative;
  const month = offset => formatMonth(monthLabel(data.asOf, offset));
  const title = baseline.durable != null ? month(baseline.durable)
    : status === 'Ready' ? 'No durable date within the forecast' : 'Date pending';
  const basis = status === 'Ready' ? 'Conservative forecast' :
    baseline.durable != null ? 'Provisional forecast · Needs verification' : status;
  const failure = scenario?.priorFailure;
  const checks = list => list.map(key => checkLabels[key] ?? key).join(', ');
  const constraint = status !== 'Ready' ? 'Review the inputs and assumptions before relying on this forecast.'
    : failure ? month(failure.start) + ' fails the ' + month(failure.month) + ' check: ' + checks(failure.checks) + '.'
    : baseline.constraint ? checks(baseline.constraint.split(', ')) + ' · ' + month(scenario?.constraintMonth)
    : baseline.durable != null ? 'Passes the durability test through ' + month(data.horizon - 1) + '.'
    : 'Review the full forecast for the limiting assumptions.';
  const earlier = status === 'Ready' ? alternatives.find(({ type, result }) =>
    Object.hasOwn(decisionLabels, type) && result.status === 'Costed' &&
    result.alternative?.durable != null && (baseline.durable == null || result.alternative.durable < baseline.durable)) : null;
  const decision = earlier && {
    name: decisionLabels[earlier.type], type: earlier.type, date: month(earlier.result.alternative.durable),
    impact: baseline.durable == null ? 'Reaches a durable date' :
      (baseline.durable - earlier.result.alternative.durable) + ' months sooner'
  };
  return { status, title, basis, constraint, decision, first: status === 'Ready' && scenario?.first != null ? month(scenario.first) : null };
}

export function answerAlfred(topic, { data, forecast, records, fictional, url, sample }) {
  const isSample = fictional ? 'Fictional · ' : '';
  const start = formatMonth(data.asOf, { missing: 'start date pending' });
  const forecastSource = [{ label: 'Conservative forecast · ' + start, href: url('/forecast?scenario=conservative') },
    { label: 'Data confidence and assumptions', href: url('/confidence') }];
  if (topic === 'cash') {
    if (sample) return { title: formatMoney(sample.checking / 100) + ' in sample checking',
      basis: 'Fictional starting balance · Dec 13, 2026', explanation: 'This is the opening checking balance for the sample calendar.',
      facts: [], sources: [{ label: 'Plan · Sample cash calendar', href: url('/?tab=plan') }] };
    const position = records?.sections?.find(section => section.id === 'position')?.rows ?? [];
    const rows = ['A01', 'A02'].map(id => position.find(row => row[0] === id));
    const amounts = rows.map(row => row?.[2]);
    const ready = amounts.every(Number.isFinite) && Number.isFinite(amounts[0] + amounts[1]);
    return { title: ready ? formatMoney(amounts[0] + amounts[1]) + ' recorded cash' : 'Recorded cash total pending',
      basis: isSample + (records?.effectiveDate ? 'Master Data · ' + formatDate(records.effectiveDate) : 'Master Data'),
      explanation: ready ? 'Sum of the two cash rows in Financial position. Available cash still depends on reserves and upcoming payments.'
        : 'Two saved cash balances are needed to show this subtotal.',
      facts: rows.filter(row => Number.isFinite(row?.[2])).map(row => [row[1],formatMoney(row[2],{ statement: true })]),
      sources: [{ label: 'Master Data · Financial position · A01 + A02' + (records?.revision ? ' · revision ' + records.revision : ''), href: url('/master-data') }] };
  }

  if (!Object.hasOwn(topics, topic)) return { title: 'I don’t have an answer for that question',
    explanation: 'I can explain the independence date, saved decisions, coverage and recorded cash. Try one of the questions above.',
    facts: [], sources: [] };
  const { baseline } = forecast;
  if (topic === 'coverage') {
    const provisional = baseline.confidence.status !== 'Ready';
    const dated = data.rentalStart && baseline.forecasts?.base?.[data.rentalStart];
    const current = dated && dated.normalizedSpending > 0 ? { ...dated,
      coverage: dated.sustainable / dated.normalizedSpending, gap: Math.max(0, dated.normalizedSpending - dated.sustainable) } : baseline.current;
    const rentalGap = data.allRentalsExcluded || data.rentalStatus === 'unavailable' || (data.rentalStart > 0 && !dated);
    const reason = data.rentalNotice || data.rentalIssue || baseline.confidence.issues?.find(i => !i.estimated)?.reason;
    const sources = [{ label: 'Money Flow · Forecast breakdown', href: url('/money-flow') },
      { label: 'Inputs · Spending' + (data.basis?.spending?.asOf ? ' · ' + data.basis.spending.asOf : ''), href: url('/inputs#spending') },
      { label: 'Inputs · Investment distributions', href: url('/inputs#investments') },
      { label: 'DealStack · ' + (data.snapshotAsOf?.slice(0, 10) || 'Snapshot pending'), href: url('/inputs#dealstack') },
      forecastSource[1]];
    const facts = current ? [
      ['Rental cash after costs', rentalGap ? 'Pending' : formatMoney(current.rentalCash)],
      ['Investment distributions', formatMoney(current.investmentCash)],
      ['Sustainable monthly cash flow', rentalGap ? 'Pending' : formatMoney(current.sustainable)],
      ['Household spending per month', formatMoney(current.normalizedSpending)],
      ['Monthly gap', rentalGap ? 'Pending' : formatMoney(current.gap)]
    ] : [];
    return { title: !rentalGap && Number.isFinite(current?.coverage) ? formatPercent(current.coverage) + ' of spending covered' : 'Coverage pending',
      basis: isSample + (provisional ? 'Provisional · ' : '') + 'Base forecast · ' + (dated ? formatMonth(data.snapshotMonth) : start),
      explanation: current ? 'After-cost rental cash and investment distributions divided by normalized household spending. Employment income is excluded.' +
        (reason ? ' ' + reason : '')
        : 'Check the forecast inputs and confidence before relying on a coverage percentage.', facts,
      sources };
  }

  const facts = independenceFacts(data, forecast);
  if (topic === 'independence') return { title: facts.title, basis: isSample + facts.basis,
    explanation: facts.constraint,
    facts: facts.first ? [['First month at 100% coverage', facts.first]] : [], sources: forecastSource };
  if (topic === 'decision') {
    const { decision } = facts;
    return { title: decision?.name ?? (facts.status === 'Ready' ? 'No costed decision improves this forecast' : 'Decision ranking pending'),
      basis: isSample + 'Saved scenarios · Conservative forecast',
      explanation: decision ? 'The forecast engine compares saved, costed scenarios with the same baseline. This is a scenario comparison.'
        : facts.status === 'Ready' ? 'Review the saved scenarios and complete their inputs in Decision Lab.'
        : 'Review forecast confidence before comparing changes to the date.',
      facts: decision ? [['Baseline', facts.title], ['Scenario date', decision.date], ['Forecast effect', decision.impact]] : [],
      sources: [{ label: 'Decision Lab · Saved scenarios', href: url(decision ? '/decisions?type=' + decision.type : '/decisions') },
        forecastSource[1]] };
  }
}
