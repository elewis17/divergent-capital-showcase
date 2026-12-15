// Rocket Money exports use positive expenses. Keep only classification and posted amounts.
export function parseExport(text) {
  const grid = [];
  let row = [], word = '', quoted = false;
  for (let i=0; i<=text.length; i++) {
    const c=text[i] ?? '\n';
    if (c==='"') {
      if (quoted && text[i+1]==='"') { word+='"'; i++; }
      else quoted=!quoted;
    } else if (!quoted && (c===',' || c==='\n')) {
      row.push(word.trim()); word='';
      if (c==='\n') { if(row.some(Boolean)) grid.push(row); row=[]; }
    } else word+=c;
  }
  const header=grid.shift() ?? [];
  if (quoted || !grid.length || header.includes('Balance')===header.includes('Amount')) throw Error('Use either a balance statement or a Rocket Money transaction export.');
  return grid.map((cells,i)=>{
    const get=k=>cells[header.indexOf(k)] || '';
    const date=get('Date'), name=get('Account Name'), balance=header.includes('Balance');
    const raw=get(balance?'Balance':'Amount').replace(/[$,]/g,'');
    if (cells.length!==header.length || !name || !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date ||
      !/^-?\d+(\.\d{1,2})?$/.test(raw) || !Number.isSafeInteger(Math.round(Number(raw)*100))) throw Error('Invalid statement row '+(i+2));
    const category=get('Category'), memo=category+' '+get('Name')+' '+get('Note');
    const kind=balance?'balance':/transfer|credit card payment|card settlement/i.test(category)?'move':
      /deposit return|security deposit|refund|bonus|one.time/i.test(memo)?'review':
      get('Ignored From')?'review':Number(raw)>0?'expense':'credit';
    return {date,name,kind,value:Number(raw),card:/credit/i.test(get('Account Type')),source:balance?'Statement':'Rocket Money'};
  });
}
const roles=['Personal','Expense','Travel','Financial Freedom','Emergency','Retirement','Employer stock','Brokerage','Credit card'];
export const purposes=data=>[...roles,...(data.propertyCashPlans??[]).map(p=>p.name)];
export function registry(data) {
  const balances=data.ledger?.balances??{};
  const entries=purposes(data).map(name=>{
    const plan=data.propertyCashPlans?.find(p=>p.name===name);
    const saved=balances[name];
    const asset=data.accounts?.filter(a=>a.name===name);
    const value=plan?.balance ?? (name==='Financial Freedom'?data.mortgageSavings?.balance:
      asset?.length===1?asset[0].balance:null);
    return {name, value:saved?.value??value??null,date:saved?.date??(value!=null?data.financialProfile?.asOf??data.asOf:null),
      source:saved?.source??(value!=null?'Inputs':'Unrecorded'),earmarked:!['Personal','Expense'].includes(name)};
  });
  const total=n=>entries.slice(0,n).every(x=>Number.isFinite(x.value))?entries.slice(0,n).reduce((s,x)=>s+x.value,0):null;
  return {entries,gross:total(3),liquid:total(2)};
}
export function reconcile(rows) {
  const moves=rows.filter(r=>r.kind==='move'), pairs=[], pending=rows.filter(r=>r.kind==='review');
  const byAmount=new Map();
  for(const r of moves){
    const key=Math.abs(r.value);
    if(!byAmount.has(key)) byAmount.set(key,[]);
    byAmount.get(key).push(r);
  }
  const matches=moves.map(r=>byAmount.get(Math.abs(r.value)).filter(s=>r.name!==s.name && r.value===-s.value &&
    Math.abs(Date.parse(r.date)-Date.parse(s.date))<=3*86400000));
  moves.forEach((r,i)=>{
    const [s]=matches[i];
    if(matches[i].length!==1 || matches[moves.indexOf(s)].length!==1) pending.push(r);
    else if(r.value>0) pairs.push({from:r.name,to:s.name,date:s.date,value:r.value});
  });
  return {pairs,pending};
}
export function approve(previous={},batch,projection={}) {
  const balances={...previous.balances}, rows=[...(previous.rows??[])];
  const identity=r=>JSON.stringify([r.date,r.name,r.kind,r.value,r.card,r.source,r.id]);
  const counts=new Map(), existing=new Map();
  for(const r of rows) existing.set(identity(r),(existing.get(identity(r))??0)+1);
  for(const r of batch) {
    if(!r.name || ['__proto__','prototype','constructor'].includes(r.name)) throw Error('Choose an account');
    if(r.kind==='balance'){
      if(balances[r.name]?.date>r.date) throw Error('Older balance for '+r.name+' cannot replace a newer statement.');
      balances[r.name]=r;
    } else {
      const key=identity(r);
      counts.set(key,(counts.get(key)??0)+1);
      if(counts.get(key)>(existing.get(key)??0)) rows.push(r);
    }
  }
  const history=[...(previous.history??[])];
  if(rows.length!==previous.rows?.length || JSON.stringify(balances)!==JSON.stringify(previous.balances))
    history.push({at:new Date().toISOString(),balances,count:rows.length,...projection});
  return {...previous,balances,rows,history};
}

const index=s=>Number(s?.slice(0,4))*12+Number(s?.slice(5,7));
const emergency=r=>r.kind==='emergency'||/^emergency/i.test(r.name);
const clean=s=>s?.replace(/\b(?:rental|property|checking|account)\b/gi,'').replace(/^[ ·-]+|[ ·-]+$/g,'').trim();
export function household(raw,records,now=new Date()){
  if(!raw?.asOf) return raw;
  const d=structuredClone(raw);
  const current=now.getFullYear()*12+now.getMonth()+1;
  const start=Math.max(0,current-index(d.asOf));
  const position=records?.sections?.find(s=>s.id==='position')?.rows??[];
  const balances={...d.ledger?.balances};
  for(const role of purposes(d)){
    const candidates=position.filter(([,name,value])=>clean(String(name)).toLowerCase()===clean(role).toLowerCase() && Number.isFinite(value));
    if(!balances[role] && candidates.length===1) balances[role]={value:candidates[0][2],date:records.effectiveDate,source:'Master Data'};
  }
  const book=registry({...d,ledger:{balances}});
  const at=name=>balances[name]?.value;
  const shared=d.financialProfile?.rentals?.filter(r=>r.sharedWithHousehold)??[];
  const basement=shared.length===1?shared[0].monthlyRent:null;
  const dates=book.entries.slice(0,3).map(e=>e.date?.slice(0,10));
  const aligned=book.liquid!=null && dates[0] && dates[0]===dates[1];
  const anchor=aligned?index(dates[0])-index(d.asOf):null;
  const plans=d.propertyCashPlans??[];
  const paired=reconcile(d.ledger?.rows??[]);
  const properties={};
  for(const p of d.properties??[]){
    const rental=d.financialProfile?.rentals?.find(r=>r.id===p.id || r.name===(p.profileName??p.name));
    const candidates=plans.filter(c=>c.name===(rental?.checkingPlan??p.name) ||
      (p.profileName && (' '+c.name.toLowerCase()+' ').includes(' '+p.profileName.toLowerCase()+' ')));
    if(candidates.length!==1) continue;
    const plan=candidates[0], saved=balances[plan.name];
    const name=clean(plan.name);
    if(name) {
      p.name=name;
      if(rental) rental.name=name;
    }
    const last=paired.pairs.filter(r=>r.from===plan.name&&r.to==='Financial Freedom').sort((a,b)=>a.date.localeCompare(b.date)).at(-1);
    properties[p.id]={name:p.name,balance:saved?.value??plan.balance,asOf:saved?.date??d.financialProfile?.asOf,
      month:saved?index(saved.date)-index(d.asOf):0,average:plan.monthlyExpenses,last,
      missing:['rent','vacancy','expenses','escrow','tax','capex','reserve'].filter(k=>!Number.isFinite(p[k]))};
  }
  if(at('Emergency')!=null){
    d.reserves=d.reserves??[];
    if(!d.reserves.some(emergency)) d.reserves.push({kind:'emergency',name:'Emergency',target:0});
    if(d.reserves.filter(emergency).length===1) d.reserves.find(emergency).balance=at('Emergency');
  }
  const reserves=d.reserves?.filter(emergency)??[];
  const asset=reserves.length && reserves.every(r=>Number.isFinite(r.balance))?reserves.reduce((s,r)=>s+r.balance,0):null;
  const payments=new Map();
  for(const [id,name,date,amount,status] of d.planningContext?.events??[]){
    if(!/bonus|refund/i.test(name)||!/^(confirmed|paid|net confirmed)$/i.test(status)||
      !/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||!(amount>0)||/gross/i.test(name)) continue;
    const kind=/bonus/i.test(name)?'bonus':'refund';
    payments.set(kind+date,{id,date,kind,amount});
  }
  for(const event of d.ledger?.events??[]){
    payments.set(event.kind+event.date,event);
  }
  d.flow={...book,start,anchor,asset,basement,properties,paired,payments:[...payments.values()],
    fund:balances['Financial Freedom'],rentalSubtotal:position.find(([id,name])=>id==='A02'&&/rental/i.test(name))?.[2],
    missingDistribution:d.accounts?.some(a=>a.mode!=='draw'&&!Number.isFinite(a.distribution)),
    travel:d.ledger?.travelMonthly,expense:d.ledger?.expenseMonthly};
  return d;
}
