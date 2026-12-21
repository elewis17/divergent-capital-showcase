import {periodActivity,periodRange,propertyNames,balanceSheet,approvedCards,businessPlan,mortgageDebit,salaryCategory} from './money.mjs';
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
      add(row.value<0?'rent':mortgageDebit(row,tag)?'mortgage':/fixed|hoa|association/i.test(tag.category)?'fixed':'expenses',item);
      if(row.value<0)add('rent:'+item.property,item);
    }else if(group==='income'&&row.value<0)add(salaryCategory(tag.category)?'salary':'other',item);
    else if(group==='spending')add('spending',item);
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
    const list=lines[key]??[];
    if(!list.length&&!['profit','income','free','remaining'].includes(key))return null;
    if(key==='remaining'&&!lines.allocation)return null;
    return list.reduce((sum,i)=>sum+(lines.allocation?.includes(i)?1:-1)*Math.round(Number(i.row.value)*100),0)/100;
  }
  return {lines,amount,incomplete,available};
}

export function position(records,sample,data){
  const sheet=balanceSheet(records,sample);
  const cards=sample?sheet.liabilities.find(a=>a.label==='Cards')?.value:approvedCards(data.ledger);
  const stamp=records?.effectiveDate?.slice(0,10);
  const names=['Personal','Expense','Travel','Financial Freedom',...(data.propertyCashPlans??[]).map(p=>p.name)];
  const balances=data.flow?.entries?.filter(e=>names.includes(e.name))??[];
  const aligned=stamp&&cards?.date===stamp&&cards.basis==='as of'&&balances.length===names.length&&names.every(n=>balances.some(b=>b.name===n))&&
    balances.every(e=>finite(e.value)&&e.date===stamp&&e.dateBasis!=='retrieved')&&!data.ledger?.observations?.some(o=>o.name==='Other · review');
  const values=sheet.assets.map(a=>!sample&&a.label==='Cash'?(aligned?cashPools(data).all:null):a.value);
  const assets=values.every(finite)?values.reduce((a,b)=>a+b,0):null;
  const debt=sample?assets-sheet.netWorth:aligned?cards.value:null;
  return {assets,debt,worth:finite(assets)&&finite(debt)?assets-debt:null,stamp};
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
