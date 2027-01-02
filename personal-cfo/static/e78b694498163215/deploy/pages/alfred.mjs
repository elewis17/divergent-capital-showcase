import {isBillsCategory} from '../../src/money.mjs';
import {scope,performance,position,profitBudget,planBudget,periodChoices,checkingStart,balancesAt,yearStart,worthSeries,connectedPosition,projection,monthAt} from '../../src/performance.mjs';
import { householdPlan, periodActivity, reviewActivity } from '../../src/money.mjs';
import { calendarGrid } from './calendar-grid.mjs';
import { payoffFacts, COVERAGE_DEFINITION, calendarEvents, closeNote, coverageFacts, extrapolated, EXTRAPOLATED } from '../../src/plan-facts.mjs';
import { datedPosition, cashSplit, evaluate, monthLabel, sweepTransfers } from '../../src/engine.mjs';
import { formatDate, formatMoney, formatMonth, formatPercent } from '../../src/format.mjs';
import { alfredHome } from '../../src/environment.mjs';
import { dedupeReview } from '../../src/views.mjs';
import { payoffBridge as fundingEstimate } from '../../src/engine.mjs';
import { answerWithMeta, classifyQuestions, independenceFacts, topics } from './alfred-answers.mjs';
import { symbols } from './alfred-icons.mjs';
import { pageUrl, subnav } from './routes.mjs';
import { costDetails, accountsScreen, budgetWorkspace, safeScreen, sampleLedger, statementsScreen, spendingScreen, transactionsScreen } from './money-screens.mjs';
import {calendarView, calendarCategoryView, monthlyBudgetView, sharedMoneyView, bindV14Money} from './v14-money.mjs';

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
    url(data.flow&&data.flow.asset==null?'/inputs#ledger':low || complete ? '/calendar?section=cash' : data.flow?'/inputs#ledger':'/inputs#assumptions') + '"><span class="label">' +
    icon('clock') + (baseline.provisional ? 'Provisional · ' : '') + 'Monthly forecast' + icon('go') +
    '</span><span class="lead">' + escape(title) + '</span><span class="copy">' + escape(copy) + '</span></a>';
}

export function monthlyCalendar(data, baseline, url, now) {
  const { rows, low, complete } = monthlyWindow(data, baseline, now);
  const heading = data.flow && data.flow.asset==null ? 'Emergency reserve · Unrecorded. Review the emergency balance to calculate the gap.' : data.flow?.missingClose?.length?'Forecast pending · record '+data.flow.missingClose.join(' and '):data.flow?.partial?'Mid-month statements need remaining transactions before forecasting':low ? 'First projected reserve shortfall · ' + formatMonth(monthLabel(data.asOf, low.month))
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
    '</p>' + (data.flow?.fromClose ? '<p class="extra">' + escape(closeNote(data)) + '</p>' : '') + '<p class="extra">' + (baseline.provisional ? 'Provisional · ' : '') +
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
    const partial=report.postedSubtotal('free');
    if(Number.isFinite(partial))return 'Provisional free cash flow is '+precise(partial)+' this month before allocations, excluding '+report.unresolved+' unresolved '+(report.unresolved===1?'transaction':'transactions')+'.';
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

export function payoffDates(today,facts,history=[],href='#payoff'){
  const now=today.slice(0,7);
  const dates=history.filter(d=>typeof d==='string'&&/^\d{4}-(0[1-9]|1[012])/.test(d)).map(d=>d.slice(0,7)).filter(d=>d<=now);
  const start=[now,...dates].sort()[0];
  const marks=[['Start',start===now?null:start],['Today',now],['Estimate',facts.projected===facts.target?null:facts.projected],['Target',facts.target]].filter(([,date])=>date&&/^\d{4}-(0[1-9]|1[012])$/.test(date));
  const index=d=>Number(d.slice(0,4))*12+Number(d.slice(5));
  const first=Math.min(...marks.map(([,d])=>index(d)));
  const duration=Math.max(1,...marks.map(([,d])=>index(d)-first));
  const x=d=>4+92*(index(d)-first)/duration;
  const label=(facts.projected&&facts.projected===facts.target?'Target + Estimate · ':'')+marks.map(([name,d])=>name+' '+formatMonth(d)).join(', ');
  return '<a class="v14-time" href="'+escape(href)+'" aria-label="'+escape(label)+'"><svg width="100%" height="120" aria-hidden="true">'+
    '<line x1="4%" x2="96%" y1="52" y2="52" stroke="currentColor" opacity=".35"/>'+
    '<line x1="'+x(start)+'%" x2="'+x(now)+'%" y1="52" y2="52" stroke="var(--dc-accent)" stroke-width="2"/>'+
    marks.map(([name,date],i)=>{
      const pos=x(date), y={Start:78,Today:99,Estimate:18,Target:119}[name];
      const color=name==='Target'?'var(--dc-gold)':name!=='Estimate'?'var(--dc-accent)':'currentColor';
      return '<line x1="'+pos+'%" x2="'+pos+'%" y1="52" y2="'+(y<52?24:y-14)+'" stroke="'+color+'" opacity=".45"/><circle cx="'+pos+'%" cy="52" r="4" fill="'+color+'"/><text x="'+pos+'%" y="'+y+'" text-anchor="'+(pos<35?'start':pos>65?'end':'middle')+'" fill="'+color+'">'+(name==='Today'?name:(name==='Start'?'':name==='Target'&&facts.target===facts.projected?'Target + Estimate · ':name+' · ')+formatMonth(date))+'</text>';
    }).join('')+'</svg></a>';
}

function payoffLine(data,baseline,url,detail=false,facts=payoffFacts(data,baseline)){
  const bridge=facts.bridge;
  const goal=facts.target?'Your target '+formatMonth(facts.target):'No target set';
  const history=[...(data.ledger?.history??[]).flatMap(h=>(h.bank??[]).filter(o=>o.name==='Financial Freedom'&&Number.isFinite(o.current)).map(o=>o.asOf)),data.flow?.fund?.date];
  const evidence=bridge?.scheduleNote?'<p>Forecast · '+amount(bridge.saved)+(data.flow.fund.dateBasis==='retrieved'?' saved · retrieved ':' saved as of ')+escape(formatDate(data.flow.fund.date))+' · '+amount(bridge.principal)+' projected loan at start</p><small>'+escape(bridge.scheduleNote)+'</small>':'';
  const estimate=facts.projectedMonth===-1?'Funded':facts.projected?formatMonth(facts.projected,{long:true}):'Check funding inputs';
  const variance=facts.monthsOff;
  const status=Number.isFinite(variance)?variance===0?'On target':Math.abs(variance)+' months '+(variance>0?'late':'early'):'Timing unconfirmed';
  return '<section class="v-pay" id="payoff"><a href="'+url('/decisions/payoff')+'">'+(detail?'Projected mortgage payoff':'Mortgage payoff estimate')+' ›</a><h2>'+escape(estimate)+'</h2>'+(facts.projectedExtrapolated?'<small>'+EXTRAPOLATED+'</small>':'')+payoffDates(data.flow?.today??new Date().toISOString(),facts,history,url('/decisions/payoff'))+'<p>'+escape(goal)+(Number.isFinite(variance)?' · '+status:'')+'</p>'+(detail?evidence:'')+(facts.pending?'<p>'+escape(facts.pending)+'</p>':'')+
    // Task #201: the summary line says whether its date counts expected bonuses.
    (!detail&&facts.projected&&facts.projectedMonth!==-1?'<p><small>'+((data.flow?.payments??[]).some(p=>p.expected&&p.date>=data.flow.today&&p.date.slice(0,7)<=facts.projected)?'Includes expected net bonus':'Excludes expected bonuses')+'</small></p>':'')+
    (detail?'<p>'+'Target funding gap · '+amount(facts.gapAtTarget)+'</p><small>'+escape([facts.bonusNote,bridge?.sweepNote,data.flow?.undatedBonus?'Bonus excluded until a payment day is recorded in Settings.':''].filter(Boolean).join(' '))+'</small>'+ (data.flow?.payments??[]).filter(p=>p.kind==='bonus'&&p.date.slice(0,7)<=facts.target&&p.date>=data.flow.today&&(!bridge?.scheduleNote||p.date.slice(0,7)>data.flow.fund.date.slice(0,7))).map(p=>'<p class="flex">'+(p.expected?'Expected bonus':'Bonus')+' · '+escape(formatDate(p.date))+'<b>'+amount(p.amount)+'</b></p>').join(''):'')+'</section>';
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
  // The stress line carries today's checking, so it keys off today's balances, not the close.
  let cash=(f?.currentAnchor??f?.anchor)===f?.start?f?.liquid:null;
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
  const choices=periodChoices(ledger,scope(data,sample).today);
  // Only a listed period can be picked. Anything else is the current month.
  if(params?.has('at')&&!choices.includes(params.get('at'))){params=new URLSearchParams(params);params.delete('at');}
  const {today,period,button,picked,property,properties,current,previous}=scope(data,sample,params);
  const thisMonth=today.slice(0,7),past=current.to<today;
  const link=(extras={},anchor='')=>{
    const query=new URLSearchParams({tab:'plan',period:button,property,at:picked,...extras});
    if(!query.get('at')||query.get('at')===thisMonth)query.delete('at');
    return url('/?'+query+anchor);
  };
  const now=performance(ledger,current,property),last=performance(ledger,previous,property);
  const missingPay=[];
  if(!property){
    const paid=new Set((now.lines.salary??[]).map(i=>i.row.date.slice(0,7)));
    for(let m=current.from.slice(0,7);m<thisMonth&&m<=current.to.slice(0,7);m=monthAt(m,1)){
      if(!paid.has(m))missingPay.push(formatMonth(m));
    }
  }
  const payNote=missingPay.length?'<p class="copy">No posted payroll for '+escape(missingPay.join(', '))+'. Check coverage before comparing totals.</p>':'';
  const controls='<div class="m-chips">'+[['month','MTD'],['quarter','QTD'],['year','YTD']].map(([k,label])=>
    // With a year picked, MTD and QTD work from its last month.
    '<a href="'+escape(link({period:k,...picked.length===4&&k!=='year'?{at:current.to.slice(0,7)}:{}}))+'"'+(period===k?' aria-current="page"':'')+'>'+label+'</a>').join('')+
    '<select data-period aria-label="Period">'+choices.map(c=>'<option value="'+escape(link({at:c}))+'"'+(c===(picked||thisMonth)?' selected':'')+'>'+c.replace('-','M')+'</option>').join('')+'</select></div>';
  const picker='<label>Property <select data-property>'+['',...properties].map(p=>'<option value="'+escape(link({property:p}))+'"'+(p===property?' selected':'')+'>'+escape(p||'All properties')+'</option>').join('')+'</select></label>';
  const start=datedPosition(data,baseline);
  const safe=property||past?null:sample?(compareTransfer(sample).low.balance-(sample.floor??300000))/100:
    !data.flow||data.flow.partial||data.flow.asset==null||data.flow.unknownReserves||!Number.isFinite(start?.opening?.cash)?null:start?.afterReserves;
  const reason=!data.flow||!Number.isFinite(start?.opening?.cash)?'Opening checking balance missing':
    data.flow.partial?'Month-end checking balance missing':start?.withheld?'Today’s checking doesn’t cover this month’s bills and reserves':data.flow.asset==null?'Emergency savings unverified':
    data.flow.unknownReserves?'Reserve balances or targets missing':'Check planned bills and transfers';
  const sheet=property||past?{}:position(records,sample,ledger);
  const then=past?balancesAt(ledger,current.to):null;
  const propertyCash=data.flow?.entries?.filter(e=>e.name===property)??[];
  const pastChecking=past?then.checking(property):null;
  const propertyBalance=property==='Basement'?'<p>Deposits go directly to Financial Freedom. No separate checking account.</p>':
    past?(Number.isFinite(pastChecking)?tableCash({value:pastChecking,date:current.to}):'<p>Checking balance for '+escape(formatDate(current.to))+' is unavailable.</p>')+
    '<small>Property equity unavailable separately.</small>':
    (propertyCash.length===1&&Number.isFinite(propertyCash[0].value)?tableCash(propertyCash[0]):'<p>No verified property checking balance.</p>')+
    '<small>Property equity unavailable separately.</small>';
  function tableCash(entry){
    return '<p class="flex">'+escape(property)+' checking <b>'+precise(entry.value)+'</b></p><small>'+escape(formatDate(entry.date))+'</small>';
  }
  const targets=Array.from({length:+current.to.slice(5,7)-Number(current.from.slice(5,7))+1},(_,i)=>profitBudget(ledger,monthAt(current.from,i),property));
  // Saved targets only, for the written answer. The table also fills gaps with averages (#420).
  const budget={profit:targets.every(Number.isFinite)?targets.reduce((a,b)=>a+b,0):null};
  // A past period uses only saved budgets and the months before it. Today's take-home and
  // Settings plan lines are not history.
  const planned=planBudget(ledger,{months:targets.map((_,i)=>monthAt(current.from,i)),today:past?current.to:today,property,
    takeHome:past?null:data.w2,currentSettings:!past});
  // Accounting style: a negative figure is shown in parentheses, with no words beside it.
  const red=text=>'<span class="neg">'+text+'</span>';
  const figures=n=>!Number.isFinite(n)?'—':n<0?red('('+formatMoney(-n)+')'):formatMoney(n);
  const budgetCell=key=>{
    const line=planned.lines[key];
    return figures(line?line.value:null);
  };
  const drill=(key,range)=>new URLSearchParams({line:key,property,period,start:range.from,end:range.to,...picked?{at:picked}:{}});
  const cell=(key,range,report)=>{
    const value=report.amount(key);
    if(key==='profit'&&value==null&&report.lines.profit?.length){
      const subtotal=report.postedProfit;
      return '<a href="'+escape(url('/transactions?'+drill(key,range)))+'">'+figures(subtotal)+'</a>';
    }
    const href=url('/transactions?'+drill(key,range));
    const partial=value==null&&report.incomplete?report.postedSubtotal(key):null;
    if(Number.isFinite(partial))return '<a href="'+escape(href)+'">'+figures(partial)+'</a>';
    return Number.isFinite(value)&&report.lines[key]?.length?'<a href="'+escape(href)+'">'+figures(value)+'</a>':figures(value);
  };
  const toDate={month:'MTD',quarter:'QTD',year:'YTD'}[period];
  // A past period is named for what it is: 2026M05, QTD 2026M05, or the year itself.
  const periodName=!past?toDate:picked.length===4?picked:(period==='month'?'':toDate+' ')+picked.replace('-','M');
  // The same number the cell shows, for the variance columns.
  const figure=(key,report)=>{
    const value=report.amount(key);
    if(key==='profit'&&value==null&&report.lines.profit?.length)return report.postedProfit;
    if(value==null&&report.incomplete){const partial=report.postedSubtotal(key);if(Number.isFinite(partial))return partial;}
    return value;
  };
  // This year less the comparison. Amounts are signed, so a plus is always the better direction.
  const variance=(actual,base,neutral)=>{
    if(!Number.isFinite(actual)||!Number.isFinite(base))return '<td>—</td><td>—</td>';
    const diff=Math.round((actual-base)*100)/100, tone=neutral?'':diff>0?' class="gain"':diff<0?' class="loss"':'';
    const percent=base?Math.round(diff/Math.abs(base)*1000)/10:null;
    return '<td'+tone+'>'+figures(diff)+'</td><td'+tone+'>'+(percent==null?'—':percent<0?red('('+(-percent).toFixed(1)+'%)'):percent.toFixed(1)+'%')+'</td>';
  };
  const table=rows=>{
    const compare=rows.some(([,key])=>key);
    return '<table><thead><tr><th>Line</th><th>'+(compare?(past?'':'This Yr · ')+periodName:past?escape(formatDate(current.to)):'Latest')+'</th>'+(compare?'<th>Budget · '+periodName+'</th><th>vs Bud $</th><th>vs Bud %</th>':'')+'</tr></thead><tbody>'+
    rows.map(([label,key,value])=>'<tr'+(['profit','free'].includes(key)?' class="key-total"':'')+'><th scope="row">'+escape(label)+'</th><td>'+(key?cell(key,current,now):figures(value))+'</td>'+(compare?'<td>'+budgetCell(key)+'</td>'+variance(figure(key,now),planned.lines[key]?.value,key==='allocation'):'')+'</tr>').join('')+'</tbody></table>';
  };
  const span=past?'12 months before '+formatMonth(current.to.slice(0,7)):'last 12 months';
  const average=past&&!planned.months?'No earlier month has posted activity, so a line with no saved budget shows a dash.':
    'Where no budget is saved, it is the monthly average of '+(planned.months===12?'the '+span:'the '+planned.months+' of the '+span+' with posted activity')+'.';
  const began=checkingStart(ledger);
  const gap=began&&Date.parse(began)-Date.parse(current.from)>7*86400000?'Checking records start '+formatDate(began)+', so this period is incomplete. ':'';
  const note=gap+'Totals and variances leave out any transaction still waiting for your review. Budgets cover full months'+(past?'. ':', so vs Bud includes the rest of the current month. ')+average+' Variances in parentheses are unfavorable, except payoff allocation.';
  const income=[['Rent income','rent'],['Other rental expenses','expenses'],['Mortgage + escrow','mortgage'],['Repairs & maintenance','repairs'],['General & administrative','admin'],['Business profit','profit']];
  const household=[['Salary / W2','salary'],['Interest + other','other'],['Total income','income'],['Bills & utilities','bills'],['Household spending','household'],['Free cash flow','free']];
  const equity=sheet.worth??sheet.estimate;
  // Audit item 4: without a reconciled total, the estimate is partial wherever it shows (#203).
  const partialEquity=sheet.worth==null&&Number.isFinite(equity);
  // Its parts are just as partial, so each row that shows a value says so.
  const assetTotal=sheet.assets??(sheet.estimate!=null?sheet.estimate-sheet.parts[3][1]:null);
  const cardDebt=sheet.debt??(sheet.parts?.[3][1]!=null?-sheet.parts[3][1]:null);
  const partLabel=(label,value)=>sheet.worth==null&&Number.isFinite(value)?label+' · partial':label;
  const free=now.amount(property?'profit':'free');
  const provisional=now.incomplete?now.postedSubtotal('free'):null;
  const pastFigure=now.amount(property?'profit':'free');
  const pastSummary=(Number.isFinite(pastFigure)?(property?property+' cash flow':'Free cash flow')+' for '+periodName+' was '+amount(pastFigure)+(property?'.':' before allocations.'):
    !property&&Number.isFinite(provisional)?'Provisional free cash flow for '+periodName+' was '+amount(provisional)+' before allocations, excluding '+now.unresolved+' unresolved '+(now.unresolved===1?'transaction':'transactions')+'.':
    now.incomplete?'Unresolved transactions prevent a reliable total for '+periodName+'.':'No posted activity supports a total for '+periodName+'.')+
    (property?'':' Equity on '+formatDate(current.to)+' is unavailable.');
  const summary=past?pastSummary:property?performanceAnswer(now,last,budget,property,period)+' '+(now.incomplete?'Review the unresolved transactions before comparing this property.':'The statements below are scoped to '+property+'.'):
    (Number.isFinite(free)?'Free cash flow is '+amount(free)+' before allocations.':Number.isFinite(provisional)?'Provisional free cash flow is '+amount(provisional)+' before allocations, excluding '+now.unresolved+' unresolved '+(now.unresolved===1?'transaction':'transactions')+'.':now.incomplete?'Unresolved transactions prevent a reliable free cash flow total.':'No posted activity supports a free cash flow total.')+
    (Number.isFinite(equity)?(partialEquity?' Equity is a partial estimate of ':' Equity is ')+amount(equity)+'.':' Equity is unavailable until balances are reconciled.')+
    (Number.isFinite(safe)?' Forecast cash after reserves is '+amount(safe)+'.'+(data.flow?.fromClose?' '+closeNote(data)+'.':''):' '+reason+' to confirm available liquidity.');
  const cashRows=[['Free cash flow','free'],['Payoff allocation','allocation'],['Unallocated','remaining']];
  const cash=table(cashRows).replace('</tbody>', '<tr><th scope="row">Bills / reserves due</th><td>Unknown</td>'+'<td>N/A</td>'.repeat(3)+'</tr><tr id="safe"><th scope="row">Safe to spend</th><td>'+(past?'—':'<a href="'+url('/safe')+'">Review ›</a>')+'</td>'+'<td>N/A</td>'.repeat(3)+'</tr></tbody>');
  const decisions=[['Extra principal / month','/decisions/payoff'],['New rental','/decisions?type=acquire&edit=1'],['Invest today','/decisions?type=lump&edit=1'],['Compare to baseline','/decisions']];
  return '<div class="v-plan" data-statement>'+controls+briefing('How am I doing?',summary)+
    '<section id="profit"><h3>Profit &amp; loss</h3>'+picker+payNote+table([...income,...property?[]:household])+
    '<small>Posted through '+escape(formatDate(current.to))+'. A dash means no supported amount. '+note+' Bills are excluded from household spending.'+
    '</small>'+
    (now.incomplete||last.incomplete?'<p><a href="'+url('/transactions?view=review')+'">Review unresolved transactions ›</a></p>':'')+'</section>'+
    '<section id="balance"><h3>Balance sheet</h3>'+(property?propertyBalance:table([[partLabel('Assets, net of mortgages',assetTotal),null,assetTotal],[partLabel('Liabilities · cards',cardDebt),null,past?then.cards():cardDebt],[partialEquity?'Equity · partial estimate':'Equity',null,equity]])+
    (past?'<small>A dash means no balance is on record for '+escape(formatDate(current.to))+'. Today’s balances are not shown for a past period.</small><br>':''))+
    '<a href="'+url('/?tab=money&section=accounts')+'">'+escape(sheet.note||'Review accounts')+' ›</a></section>'+
    '<section id="cash"><h3>Cash flow</h3>'+(property?table([['Business profit','profit']]):cash+'<small>'+note+' Future bills and reserve commitments have no reconciled due total. Forecast cash after reserves is a balance and includes opening cash.</small>')+'</section>'+
    '<section><h3>Scenarios &amp; decisions</h3>'+decisions.map(([name,path])=>'<a class="linkrow" href="'+escape(url(path))+'">'+name+icon('next')+'</a>').join('')+'</section></div>';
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

export function worthChange(history){
  const end=history.at(-1);
  const prior=end&&history.find(([day])=>day===yearStart(end[0]));
  if(!Number.isFinite(prior?.[1])||!Number.isFinite(end?.[1]))return '<small>YoY unavailable</small>';
  const cents=end[1]-prior[1];
  const rounded=Math.sign(cents)*Math.round(Math.abs(cents)/100);
  const tone=rounded>0?'gain':rounded<0?'loss':'';
  return '<strong class="'+tone+'">'+signed(rounded===0?0:rounded*100)+' YoY</strong>';
}

function netWorthCard(records, sample, url, data) {
  if (sample) {
    const wealth = sample.history.at(-1)[1];
    return '<section class="today-card wealth" id="net-worth"><div class="flex"><a href="' + url('/?tab=plan#balance') + '">Net worth</a>'+worthChange(sample.history)+'</div>' +
      '<div class="sum">' + moneyCents(wealth) + '</div>'+trend(sample.history,false,'Net worth',true)+
      '<small>Estimate · fictional sample · card balance subtracted</small></section>';
  }
  const sheet=position(records,null,data);
  const total=sheet.worth??sheet.estimate;
  const series=worthSeries(sheet,data);
  const partial=sheet.worth==null&&total!=null;
  const note=series.anchored?(partial?sheet.note+' · ':'')+'history estimated from posted activity · everything except cash and cards held at today’s value':series.estimated?(partial?sheet.note+' · history estimated from posted activity · equity and investments held fixed':
    'Estimated from posted activity · equity and investments held fixed'+(sheet.retirementNote?' · '+sheet.retirementNote:'')):total!=null?sheet.note:'';
  const inspect=series.history.length?'<input class="worth-inspect" type="range" min="0" max="'+(series.history.length-1)+'" value="'+(series.history.length-1)+'" aria-label="Inspect net worth estimate" data-history="'+escape(JSON.stringify(series.history))+'"><output aria-live="polite"></output>':'';
  const chart=series.history.length?trend(series.history,true,'Estimated net worth',true):
    total==null?'<p>'+escape(sheet.note)+'</p><small>'+sheet.parts.filter(([,v])=>!Number.isFinite(v)).map(([name])=>escape(name)+' Missing').join(' · ')+'</small>':
    '<figure class="plot" aria-label="One net worth estimate"><svg viewBox="0 0 320 112" aria-hidden="true">'+
    '<path d="M0 28H320M0 56H320M0 84H320" stroke="currentColor" opacity=".12"/>'+
    '<circle cx="312" cy="56" r="5" fill="var(--dc-accent)"/></svg><figcaption>First estimate · '+formatDate(series.history[0]?.[0]??sheet.stamp)+'</figcaption></figure>';
  return '<section class="today-card wealth" id="net-worth"><div class="flex"><a href="'+url('/?tab=plan#balance')+'">Net worth'+(partial?' · partial':'')+' ›</a>'+(total==null?'<small>Incomplete balances</small>':worthChange(series.history))+'</div>'+
    (total==null?'':'<div class="sum">'+amount(total)+'</div>')+chart+inspect+
    (note?'<small>'+escape(note)+'</small>':'')+'</section>';
}

function attentionItems(data, baseline, sample, url, now) {
  const items = [];
  const add = (label, detail, value, path) => items.push([label, detail, value, path]);
  if (sample) {
    const { low, gap } = compareTransfer(sample);
    if (gap) add('A ' + moneyCents(gap) + ' gap before payday', 'Projected low ' + formatScheduleDay(low.date) + ', below the sample floor', 'Review', '/calendar');
    const review = sample.december.filter(entry => entry.review).length;
    if (review) add(review + (review === 1 ? ' transaction' : ' transactions') + ' to review', 'Fictional sample activity', 'Review', '/transactions?view=review');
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
      formatMoney((Math.round(low.reservedCash * 100) - Math.round(low.cash * 100)) / 100), '/calendar?section=cash');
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
    if (Number.isInteger(value) && value>=0 && old?.[key] && old[key] !== monthLabel(data.asOf, value)) add(label, 'Was ' + old[key] + ' at the last ledger close', (monthLabel(data.asOf, value) ?? 'Unknown') + (extrapolated(data, value) ? ' · ' + EXTRAPOLATED : ''), '/forecast');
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
  const items = attentionItems(data, baseline, sample, url, now);
  const render = ([label,,value,path])=>row(label,'',value,url(path));
  return '<section class="today-card attention" id="needs-attention"><h2 class="eyebrow">Needs attention · '+items.length+'</h2>'+
    items.slice(0,3).map(render).join('')+
    (items.length>3?'<details><summary>Show '+(items.length-3)+' more</summary>'+items.slice(3).map(render).join('')+'</details>':'')+'</section>';
}

function todayView({data,baseline,records,sample,url,banking}){
  const ledger=moneyData(data,sample);
  const a=performance(ledger,scope(data,sample).current);
  const f=coverageFacts(data,baseline);
  const pct=Number.isFinite(f?.coverage)?Math.round(f.coverage*100)+'%':'Review spending inputs';
  const allocation=a.amount('allocation');
  const partial=a.incomplete?a.postedSubtotal('free'):null;
  const note=Number.isFinite(partial)?'Provisional · before allocations · '+a.unresolved+' unresolved':a.incomplete?'Before allocations · incomplete tags or unmatched credits':!a.available?'No posted activity':
    'Before allocations'+(allocation==null?' · payoff transfer unconfirmed':' · '+amount(-allocation)+' to payoff fund');
  return '<div class="v-today" data-statement>'+briefing('How am I doing?',todayAnswer(a))+netWorthCard(records,sample,url,ledger)+
    row('Free cash flow',note,amount(a.amount('free')??partial),url('/?tab=plan#profit'))+
    '<section class="v-cover"><a href="'+url('/forecast')+'">Income replacement ›</a>'+'<div class="v14-ring">'+coverageRing(f?.coverage)+
    '<h2>'+escape(pct)+'</h2></div><p>Rentals + basement + distributions cover '+(Number.isFinite(f?.coverage)?escape(pct)+' of ':'')+'total household outflows, including bills.</p>'+
    (f?.partial?'<small>Partial · Missing '+escape(f.missing.join(', '))+'</small>':'')+(f?.costGaps?.length?'<a href="'+url('/forecast')+'"><small>Provisional · Review cost assumptions ›</small></a>':'')+'</section>'+
    payoffLine(data,baseline,url)+needsAttention(data,baseline,sample,url)+'</div>';
}

const screens = {
  accounts: ['money', 'Money'],
  transactions: ['money', 'Money'],
  budget: ['money', 'Money'],
  spending: ['money', 'Money'],
  safe: ['plan', 'Safe to spend'],
  statements: ['plan', 'Statements'],
  calendar: ['money', 'Money', '', [], '']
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
  return '<time class="today-as-of" datetime="'+stamp+'">as of '+formatDate(stamp)+'</time>';
}

export function alfredReview({ base, tab, screen, params, stub, data, sample, signedIn }) {
  if (Object.hasOwn(screens, screen ?? '')) return screenReview({ base, screen, params, stub, data, sample, signedIn });
  const active = Object.hasOwn(tabs, tab ?? '') ? tab : 'today';
  if (active === 'money') return screenReview({base,screen:params?.get('section')==='calendar'||params?.has('m')&&!params?.has('section')?'calendar':'accounts',params,stub,data,sample,signedIn});
  const url = path => pageUrl(base, path);
  const href = key => url(key==='money'?'/calendar':'/?tab=' + key);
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
    (sample ? (base==='/personal-cfo/'?'Demo':'Fictional UAT') : '') + '</span></div>' + (active==='today' ? greeting(stub) : '') + view;
  return alfredShell({base,active,sub:active==='today'?null:active==='money'?'accounts':'plan',signedIn,sample,content});
}

// Task #168: Today greets by the display name in Settings > Profile + household.
// The signed-out demo's profile is its fictional streamer. No name saved, no greeting.
function greeting(stub) {
  const name = stub.profile?.()?.displayName;
  return name ? '<p class="copy" data-greeting data-verbatim>Hi, ' + escape(name) + '</p>' : '';
}

function screenReview({ base, screen, params, stub, data, sample, signedIn }) {
  const [active, name, purpose, links, task] = screens[screen];
  const url = path => pageUrl(base, path);
  const mast = '<div class="mast"><h1>' + escape(name) + '</h1>' + todayStamp(data,stub.masterData(),sample) + '<span id="mode">' + (sample ? (base==='/personal-cfo/'?'Demo':'Fictional UAT') : '') + '</span></div>';
  const ledger = moneyData(data, sample);
  let result; const baseline = () => result ??= evaluate(data).baseline;
  const today = data.flow?.today ?? new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(new Date());
  const report=()=>budgetWorkspace({data,ledger,baseline:baseline(),url,sample,params,signedIn:signedIn && !sample && Boolean(stub?.saveLedger)});
  const body = screen === 'calendar' ? calendarView({data:ledger,today,url,params}) :
    screen === 'transactions' && params?.get('view') === 'rules' && params?.get('tool') === 'categories' ? calendarCategoryView(ledger,url,params) :
    screen === 'transactions' || screen === 'accounts' ? sharedMoneyView({data:ledger,url,params,signedIn,focus:screen,records:sample?null:stub.masterData(),sample}) :
    // Keep existing report links usable, including business profit target editing.
    screen==='spending' || screen==='budget' && params?.get('scope')==='business' ? report() :
    screen==='budget' ? monthlyBudgetView({data:ledger,today,url,params})+
      (params?.get('category') || params?.get('m') && params.get('m')!==today.slice(0,7)?'':
       '<details class="brief"><summary>Monthly plan and bills</summary>'+report()+'</details>') :
    screen === 'statements' ? statementsScreen({ data:ledger, baseline:baseline(), records:sample?null:stub.masterData(), sample, url, params }) :
    screen === 'safe' ? safeScreen({ data, baseline: baseline(), sample, url, compare: compareTransfer }) :
    '<section class="book pending-screen"><h2>Coming next</h2><p>' + escape(purpose) + '</p><p class="copy">This screen is being built (' +
    escape(task) + '). Nothing here is estimated or filled in yet.</p><div class="shortcuts">' +
    links.map(([label, path]) => row(label, 'Where this lives today', '', url(path))).join('') + '</div></section>';
  return alfredShell({ base, active, sub: screen==='spending'?'budget':screen, signedIn, sample, content: mast + '<div class="v14-money">' + body + '</div>' });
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
  const href = key => url(key==='money'?'/calendar':'/?tab=' + key);
  const contextTopic=sub==='budget'||sub==='transactions'||sub==='statements'?'spending':
    sub==='accounts'||sub==='calendar'||sub==='safe'?'cash':active==='plan'?'decision':'coverage';
  const start = symbols + '<a class="skip" href="#main">Skip to briefing</a><header><div class="bar"><a class="home" href="' +
    escape(alfredHome) + '">' + icon('home') + 'Home</a><a class="brand" href="' + href('today') +
    '">Personal CFO</a><a class="icon settings-link" aria-label="Settings" title="Settings" href="' + url('/settings') + '">⚙</a><button id="theme"  class="icon" aria-label="Switch theme">' + icon('sun') + '</button>' +
    // Audit item 36: while loading, hold the sign-out spot so the toolbar doesn't jump.
    (signedIn === 'loading' ? '<span class="auth-pending" aria-hidden="true">Sign out</span>' : signedIn ? '<button type="button" data-sign-out>Sign out</button>' : '<a href="' + url('/sign-in') + '">Sign in</a>') + '</div></header>' +
    '<div class="frame">' +
    '<nav aria-label="Personal CFO">' + Object.entries(tabs).map(([key, [text, svg]]) => '<a href="' + href(key) + '"' +
    (key === active ? ' aria-current="page"' : '') + '>' + icon(svg) + text + '</a>').join('') +
    '<button class="ask" type="button" aria-haspopup="dialog" aria-controls="ask-alfred" data-alfred-ask>' + icon('alfred') + 'Ask Alfred</button></nav><main id="main">';
  const navigation = subNav(url,active,sub);
  const navigated = navigation ? content.includes('class="mast"') ? content.replace(/(<div class="mast">[\s\S]*?<\/div>)/,'$1'+navigation) : content.replace(/(<h1[^>]*>[\s\S]*?<\/h1>)/,'$1'+navigation) : content;
  return start + navigated + '</main></div>' +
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
    const title = node(multi ? 'h3' : 'h3', result.title);
    if (/^(?:Fictional · )?\(/.test(result.title)) title.className = 'neg';
    output.append(title);
    // Audit item 24: same metadata on every answer: forecast, as-of month, destination.
    for (const text of [result.qualifier, result.basis].flatMap(text => text?.split('\n') ?? [])) {
      const basis = node('p', text);
      basis.className = 'sub';
      output.append(basis);
    }
    output.append(node('p', result.explanation));
    // Task #363: an answer with a long bridge lists it in named groups, with a note under a line.
    for (const [heading, rows] of result.groups ?? []) {
      output.append(node('h4', heading));
      const list = document.createElement('dl');
      list.className = 'bridge';
      for (const [label, value, note, strong] of rows) {
        const row = document.createElement('div');
        const term = node('dt', label);
        if (note) term.append(node('small', note));
        const amount = node('dd', value);
        if (value.startsWith('(')) amount.className = 'neg';
        if (strong) row.className = 'strong';
        row.append(term, amount);
        list.append(row);
      }
      output.append(list);
    }
    if (result.facts.length && !result.groups) {
      const facts = document.createElement('dl');
      for (const [label, value] of result.facts) {
        const row = document.createElement('div');
        const amount = node('dd', value);
        if (value.startsWith('(')) amount.className = 'neg';
        row.append(node('dt', label), amount);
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
  const slider=document.querySelector('.worth-inspect');
  if(slider){
    const history=JSON.parse(slider.dataset.history);
    const inspect=()=>{
      const [day,cents]=history[slider.value];
      const label=formatDate(day)+' · '+moneyCents(cents)+' · estimate';
      slider.setAttribute('aria-valuetext',label);
      slider.nextElementSibling.textContent=label;
    };
    slider.oninput=slider.onfocus=slider.onpointerdown=inspect;
  }

  bindV14Money(document,{stub});
  // Desktop wireframes put the sub-navigation under the page title instead of under
  // the toolbar. CSS shows one copy per width, so only one is ever in the page outline.
  for(const picker of document.querySelectorAll('[data-property],[data-period]'))
    picker.addEventListener('change',event=>location.assign(event.target.value));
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
