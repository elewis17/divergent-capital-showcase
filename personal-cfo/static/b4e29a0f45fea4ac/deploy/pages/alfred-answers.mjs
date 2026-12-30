import {budgetActivity,periodRange} from '../../src/money.mjs';
import { savingsRate } from '../../src/savings.mjs';
import { savingsGroups, savingsHeadline } from './savings-view.mjs';
import { sourceDate } from '../../src/views.mjs';
import { COVERAGE_DEFINITION, EXTRAPOLATED, coverageFacts, coverageLabel, extrapolated, payoffFacts, takeHomeNote } from '../../src/plan-facts.mjs';
// Questions run against the signed-in app's in-memory facts. This module never
// makes network requests or accepts a household ID, access token, or URL.
import { datedPosition, monthLabel } from '../../src/engine.mjs';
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
  spending: 'Why did spending change?',
  invest: 'How much is available after reserves?',
  rental: 'Can I afford another rental?',
  employment: 'What if I change jobs?',
  independence: 'What’s holding back my financial independence date?',
  decision: 'Which saved decision could move it earlier?',
  coverage: 'How much of my spending is covered?',
  cash: 'How much cash is recorded?',
  payoff: 'When is the house paid off?',
  savings: 'What’s my savings rate?',
};

// Only questions about how much is being saved. Interest, refinancing, payoff progress, what-ifs
// and dates keep the answers they had.
function asksSavingsRate(q) {
  if (/\b(?:should|cash|interest|refinanc\w*|refi|what if|if (?:i|we)|independen\w*|retire\w*|decision\w*|scenario\w*|earlier|sooner)\b/.test(q)) return false;
  if (/\bsavings? rate\b|\brate of saving/.test(q)) return true;
  if (/\b(?:pay ?off|paid off|mortgage|principal|loan|house|toward\w*|fund|spend\w*|spent|cover\w*|rental|sell\w*)\b/.test(q)) return false;
  return /how much (?:am|are|did|do|have) (?:i|we) (?:been )?(?:sav(?:e|ed|ing)\b(?! (?:for|by|on))|put(?:ting)? away)|(?:percent|percentage|share|portion) .*\bsav(?:e|ed|ing)\b|\bemployer match\b|\b(?:roth|401 ?\(?k\)?|hsa|529) contributions?\b/.test(q);
}

export function classifyQuestion(question) {
  if (typeof question !== 'string' || question.length > 240) return null;
  const q = question.toLowerCase().replace(/[’']/g, '');
  // Task #363: before the rejections below, so "including tax refunds and transfers" still answers.
  if(asksSavingsRate(q))return 'savings';
  if(/\b(spending|spent)\b/.test(q)&&/change|higher|lower|increase|decrease|why|more|less/.test(q)&&!/cover/.test(q))return 'spending';
  if(/afford.*rental|another rental/.test(q))return 'rental';
  if(/change jobs|switch jobs|new job|job change/.test(q))return 'employment';
  if(/available after reserves|safely invest|safe to invest/.test(q))return 'invest';
  if(/\b(cover|coverage|covered|covers)\b/.test(q)&&/\b(reserves?|shortfall|emergency)\b/.test(q)) return 'coverage-reserves';
  // Prefer an honest miss to answering a different financial question.
  if (/\b(?:transactions?|bank feed|plaid|tax|taxes|trade|trades|interest rate|safe to invest|afford|deployable|should i|guarantee|transfer)\b/.test(q)) return null;
  if (/\b(decision|decisions|scenario|alternative)\b/.test(q) &&
      /\b(earlier|sooner|move|date|improve|best|advance)\b/.test(q)) return 'decision';
  if (/\b(independence|fi date|financially independent|retire|retirement date)\b/.test(q) &&
      /\b(when|holding|date|why|behind|what|how soon|blocking|limit|limits)\b/.test(q)) return 'independence';
  if (/\b(cover|covered|coverage)\b/.test(q) && /\b(spending|expenses|budget|costs)\b/.test(q)) return 'coverage';
  if (/\b(cash|cash balances?)\b/.test(q) && /\b(saved|recorded|record|how much|have)\b/.test(q)) return 'cash';
  // Audit item 23: payoff questions get the payoff answer, not coverage.
  if (/\b(pay ?off|paid off|mortgage free|house paid)\b/.test(q)) return 'payoff';
  return null;
}

// Audit item 23: a compound question gets every part answered, in the order asked.
export function classifyQuestions(question) {
  if (typeof question !== 'string' || question.length > 240) return [];
  const whole = classifyQuestion(question);
  if (whole === 'coverage-reserves') return [whole];
  const parts = question.split(/\?|;|,|\band\b|\balso\b/i).map(p => p.trim()).filter(Boolean);
  const found = [];
  // Each clause is read with the subject of the whole question, so "and how much is covered" still means spending.
  for (const part of parts) {
    let topic = classifyQuestion(part);
    if (!topic && /\b(cover|covered|coverage)\b/i.test(part)) topic = 'coverage';
    if (topic && !found.includes(topic)) found.push(topic);
  }
  if (!found.length && whole) found.push(whole);
  return found;
}

// Audit item 24: every answer carries the same metadata: which forecast, as of which month, and where to go.
const scenarioFor = { independence: 'Conservative forecast', decision: 'Conservative forecast', coverage: 'Base forecast', 'coverage-reserves': 'Base forecast', payoff: 'Base forecast', cash: 'Recorded balances, no forecast scenario' };
export function answerWithMeta(topic, context) {
  const result = answerAlfred(topic, context);
  if (!Object.hasOwn(scenarioFor, topic) && topic !== 'savings') return result;
  if (topic === 'savings') return { ...result, destination: result.sources[0].href };
  const { data, forecast, fictional } = context;
  const position = forecast?.baseline ? datedPosition(data, forecast.baseline) ?? forecast.baseline.current : null;
  const month = position && data.asOf ? formatMonth(monthLabel(data.asOf, position.month)) : formatMonth(data.asOf, { missing: 'date pending' });
  const provisional = forecast?.baseline?.provisional || (forecast?.baseline?.confidence && forecast.baseline.confidence.status !== 'Ready');
  result.scenario = scenarioFor[topic];
  const cashDate = data.flow?.entries?.[0]?.date ?? data.asOf ?? null;
  result.asOf = topic === 'cash' ? (cashDate ? (/^\d{4}-\d{2}$/.test(cashDate) ? formatMonth(cashDate) : formatDate(cashDate)) : null) : month;
  result.destination = result.sources?.[0]?.href ?? null;
  result.basis = (fictional ? 'Fictional · ' : '') + (provisional && topic !== 'cash' ? 'Provisional · ' : '') + result.scenario + ' · as of ' + (result.asOf ?? 'date pending');
  return result;
}

function cashGapTitle(entries) {
  const pools = entries.filter(r => /^(Personal|Expense|Travel)$/.test(r.name));
  const missing = pools.filter(r => r.value == null).map(r => r.name);
  const list = missing.length > 1 ? missing.slice(0, -1).join(', ') + ' and ' + missing.at(-1) : missing[0] ?? 'a balance';
  return (missing.length === pools.length ? 'Household cash unknown · ' : 'Household cash · partial, ') + list + ' not recorded';
}

export function answerAll(question, context) {
  return classifyQuestions(question).map(topic => ({ topic, ...answerWithMeta(topic, context) }));
}

export function independenceFacts(data, { baseline, alternatives }) {
  const status = baseline.confidence.status;
  const scenario = baseline.scenarioDates?.conservative;
  const plain = offset => formatMonth(monthLabel(data.asOf, offset));
  // Task #206: the title's note sits in the basis line beside it; every other date carries its own.
  const month = offset => plain(offset) + (extrapolated(data, offset) ? ' · ' + EXTRAPOLATED : '');
  const title = baseline.durable != null ? plain(baseline.durable)
    : status === 'Ready' ? 'No durable date within the forecast' : 'Date pending';
  const beyond = baseline.durable != null && extrapolated(data, baseline.durable) ? ' · ' + EXTRAPOLATED : '';
  const basis = (status === 'Ready' ? 'Conservative forecast' :
    baseline.durable != null ? 'Provisional forecast · Needs verification' : status) + beyond;
  const failure = scenario?.priorFailure;
  const checks = list => list.map(key => checkLabels[key] ?? key).join(', ');
  const constraint = status !== 'Ready' ? 'Review the inputs and assumptions before relying on this forecast.'
    : failure ? month(failure.start) + ' fails the ' + month(failure.month) + ' check: ' + checks(failure.checks) + '.'
    : baseline.constraint ? checks(baseline.constraint.split(', ')) + ' · ' + month(scenario?.constraintMonth)
    : baseline.durable != null ? 'Passes the durability test for the rest of the model run. Anything past the 60-month forecast is model-only.'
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
  if(topic==='spending'){
    const day=sample?.history?.at(-1)?.[0]??data.flow?.today??new Date().toISOString().slice(0,10);
    const range=periodRange('month',day);
    const d=new Date(range.from+'T00:00:00Z');
    d.setUTCDate(0);
    const through=Math.min(d.getUTCDate(),Number(day.slice(8,10)));
    d.setUTCDate(through);
    const prev=periodRange('month',d.toISOString().slice(0,10));
    const cur=budgetActivity(data,{...range,to:range.from.slice(0,8)+String(through).padStart(2,'0')});
    const old=budgetActivity(data,prev);
    const household=x=>x.lines.filter(l=>!l.property);
    const lines=household(cur), prior=household(old);
    const changes=lines.flatMap(l=>{const before=prior.find(p=>p.category===l.category);
      return before?[{name:l.category,delta:l.amount-before.amount}]:[];}).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta));
    const needs=[...cur.activity,...old.activity].filter(i=>i.group==='review').length;
    return {title:isSample+(changes.length?'Largest household spending changes':'No comparable tagged categories'),
      explanation:'First '+through+' days of this and last month. Only categories with posted spending in both periods. '+(needs?needs+' unassigned rows excluded.':''),
      facts:changes.slice(0,3).map(x=>[x.name,formatMoney(x.delta,{statement:true})]),
      sources:[{label:'Check household activity',href:url('/budget')}]};
  }
  if(topic==='savings'){
    const today=sample?.history?.at(-1)?.[0]??data.flow?.today??new Date().toISOString().slice(0,10);
    const s=savingsRate(data,{today,baseline:forecast?.baseline});
    return {title:isSample+savingsHeadline(s),scenario:'Actuals and estimates, no forecast scenario',asOf:formatMonth(s.to.slice(0,7)),
      basis:isSample+(s.partial.length?'Partial · ':'')+'Last 12 full months · '+s.period,
      explanation:'Payoff fund deposits less withdrawals, plus Roth 401(k) and employer match, divided by after-tax household income with both added. Deposits and income are actuals; Roth and match are estimates. This is not income replacement.'+
        (s.partial.length?' Missing: '+s.partial.join('. ')+'.':''),
      facts:[...savingsGroups(s).flatMap(([,list])=>list.map(([label,value])=>[label,value])),
        // One amount per row, so none wraps on a phone.
        ...s.notYetSaved.flatMap(p=>[[p.name+' · not yet saved (estimate)',p.excess],[p.name+' · balance',p.balance],[p.name+' · floor',p.floor]]
          .map(([label,value])=>[label,value==null?'Unknown':formatMoney(value)]))],
      sources:[{label:'Plan · Savings rate',href:url('/?tab=plan#savings')},{label:'Payoff fund transactions',href:url('/transactions?account=Financial+Freedom')},
        {label:'Settings · gross pay, Roth and match',href:url('/settings#savings-inputs')}]};
  }
  if(topic==='invest'){
    const r=datedPosition(data,forecast.baseline);
    const available=r?.afterReserves;
    return {title:isSample+(Number.isFinite(available)?formatMoney(available)+' after reserves':'Available cash is unconfirmed'),
      explanation:'Projected month-end cash after planned outflows and reserves. Confirm remaining bills and the emergency balance before committing cash.',
      facts:[],sources:[{label:'Review cash and reserves',href:url('/safe')}]};
  }
  if(topic==='rental'||topic==='employment'){
    const acquisition=topic==='rental';
    const r=datedPosition(data,forecast.baseline);
    const payNote=takeHomeNote(data,r);
    return {title:isSample+(acquisition?'Test a rental purchase':'Test a change in take-home pay'),
      explanation:(acquisition?'Compare the down payment and financing against cash after household and property reserves. A purchase needs its own costed scenario.':'Compare the new take-home pay, benefits and any unpaid months against your current plan before changing income assumptions.')+(payNote?' Take-home: '+payNote+'.':''),
      facts:[['Monthly take-home pay',formatMoney(r?.w2)],['After reserves',formatMoney(r?.afterReserves)]],
      sources:[{label:acquisition?'Compare acquisition scenarios':'Review income assumptions',href:url(acquisition?'/decisions':'/settings#income')}]};
  }
  if(topic==='coverage-reserves'){
    const result=answerAlfred('coverage',{data,forecast,records,fictional,url,sample});
    const r=datedPosition(data,forecast.baseline);
    const asset=data.flow?.asset;
    result.explanation+=' Emergency floor = six months of normalized spending. '+(asset==null?
      'The emergency balance is missing. Review the recorded account to calculate the gap. Travel, property and payoff money are excluded.':
      'The funding gap is the positive difference between the required floor and the recorded emergency asset. Checking liquidity is a separate test.');
    result.facts.push(['Emergency asset',asset==null?'Unrecorded':formatMoney(asset)],['Required floor',formatMoney(r?.emergencyTarget)],
      ['Funding gap',asset==null||r?.reserveGap==null?'Unknown':r.reserveGap===0?'$0 · fully funded':formatMoney(r.reserveGap)],['Month-end after reserves',formatMoney(r?.afterReserves)]);
    result.sources.push({label:'Settings · emergency policy and balance',href:url('/inputs#reserves')},{label:'Ledger · posted balances',href:url('/inputs#ledger')});
    return result;
  }
  if(topic==='cash'&&data.flow) return {
    // Muse finding #261-4: list only the accounts the total covers, and when one is missing say
    // the total is partial instead of 'pending' next to amounts.
    title: data.flow.gross==null?cashGapTitle(data.flow.entries):formatMoney(data.flow.gross)+' in household accounts',
    explanation:'Personal + Expense + Travel. Travel is earmarked. Rental checking and Financial Freedom are not in this total.',
    facts:data.flow.entries.filter(r=>/^(Personal|Expense|Travel)$/.test(r.name)).map(r=>[r.name+' · '+(r.date??'date pending'),r.value==null?'Not recorded':formatMoney(r.value)]),
    sources:[{label:'Account ledger and dates',href:url('/inputs#ledger')}]};
  if (topic === 'cash') {
    if (sample) return { title: formatMoney(sample.checking / 100) + ' in sample checking',
      basis: 'Fictional starting balance · Dec 13, 2026', explanation: 'This is the opening checking balance for the sample calendar.',
      facts: [], sources: [{ label: 'Money · Sample cash calendar', href: url('/calendar?section=cash') }] };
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

  if (!Object.hasOwn(topics, topic) && topic !== 'payoff') return { title: 'I don’t have an answer for that question',
    explanation: 'I can explain the independence date, saved decisions, coverage and recorded cash. Try one of the questions above.',
    facts: [], sources: [] };
  const { baseline } = forecast;
  if (topic === 'coverage') {
    const provisional = baseline.confidence.status !== 'Ready';
    const current = datedPosition(data,baseline);
    const rentalGap = current?.coverage == null;
    const reason = data.rentalNotice || data.rentalIssue || baseline.confidence.issues?.find(i => !i.estimated)?.reason;
    const sources = [{ label: 'Money Flow · Forecast breakdown', href: url('/money-flow') },
      { label: 'Settings · Spending' + (data.basis?.spending?.asOf ? ' · ' + data.basis.spending.asOf : ''), href: url('/inputs#spending') },
      { label: 'Settings · Investment distributions', href: url('/inputs#investments') },
      { label: 'DealStack property records · ' + (sourceDate(data.snapshotAsOf, data.maxAgeDays ?? 45) || 'snapshot pending'), href: url('/inputs#dealstack') },
      ...(data.flow?[{label:'Basement rent · household profile · '+(data.financialProfile?.asOf??'date unknown'),href:url('/money-flow')}]:[]),forecastSource[1]];
    const facts = current ? [
      ['Rental cash after costs', rentalGap ? 'Pending' : formatMoney(current.rentalCash)],
      ...(data.flow?[['Basement rent · direct to payoff savings',Number.isFinite(current.basement)?formatMoney(current.basement):'Not recorded']]:[]),
      ['Investment distributions', data.flow?.missingDistribution&&!current.investmentCash?'Unavailable · excluded':formatMoney(current.investmentCash)],
      ['Sustainable monthly cash flow', rentalGap ? 'Pending' : formatMoney(current.sustainable)],
      ['Household spending per month', formatMoney(current.normalizedSpending)],
      ['Monthly gap', rentalGap ? 'Pending' : formatMoney(current.gap)]
    ] : [];
    const shared = coverageFacts(data, baseline);
    return { title: !rentalGap && shared?.coverage != null ? coverageLabel(shared, formatPercent) + ' of spending covered' : 'Coverage pending',
      basis: isSample + (provisional ? 'Provisional · ' : '') + 'Base forecast · ' + (data.flow&&current?formatMonth(monthLabel(data.asOf,current.month)):data.rentalStart ? formatMonth(data.snapshotMonth) : start),
      explanation: current ? COVERAGE_DEFINITION +
        (reason ? ' ' + reason : '')
        : 'Check the forecast inputs and confidence before relying on a coverage percentage.', facts,
      sources };
  }

  if (topic === 'payoff') {
    const p = payoffFacts(data, baseline);
    const projected = p.pending ? 'Pending' : p.projected === 'Already funded' ? p.projected : p.projected ? formatMonth(p.projected) : 'Pending';
    const beyond = !p.pending && p.projectedExtrapolated ? ' · ' + EXTRAPOLATED : '';
    return { title: p.pending || !p.projected ? 'Payoff date pending' : 'Projected payoff · ' + projected + beyond,
      explanation: (p.pending ? p.pending + ' ' : '') + (p.bridge?.scheduleNote ?? 'Projected from planned paycheck savings, basement rent and sweeps.') + ' ' + p.bonusNote,
      facts: [['Your target', p.target ? formatMonth(p.target) : 'Not set'], ['Projected', projected + beyond],
        ['Still short at your target', p.gapAtTarget == null ? 'Unknown' : p.gapAtTarget > 0 ? formatMoney(p.gapAtTarget) : '$0 · funded by then']],
      sources: [{ label: 'Plan · Payoff detail and bridge', href: url('/decisions/payoff') }] };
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
