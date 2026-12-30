import {purposes} from './ledger.mjs';
import {periodActivity,periodRange,propertyNames,balanceSheet,wealthAdjustments,wealthPurposes,approvedCards,businessPlan,mortgageDebit,salaryCategory,isBillsCategory,businessExpenseLine} from './money.mjs';
import {cashPools} from './plan-facts.mjs';

const finite=Number.isFinite;
export const monthAt=(date,n)=>new Date(Date.UTC(+date.slice(0,4),+date.slice(5,7)-1+n,1)).toISOString().slice(0,7);
export function scope(data,sample,params){
  const today=sample?.history?.at(-1)?.[0]??data.flow?.today??new Date().toISOString().slice(0,10);
  const period=['quarter','year'].includes(params?.get('period'))?params.get('period'):'month';
  const names=data.propertyCashPlans?.length?data.propertyCashPlans.map(p=>p.name):propertyNames(data);
  const properties=['Basement',...new Set(names.filter(n=>n&&!/basement/i.test(n)))];
  const property=properties.includes(params?.get('property'))?params.get('property'):'';
  const current=periodRange(period,today);
  const prior=d=>monthAt(d,-12)+(d.endsWith('-02-29')?'-28':d.slice(7));
  return {today,period,properties,property,current,previous:{from:prior(current.from),to:prior(today)}};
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
  const incomplete=activity.some(i=>i.group==='review'||i.group==='credit'||!finite(Number(i.row.value))||i.row.value==null);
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
  return {lines,amount,incomplete,available,postedProfit};
}

export function profitBudget(data,month,property=''){
  const value=data.ledger?.profitBudgets?.[month]?.[property||'all'];
  return finite(value)?value:null;
}

export function position(records,sample,data){
  const sheet=balanceSheet(records,sample,data);
  const cards=sample?sheet.liabilities.find(a=>a.label==='Cards')?.value:approvedCards(data.ledger);
  const stamp=records?.effectiveDate?.slice(0,10);
  const names=['Personal','Expense','Travel','Financial Freedom',...(data.propertyCashPlans??[]).map(p=>p.name)];
  const balances=data.flow?.entries?.filter(e=>names.includes(e.name))??[];
  const adjustment=sheet.adjustments;
  const other=data.ledger?.observations?.some(o=>o.name==='Other · review')||
    Object.values(data.ledger?.bankMapping??{}).some(p=>['Other · review','Personal & Travel'].includes(p));
  const aligned=adjustment?.aligned(stamp)&&stamp&&cards?.date===stamp&&cards.basis==='as of'&&balances.length===names.length&&names.every(n=>balances.some(b=>b.name===n))&&
    balances.every(e=>finite(e.value)&&e.date===stamp&&e.dateBasis!=='retrieved')&&!other;
  const addCash=value=>finite(value)?value+(adjustment?.cash??0):null;
  const values=sheet.assets.map(a=>!sample&&a.label==='Cash'?(aligned?addCash(cashPools(data).all):null):a.value);
  const assets=values.every(finite)?values.reduce((a,b)=>a+b,0):null;
  const debt=sample?assets-sheet.netWorth:aligned?cards.value+adjustment.debt:null;
  const worth=finite(assets)&&finite(debt)?assets-debt:null;
  if(sample)return {assets,debt,worth,stamp};
  const complete=names.every(n=>balances.filter(b=>b.name===n&&finite(b.value)&&b.date).length===1);
  const cash=complete?addCash(cashPools(data).all):null;
  const parts=[['Cash',cash],...sheet.assets.slice(1).map(a=>[a.label==='Properties'?'Property equity':a.label,a.value]),
    [adjustment.groups['Other liability']!==undefined?'Liabilities':'Cards',cards?-(cards.value+adjustment.debt):null]];
  const estimate=stamp&&parts.every(([,v])=>finite(v))?parts.reduce((n,[,v])=>n+v,0):null;
  const valuationNote=[sheet.retirementNote,adjustment.hasExtra?'Approved additional assets and debts on their observation dates':null,
    adjustment.missing.length?'Check missing linked '+adjustment.missing.join(', '):null,other?'unmapped accounts excluded':null].filter(Boolean).join(' · ');
  const note=worth!=null?valuationNote:!complete?'Check missing cash accounts':!cards?'Check card balances':
    !finite(estimate)?'Check investment and property records':'Partial estimate · property equity from '+stamp+' · latest cash and liabilities'+(valuationNote?' · '+valuationNote:'');
  // Each approved bank snapshot supplies its own account set and dated balances.
  // No new linked asset or debt may be rolled backwards through transaction history.
  const points=new Map(), preLink=new Map(),anchorAccounts=new Map();
  const snapshots=[...(data.ledger?.history??[]).filter(h=>Array.isArray(h.bank)),{bank:data.ledger?.observations,bankMapping:data.ledger?.bankMapping,current:true}]
    .filter(h=>Array.isArray(h.bank));
  const banks=snapshots.map(h=>h.bank);
  const validDate=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&finite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  const day=o=>String(o.asOf||o.retrievedAt||'').slice(0,10);
  const datedPurpose=p=>wealthPurposes.includes(p);
  const linked=Boolean(sheet.retirementNote)||Object.keys(adjustment.groups).length>0||banks.some(bank=>bank.some(o=>datedPurpose(o.name)));
  const firstLinkedIndex=banks.findIndex(bank=>bank.some(o=>datedPurpose(o.name))||bank===data.ledger?.observations);
  const boundary=linked?banks.flatMap(bank=>{
    const rows=bank.filter(o=>datedPurpose(o.name));
    if(!rows.length)return [];
    const cashDays=bank.filter(o=>names.includes(o.name)||o.name==='Credit card').map(day);
    return [...rows.map(day),...cashDays].filter(validDate);
  }).sort()[0]:null;
  const rows=records?.sections?.find(section=>section.id==='position')?.rows??[];
  const recorded=id=>rows.find(row=>row[0]===id)?.[2];
  let currentClose;
  if(finite(estimate)||linked){
    for(const [index,bank] of banks.entries()){
      const snapshot=snapshots[index];
      const inputs=names.map(n=>bank.filter(o=>o.name===n));
      if(inputs.some(g=>g.length!==1||!finite(g[0].current)||!g[0].account||
        (snapshot.current&&data.ledger?.balances?.[g[0].name]?.account!==g[0].account)))continue;
      const historicalMapping=snapshot.bankMapping??Object.fromEntries(bank.map(o=>[o.account,o.name]));
      if(!snapshot.current&&(bank.some(o=>!o.account||historicalMapping[o.account]!==o.name)||
        new Set(bank.map(o=>o.account)).size!==bank.length||
        Object.keys(historicalMapping).some(id=>!bank.some(o=>o.account===id))))continue;
      const snapshotLedger={...data.ledger,bankMapping:historicalMapping,observations:bank};
      const card=approvedCards(snapshotLedger);
      if(!card||!validDate(card.date)||card.date<stamp||!inputs.every(([o])=>day(o)===card.date))continue;
      const historical=wealthAdjustments({...data,ledger:snapshotLedger},records);
      if(!historical.dated(card.date))continue;
      // Missing retirement mappings in older approved arrays are pre-link
      // evidence only if they precede the first linked valuation. The same
      // rule applies to other newly approved net-worth-only purposes.
      const hasDated=Object.keys(historical.groups).length>0;
      if(linked&&!hasDated&&!(index<firstLinkedIndex&&boundary&&card.date<=boundary))continue;
      const fixed=[historical.employer?.value??recorded('A03'),historical.retirement?.value??recorded('A04'),recorded('A05')];
      if(!fixed.every(finite))continue;
      const value=Math.round((fixed.reduce((a,b)=>a+b,0)+historical.investments+historical.cash+
        inputs.reduce((n,[o])=>n+o.current,0)-card.value-historical.debt)*100);
      if(!hasDated&&linked){
        preLink.set(card.date,value);
        anchorAccounts.set(card.date,bank.filter(o=>names.includes(o.name)||o.name==='Credit card').map(o=>[o.account,o.name]));
        if(card.date<boundary)points.set(card.date,value);
        continue;
      }
      points.set(card.date,value);
      if(!linked)anchorAccounts.set(card.date,bank.filter(o=>names.includes(o.name)||o.name==='Credit card').map(o=>[o.account,o.name]));
      if(snapshot.current&&finite(estimate)&&value===Math.round(estimate*100))currentClose=card.date;
    }
  }
  const history=[...points].sort(([a],[b])=>a.localeCompare(b));
  return {assets,debt,worth,stamp,estimate,note,parts,retirementNote:sheet.retirementNote,valuationNote,adjustment,
    history:linked?history:history.at(-1)?.[1]===Math.round(estimate*100)?history:[],
    historyAccounts:Object.fromEntries(anchorAccounts),
    ...(linked?{historyCurrent:Boolean(currentClose&&currentClose===history.at(-1)?.[0]&&history.at(-1)?.[1]===Math.round(estimate*100)),
      retirementHistoryStart:boundary,preLinkHistory:[...preLink].sort(([a],[b])=>a.localeCompare(b))}:{})};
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
  roles.delete('Mortgage · in equity');
  roles.delete('Personal & Travel');
  function snapshot(rows) {
    const ids=new Set(), entries=new Map();
    for(const {account,name,current,asOf,retrievedAt} of rows) {
      if(!account)continue;
      if(ids.has(account)){entries.delete(account);continue;}
      ids.add(account);
      const date=String(asOf||retrievedAt||'').slice(0,10);
      if(!roles.has(name)||!finite(current)||(bankMapping[account]&&bankMapping[account]!==name)||
        !/^\d{4}-\d\d-\d\d$/.test(date)||!finite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)continue;
      entries.set(account,{name,date,cents:Math.round(current*100)*(['Credit card','Other liability'].includes(name)?-1:1)});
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

// Reconstruct earlier cash/card closes from a comparable historical anchor.
// A linked retirement close cannot establish earlier investment valuations.
export function worthSeries(sheet,data){
  if(!sheet.history?.length)return {history:[]};
  const end=sheet.history.at(-1)[0],start=yearStart(end);
  const history=sheet.history.filter(([date])=>date>=start);
  const linked=Object.hasOwn(sheet,'retirementHistoryStart');
  const boundary=sheet.retirementHistoryStart;
  const prior=linked?sheet.preLinkHistory?.find(([date])=>date>=start&&date<=end):history[0];
  const result={history,...(linked?{historicalRetirementEstimate:history.some(([date])=>boundary&&date<boundary)}:{})};
  // If the only available anchor is already linked, leave the past unknown.
  // A pre-link close on the same day can reconstruct earlier dates but may
  // never replace the actual linked close on the transition day.
  if(!prior)return result;
  const [anchor,closing]=prior;
  const names=new Set(['Personal','Expense','Travel','Financial Freedom','Credit card',
    ...(data.propertyCashPlans??[]).map(p=>p.name)]);
  const accounts=new Map(sheet.historyAccounts?.[anchor]??(data.ledger?.observations??[]).filter(o=>names.has(o.name)).map(o=>[o.account,o.name]));
  const days=new Map(),ids=new Set();
  for(const row of data.ledger?.rows??[]){
    if(row.source!=='Plaid'||row.pending||row.kind==='balance'||!row.account||!accounts.has(row.account)||
       row.date<start||row.date>anchor)continue;
    if(!row.id||ids.has(row.id)||!finite(row.value)||accounts.get(row.account)!==row.name||
       !/^\d{4}-\d\d-\d\d$/.test(row.date)||!finite(Date.parse(row.date)))return result;
    ids.add(row.id);
    days.set(row.date,(days.get(row.date)??0)+Math.round(row.value*100));
  }
  const points=new Map(history);
  let cents=closing,previous=anchor;
  for(const date of [...days.keys()].sort().reverse()){
    // A missing month breaks the evidence for rolling balances further back.
    if(Date.parse(previous)-Date.parse(date)>31*86400000)break;
    previous=date;
    if(!linked||date<boundary)if(!points.has(date))points.set(date,cents);
    cents+=days.get(date);
  }
  const all=[...points].sort(([a],[b])=>a.localeCompare(b));
  return {...result,history:all,estimated:points.size>history.length,
    ...(linked?{historicalRetirementEstimate:all.some(([date])=>date<boundary)}:{})};
}
