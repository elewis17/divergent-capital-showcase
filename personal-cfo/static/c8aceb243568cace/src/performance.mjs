import {purposes} from './ledger.mjs';
import {periodActivity,periodRange,propertyNames,balanceSheet,retirementValuation,approvedCards,businessPlan,householdPlan,mortgageDebit,salaryCategory,isBillsCategory,businessExpenseLine,savedBudgets} from './money.mjs';
import {cashPools} from './plan-facts.mjs';
import {APPROVED,EXTRA} from './categories.mjs';

const finite=Number.isFinite;
export const monthAt=(date,n)=>new Date(Date.UTC(+date.slice(0,4),+date.slice(5,7)-1+n,1)).toISOString().slice(0,7);
const monthEnd=month=>new Date(Date.parse(monthAt(month,1)+'-01')-86400000).toISOString().slice(0,10);

// Task #440: `at` picks a past month (2026-05) or a year (2026). Without it the period ends today.
export function scope(data,sample,params){
  const today=sample?.history?.at(-1)?.[0]??data.flow?.today??new Date().toISOString().slice(0,10);
  const button=['quarter','year'].includes(params?.get('period'))?params.get('period'):'month';
  const at=params?.get('at')??'';
  const picked=/^\d{4}-(0[1-9]|1[0-2])$/.test(at)&&at<today.slice(0,7)||/^\d{4}$/.test(at)&&at<=today.slice(0,4)?at:'';
  const wholeYear=picked.length===4;
  // A year is the whole year, whatever button was last used. The current one runs to today.
  const period=wholeYear?'year':button;
  const end=!picked||picked===today.slice(0,4)?today:wholeYear?picked+'-12-31':monthEnd(picked);
  const names=data.propertyCashPlans?.length?data.propertyCashPlans.map(p=>p.name):propertyNames(data);
  const properties=['Basement',...new Set(names.filter(n=>n&&!/basement/i.test(n)))];
  const property=properties.includes(params?.get('property'))?params.get('property'):'';
  const current=periodRange(period,end);
  const prior=d=>monthAt(d,-12)+(d.endsWith('-02-29')?'-28':d.slice(7));
  return {today,period,button,picked,properties,property,current,
    previous:{from:prior(current.from),to:end===today?prior(end):monthEnd(monthAt(end,-12))}};
}

// Months and years that have posted activity, newest first. The current month is always offered.
export function periodChoices(data,today){
  const months=new Set([today.slice(0,7),...periodActivity(data,{from:'0000-01-01',to:today}).map(i=>i.row.date.slice(0,7))]);
  const sorted=[...months].sort().reverse();
  return [...new Set(sorted.map(m=>m.slice(0,4)))].flatMap(year=>[year,...sorted.filter(m=>m.startsWith(year))]);
}

// First posted checking activity: periods that begin well before it are incomplete.
export function checkingStart(data){
  return periodActivity(data,{from:'0000-01-01',to:'9999-12-31'})
    .filter(({row})=>['Personal','Expense','Personal & Travel'].includes(data.ledger?.bankMapping?.[row.account]??row.name))
    .map(({row})=>row.date).sort()[0]??null;
}

// A past balance counts only if it was recorded on that very day. Nothing is carried or estimated.
export function balancesAt(ledger={},date){
  const snapshots=[...ledger.history??[],ledger].reverse();
  const day=o=>String(o.asOf||o.retrievedAt||'').slice(0,10);
  return {
    checking(name){
      for(const s of snapshots){
        const saved=s.balances?.[name];
        if(saved?.date===date&&finite(saved.value))return saved.value;
        const seen=(s.bank??s.observations??[]).filter(o=>o.name===name&&day(o)===date);
        if(seen.length===1&&finite(seen[0].current))return seen[0].current;
      }
      return null;
    },
    cards(){
      for(const s of snapshots){
        const cards=approvedCards({...ledger,observations:s.bank??s.observations??[]});
        if(cards?.date===date)return cards.value;
      }
      return null;
    }
  };
}

// Each statement value and its transaction detail use the same signed rows.
export function performance(data,range,property=''){
  const activity=periodActivity(data,range);
  const lines={};
  function add(key,item){(lines[key]??=[]).push(item);}
  for(const item of activity){
    const {row,group,tag}=item;
    if(property && item.property!==property)continue;
    if(group==='business'){
      add('profit',item);
      add(row.value<0?'rent':mortgageDebit(row,tag)?'mortgage':businessExpenseLine(tag.category),item);
      if(row.value<0)add('rent:'+item.property,item);
    }else if(group==='income'&&row.value<0)add(salaryCategory(tag.category)?'salary':'other',item);
    else if(group==='spending'){
      add('spending',item);
      add(isBillsCategory(data,tag.category)?'bills':'household',item);
    }
    else if(group==='transfer'&&row.name==='Financial Freedom'&&row.value<0){
      const peers=activity.filter(i=>i.group==='transfer'&&i.row.name!==row.name&&
        Number(i.row.value)===-Number(row.value)&&Math.abs(Date.parse(row.date)-Date.parse(i.row.date))<=3*86400000);
      if(peers.length===1&&peers[0].row.name==='Personal')add('allocation',item);
    }
  }
  lines.income=[...lines.salary??[],...lines.other??[],...lines.profit??[]];
  lines.free=[...lines.income,...lines.spending??[]];
  lines.remaining=[...lines.free,...lines.allocation??[]];
  const unresolved=activity.filter(i=>i.group==='review'||i.group==='credit'||!finite(Number(i.row.value))||i.row.value==null).length;
  const incomplete=unresolved>0;
  const available=!!lines.free.length;
  function amount(key){
    if(!available||incomplete&&(!lines[key]?.length||['income','free','remaining','profit'].includes(key))||property&&['allocation','remaining','salary','other','spending'].includes(key))return null;
    if(key==='profit')return postedProfit;
    const list=lines[key]??[];
    if(!list.length&&!['profit','income','free','remaining'].includes(key))return null;
    if(key==='remaining'&&!lines.allocation)return null;
    return list.reduce((sum,i)=>sum+(lines.allocation?.includes(i)?1:-1)*Math.round(Number(i.row.value)*100),0)/100;
  }
  const postedProfit=lines.profit?.length?lines.profit.reduce((n,i)=>n-Math.round(i.row.value*100),0)/100:null;
  // A categorized subtotal is not a complete statement or spendable cash.
  // Never include unresolved rows or manufacture zero when no supporting rows exist.
  const postedSubtotal=key=>{
    const list=lines[key];
    if(property||!['free','income'].includes(key)||!list?.length||
      !list.every(({row})=>row.value!=null&&finite(Number(row.value))))return null;
    return list.reduce((n,{row})=>n-Math.round(Number(row.value)*100),0)/100;
  };
  return {lines,amount,incomplete,unresolved,available,postedProfit,postedSubtotal};
}

export function profitBudget(data,month,property=''){
  const value=data.ledger?.profitBudgets?.[month]?.[property||'all'];
  return finite(value)?value:null;
}

// Task #420: the Plan screen's Budget column, worked out when the screen is shown. Nothing is saved.
// Saved targets and take-home come first. Anything without one is the monthly average of the
// last 12 months that have posted activity, and is flagged so the screen can say so.
const categoryKey=name=>String(name??'').toLowerCase().replace(/\band\b/g,'&').replace(/\s+/g,' ').trim();
export function planBudget(data,{months,today,property='',takeHome=null,currentSettings=true}){
  const history=Array.from({length:12},(_,i)=>monthAt(today,i-12)).map(month=>performance(data,
    {from:month+'-01',to:new Date(Date.parse(monthAt(month,1)+'-01')-86400000).toISOString().slice(0,10)},property))
    .filter(report=>report.lines.free.length||report.lines.allocation?.length);
  const n=history.length, count=months.length;
  const cents=(items,sign)=>items.reduce((total,{row})=>total+(finite(Number(row.value))&&row.value!=null?sign*Math.round(Number(row.value)*100):0),0);
  // parts: {cents, avg}. null cents means there is nothing to base a figure on.
  const combine=parts=>{
    if(!parts.length||parts.some(p=>p.cents==null))return null;
    const used=parts.filter(p=>p.cents!==0), avg=used.filter(p=>p.basis!=='saved').length;
    const basis=!used.length?parts[0].basis:!avg?'saved':used.every(p=>p.basis==='avg')?'avg':'part';
    return {cents:parts.reduce((total,p)=>total+p.cents,0),basis};
  };
  const average=(key,sign=-1)=>({basis:'avg',blank:!history.some(r=>r.lines[key]?.length),cents:n?Math.round(history.reduce((t,r)=>t+cents(r.lines[key]??[],sign),0)/n)*count:null});
  const out={};
  for(const key of ['rent','expenses','mortgage','repairs','admin','profit'])out[key]=average(key);
  const targets=months.map(month=>profitBudget(data,month,property));
  if(targets.every(finite))out.profit={basis:'saved',cents:targets.reduce((t,v)=>t+Math.round(v*100),0)};
  if(!property){
    out.salary=finite(takeHome)?{basis:'saved',cents:Math.round(takeHome*100)*count}:average('salary');
    out.other=average('other');
    out.allocation=average('allocation',1);

    // Spending, category by category.
    const reports=[...history,...months.map(month=>performance(data,{from:month+'-01',to:month+'-31'}))];
    const names=new Map(), spent=new Map();
    reports.forEach((report,i)=>{
      for(const {row,tag} of [...report.lines.bills??[],...report.lines.household??[]]){
        const key=categoryKey(tag.category);
        names.set(key,tag.category);
        if(i<n&&row.value!=null&&finite(Number(row.value)))spent.set(key,(spent.get(key)??0)-Math.round(Number(row.value)*100));
      }
    });
    // A Settings plan line counts only when it names a real category, so an old label can't be
    // added on top of the average of the category it was meant for.
    const known=new Set([...APPROVED,...EXTRA].map(categoryKey).concat([...names.keys()]));
    // Settings plan lines have no history, so a past period (#440) leaves them out.
    const plan=currentSettings?householdPlan(data,null):{bills:[],spending:[]};
    const planLines=[...plan.bills,...plan.spending].filter(line=>known.has(categoryKey(line.name)));
    const monthly=months.map(month=>{
      const map=new Map();
      for(const line of planLines){
        const key=categoryKey(line.name);
        map.set(key,(map.get(key)??0)+Math.round(line.amount*100));
        if(!names.has(key))names.set(key,line.name);
      }
      for(const [name,value] of Object.entries(savedBudgets(data.ledger,month))){
        if(!finite(value)||value<0)continue;
        map.set(categoryKey(name),Math.round(value*100));
        if(!names.has(categoryKey(name)))names.set(categoryKey(name),name);
      }
      return map;
    });
    const buckets={bills:[],household:[]};
    for(const [key,name] of names){
      for(const targetsForMonth of monthly){
        const target=targetsForMonth.get(key);
        buckets[isBillsCategory(data,name)?'bills':'household'].push(target!=null
          ?{basis:'saved',cents:-target}
          :{basis:'avg',cents:n?Math.round((spent.get(key)??0)/n):null});
      }
    }
    for(const [key,parts] of Object.entries(buckets))out[key]=parts.length?combine(parts):{basis:'avg',cents:n?0:null};
    const sum=keys=>combine(keys.map(key=>out[key]??{cents:null}));
    out.income=sum(['salary','other','profit']);
    out.free=sum(['income','bills','household']);
    out.remaining=sum(['free','allocation']);
  }
  for(const [key,line] of Object.entries(out))out[key]=line?.cents==null||line.blank?null:{value:line.cents/100,basis:line.basis};
  return {lines:out,months:n};
}

export function position(records,sample,data){
  const sheet=balanceSheet(records,sample,data);
  const cards=sample?sheet.liabilities.find(a=>a.label==='Cards')?.value:approvedCards(data.ledger);
  const stamp=records?.effectiveDate?.slice(0,10);
  const names=['Personal','Expense','Travel','Financial Freedom',...(data.propertyCashPlans??[]).map(p=>p.name)];
  const balances=data.flow?.entries?.filter(e=>names.includes(e.name))??[];
  const retirementAligned=!sheet.retirement || (sheet.retirement.asOf && sheet.retirement.first===stamp && sheet.retirement.last===stamp);
  const aligned=retirementAligned&&stamp&&cards?.date===stamp&&cards.basis==='as of'&&balances.length===names.length&&names.every(n=>balances.some(b=>b.name===n))&&
    balances.every(e=>finite(e.value)&&e.date===stamp&&e.dateBasis!=='retrieved')&&!data.ledger?.observations?.some(o=>o.name==='Other · review');
  const values=sheet.assets.map(a=>!sample&&a.label==='Cash'?(aligned?cashPools(data).all:null):a.value);
  const assets=values.every(finite)?values.reduce((a,b)=>a+b,0):null;
  const debt=sample?assets-sheet.netWorth:aligned?cards.value:null;
  const worth=finite(assets)&&finite(debt)?assets-debt:null;
  if(sample)return {assets,debt,worth,stamp};
  const complete=names.every(n=>balances.filter(b=>b.name===n&&finite(b.value)&&b.date).length===1);
  const cash=complete?cashPools(data).all:null;
  const parts=[['Cash',cash],...sheet.assets.slice(1).map(a=>[a.label==='Properties'?'Property equity':a.label,a.value]),['Cards',cards?-cards.value:null]];
  const estimate=stamp&&parts.every(([,v])=>finite(v))?parts.reduce((n,[,v])=>n+v,0):null;
  const other=data.ledger?.observations?.some(o=>o.name==='Other · review');
  const note=worth!=null?(sheet.retirementNote??''):!complete?'Check missing cash accounts':!cards?'Check card balances':
    !finite(estimate)?'Check investment and property records':'Partial estimate · equity and '+(sheet.retirement?'other investments':'investments')+' from '+stamp+' · latest cash and cards'+(sheet.retirementNote?' · '+sheet.retirementNote:'')+(other?' · unmapped accounts excluded':'');
  // Reuse the same asset basis only across complete, comparable bank snapshots.
  const points=new Map();
  if(finite(estimate)){
    const fixed=parts[1][1]+parts[2][1];
    for(const bank of [...(data.ledger?.history??[]).map(h=>h.bank),data.ledger?.observations]){
      if(!Array.isArray(bank))continue;
      const inputs=names.map(n=>bank.filter(o=>o.name===n));
      if(inputs.some(g=>g.length!==1||!finite(g[0].current)||!balances.some(b=>b.name===g[0].name&&data.ledger.balances?.[b.name]?.account===g[0].account&&g[0].account)))continue;
      const card=approvedCards({...data.ledger,observations:bank});
      if(!card||card.count!==cards.count||card.date.length!==10||card.date<stamp||!inputs.every(([o])=>(o.asOf||o.retrievedAt)?.slice(0,10)===card.date))continue;
      const retirement=sheet.retirement ? retirementValuation(data,records,bank) : null;
      // Never backdate a current linked balance into a historical bank snapshot.
      if(sheet.retirement && (!retirement || retirement.first!==card.date || retirement.last!==card.date))continue;
      const historicalFixed=fixed+(retirement ? retirement.value-sheet.retirement.value : 0);
      points.set(card.date,Math.round((historicalFixed+inputs.reduce((n,[o])=>n+o.current,0)-card.value)*100));
    }
  }
  const history=[...points].sort(([a],[b])=>a.localeCompare(b));
  // Accounts refresh on different days, so there may be no same-day close to plot. The headline
  // estimate still exists; remember its date so the chart can be estimated back from it.
  const current=history.at(-1)?.[1]===Math.round(estimate*100);
  let anchor=null;
  if(finite(estimate)&&!current){
    const dates=(data.ledger?.observations??[]).filter(o=>names.includes(o.name)||o.name==='Credit card')
      .map(o=>String(o.asOf||o.retrievedAt||'').slice(0,10)).filter(d=>/^\d{4}-\d\d-\d\d$/.test(d)).sort();
    if(dates.length)anchor=[dates.at(-1),Math.round(estimate*100)];
  }
  return {assets,debt,worth,stamp,estimate,note,parts,...(anchor?{anchor}:{}),retirementNote:sheet.retirementNote,history:current?history:[]};
}

export function projection(row,property){
  if(!row)return {};
  if(property){
    const r=row.rentals?.find(r=>r.name===property);
    return {profit:property==='Basement'?row.basement:r?businessPlan({rentals:[r]}).profit:null};
  }
  const b=businessPlan(row);
  const profit=b.profit-b.distributions;
  const free=[row.w2,row.investmentCash,profit,row.spending].every(finite)?row.w2+row.investmentCash+profit-row.spending:null;
  return {profit,free,safe:row.afterReserves,coverage:row.coverage};
}

// Bank balances form a separate view. Adding them to master assets could count the same money twice.
export function connectedPosition(data) {
  const {observations=[],bankMapping={},history=[]}=data.ledger??{};
  const roles=new Set(purposes(data));
  roles.delete('Other · review');
  roles.delete('Personal mortgage'); // a loan balance, not money held (#421)
  function snapshot(rows) {
    const ids=new Set(), entries=new Map();
    for(const {account,name,current,asOf,retrievedAt} of rows) {
      if(!account)continue;
      if(ids.has(account)){entries.delete(account);continue;}
      ids.add(account);
      const date=String(asOf||retrievedAt||'').slice(0,10);
      if(!roles.has(name)||!finite(current)||(bankMapping[account]&&bankMapping[account]!==name)||
        !/^\d{4}-\d\d-\d\d$/.test(date)||!finite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)continue;
      entries.set(account,{name,date,cents:Math.round(current*100)*(name==='Credit card'?-1:1)});
    }
    const dates=[...entries.values()].map(e=>e.date).sort();
    const cents=[...entries.values()].reduce((sum,e)=>sum+e.cents,0);
    return {entries,cents,first:dates[0],last:dates.at(-1)};
  }
  const now=snapshot(observations);
  const count=now.entries.size;
  const excluded=new Set([...Object.keys(bankMapping),...observations.map(o=>o.account)]).size-count;
  const groups=new Map(), points=new Map();
  for(const {name,cents} of now.entries.values())groups.set(name,(groups.get(name)??0)+cents);
  if(count&&now.first===now.last){
    for(const {bank} of history){
      if(!Array.isArray(bank)||bank.length!==count)continue;
      const past=snapshot(bank);
      if(past.first===past.last&&past.last<now.last&&[...now.entries].every(([id,e])=>past.entries.get(id)?.name===e.name))
        points.set(past.last,past.cents);
    }
    points.set(now.last,now.cents);
  }
  return {count,excluded,first:now.first,last:now.last,total:count?now.cents/100:null,
    parts:[...groups].map(([name,cents])=>[name,cents/100]),history:[...points].sort(([a],[b])=>a.localeCompare(b))};
}

export function yearStart(end){
  const date=new Date(end);
  date.setUTCFullYear(date.getUTCFullYear()-1);
  if(date.getUTCMonth()+1!==Number(end.slice(5,7)))date.setUTCDate(0);
  return date.toISOString().slice(0,10);
}

// Estimate earlier closes from the latest household snapshot. Plaid debits
// are positive on both checking and cards. Hold noncash valuations fixed.
export function worthSeries(sheet,data,ownDates=false){
  if(!sheet.history?.length){
    if(!sheet.anchor)return {history:[]};
    // The chart must not disappear. Everything that is not cash or cards is held at today's value.
    const rolled=worthSeries({history:[sheet.anchor]},data,true);
    return rolled.history.length>1?{...rolled,anchored:true}:{history:[]};
  }
  const end=sheet.history.at(-1)[0],start=yearStart(end);
  const history=sheet.history.filter(([date])=>date>=start);
  const [anchor,closing]=history[0];
  const names=new Set(['Personal','Expense','Travel','Financial Freedom','Credit card',
    ...(data.propertyCashPlans??[]).map(p=>p.name)]);
  const accounts=new Map((data.ledger?.observations??[]).filter(o=>names.has(o.name)).map(o=>[o.account,o.name]));
  const days=new Map(),ids=new Set(),reach=new Map();
  // Estimating back from mixed-date balances: activity after an account's own balance date isn't in it.
  const asOf=new Map((data.ledger?.observations??[]).map(o=>[o.account,String(o.asOf||o.retrievedAt||'').slice(0,10)]));
  for(const row of data.ledger?.rows??[]){
    if(ownDates&&row.date>asOf.get(row.account))continue;
    if(row.source!=='Plaid'||row.pending||row.kind==='balance'||!row.account||!accounts.has(row.account))continue;
    if(!reach.has(row.account)||row.date<reach.get(row.account))reach.set(row.account,row.date);
    if(row.date<start||row.date>anchor)continue;
    if(!row.id||ids.has(row.id)||!finite(row.value)||accounts.get(row.account)!==row.name||
       !/^\d{4}-\d\d-\d\d$/.test(row.date)||!finite(Date.parse(row.date)))return {history};
    ids.add(row.id);
    days.set(row.date,(days.get(row.date)??0)+Math.round(row.value*100));
  }
  const points=new Map(history);
  let cents=closing,previous=anchor,unbroken=true;
  for(const date of [...days.keys()].sort().reverse()){
    // A missing month breaks the evidence for rolling balances further back.
    if(Date.parse(previous)-Date.parse(date)>31*86400000){unbroken=false;break;}
    previous=date;
    points.set(date,cents);
    cents+=days.get(date);
  }
  // A year-on-year figure needs the balance on the same day last year. It is known only when every
  // account with activity reaches back that far; a quiet day has the balance carried to it.
  if(unbroken&&reach.size&&[...reach.values()].every(date=>date<=start)&&Date.parse(previous)-Date.parse(start)<=31*86400000&&
     !points.has(start))points.set(start,cents);
  return {history:[...points].sort(([a],[b])=>a.localeCompare(b)),estimated:points.size>history.length};
}
