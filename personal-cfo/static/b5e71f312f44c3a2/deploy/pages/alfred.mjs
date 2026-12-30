import {scope,performance,position,profitBudget,yearStart,worthSeries,connectedPosition,projection,monthAt} from '../../src/performance.mjs';
import { householdPlan, periodActivity, reviewActivity } from '../../src/money.mjs';
import { calendarGrid } from './calendar-grid.mjs';
import { payoffFacts, COVERAGE_DEFINITION, calendarEvents, coverageFacts } from '../../src/plan-facts.mjs';
import { datedPosition, cashSplit, evaluate, monthLabel, sweepTransfers } from '../../src/engine.mjs';
import { formatDate, formatMoney, formatMonth, formatPercent } from '../../src/format.mjs';
import { alfredHome } from '../../src/environment.mjs';
import { dedupeReview } from '../../src/views.mjs';
import { payoffBridge as fundingEstimate } from '../../src/engine.mjs';
import { answerWithMeta, classifyQuestions, independenceFacts, topics } from './alfred-answers.mjs';
import { symbols } from './alfred-icons.mjs';
import { pageUrl, subnav } from './routes.mjs';
import { costDetails, accountsScreen, budgetWorkspace, safeScreen, sampleLedger, statementsScreen, spendingScreen, transactionsScreen } from './money-screens.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const icon = name => '<svg aria-hidden="true"><use href="#' + name + '"/></svg>';
const tabs = { today: ['Today', 'today'], money: ['Money', 'wallet'], plan: ['Plan', 'plan'] };
const row = (label, sub, value, href) => '<a class="linkrow" href="' + escape(href) + '"><span><strong>' +
  escape(label) + '</strong><small>' + escape(sub) + '</small></span><b>' + escape(value) + '</b>' + icon('next') + '</a>';
const moneyCents = value => formatMoney(value / 100);
const signed = value => (value > 0 ? '+' : '') + moneyCents(value);
const formatScheduleDay = day => formatDate(day).split(',')[0];
const attr = (category, ref) => category === 'Savings' ? 'To savings' : category === 'W-2' ? 'Paycheck' : (ref ?? category);
const cardDueNote = 'The scheduled payment does not establish the card due date or the amount due.';

export function compareTransfer(sample, { late = false, protect = false } = {}) {
  const floor = sample.floor ?? 300000;
  const before = sample.calendar.filter(entry => !late || entry.category !== 'Dividend');
  const getBalances = (rows, adjustment) => {
    let balance = sample.checking;
    return rows.map(entry => {
      const cents = entry.amount + (entry.category === 'Savings' ? adjustment : 0);
      balance += cents;
      return { ...entry, balance, amount: cents };
    });
  };
  const first = getBalances(before, 0);
  const reduction = Math.max(0, floor - Math.min(...first.map(entry => entry.balance)));
  const entries = protect ? getBalances(before, reduction) : first;
  const low = entries.reduce((minimum, entry) => entry.balance < minimum.balance ? entry : minimum);
  return { entries, low, gap: Math.max(0, floor - low.balance), reduction };
}

export function trend(history,owner=false,label='Net worth',annual=false) {
  const last=history.at(-1)[0];
  const first=annual?yearStart(last):history[0][0];
  if(annual)history=history.filter(([date])=>date>=first);
  const min = Math.min(...history.map(point => point[1]));
  const max = Math.max(...history.map(point => point[1]));
  const start = Date.parse(first);
  const end = Date.parse(history.at(-1)[0]);
  const coordinates = history.map(([date,cents]) => [
    5 + 990 * (Date.parse(date) - start) / (end - start),
    max===min?50:91 - 81 * (cents - min) / (max - min || 1)
  ]);
  const ticks=annual?Array.from({length:3},(_,i)=>{
    const month=monthAt(first,6*i);
    const name=new Date(month+'-01').toLocaleString('en-US',{month:'short',timeZone:'UTC'});
    return '<span>'+name+(i===0||i===2?' ’'+month.slice(2,4):'')+'</span>';
  }).join(''):'';
  const groups=[];
  coordinates.forEach((point,i)=>{
    if(!i||annual&&Date.parse(history[i][0])-Date.parse(history[i-1][0])>31*86400000)groups.push([]);
    groups.at(-1).push(point);
  });
  const paths=groups.map(points=>{
    const line = points.map(([x,y],i)=>{
      if(!i)return 'M'+x+' '+y;
      const [prevX,prevY]=points[i-1],mid=(prevX+x)/2;
      return 'C'+mid+' '+prevY+' '+mid+' '+y+' '+x+' '+y;
    }).join(' ');
    if(points.length===1)return points[0]===coordinates.at(-1)?'':'<ellipse cx="'+points[0][0]+'" cy="'+points[0][1]+'" rx="6" ry="2" fill="var(--dc-accent)"/>';
    return '<path d="' + line + ' V100 H'+points[0][0]+' Z" stroke="none" fill="url(#shade)"/><path d="' + line +
      '" fill="none" stroke="var(--dc-accent)" stroke-width="2.35" vector-effect="non-scaling-stroke"/>';
  }).join('');
  return '<figure class="plot" aria-label="'+label+' from ' + moneyCents(history[0][1]) + ' to ' +
    moneyCents(history.at(-1)[1]) + '"><svg aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none">' +
    '<defs><linearGradient id="shade" x2="0" y2="1"><stop stop-color="var(--dc-accent)" stop-opacity=".38"/><stop offset="1" stop-color="var(--dc-accent)" stop-opacity="0"/></linearGradient></defs>' +
    '<path d="M0 25H1000M0 50H1000M0 75H1000M250 0V100M500 0V100M750 0V100" stroke="currentColor" opacity=".1"/>'+
    paths+'<ellipse cx="995" cy="'+coordinates.at(-1)[1]+'" rx="9" ry="3" stroke="var(--dc-accent)" stroke-width="2" vector-effect="non-scaling-stroke" fill="var(--dc-surface)"/></svg>'+
    '<span class="scale"><span>'+moneyCents(max)+'</span><span>'+moneyCents(min)+'</span></span>' +
    '<figcaption class="flex axis">'+(annual?ticks:owner?'<span>'+formatDate(history[0][0])+'</span><span>'+formatDate(history.at(-1)[0])+'</span>':'<span>Jan</span><span>Apr</span><span>Jul</span><span>Oct</span><span>Dec</span>')+'</figcaption></figure>';
}



function monthlyWindow(data, baseline, now = new Date()) {
  const current = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  const rows = (baseline.forecasts?.base ?? []).filter(r =>
    data.environment !== 'live' || monthLabel(data.asOf, r.month) >= current).slice(0, 12);
  if(data.flow){
    const window=(baseline.forecasts.base??[]).slice(data.flow.start,data.flow.start+60);
    return {rows:window,low:window.find(r=>Number.isFinite(r.afterReserves)&&Math.round(r.afterReserves*100)<0),complete:window.length===60&&window.every(r=>Number.isFinite(r.afterReserves))};
  }
  const valid = rows.filter(r => Number.isFinite(r.cash) && Number.isFinite(r.reservedCash));
  const low = valid.find(r => Math.round(r.cash * 100) < Math.round(r.reservedCash * 100));
  return { rows, low, complete: rows.length > 0 && valid.length === rows.length };
}

export function cashBrief(data, baseline, url, now) {
  const { rows, low, complete } = monthlyWindow(data, baseline, now);
  const label = month => formatMonth(monthLabel(data.asOf, month));
  const title = data.flow&&data.flow.asset==null?'Emergency reserve · Unrecorded':low ? 'Projected reserve gap · ' + label(low.month) :
    complete ? 'Monthly cash outlook' : 'Cash forecast pending';
  const copy = data.flow&&data.flow.asset==null?'The emergency balance is missing. Review the recorded account to calculate the gap.':low ? formatMoney((Math.round(low.reservedCash * 100) - Math.round(low.cash * 100)) / 100, { statement: true }) +
      ' below the household reserve requirement at month-end.' :
    complete ? 'No projected month-end household reserve gap from ' + label(rows[0].month) + ' through ' + label(rows.at(-1).month) + '.' :
    'Review the forecast dates, cash balance and reserve inputs.';
  return '<a class="brief' + (low ? '' : ' neutral-brief') + '" href="' +
    url(data.flow&&data.flow.asset==null?'/inputs#ledger':low || complete ? '/?tab=plan#cash-calendar' : data.flow?'/inputs#ledger':'/inputs#assumptions') + '"><span class="label">' +
    icon('clock') + (baseline.provisional ? 'Provisional · ' : '') + 'Monthly forecast' + icon('go') +
    '</span><span class="lead">' + escape(title) + '</span><span class="copy">' + escape(copy) + '</span></a>';
}

export function monthlyCalendar(data, baseline, url, now) {
  const { rows, low, complete } = monthlyWindow(data, baseline, now);
  const heading = data.flow && data.flow.asset==null ? 'Emergency reserve · Unrecorded. Review the emergency balance to calculate the gap.' : data.flow?.partial?'Mid-month statements need remaining transactions before forecasting':low ? 'First projected reserve shortfall · ' + formatMonth(monthLabel(data.asOf, low.month))
    : complete ? 'No month-end reserve shortfall in this period' : 'Monthly forecast pending';
  const schedule=data.flow?fundingEstimate(data,baseline)?.schedule:null;
  const events = calendarEvents(data, rows);
  const eventList = list => list.map(e => '<li>' + escape(e.label) + (Number.isFinite(e.amount) ? ' · ' + formatMoney(Math.abs(e.amount)) : '') + '</li>').join('');
  // Audit item 19: a flow with nothing scheduled says so; an unknown never shows as $0.
  const none = v => v == null ? null : Math.abs(v) < 0.005 ? 'None scheduled' : v;
  const details = rows.map(r => {
    const fund=schedule?.find(item=>item.month===r.month);
    const entries = data.flow ? [['Opening Personal + Expense',r.opening.cash],['+ Take-home pay · W-2 only',r.w2],['Personal → Expense · internal, not added',data.flow.expense==null?null:'Moves '+formatMoney(data.flow.expense)+' · nets to $0'],['Travel allocation',data.flow.travel==null?null:-data.flow.travel],['+ Distributions · brokerage, separate from pay',data.flow.missingDistribution?null:r.investmentCash],['Draws',none(r.draw)],['Spending',-r.spending],['Contributions',none(-r.contribution)],['Obligations',none(-r.obligations)],['Sale',none(r.saleProceeds)],['Payoff transfer',-r.payoffTransfer],['Closing cash',r.cash],['Emergency asset',data.flow.asset==null?'Not recorded':r.reserveAsset],['Emergency floor',r.emergencyTarget],['Household holdback',r.reserveAsset==null?null:r.reservedCash],['After reserves',r.afterReserves],['Basement → payoff fund',r.basement],['Quarterly sweeps → payoff fund',r.sweeps],...r.rentals.map(item=>[escape(item.name)+' · closing after sweep',item.closing]),['Spending coverage',formatPercent(r.coverage)],['Payoff scenario · fund',fund?.saved],['Payoff scenario · gap',fund?.gap],['First payment avoided',fund?.freed||null],...r.payments.map(p=>[p.date+' → payoff fund',p.amount])] : [['Opening cash', r.opening.cash], ['Take-home pay', r.w2],
      ['Net rentals', r.rentalCash], ['Distributions', r.investmentCash], ['Draws', r.draw],
      ['Sale proceeds', r.saleProceeds], ['Spending including debt', -r.spending],
      ['Obligations', -r.obligations], ['Contributions', -r.contribution], ['Payoff savings transfer', -r.payoffTransfer], ['Closing cash', r.cash],
      ['Cash needed for reserves', r.reservedCash], ['After reserves', r.cash - r.reservedCash]];
    return '<details id="forecast-'+monthLabel(data.asOf,r.month)+'"><summary><span>' + escape(formatMonth(monthLabel(data.asOf, r.month))) +
      ((data.flow?data.flow.asset!=null&&r.afterReserves!=null&&Math.round(r.afterReserves*100)<0:Math.round(r.cash * 100) < Math.round(r.reservedCash * 100)) ? ' · Shortfall' : '') + '</span><strong>' + formatMoney(data.flow?r.afterReserves:r.cash) +
      '</strong></summary>' + (events.has(r.month) ? '<ul class="cal-events">' + eventList(events.get(r.month)) + '</ul>' : '') + '<dl>' + entries.map(([label, value]) => '<div><dt>' + label +
      '</dt><dd>' + (typeof value==='string'?escape(value):formatMoney(value)) + '</dd></div>').join('') + '</dl></details>';
  });
  // Audit item 19: when months 13–60 can't be projected, say why once instead of 48 "Pending" rows.
  const later=rows.slice(12);
  const why=[later.some(r=>r.opening?.cash==null)&&'the opening Personal + Expense balance',data.flow?.asset==null&&'the emergency balance'].filter(Boolean);
  const body=data.flow?details.slice(0,12).join('')+(later.length&&later.every(r=>r.afterReserves==null)?
    '<details><summary>Months 13–60 · balances pending</summary>'+details.slice(12).join('')+'<p class="extra">Month-end cash for these months needs '+escape(why.join(' and ')||'reconciled opening balances')+'. Each month still has its known flows (pay, spending, transfers, sweeps) in the forecast; only the balances are unknown, and none of them is counted as $0.</p></details>':
    '<details><summary>Months 13–60</summary>'+details.slice(12).join('')+'</details>'):details.join('');
  const upcoming = [...events.entries()].sort(([a], [b]) => a - b).slice(0, 6);
  const eventsCard = '<div class="cal-upcoming"><h3>Dated events</h3>' + (upcoming.length ? '<ul class="cal-events">' + upcoming.map(([month, list]) =>
    '<li><b>' + escape(formatMonth(monthLabel(data.asOf, month))) + '</b><ul>' + eventList(list) + '</ul></li>').join('') + '</ul>'
    : '<p class="extra">No dated events are recorded for these months. Add known events in Settings.</p>') + '</div>';
  return '<section class="book" id="cash-calendar" ><h2>Cash calendar</h2>' + eventsCard + '<p>' + escape(heading) +
    '</p><p class="extra">' + (baseline.provisional ? 'Provisional · ' : '') +
    'Month-end checking less required household holdback. Take-home pay and distributions are two different inflows, the same two Statements shows, so neither is counted twice. First 12 months shown, then months 13–60. A dated checking forecast needs opening balances and scheduled obligations.</p>' +
    body + '</section>';
}

// Plan (wireframe 3.8): coverage bridge, payoff card, sweeps. The month-by-month view lives on
// Calendar only, so Plan no longer repeats it (audit item 9).
const amount=n=>Number.isFinite(n)?formatMoney(n):'—';
// Keep the answer beside its question and use the page's own scoped report.
function briefing(question,answer){
  return '<div class="v-brief"><h2>'+escape(question)+'</h2><p data-statement>'+
    icon('alfred')+'<span><span class="sr-only">Alfred says </span>'+escape(answer)+'</span></p></div>';
}
const precise=n=>formatMoney(n,{statement:!Number.isInteger(n)});
function todayAnswer(report){
  const free=report.amount('free'),left=report.amount('remaining');
  if(report.incomplete){
    const salary=report.amount('salary'),spending=report.amount('spending');
    return Number.isFinite(salary)?'Salary deposits total '+precise(salary)+' this month, but unresolved transactions could change your surplus.':
      Number.isFinite(spending)&&spending<0?'You’ve spent '+precise(-spending)+' in known categories this month, but unresolved transactions could change your cash flow.':
      'Review uncategorized transactions and unmatched credits to see whether income covered spending this month.';
  }
  if(!Number.isFinite(free))return 'There’s no posted activity yet to measure this month’s cash flow.';
  if(free<0)return 'Spending exceeded income by '+precise(-free)+' this month before any payoff transfers.';
  if(free===0)return 'Income exactly covered spending this month before allocations.';
  if(Number.isFinite(left))return left<0?'The payoff transfer exceeded this month’s surplus by '+precise(-left)+'.':
    'After the payoff transfer, '+precise(left)+' of this month’s surplus remains unallocated.';
  return 'You generated '+precise(free)+' this month before allocations, with no confirmed payoff transfer yet.';
}
function moneyBrief(data,sample){
  const ledger=moneyData(data,sample);
  const a=performance(ledger,scope(data,sample).current);
  const categories=new Map();
  for(const {tag,row} of a.lines.spending??[]){
    categories.set(tag.category,(categories.get(tag.category)??0)+Math.round(Number(row.value)*100));
  }
  const top=[...categories].filter(([,v])=>v>0).sort((a,b)=>b[1]-a[1])[0];
  const text=top?top[0]+' is your largest '+(a.incomplete?'known ':'')+'spending category this month at '+precise(top[1]/100)+'.':
    a.incomplete?'Review the outstanding transactions to see where this month’s money went.':
    'No household category shows net spending in this month’s posted activity.';
  return briefing('Where is my money going?',text);
}
function performanceAnswer(now,last,budget,property,period){
  const label={month:'month',quarter:'quarter',year:'year'}[period];
  const key=property?'profit':'free',value=now.amount(key),prior=last.amount(key);
  const subject=property?property+' cash flow':'Free cash flow';
  if(!property&&Number.isFinite(budget.spending)&&budget.spending<0&&Number.isFinite(now.amount('spending'))){
    const delta=Math.round((now.amount('spending')-budget.spending)*100)/100;
    return (now.incomplete?'Spending you’ve categorized':'Household spending')+' has '+(delta<0?'exceeded':'used')+
      (delta<0?' the full '+label+'’s budget by '+precise(-delta):' '+formatPercent(now.amount('spending')/budget.spending)+' of the full '+label+'’s budget')+'.';
  }
  if(now.incomplete)return 'Unresolved transactions prevent a reliable '+(property?property+' ':'')+'cash flow comparison for this '+label+'.';
  if(!Number.isFinite(value))return 'No posted activity is available for '+(property||'the household')+' this '+label+'.';
  if(!Number.isFinite(prior))return subject+' is '+precise(value)+' this '+label+' to date, with no comparable total for last year.';
  const diff=Math.round((value-prior)*100)/100;
  return subject+' is '+(diff===0?'unchanged from':precise(Math.abs(diff))+(diff>0?' above':' below'))+' the same period last year.';
}
function outlookAnswer(facts,months,property){
  if(property){
    const next=months[0]?.profit;
    return Number.isFinite(next)?property+' is forecast to generate '+amount(next)+' in net cash flow next month.':
      'Next month’s cash flow for '+property+' needs a complete property forecast.';
  }
  if(facts.projectedMonth===-1)return 'The payoff fund already covers the projected mortgage balance.';
  if(facts.pending)return 'Confirm payoff balances and dated deposits before relying on the estimate.';
  if(!facts.target)return 'Set a payoff target in Settings to compare the forecast with your goal.';
  const goal=formatMonth(facts.target,{long:true});
  if(Number.isFinite(facts.monthsOff)){
    const n=Math.abs(facts.monthsOff);
    return n===0?'At planned transfer levels, the payoff fund should cover the mortgage in '+goal+'.':
      'The payoff fund is projected to cover the mortgage '+n+' month'+(n===1?'':'s')+(facts.monthsOff>0?' after':' before')+' the '+goal+' target.';
  }
  if(facts.gapAtTarget>0)return 'The payoff fund is projected to fall '+amount(facts.gapAtTarget)+' short in '+goal+'.';
  return 'The current forecast cannot confirm whether the payoff fund will cover the mortgage by '+goal+'.';
}
export function fundingMeter(data){
  const saved=data.flow?.fund?.value??data.mortgageSavings?.balance??data.financialProfile?.cash?.financialFreedom;
  const principal=data.homeDebt===null?null:data.homeDebt?.balance??data.financialProfile?.mortgage?.balance;
  if(!Number.isFinite(saved)||saved<0||!Number.isFinite(principal)||principal<=0)return '';
  const fraction=Math.min(1,saved/principal);
  const end=Number((100*fraction).toFixed(6))+'%';
  const label=formatPercent(fraction)+' of balance saved';
  return '<figure class="funding-meter"><svg width="100%" height="16" role="img" aria-label="'+label+'">'+
    '<line x1="0" y1="8" x2="100%" y2="8" stroke="var(--dc-muted)" stroke-opacity=".45" stroke-width="2"/>'+
    '<line x1="0" y1="8" x2="'+end+'" y2="8" stroke="var(--dc-accent)" stroke-width="2"/>'+
    '<circle cx="100%" cy="8" r="5" fill="var(--dc-gold)"/>'+
    (fraction>0?'<circle cx="'+end+'" cy="8" r="5" fill="var(--dc-accent)"/>':'')+'</svg>'+
    '<figcaption class="flex"><span>'+amount(saved)+' · '+label+'</span><b>'+amount(principal)+' owed</b></figcaption></figure>';
}

export function payoffDates(today,facts){
  if(!facts.target||!facts.projected||facts.projectedMonth===-1)return '';
  const start=today.slice(0,7);
  const milestones=[['Today',start],['Target',facts.target],['Estimate',facts.projected]];
  const ordered=milestones.sort((a,b)=>a[1].localeCompare(b[1]));
  const grouped=[...new Set(ordered.map(m=>m[1]))].map(date=>[ordered.filter(m=>m[1]===date).map(m=>m[0]).join(' + '),date]);
  // Space the labels as milestones so even adjacent months remain legible.
  return '<figure class="pay-dates"><svg width="100%" height="22" role="img" aria-label="'+
    escape(grouped.map(([label,date])=>label+' '+formatMonth(date)).join(', '))+'">'+
    '<line x1="4%" x2="96%" y1="11" y2="11" stroke="var(--dc-muted)" stroke-width="2"/>'+
    grouped.map(([label],i)=>'<circle cx="'+(4+92*i/Math.max(1,grouped.length-1))+'%" cy="11" r="6" stroke-width="2" stroke="'+(label.includes('Target')?'var(--dc-gold)':'var(--dc-accent)')+'" fill="'+(label==='Today'?'var(--dc-accent)':'var(--dc-bg)')+'"/>').join('')+
    '</svg><figcaption>'+grouped.map(([label,date])=>'<span>'+label+'<strong>'+formatMonth(date)+'</strong></span>').join('')+'</figcaption></figure>';
}

function payoffLine(data,baseline,url,detail=false,facts=payoffFacts(data,baseline)){
  const bridge=facts.bridge;
  const reference='2028-03';
  const march=data.flow&&data.flow.today?.slice(0,7)<=reference&&facts.target!==reference&&
    (bridge?.schedule?.find(r=>monthLabel(data.asOf,r.month)===reference)??
      (facts.projectedMonth===-1||facts.projected&&facts.projected<reference?{gap:0}:null));
  const timeline=march?{...facts,target:reference}:facts;
  const goal=march?'March 2028 target · '+(!Number.isFinite(march.gap)?'gap unavailable':march.gap>0?amount(march.gap)+' short':'funded by target'):facts.target?'Your target '+formatMonth(facts.target):'No target set';
  const evidence=bridge?.scheduleNote?'<p>Forecast · '+amount(bridge.saved)+(data.flow.fund.dateBasis==='retrieved'?' saved · retrieved ':' saved as of ')+escape(formatDate(data.flow.fund.date))+' · '+amount(bridge.principal)+' projected loan at start</p><small>'+escape(bridge.scheduleNote)+'</small>':'';
  const estimate=facts.projectedMonth===-1?'Funded':facts.projected?formatMonth(facts.projected,{long:true}):'Check funding inputs';
  const variance=facts.monthsOff;
  const status=Number.isFinite(variance)?variance===0?'On target':Math.abs(variance)+' months '+(variance>0?'late':'early'):'Timing unconfirmed';
  return '<section class="v-pay" id="payoff"><a href="'+url(detail?'/decisions/payoff':'/?tab=plan#payoff')+'">Projected mortgage payoff ›</a><h2>'+escape(estimate)+'</h2>'+(payoffDates(data.flow?.today??new Date().toISOString(),timeline)||fundingMeter(data))+'<p>'+escape(goal)+(Number.isFinite(variance)&&!march?' · '+status:'')+'</p>'+(detail?evidence:'')+(facts.pending?'<p>'+escape(facts.pending)+'</p>':'')+
    (detail?'<p>'+(march&&facts.target?'Saved goal · '+formatMonth(facts.target)+' · ':'')+'Target funding gap · '+amount(facts.gapAtTarget)+'</p><small>'+escape([facts.bonusNote,data.flow?.undatedBonus?'Bonus excluded until a payment day is recorded in Settings.':''].filter(Boolean).join(' '))+'</small>'+ (data.flow?.payments??[]).filter(p=>p.kind==='bonus'&&p.date.slice(0,7)<=facts.target&&p.date>=data.flow.today&&(!bridge?.scheduleNote||p.date.slice(0,7)>data.flow.fund.date.slice(0,7))).map(p=>'<p class="flex">'+(p.expected?'Expected bonus':'Bonus')+' · '+escape(formatDate(p.date))+'<b>'+amount(p.amount)+'</b></p>').join(''):'')+'</section>';
}

export function profitComparison(ledger,today,property,history,months,url){
  const keys=Array.from({length:24},(_,i)=>monthAt(today,i-11));
  const prior=keys.map(month=>{
    const m=monthAt(month,-12);
    const end=new Date(Date.parse(monthAt(m,1)+'-01')-86400000).toISOString().slice(0,10);
    const to=month===today.slice(0,7)?[end,m+today.slice(7)].sort()[0]:end;
    return to>today?null:performance(ledger,{from:m+'-01',to},property).postedProfit;
  });
  const budgets=keys.map(m=>profitBudget(ledger,m,property));
  const series=[
    ['This year',history.map(r=>r.postedProfit),'var(--dc-accent)',''],
    ['Last year',prior,'var(--dc-muted)',''],
    ['Budget',budgets,'var(--dc-gold)','2 4'],
    ['Forecast',[...Array(11).fill(null),history.at(-1)?.postedProfit,...months.slice(0,12).map(r=>r.profit)],'currentColor','7 5']
  ];
  const all=series.flatMap(([,v])=>v.filter(Number.isFinite));
  const lo=Math.min(0,...all),hi=Math.max(0,...all);
  const x=i=>5+i*490/23,y=v=>102-94*(v-lo)/(hi-lo||1);
  const paths=series.map(([label,values,color,dash])=>values.map((v,i)=>{
    if(!Number.isFinite(v))return '';
    const segment=Number.isFinite(values[i-1])?'<line x1="'+x(i-1)+'" y1="'+y(values[i-1])+'" x2="'+x(i)+'" y2="'+y(v)+'" stroke="'+color+'" stroke-width="2" vector-effect="non-scaling-stroke" '+(dash?'stroke-dasharray="'+dash+'"':'')+'/>':'';
    return segment+'<circle cx="'+x(i)+'" cy="'+y(v)+'" r="3" fill="'+color+'"><title>'+label+' · '+formatMonth(label==='Last year'?monthAt(keys[i],-12):keys[i])+' · '+amount(v)+'</title></circle>';
  }).join('')).join('');
  return '<figure class="v-chart"><figcaption>Business profit</figcaption><div class="profit-key">'+
    series.map(([name,v,color,dash])=>'<span>'+(dash?'┄ ':'━ ')+name+(v.some(Number.isFinite)?'':' · unavailable')+'</span>').join('')+'</div>'+
    (all.length?'<div class="chart-body"><span class="scale"><span>'+amount(hi)+'</span><span>'+amount(lo)+'</span></span><svg viewBox="0 0 500 110" preserveAspectRatio="none" role="img" aria-label="Business profit by month, prior year, budget and forecast"><path d="M5 8H495M5 55H495M5 102H495M'+x(11)+' 0V110" stroke="currentColor" opacity=".17"/>'+paths+'</svg></div><div class="flex"><small>'+formatMonth(keys[0])+'</small><small>Today</small><small>'+formatMonth(keys.at(-1))+'</small></div>':'<p>No recorded history</p>')+
    '<small>12 months posted · 12 forecast. Posted totals exclude unresolved activity.</small> <a href="'+escape(url('/budget?scope=business&period=month'))+'">Business budget ›</a></figure>';
}

export function chart(label,values,split=0,percent=false,today){
  const known=values.filter(Number.isFinite);
  const min=Math.min(0,...known),max=Math.max(percent?1:0,...known);
  const y=v=>94-86*(v-min)/(max-min||1);
  const x=i=>4+492*i/Math.max(1,values.length-1);
  const color=i=>i<split?'var(--dc-accent)':'var(--dc-muted)';
  const marks=values.map((v,i)=>!Number.isFinite(v)?'':(Number.isFinite(values[i-1])?
    '<line x1="'+x(i-1)+'" y1="'+y(values[i-1])+'" x2="'+x(i)+'" y2="'+y(v)+'" stroke="'+color(i)+'" '+(i<split?'':'stroke-dasharray="4 4" ')+'stroke-width="2" vector-effect="non-scaling-stroke"/>':'')+
    '<circle cx="'+x(i)+'" cy="'+y(v)+'" r="2.5" fill="'+color(i)+'"><title>'+(percent?formatPercent(v):amount(v))+'</title></circle>').join('');
  const tick=v=>percent?formatPercent(v):amount(v);
  const scale='<span class="scale"><span>'+tick(max)+'</span><span>'+tick(min)+'</span></span>';
  const axis=today?'<div class="flex"><small>'+formatMonth(monthAt(today,1-split))+'</small>'+(split?'<small>Today</small>':'')+'<small>'+formatMonth(monthAt(today,values.length-split))+'</small></div>':'';
  const divider=split?'<line x1="'+x(split-1)+'" x2="'+x(split-1)+'" y1="0" y2="100" stroke="currentColor" opacity=".3"/>':'';
  return '<figure class="v-chart"><figcaption>'+escape(label)+'</figcaption>'+
    (marks?'<div class="chart-body">'+scale+'<svg preserveAspectRatio="none" viewBox="0 0 500 102" role="img" aria-label="'+escape(label)+'">'+(percent?'<path d="M0 '+y(1)+'h500" stroke="currentColor" stroke-dasharray="4 6"/>':'')+divider+marks+'</svg></div>'+axis:'<p>Insufficient records for this period</p>')+
    '<small>'+(split?'Actual · trailing '+split+' &nbsp; | &nbsp; Forecast · next '+(values.length-split):'Forecast · '+values.length+' months')+(known.length<values.length?' · missing snapshots or forecast inputs':'')+'</small></figure>';
}

export function reserveChart(data,months,forecast,today,url){
  const actual=months.map(m=>m.safe);
  if(actual.some(Number.isFinite))return chart('Cash after reserves',actual,0,false,today);
  const f=data.flow;
  const missing=[f?.asset==null&&'emergency balance',f?.unknownReserves&&'other reserve balances or targets',
    (f?.partial||f?.anchor==null)&&'opening checking statement',!Number.isFinite(f?.liquid)&&'household checking'].filter(Boolean);
  const note='<p>Household checking · '+amount(f?.liquid)+'</p><a href="'+url('/settings#reserves')+'">Review '+escape(missing.join(', ')||'forecast inputs')+' ›</a>';
  // Separate stress scenario. Carry the latest checking into next month, and
  // hold the entire reserve target without taking credit for unverified assets.
  let cash=f?.anchor===f?.start?f?.liquid:null;
  const emergencyOnly=f?.unknownReserves;
  const stress=months.map((_,i)=>{
    const r=forecast.get(monthAt(today,i+1));
    cash=Number.isFinite(cash)&&Number.isFinite(r?.checkingChange)?cash+r.checkingChange:null;
    const floor=emergencyOnly?r?.emergencyTarget:r?.reserveFloor;
    return cash!=null&&Number.isFinite(floor)&&(!emergencyOnly||floor>0)?cash-floor:null;
  });
  return stress.some(Number.isFinite)?chart('Cash after reserves · stress scenario',stress,0,false,today)+
    '<p>First month · '+amount(stress[0])+' · month '+(stress.findLastIndex(Number.isFinite)+1)+' · '+amount(stress.findLast(Number.isFinite))+'</p><small>Latest checking carried into next month. Holds '+(emergencyOnly?'only the emergency target':'the full reserve target')+' against checking and includes planned transfers. Excludes remaining activity this month. This scenario does not determine Safe to spend.</small>'+note:
    '<h3>Cash after reserves</h3>'+note;
}

function planView(data,result,sample,url,params,records,banking){
  const baseline=result.baseline, ledger=moneyData(data,sample);
  const {today,period,property,properties,current,previous}=scope(data,sample,params);
  const link=(extras={},anchor='')=>url('/?'+new URLSearchParams({tab:'plan',period,property,...extras})+anchor);
  const now=performance(ledger,current,property),last=performance(ledger,previous,property);
  const missingPay=[];
  if(!property){
    const paid=new Set((now.lines.salary??[]).map(i=>i.row.date.slice(0,7)));
    for(let m=current.from.slice(0,7);m<today.slice(0,7);m=monthAt(m,1)){
      if(!paid.has(m))missingPay.push(formatMonth(m));
    }
  }
  const payNote=missingPay.length?'<p class="copy">No posted payroll for '+escape(missingPay.join(', '))+'. Check coverage before comparing totals.</p>':'';
  const controls='<div class="m-chips">'+[['month','MTD'],['quarter','QTD'],['year','YTD']].map(([k,label])=>
    '<a href="'+escape(link({period:k}))+'"'+(period===k?' aria-current="page"':'')+'>'+label+'</a>').join('')+'</div>';
  const picker='<label>Property <select data-property>'+['',...properties].map(p=>'<option value="'+escape(link({property:p}))+'"'+(p===property?' selected':'')+'>'+escape(p||'All properties')+'</option>').join('')+'</select></label>';
  const forecast=new Map((baseline.forecasts?.base??[]).map(r=>[monthLabel(data.asOf,r.month),r]));
  const start=datedPosition(data,baseline);
  const safe=property?null:sample?(compareTransfer(sample).low.balance-(sample.floor??300000))/100:
    !data.flow||data.flow.partial||data.flow.asset==null||data.flow.unknownReserves||!Number.isFinite(start?.opening?.cash)?null:start?.afterReserves;
  const reason=!data.flow||!Number.isFinite(start?.opening?.cash)?'Opening checking balance missing':
    data.flow.partial?'Reconcile checking through the balance date':data.flow.asset==null?'Emergency savings unverified':
    data.flow.unknownReserves?'Reserve balances or targets missing':'Check planned bills and transfers';
  const sheet=property?{}:position(records,sample,ledger);
  const propertyCash=data.flow?.entries?.filter(e=>e.name===property)??[];
  const propertyBalance=property==='Basement'?'<p>Deposits go directly to Financial Freedom. No separate checking account.</p>':
    (propertyCash.length===1&&Number.isFinite(propertyCash[0].value)?tableCash(propertyCash[0]):'<p>No verified property checking balance.</p>')+
    '<small>Property equity unavailable separately.</small>';
  function tableCash(entry){
    return '<p class="flex">'+escape(property)+' checking <b>'+precise(entry.value)+'</b></p><small>'+escape(formatDate(entry.date))+'</small>';
  }
  const months=Array.from({length:60},(_,i)=>projection(forecast.get(monthAt(today,i+1)),property));
  const history=Array.from({length:12},(_,i)=>{
    const month=monthAt(today,i-11);
    const to=i===11?today:new Date(Date.parse(monthAt(month,1)+'-01')-86400000).toISOString().slice(0,10);
    const a=performance(ledger,{from:month+'-01',to},property);
    const point=sample?.history?.filter(([d])=>d.startsWith(month)).at(-1);
    return {postedProfit:a.postedProfit,profit:a.amount('profit'),free:a.amount('free'),worth:i===11?sheet.worth??sheet.estimate:!property&&point?point[1]/100:sheet.history?.filter(([d])=>d.startsWith(month)).at(-1)?.[1]/100};
  });
  const trendFor=(label,key)=>chart(label,[...history,...months.slice(0,12)].map(r=>r[key]),12,false,today);
  const targets=Array.from({length:+today.slice(5,7)-Number(current.from.slice(5,7))+1},(_,i)=>profitBudget(ledger,monthAt(current.from,i),property));
  const budget={profit:targets.every(Number.isFinite)?targets.reduce((a,b)=>a+b,0):null};
  const plans=householdPlan(data,null);
  if(!property&&Number.isFinite(plans?.total)){
    const count=+today.slice(5,7)-Number(current.from.slice(5,7))+1;
    budget.spending=-plans.total*count;
  }
  const cell=(key,range,report)=>{
    const value=report.amount(key);
    if(key==='profit'&&value==null&&report.lines.profit?.length){
      const subtotal=report.postedProfit;
      return '<a href="'+escape(url('/transactions?'+new URLSearchParams({line:key,property,period,start:range.from,end:range.to})))+'">'+amount(subtotal)+' <small>partial</small></a>';
    }
    const href=url('/transactions?'+new URLSearchParams({line:key,property,period,start:range.from,end:range.to}));
    return Number.isFinite(value)&&report.lines[key]?.length?'<a href="'+escape(href)+'">'+amount(value)+'</a>':amount(value);
  };
  const periodName={month:'MTD',quarter:'QTD',year:'YTD'}[period];
  const table=rows=>{
    const compare=rows.some(([,key])=>key);
    const planned=compare;
    return '<table><thead><tr><th>Line</th><th>'+(compare?'This year · '+periodName:'Latest')+'</th>'+(compare?'<th>Last year · '+periodName+'</th>':'')+(planned?'<th>Budget</th>':'')+'</tr></thead><tbody>'+
    rows.map(([label,key,value])=>'<tr'+(['profit','free'].includes(key)?' class="key-total"':'')+'><th scope="row">'+escape(label)+'</th><td>'+(key?cell(key,current,now):amount(value))+'</td>'+(compare?'<td>'+cell(key,previous,last)+'</td>':'')+(planned?'<td>'+(key==='profit'&&budget.profit==null?'Not set':amount(budget[key]))+'</td>':'')+'</tr>').join('')+'</tbody></table>';
  };
  const allocations=[['Free cash flow','free'],['Allocation · payoff fund','allocation'],['Unallocated','remaining']];
  const propertyRows=new Set(property?[property]:properties);
  for(const source of [now,last])for(const key of Object.keys(source.lines))if(key.startsWith('rent:'))propertyRows.add(key.slice(5));
  const income=[['Income','rent'],...[...propertyRows].map(p=>[p,'rent:'+p]),['Expenses','expenses'],['Mortgage incl. escrow','mortgage'],['Fixed costs','fixed'],['Business profit','profit']];
  const household=[['Salary / W2','salary'],['Interest + other','other'],['Total income','income'],['Household spending','spending'],['Free cash flow','free']];
  const facts=coverageFacts(data,baseline);
  const fi=independenceFacts(data,result);
  const funding=property?null:payoffFacts(data,baseline);
  const calData=property?{...ledger,ledger:{...ledger.ledger,rows:periodActivity(ledger,{from:'0001-01-01',to:today}).filter(i=>i.property===property).map(i=>i.row)}}:ledger;
  const cal=calendarGrid(calData,{today,asOf:data.asOf,month:params?.get('m'),forecastRows:property?[]:monthlyWindow(data,baseline).rows,
    url:path=>path.startsWith('/calendar?m=')?link({m:path.split('=')[1]},'#month-calendar'):url(path)});
  return '<div class="v-plan" data-statement>'+controls+briefing('How am I doing?',performanceAnswer(now,last,budget,property,period))+'<div id="safe">'+row('Safe to spend',property?'Household only':Number.isFinite(safe)?(sample?'Fictional scheduled low after reserve floor':'Month-end estimate after bills, reserves and planned payoff transfer'):reason,Number.isFinite(safe)?amount(safe):property?'Household only':'Review',url('/safe'))+'</div>'+
    '<small>'+escape(formatDate(current.from)+' – '+formatDate(current.to))+'. Budgets cover full months. A dash means unavailable or outside this view.</small>'+
    (now.incomplete||last.incomplete?'<p><a href="'+url('/transactions')+'">Review uncategorized activity or unmatched credits before using totals ›</a></p>':'')+
    '<section id="profit"><h3>Profit &amp; loss</h3>'+picker+payNote+table([...income,...property?[]:household])+profitComparison(ledger,today,property,history,months,url)+'</section>'+
    '<div class="v-pair"><section id="balance"><h3>Balance sheet</h3>'+(property?propertyBalance:table([['Assets, net of mortgages',null,sheet.assets??(sheet.estimate!=null?sheet.estimate-sheet.parts[3][1]:null)],['Liabilities · cards',null,sheet.debt??(sheet.parts?.[3][1]!=null?-sheet.parts[3][1]:null)],[sheet.estimate!=null&&sheet.worth==null?'Net worth · estimate':'Net worth',null,sheet.worth??sheet.estimate]]))+
    '<a href="'+url('/?tab=money')+'">'+(property?'Review accounts':escape(sheet.note||'View accounts'))+' ›</a>'+(property?'':sample?trendFor('Net worth','worth'):wealthPlot(sheet,data))+'</section>'+
    '<section id="cash"><h3>Cash flow</h3>'+table(property?[['Business profit','profit']]:[['Salary / W2','salary'],['Interest + other','other'],['Business profit','profit'],['Household spending','spending'],...allocations])+trendFor(property?'Property cash flow':'Free cash flow',property?'profit':'free')+'</section></div>'+
    briefing('Where am I heading?',outlookAnswer(funding,months,property))+(property?'<a href="'+escape(link({property:''}))+'">Show household income replacement, payoff and liquidity ›</a>':
    '<section id="replacement"><h3>Income replacement · forecast</h3><strong>'+(Number.isFinite(facts?.coverage)?formatPercent(facts.coverage)+(facts.partial?' · partial':''):'Check household spending')+'</strong>'+[['Rentals',facts?.rentals],['Basement',facts?.basement?.value],['Distributions',facts?.distributions?.value],['Household spending',facts?.spending]].map(([k,v])=>'<p class="flex">'+k+'<b>'+amount(v)+'</b></p>').join('')+
    (facts?.partial?'<small>Missing '+escape(facts.missing.join(', '))+'</small>':'')+costDetails(facts?.costGaps)+
    '<p class="copy">Basement rent goes straight to Financial Freedom without a reserve floor.</p>'+
    chart('Financial independence · 100% line',months.map(m=>m.coverage),0,true,today)+'<p>'+escape(fi.title)+'</p></section>'+payoffLine(data,baseline,url,true,funding))+
    (property?chart('Business profit',months.map(m=>m.profit),0,false,today):reserveChart(data,months,forecast,today,url))+cal+
    '<h3>Scenarios &amp; decisions</h3><a href="'+url('/decisions')+'">Compare household scenarios ›</a></div>';
}
const ringStops = [[0, [224, 122, 107]], [.5, [224, 168, 62]], [.75, [201, 209, 61]], [1, [61, 220, 151]]];
function ringColor(t) {
  const k = ringStops.findIndex(([at]) => at >= t);
  if (k <= 0) return 'rgb(' + ringStops[0][1] + ')';
  const [a, from] = ringStops[k - 1], [b, to] = ringStops[k];
  const f = (t - a) / (b - a);
  return 'rgb(' + from.map((c, n) => Math.round(c + (to[n] - c) * f)).join(',') + ')';
}
// Drawn as 1% arc pieces so the colour follows the ring clockwise (red low, green at 100%).
// No inline styles: the Pages CSP blocks them.
export function coverageRing(coverage) {
  const known = Number.isFinite(coverage);
  const filled = known ? Math.max(0, Math.min(1, coverage)) : 0;
  const r = 78, point = t => [90 + r * Math.sin(2 * Math.PI * t), 90 - r * Math.cos(2 * Math.PI * t)].map(v => v.toFixed(2));
  let arcs = '';
  const pieces = Math.ceil(filled * 100 - 1e-10);
  for (let n = 0; n < pieces; n++) {
    const [x1, y1] = point(n / 100), [x2, y2] = point(Math.min(filled, (n + 1) / 100));
    arcs += '<path d="M' + x1 + ' ' + y1 + 'A' + r + ' ' + r + ' 0 0 1 ' + x2 + ' ' + y2 + '" stroke="' + ringColor((n + .5) / pieces) + '"/>';
  }
  return '<svg class="ring" viewBox="0 0 180 180" role="img" aria-label="Spending coverage ' + escape(known ? formatPercent(coverage) : 'unknown') + '">' +
    '<circle class="ring-track" cx="90" cy="90" r="78"/><g class="ring-fill">' + arcs + '</g>' +
    '</svg>';
}

function wealthPlot(sheet,data){
  const bank=connectedPosition(data);
  const excluded=bank.excluded?'<small>'+bank.excluded+' excluded · review account purposes and balances</small>':'';
  if(!bank.count)return breakdown(sheet.parts)+excluded;
  const dates=formatDate(bank.first)+(bank.first===bank.last?'':' – '+formatDate(bank.last));
  // Only plot the household series if its bank dates are comparable and its endpoint is current.
  const comparable=new Set(bank.history.map(([date])=>date));
  const household=sheet.history.filter(([date])=>comparable.has(date));
  const full=household.length>1&&household.at(-1)[0]===bank.last&&bank.excluded===0;
  const chart=full?'<small>Net worth · fixed property and investment values</small>'+trend(household,true):
    bank.history.length>1?trend(bank.history,true,'Connected net balance'):breakdown(bank.parts,'Connected balances');
  const total=sheet.worth??sheet.estimate;
  return (full?chart:'')+'<div class="connected"><small>Connected net balance · '+bank.count+' account'+(bank.count===1?'':'s')+'</small>'+
    '<div class="'+(total==null?'sum':'subtotal')+'">'+precise(bank.total)+'</div>'+
    '<small>Balances less cards · '+dates+'</small>'+(full?'':chart)+excluded+'</div>';
}

function breakdown(parts,label='Net worth breakdown'){
  const known=parts.filter(([,v])=>Number.isFinite(v));
  const max=Math.max(1,...known.map(([,v])=>Math.abs(v)));
  return '<figure class="wealth-parts" aria-label="'+label+'"><figcaption>Balance breakdown</figcaption>'+
    parts.map(([name,v])=>{
      const bar=Number.isFinite(v)?'<svg aria-hidden="true" width="100%" height="5"><rect width="'+
        100*Math.abs(v)/max+'%" height="5" rx="2" fill="'+(v<0?'var(--dc-muted)':'var(--dc-accent)')+'"/></svg>':'';
      return '<div class="flex"><small>'+escape(name)+'</small><b>'+(bar?precise(v):'Missing')+'</b></div>'+bar;
    }).join('')+'</figure>';
}

function netWorthCard(records, sample, url, data) {
  if (sample) {
    const wealth = sample.history.at(-1)[1];
    return '<section class="today-card wealth" id="net-worth"><div class="flex"><a href="' + url('/?tab=plan#balance') + '">Net worth</a><small>12 months</small></div>' +
      '<div class="sum">' + moneyCents(wealth) + '</div><div class="change"><span class="gain">' + icon('arrow') +
      signed(wealth - sample.history[0][1]) + '</span><small>Estimate · fictional sample · card balance subtracted</small></div>' + trend(sample.history,false,'Net worth',true) + '</section>';
  }
  const sheet=position(records,null,data);
  const total=sheet.worth??sheet.estimate;
  const series=worthSeries(sheet,data);
  const label=total==null?'Incomplete balances':sheet.worth==null?'Partial estimate':'';
  const chart=series.history.length?trend(series.history,true,'Estimated net worth',true):
    total==null?'<p>'+escape(sheet.note)+'</p>':
    '<figure class="plot" aria-label="One net worth estimate"><svg viewBox="0 0 320 112" aria-hidden="true">'+
    '<path d="M0 28H320M0 56H320M0 84H320" stroke="currentColor" opacity=".12"/>'+
    '<circle cx="312" cy="56" r="5" fill="var(--dc-accent)"/></svg><figcaption>First estimate · '+formatDate(series.history[0]?.[0]??sheet.stamp)+'</figcaption></figure>';
  return '<section class="today-card wealth" id="net-worth"><div class="flex"><a href="'+url('/?tab=plan#balance')+'">Net worth ›</a><small>12 months'+(label?' · '+label:'')+'</small></div>'+
    (total==null?'':'<div class="sum">'+amount(total)+'</div>')+chart+
    (series.estimated?'<small>Estimated from posted activity · equity and investments held fixed</small>':'')+'</section>';
}

function attentionItems(data, baseline, sample, url, now) {
  const items = [];
  const add = (label, detail, value, path) => items.push([label, detail, value, path]);
  if (sample) {
    const { low, gap } = compareTransfer(sample);
    if (gap) add('A ' + moneyCents(gap) + ' gap before payday', 'Projected low ' + formatScheduleDay(low.date) + ', below the sample floor', 'Review', '/calendar');
    const review = sample.december.filter(entry => entry.review).length;
    if (review) add(review + (review === 1 ? ' transaction' : ' transactions') + ' to review', 'Fictional sample activity', 'Review', '/?tab=money');
    // Muse finding #261-2: the Settings review count shows in the sample too.
    const inputs = reviewCount(data, baseline);
    if (inputs) add(inputs + (inputs === 1 ? ' input needs' : ' inputs need') + ' review in Settings', 'Unconfirmed or missing inputs behind the forecast', 'Review', '/inputs#needs-review');
    return items;
  }
  const flow = data.flow, current = flow ? datedPosition(data, baseline) : null;
  // Audit item 34: things that make every number less certain come first, then the review count.
  if (!(data.ledger?.rows ?? []).some(r => r.kind !== 'balance')) add('No transactions imported', 'Spending actuals and tagging are unknown until a bank or Rocket Money import', 'Fix', '/inputs#ledger');
  if (data.rentalStatus === 'stale') add('DealStack snapshot is stale', 'Property figures may be out of date', 'Review', '/inputs#dealstack');
  if (flow && flow.asset == null) add('Emergency reserve unrecorded', 'Record the balance so the gap can be worked out', 'Fix', '/inputs#reserves');
  else {
    const { low, complete } = monthlyWindow(data, baseline, now);
    if (low) add('Projected reserve gap · ' + formatMonth(monthLabel(data.asOf, low.month)), 'Below the household reserve at month-end',
      formatMoney((Math.round(low.reservedCash * 100) - Math.round(low.cash * 100)) / 100), '/calendar');
    else if (current?.reserveGap > 0) add('Emergency reserve gap', 'Still needed to reach the six-month target', formatMoney(current.reserveGap), '/inputs#reserves');
    else if (!complete && !flow) add('Cash forecast pending', 'Review the forecast dates, cash balance and reserve inputs', 'Review', '/inputs#assumptions');
  }
  if (!flow) {
    const review=reviewCount(data,baseline);
    if(review)add(review+(review===1?' input needs':' inputs need')+' review in Settings','Unconfirmed or missing inputs behind the forecast','Review','/inputs#needs-review');
    return items;
  }
  const transfers = sweepTransfers(data, baseline);
  const due = transfers.filter(t => t.status === 'due');
  if (due.length) add(due.length === 1 ? 'Transfer due · ' + due[0].name : due.length + ' transfers due', 'Move to Financial Freedom · the app doesn\'t move money', 'Review', '/decisions/payoff');
  for (const p of current?.rentals ?? []) if (p.cash < 0) add(p.name, 'Net rent below costs', formatMoney(p.cash), '/money-flow');
  const unresolved=reviewActivity(data).length;
  if(unresolved)add('Reconcile activity','Missing tags or unmatched credits',String(unresolved),'/transactions');
  const old = data.ledger?.history?.at(-1);
  const oracle = fundingEstimate(data, baseline);
  for (const [key, label, value] of [['crossing', 'Funding estimate moved', oracle?.crossing], ['fi', 'Durable independence moved', baseline.durable]])
    if (Number.isInteger(value) && value>=0 && old?.[key] && old[key] !== monthLabel(data.asOf, value)) add(label, 'Was ' + old[key] + ' at the last ledger close', monthLabel(data.asOf, value) ?? 'Unknown', '/forecast');
  if (current && old?.spending != null && old.spending !== current.normalizedSpending)
    add('Spending plan changed', 'Compared with the last review', formatMoney(current.normalizedSpending - old.spending), '/inputs#ledger');
  const planned = transfers.filter(t => t.status !== 'due' && t.status !== 'done');
  if (planned.length) add(planned.length + (planned.length === 1 ? ' planned transfer' : ' planned transfers') + ' this quarter', 'Quarterly sweeps to Financial Freedom', 'Review', '/decisions/payoff');
  const review = reviewCount(data, baseline);
  if (review) add(review + (review === 1 ? ' input needs' : ' inputs need') + ' review in Settings', 'Unconfirmed or missing inputs behind the forecast', 'Review', '/inputs#needs-review');
  return items;
}

// The same count Settings shows in "Needs review", so the two screens agree.
export function reviewCount(data, baseline) {
  const pending = (data.spending ?? []).filter(row => row.review === 'pending').length;
  return pending + dedupeReview((baseline?.confidence?.issues ?? []).filter(i => !i.estimated)).length;
}

export function needsAttention(data, baseline, sample, url, now) {
  const items = attentionItems(data, baseline, sample, url, now).slice(0,3);
  return '<section class="today-card attention" id="needs-attention"><h2 class="eyebrow">Needs attention · '+items.length+'</h2>'+
    items.map(([label,,value,path])=>row(label,'',value,url(path))).join('')+'</section>';
}

function todayView({data,baseline,records,sample,url,banking}){
  const ledger=moneyData(data,sample);
  const a=performance(ledger,scope(data,sample).current);
  const f=coverageFacts(data,baseline);
  const pct=Number.isFinite(f?.coverage)?formatPercent(f.coverage)+(f.partial?' · partial':''):'Review spending inputs';
  const allocation=a.amount('allocation');
  const note=a.incomplete?'Before allocations · incomplete tags or unmatched credits':!a.available?'No posted activity':
    'Before allocations'+(allocation==null?' · payoff transfer unconfirmed':' · '+amount(-allocation)+' to payoff fund');
  return '<div class="v-today" data-statement>'+briefing('How am I doing?',todayAnswer(a))+netWorthCard(records,sample,url,ledger)+
    row('Free cash flow',note,amount(a.amount('free')),url('/?tab=plan#profit'))+
    '<section class="v-cover"><a href="'+url('/?tab=plan#replacement')+'">Income replacement ›</a>'+coverageRing(f?.coverage)+
    '<h2>'+escape(pct)+'</h2><p>Rentals, basement and distributions as a share of household spending.</p>'+
    (f?.partial?'<small>Missing '+escape(f.missing.join(', '))+'</small>':'')+(f?.costGaps?.length?'<a href="'+url('/?tab=plan#replacement')+'"><small>Review cost assumptions ›</small></a>':'')+'</section>'+
    payoffLine(data,baseline,url)+needsAttention(data,baseline,sample,url)+'</div>';
}

const screens = {
  transactions: ['money', 'Transactions'],
  budget: ['plan', 'Budget'],
  spending: ['plan', 'Budget'],
  safe: ['plan', 'Safe to spend'],
  statements: ['plan', 'Statements'],
  calendar: ['plan', 'Timeline', '', [], '']
};

// The Money screens read one ledger: the household's own, or the fictional sample in UAT.
// Muse finding #266-2: the fictional sample only has December, so the calendar can't show what
// repeats. For the calendar only, the sample's recurring rows are repeated in the two months before.
export function sampleHistory(ledger) {
  const rows = ledger?.ledger?.rows ?? [];
  const back = (date, n) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 10); };
  const recurring = rows.filter(r => r.kind !== 'review' && !String(r.id).startsWith('sample-hist'));
  const extra = [1, 2].flatMap(n => recurring.map(r => ({ ...r, id: 'sample-hist' + n + '-' + r.id, date: back(r.date, n) })));
  return { ...ledger, ledger: { ...ledger.ledger, rows: [...extra, ...rows] } };
}
export const moneyData = (data, sample) => sample ? sampleLedger(sample, data) : data;

export function todayStamp(data,records,sample){
  const valid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  const day=d=>String(d??'').slice(0,10);
  const observations=(data.ledger?.observations??[]).map(o=>valid(day(o.asOf))?day(o.asOf):day(o.retrievedAt)).filter(valid);
  const fallback=[day(records?.effectiveDate),day(data.snapshotAsOf),...(data.ledger?.rows??[]).filter(r=>!r.pending).map(r=>day(r.date))].filter(valid);
  const stamp=sample?day(sample.history?.at(-1)?.[0]):observations.sort().at(-1)??fallback.sort().at(-1);
  if(!valid(stamp))return '';
  const [year,month,date]=stamp.split('-');
  return '<time class="today-as-of" datetime="'+stamp+'">as of '+Number(month)+'/'+date+'/'+year+'</time>';
}

export function alfredReview({ base, tab, screen, params, stub, data, sample, signedIn }) {
  if (Object.hasOwn(screens, screen ?? '')) return screenReview({ base, screen, params, stub, data, sample, signedIn });
  const active = Object.hasOwn(tabs, tab ?? '') ? tab : 'today';
  const url = path => pageUrl(base, path);
  const href = key => url('/?tab=' + key);
  const records = stub.masterData();
  // The sample ledger and the existing fictional planning inputs use different snapshots.
  const forecastResult = active === 'plan'
    ? evaluate(data, null, Object.values(stub.decisions?.()?.entries ?? {}))
    : active === 'today' ? evaluate(data) : null;
  const banking=Boolean(signedIn && !sample && stub.bank);
  const view = active === 'today' ? todayView({ data, baseline: forecastResult.baseline, records: sample ? null : records, sample, url, banking }) :
    active === 'money' ? moneyBrief(data,sample)+'<div class="money">' + accountsScreen({ data, sample, records: sample ? null : records, url, banking }) + '</div><div id="account-tools"></div>' : planView(data, forecastResult, sample, url, params, sample?null:records, banking);
  const name = tabs[active][0];
  const content = '<div class="mast"><h1>' + name + '</h1>' + todayStamp(data,records,sample) + '<span id="mode">' +
    (sample ? (base==='/personal-cfo/'?'Demo':'Fictional UAT') : '') + '</span></div>' + view;
  return alfredShell({base,active,sub:active==='today'?null:active==='money'?'accounts':'plan',signedIn,sample,content});
}

function screenReview({ base, screen, params, stub, data, sample, signedIn }) {
  const [active, name, purpose, links, task] = screens[screen];
  const url = path => pageUrl(base, path);
  const mast = '<div class="mast"><h1>' + escape(name) + '</h1>' + todayStamp(data,stub.masterData(),sample) + '<span id="mode">' + (sample ? (base==='/personal-cfo/'?'Demo':'Fictional UAT') : '') + '</span></div>';
  const ledger = moneyData(data, sample);
  let result; const baseline = () => result ??= evaluate(data).baseline;
  const body = screen === 'calendar' ? '<a class="quiet-link" href="'+url('/calendar?section=forecast')+'">Forecast scenarios</a>' + calendarGrid(sample ? sampleHistory(ledger) : ledger, { forecastRows:monthlyWindow(data,baseline()).rows, asOf:data.asOf, month: params?.get('m'), today: data.flow?.today ?? new Date().toISOString().slice(0, 10), url }) +
      // Muse finding #266-1: the 60-month forecast is open under the grid, not tucked away.
      '<details class="cal-forecast" open><summary>Month by month · cash forecast</summary><p class="extra">The grid above shows posted transactions. The forecast below shows month-end balances, which stay pending until opening balances are recorded.</p>' + monthlyCalendar(data, baseline(), url) + '</details>' :
    screen === 'transactions' ? (['line','report','budget','category'].some(k=>params?.has(k))||['rules','hidden'].includes(params?.get('view'))?'':moneyBrief(data,sample))+transactionsScreen({ data: ledger, url, params, signedIn }) :
    screen === 'budget' || screen === 'spending' ? budgetWorkspace({data,ledger,baseline:baseline(),url,sample,params,signedIn:signedIn && !sample && Boolean(stub?.saveLedger)}) :
    screen === 'statements' ? statementsScreen({ data:ledger, baseline:baseline(), records:sample?null:stub.masterData(), sample, url, params }) :
    screen === 'safe' ? safeScreen({ data, baseline: baseline(), sample, url, compare: compareTransfer }) :
    '<section class="book pending-screen"><h2>Coming next</h2><p>' + escape(purpose) + '</p><p class="copy">This screen is being built (' +
    escape(task) + '). Nothing here is estimated or filled in yet.</p><div class="shortcuts">' +
    links.map(([label, path]) => row(label, 'Where this lives today', '', url(path))).join('') + '</div></section>';
  return alfredShell({ base, active, sub: screen==='spending'?'budget':screen, signedIn, sample, content: mast + '<div class="money' + (screen === 'transactions' || screen === 'calendar' ? ' one-col' : '') + '">' + body + '</div>' });
}

// Pinned under the toolbar on Money and Plan screens only (builder package §4).
function subNav(url, active, sub) {
  const items = sub==='settings'?null:subnav[active];
  if (!items) return '';
  return '<div class="subnav-bar"><div class="subnav" role="navigation" aria-label="' + tabs[active][0] + ' sections">' + items.map(([key, label, path]) =>
    '<a href="' + escape(url(path)) + '"' + (key === sub ? ' aria-current="page"' : '') + '>' + label + '</a>').join('') + '</div></div>';
}

// Audit item 36: the static page shows the same shell (toolbar, theme, sub-tabs, nav) while data
// loads, so nothing flashes bare. Only the content area says it's loading.
export function loadingShell({ base, path, title, placement }) {
  const [active, sub] = placement[path] ?? (path === '/' ? ['today'] : ['plan']);
  const html = alfredShell({ base, active, sub, signedIn: 'loading', content: '<h1>' + escape(title) + '</h1><p role="status">Loading ' + escape(title) + '…</p><div class="placeholder" aria-hidden="true"></div><noscript>Personal CFO requires JavaScript.</noscript>' });
  return html.replace('<main id="main">', '<main id="main" class="loading" data-route="' + escape(path) + '">');
}

export function alfredShell({base,active,sub,signedIn,sample,content=''}) {
  const url = path => pageUrl(base, path);
  const href = key => url('/?tab=' + key);
  const contextTopic=sub==='budget'||sub==='transactions'||sub==='statements'?'spending':
    sub==='accounts'||sub==='calendar'||sub==='safe'?'cash':active==='plan'?'decision':'coverage';
  const start = symbols + '<a class="skip" href="#main">Skip to briefing</a><header><div class="bar"><a class="home" href="' +
    escape(alfredHome) + '">' + icon('home') + 'Home</a><a class="brand" href="' + href('today') +
    '">Personal CFO</a><a class="icon settings-link" aria-label="Settings" title="Settings" href="' + url('/settings') + '">⚙</a><button id="theme"  class="icon" aria-label="Switch theme">' + icon('sun') + '</button>' +
    // Audit item 36: while loading, hold the sign-out spot so the toolbar doesn't jump.
    (signedIn === 'loading' ? '<span class="auth-pending" aria-hidden="true">Sign out</span>' : signedIn ? '<button type="button" data-sign-out>Sign out</button>' : '<a href="' + url('/sign-in') + '">Sign in</a>') + '</div></header>' +
    subNav(url, active, sub) + '<div class="frame">' +
    '<nav aria-label="Personal CFO">' + Object.entries(tabs).map(([key, [text, svg]]) => '<a href="' + href(key) + '"' +
    (key === active ? ' aria-current="page"' : '') + '>' + icon(svg) + text + '</a>').join('') +
    '<button class="ask" type="button" aria-haspopup="dialog" aria-controls="ask-alfred" data-alfred-ask>' + icon('alfred') + 'Ask Alfred</button></nav><main id="main">';
  return start + content + '</main></div>' +
    '<dialog id="ask-alfred" aria-labelledby="alfred-title"><div class="cap"><button class="icon" data-alfred-close aria-label="Close">' +
    icon('close') + '</button></div><div class="alfred-questions"><h2 id="alfred-title">Ask Alfred</h2>' +
    '<p class="copy">' + (sample ? 'Answers from fictional records only' : 'Answers from your saved data only') + ' · Read-only answers</p>' +
    '<form data-alfred-question><label for="alfred-question">Ask about your plan</label><div class="question-input">' +
    '<input id="alfred-question" name="question" type="text" maxlength="240" autocomplete="off" required placeholder="What is my independence date?">' +
    '<button type="submit" aria-label="Show answer">' + icon('go') + '</button></div></form>' +
    '<div class="suggested-questions" aria-label="Suggested questions">' +
    Object.entries(topics).sort(([a],[b])=>Number(b===contextTopic)-Number(a===contextTopic)).map(([key, title]) => '<button type="button" data-answer-topic="' + key + '">' + escape(title) + '</button>').join('') +
    '</div><div class="alfred-answer" role="status" aria-live="polite" aria-atomic="true" data-alfred-answer></div></div></dialog>';
}

function bindAlfredQuestions(document, { base, data, stub, sample }) {
  let forecast;
  const dialog = document.getElementById('ask-alfred');
  const form = dialog.querySelector('[data-alfred-question]');
  const output = dialog.querySelector('[data-alfred-answer]');
  const url = path => pageUrl(base, path);
  const node = (tag, value) => {
    const element = document.createElement(tag);
    element.textContent = value;
    return element;
  };
  function render(result, multi) {
    output.append(node(multi ? 'h3' : 'h3', result.title));
    // Audit item 24: same metadata on every answer: forecast, as-of month, destination.
    if (result.basis) {
      const basis = node('p', result.basis);
      basis.className = 'sub';
      output.append(basis);
    }
    output.append(node('p', result.explanation));
    if (result.facts.length) {
      const facts = document.createElement('dl');
      for (const [label, value] of result.facts) {
        const row = document.createElement('div');
        row.append(node('dt', label), node('dd', value));
        facts.append(row);
      }
      output.append(facts);
    }
    if (result.sources.length) {
      output.append(node('h4', 'Sources'));
      const sources = node('ul', '');
      for (const { label, href } of result.sources) {
        const link = node('a', label);
        link.href = href;
        const item = node('li', '');
        item.append(link);
        sources.append(item);
      }
      output.append(sources);
    }
  }
  function answer(topics) {
    // Reuse the records the authenticated router has already loaded. No external
    // search, model call, browser storage, or additional data access is needed.
    const list = (Array.isArray(topics) ? topics : [topics]);
    if (list.some(t => t && t !== 'cash')) forecast ??= evaluate(data, null, Object.values(stub.decisions?.()?.entries ?? {}));
    const context = { data:moneyData(data,sample), forecast, records: sample ? null : stub.masterData(), fictional: Boolean(sample), url, sample };
    output.replaceChildren();
    if (!list.length || !list[0]) render(answerWithMeta(null, context), false);
    else {
      if (list.length > 1) output.append(node('p', 'Your question has ' + list.length + ' parts. Each is answered below.'));
      for (const topic of list) render(answerWithMeta(topic, context), list.length > 1);
    }
    const follow = node('button','Ask a follow-up');
    follow.type='button';
    follow.onclick=()=>{form.elements.question.focus();form.elements.question.select();};
    output.append(follow);
    if(document.activeElement!==form.elements.question)output.scrollIntoView({ block: 'nearest' });
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    answer(classifyQuestions(form.elements.question.value));
  });
  for (const button of dialog.querySelectorAll('[data-answer-topic]')) {
    button.onclick = () => answer(button.dataset.answerTopic);
  }
}

export function bindAlfred(document, { base, data, stub, sample }) {
  // Desktop wireframes put the sub-navigation under the page title instead of under
  // the toolbar. CSS shows one copy per width, so only one is ever in the page outline.
  document.querySelector('[data-property]')?.addEventListener('change',event=>location.assign(event.target.value));
  const calendar=document.querySelector('#month-calendar');
  calendar?.addEventListener('click',event=>{
    const day=event.target.closest('a.cal-day');
    if(!day||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    const detail=calendar.querySelector(day.hash);
    if(!detail)return;
    event.preventDefault();
    for(const item of calendar.querySelectorAll('a.cal-day'))item.setAttribute('aria-expanded',String(item===day));
    for(const panel of calendar.querySelectorAll('.cal-agenda-day,.month-end'))panel.hidden=panel!==detail;
    detail.classList.add('selected-day');
    detail.hidden=false;
    detail.setAttribute('aria-live','polite');
  });
  const heading = document.querySelector('main .screen-head h1');
  if (heading && !heading.parentElement.querySelector('.today-as-of')) {
    heading.insertAdjacentHTML('afterend',todayStamp(data,stub.masterData(),sample));
  }
  const pinned = document.querySelector('.subnav-bar .subnav');
  const head = document.querySelector('main .mast, main .screen-head');
  if (pinned && head && !document.querySelector('.subnav.inline')) {
    const inline = pinned.cloneNode(true);
    inline.classList.add('inline');
    head.after(inline);
  }
  const dialog = document.getElementById('ask-alfred');
  const ask = document.querySelector('[data-alfred-ask]');
  ask.onclick = () => {
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('input').focus();
    if(!dialog.querySelector('[data-alfred-answer]').childElementCount)
      dialog.querySelector('[data-answer-topic]')?.click();
  };
  dialog.querySelector('[data-alfred-close]').onclick = () => dialog.close();
  dialog.onclose = () => ask.focus();
  bindAlfredQuestions(document, { base, data, stub, sample });
  bindTheme(document);
  const search = document.querySelector('[data-ledger-search]');
  if (search) search.oninput = () => {
    const matches = [...document.querySelectorAll('[data-transaction]')].filter(item => {
      item.hidden = !item.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
      return !item.hidden;
    });
    document.querySelector('[data-empty]').hidden = matches.length > 0;
  };
  const result = document.querySelector('[data-result]');
  if (!result || !sample) return;
  const checkbox = document.querySelector('[data-late]');
  const buttons = document.querySelectorAll('[data-protect]');
  let protect = false;
  function refresh() {
    const { entries, low, gap } = compareTransfer(sample, { late: checkbox.checked, protect });
    result.innerHTML = '<span class="sub">' + (protect || checkbox.checked ? 'Hypothetical' : 'Forecast') + ' · ' +
      formatScheduleDay(low.date) + ' low</span><b>' + moneyCents(low.balance) + '</b><span class="' +
      (gap ? 'warning' : 'quiet') + '">' + (gap ? moneyCents(gap) + ' below your ' + moneyCents(sample.floor ?? 300000) + ' floor' :
        'At your ' + moneyCents(sample.floor ?? 300000) + ' floor · No extra cushion') + '</span>';
    document.querySelector('[data-calendar]').innerHTML = entries.map(entry => '<div><dt>' +
      formatScheduleDay(entry.date) + ' · ' + attr(entry.category) + '<br><small>' + signed(entry.amount) +
      '</small></dt><dd>' + moneyCents(entry.balance) + '</dd></div>').join('');
    for (const button of buttons) button.setAttribute('aria-pressed', String((button.dataset.protect === 'yes') === protect));
  }
  checkbox.onchange = refresh;
  for (const button of buttons) button.onclick = () => {
    protect = button.dataset.protect === 'yes';
    refresh();
  };
  refresh();
}


export function bindTheme(document){
  const theme = document.querySelector('#theme');
  function setTheme(next) {
    document.documentElement.dataset.theme = next;
    theme.setAttribute('aria-label', next === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    // The icon shows the mode you would switch to: sun while dark, moon while light (#251).
    theme.innerHTML = icon(next === 'dark' ? 'sun' : 'moon');
  }
  let preferred = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  try { preferred = localStorage.getItem('dc-theme') === 'light' ? 'light' : localStorage.getItem('dc-theme') === 'dark' ? 'dark' : preferred; } catch {}
  setTheme(preferred);
  window.addEventListener('storage',event=>{
    if(event.key==='dc-theme' && ['dark','light'].includes(event.newValue)) setTheme(event.newValue);
  });
  theme.onclick = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try { localStorage.setItem('dc-theme', next); } catch {}
  };
}
