import {pairRows} from './bank-match.mjs';
import {w2NetRate} from './plan-facts.mjs';
import {tagFor} from './money.mjs';
import {loans as loansOf} from './engine.mjs';
import {formatDate} from './format.mjs';
// Rocket Money exports use positive expenses. Keep classification, posted amounts, and the
// merchant name and Rocket Money category for reconciliation and budget rules (#181).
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
    const detail=balance?{}:{description:get('Name').slice(0,250)||null,category:category.slice(0,100)||null};
    return {date,name,kind,value:Number(raw),card:/credit/i.test(get('Account Type')),source:balance?'Statement':'Rocket Money',...detail};
  });
}
const roles=['Personal','Expense','Travel','Financial Freedom','Emergency','Retirement','Employer stock','Brokerage','Credit card','Personal & Travel','Personal mortgage','Other · review'];
// Provider metadata can identify a retirement account without relying on an
// institution name. Generic brokerage accounts still require owner review.
export const providerRetirement = a => /\b(?:401[ -]?[ka]|403[ -]?b|457[ -]?b|ira|roth|retirement|pension|keogh|tsp|sarsep)\b/i.test(
  String(a.subtype??'')+' '+String(a.type??'')+' '+String(a.name??''));
export const purposes=data=>[...roles,...(data.propertyCashPlans??[]).map(p=>p.name)];
// Drop only the stale cash-side copy of a bank balance whose approved purpose
// is now retirement; preserve any independent statement opening.
function retirementSafeBalances(ledger={}) {
  const balances={...ledger.balances};
  for(const [name,balance] of Object.entries(balances)){
    if(name!=='Retirement' && balance?.account && ledger.bankMapping?.[balance.account]==='Retirement'){
      if(balance.opening)balances[name]=balance.opening;
      else delete balances[name];
    }
  }
  return balances;
}
export function registry(data) {
  const balances=retirementSafeBalances(data.ledger);
  const entries=purposes(data).map(name=>{
    const plan=data.propertyCashPlans?.find(p=>p.name===name);
    const saved=balances[name];
    const asset=data.accounts?.filter(a=>a.name===name);
    const value=plan?.balance ?? (name==='Financial Freedom'?data.mortgageSavings?.balance:
      asset?.length===1?asset[0].balance:null);
    return {name, value:saved?.value??value??null,date:saved?.date??(value!=null?data.financialProfile?.asOf??data.asOf:null),
      ...(saved?.dateBasis?{dateBasis:saved.dateBasis}:{}),source:saved?.source??(value!=null?'Settings':'Unrecorded'),earmarked:!['Personal','Expense'].includes(name)};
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
  const counts=new Map(), existing=new Map(), posted=new Set();
  for(const r of rows) existing.set(identity(r),(existing.get(identity(r))??0)+1);
  for(const r of batch) {
    if(!r.name || ['__proto__','prototype','constructor'].includes(r.name)) throw Error('Choose an account');
    if(r.kind==='balance'){
      if(posted.has(r.name)) throw Error('Review one statement balance per purpose at a time.');
      posted.add(r.name);
      if(balances[r.name]?.date>r.date) throw Error('Older balance for '+r.name+' cannot replace a newer statement.');
      balances[r.name]=r;
    } else {
      const key=identity(r);
      counts.set(key,(counts.get(key)??0)+1);
      if(counts.get(key)>(existing.get(key)??0)) rows.push(r);
      else if(r.description||r.category){
        // Same row already approved (identity ignores names): fill in missing detail only (#181).
        const nth=counts.get(key);
        let seen=0;
        const i=rows.findIndex(o=>identity(o)===key&&++seen===nth);
        if(i>=0&&(!rows[i].description||!rows[i].category))
          rows[i]={...rows[i],description:rows[i].description??r.description??null,category:rows[i].category??r.category??null};
      }
    }
  }
  const history=[...(previous.history??[])];
  if(rows.length!==previous.rows?.length || JSON.stringify(balances)!==JSON.stringify(previous.balances))
    history.push({at:new Date().toISOString(),balances,count:rows.length,...projection});
  return {...previous,balances,rows,history,originalTarget:previous.originalTarget??projection.target};
}

const MONTHS=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
// '2030-04' or 'Apr 2030' only. Anything else has no month, so it is not placed.
const monthOf=t=>{
  const text=String(t??'').trim();
  if(/^\d{4}-(0[1-9]|1[0-2])$/.test(text))return text;
  const m=/^([A-Za-z]{3})[a-z]*\.? (\d{4})$/.exec(text),i=m?MONTHS.indexOf(m[1].toLowerCase()):-1;
  return i<0?null:m[2]+'-'+String(i+1).padStart(2,'0');
};
const index=s=>Number(s?.slice(0,4))*12+Number(s?.slice(5,7));
const plansFromInputs=(d,role)=>d.propertyCashPlans?.some(p=>p.name===role&&Number.isFinite(p.balance));
const emergency=r=>r.kind==='emergency'||/^emergency/i.test(r.name);
const clean=s=>s?.replace(/\b(?:rental|property|checking|account)\b/gi,'').replace(/^[ ·-]+|[ ·-]+$/g,'').trim();
// Task #444, founder rule: until a month is closed its numbers are forecast, not posted. A balance
// dated the 1st is the close of the month before. These are the closes on record for one account,
// from the start month on. Nothing is rolled back or worked out from a mid-month balance.
function closes(ledger,current,name,from,through){
  const found=new Map();
  for(const entry of [...(ledger?.history??[]).map(h=>h.balances?.[name]),ledger?.balances?.[name]?.opening,current]){
    const mapped=ledger?.bankMapping?.[entry?.account];
    if(mapped&&mapped!==name) continue;
    if(entry?.date?.length===10&&entry.date.endsWith('-01')&&entry.date.slice(0,7)>=from&&entry.date<=through&&Number.isFinite(entry.value))
      found.set(entry.date,entry);
  }
  return found;
}
const latest=list=>[...list].sort().at(-1);
const midMonth=date=>date?.length===10&&!date.endsWith('-01');

export function household(raw,records,now){
  if(!raw?.asOf) return raw;
  const d=structuredClone(raw);
  if(d.ledger?.rows) d.ledger.rows=d.ledger.rows.map((r,i)=>({...r,kind:d.ledger.resolutions?.[i]??r.kind,index:i}));
  // An injected date is a calendar date. The live household follows Eastern time.
  const today=new Intl.DateTimeFormat('sv-SE',now?{}:{timeZone:'America/New_York'}).format(now??new Date());
  const current=index(today);
  const start=Math.max(0,current-index(d.asOf));
  const position=records?.sections?.find(s=>s.id==='position')?.rows??[];
  const balances=retirementSafeBalances(d.ledger);
  for(const role of purposes(d)){
    const candidates=position.filter(([,name,value])=>clean(String(name)).toLowerCase()===clean(role).toLowerCase() && Number.isFinite(value));
    if(role==='Financial Freedom'&&Number.isFinite(d.mortgageSavings?.balance))continue;
    if(plansFromInputs(d,role))continue;
    if(!balances[role] && candidates.length===1) balances[role]={value:candidates[0][2],date:records.effectiveDate,source:'Master Data'};
  }
  const book=registry({...d,ledger:{balances}});
  const at=name=>balances[name]?.value;
  const shared=d.financialProfile?.rentals?.filter(r=>r.sharedWithHousehold)??[];
  const basement=shared.length===1?shared[0].monthlyRent:null;
  const dates=book.entries.slice(0,3).map(e=>e.date?.slice(0,10));
  const aligned=book.liquid!=null && dates[0] && dates[0]===dates[1];
  const currentAnchor=aligned?index(dates[0])-index(d.asOf):null;
  // Forecasts open on the latest closed month when today's balances aren't a month start.
  const monthStart=today.slice(0,7)+'-01';
  let openingDate=aligned?dates[0]:null, opening=book.liquid, fromClose=false;
  const missingClose=[];
  if(book.liquid!=null && !(aligned && dates[0].endsWith('-01'))){
    const found=['Personal','Expense'].map(name=>closes(d.ledger,balances[name],name,d.asOf,monthStart));
    const common=latest([...found[0].keys()].filter(date=>found[1].has(date)));
    if(common){
      openingDate=common; opening=found[0].get(common).value+found[1].get(common).value; fromClose=true;
    }else{
      // Name the account and date that would give both a shared month start.
      const [a,b]=found.map(m=>latest(m.keys()));
      const want=latest([a,b].filter(Boolean))??monthStart;
      ['Personal','Expense'].forEach((name,i)=>{if(!found[i].has(want))missingClose.push(name+' balance dated '+formatDate(want));});
    }
  }
  const anchor=openingDate?index(openingDate)-index(d.asOf):null;
  // The month of the older of today's two balances: bills from then on may not have cleared in them.
  const since=fromClose?index([dates[0],dates[1]].sort()[0])-index(d.asOf):null;
  // The payoff fund follows the same rule. With no close on record it keeps its own mid-month handling.
  const fundNow=balances['Financial Freedom'];
  const fundCloses=midMonth(fundNow?.date)?closes(d.ledger,fundNow,'Financial Freedom',d.asOf,monthStart):null;
  const fundClose=fundCloses?.size?fundCloses.get(latest(fundCloses.keys())):null;
  const partial=midMonth(openingDate);
  const unverified=[];
  for(const a of d.accounts??[]){
    if(a.mode==='draw')continue;
    const evidence=d.basis?.['accounts.'+a.id+'.distribution'];
    if(!Number.isFinite(a.distribution) || (a.distribution===0 && (!evidence?.source||!evidence?.asOf))) unverified.push(a.name);
  }
  const plans=d.propertyCashPlans??[];
  const paired=reconcile((d.ledger?.rows??[]).filter(r=>r.name!=='Retirement' && d.ledger?.bankMapping?.[r.account]!=='Retirement'));
  const properties={}, missingPropertyClose=[];
  for(const p of d.properties??[]){
    const rental=d.financialProfile?.rentals?.find(r=>r.id===p.id || r.name===(p.profileName??p.name));
    const candidates=plans.filter(c=>c.name===(rental?.checkingPlan??p.name) ||
      (p.profileName && (' '+c.name.toLowerCase()+' ').includes(' '+p.profileName.toLowerCase()+' ')));
    if(candidates.length!==1) continue;
    const plan=candidates[0], saved=balances[plan.name];
    // Balances and transfers always come from the recorded balance. The latest close only backs
    // the reserve check when that balance is mid-month.
    let close=null;
    if(midMonth(saved?.date)){
      const found=closes(d.ledger,saved,plan.name,d.asOf,monthStart);
      if(found.size) close=found.get(latest(found.keys()));
      else missingPropertyClose.push(plan.name+' checking balance dated '+formatDate(monthStart));
    }
    const name=/^\d+ /.test(plan.name)?plan.name:clean(plan.name);
    if(name) {
      p.name=name;
      if(rental) rental.name=name;
    }
    const last=paired.pairs.filter(r=>r.from===plan.name&&r.to==='Financial Freedom'&&r.date<=today).sort((a,b)=>a.date.localeCompare(b.date)).at(-1);
    const closed=statementMonths(d.ledger,plan.name,row=>mortgageMove(row,p));
    // Task #247: the last 12 reconciled months set the floor. With fewer, keep the six-month basis.
    const recent=n=>{
      const rows=closed.slice(-n);
      return rows.length===n && index(rows[n-1].month)-index(rows[0].month)===n-1 && index(saved?.date)-index(rows[n-1].month)===1
        ?rows:null;
    };
    const costs=rentalCosts(d,p,[plan.name,p.name,p.profileName],plan.name,recent(12)??recent(6)??[]);
    properties[p.id]={closed,history:costs.map(c=>c.expenses),mortgageHistory:costs.map(c=>c.mortgage),
      mortgageEstimated:costs.some(c=>c.estimated),name:p.name,plan:plan.name,balance:saved?.value??plan.balance,asOf:saved?.date??d.financialProfile?.asOf,
      close:close?.value??null,
      month:saved?index(saved.date)-index(d.asOf):0,average:plan.monthlyExpenses,last,
      missing:['rent','vacancy','expenses','escrow','tax','capex','reserve'].filter(k=>!Number.isFinite(p[k]))};
  }
  // Task #242: properties show in alphabetical order on every screen.
  const byName=(a,b)=>String(a?.name??'').localeCompare(String(b?.name??''),'en',{numeric:true,sensitivity:'base'});
  if(Array.isArray(d.properties)) d.properties.sort(byName);
  if(Array.isArray(d.financialProfile?.rentals)) d.financialProfile.rentals.sort(byName);
  const sortedProperties=Object.fromEntries(Object.entries(properties).sort(([,a],[,b])=>byName(a,b)));
  for(const k of Object.keys(properties)) delete properties[k];
  Object.assign(properties,sortedProperties);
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
  // Expected bonus (#249): gross from the Master Data register, net by the W-2 withholding rate,
  // counted once in its month. A bonus already recorded for that month wins; nothing else is guessed.
  let expectedBonus=null,undatedBonus=false;
  const rate=w2NetRate(d.ledger?.w2);
  if(rate!=null){
    const recorded=new Set([...payments.values()].filter(p=>p.kind==='bonus').map(p=>p.date.slice(0,7)));
    for(const [id,name,timing,amount,status] of d.planningContext?.events??[]){
      const dated=/^\d{4}-\d{2}-\d{2}$/.test(timing)&&Number.isFinite(Date.parse(timing))&&new Date(timing).toISOString().slice(0,10)===timing;
      const month=dated?timing.slice(0,7):monthOf(timing);
      if(!/bonus/i.test(name)||/gross/i.test(name)||!/^(expected|estimated|planned)$/i.test(status??'')||!month||!(amount>0)||recorded.has(month))continue;
      if(!dated){undatedBonus=true;continue;}
      const date=timing,net=Math.round(amount*rate*100)/100;
      payments.set('bonus'+date,{id,date,kind:'bonus',amount:net,expected:true,w2Year:d.ledger.w2.year});
      expectedBonus={year:d.ledger.w2.year,rate,month};
      recorded.add(month);
    }
  }
  const unknownReserves=(d.reserves??[]).some(r=>!emergency(r)&&(!Number.isFinite(r.balance)||!Number.isFinite(r.target)));
  d.flow={...book,expectedBonus,undatedBonus,today,start,anchor,partial,opening,openingDate,fromClose,currentAnchor,since,fundClose,missingClose,missingPropertyClose,unknownReserves,unverified,asset,basement,properties,paired,payments:[...payments.values()],
    fund:fundNow,rentalSubtotal:position.find(([id,name])=>id==='A02'&&/rental/i.test(name))?.[2],
    missingDistribution:unverified.length>0,
    travel:d.ledger?.travelMonthly,expense:d.ledger?.expenseMonthly};
  return d;
}

// Statement dates are opening balances. Count each signed posting exactly once,
// including transfers on each account's own roll-forward, never as spending.
export function rollForward(ledger,next){
  const prior=ledger?.balances?.[next.name];
  if(!prior || next.date<=prior.date) return null;
  const postings=ledger.rows.filter(r=>r.name===next.name && r.date>=prior.date && r.date<next.date);
  if(!postings.length) return null;
  const expected=postings.reduce((c,r)=>c-Math.round(r.value*100),Math.round(prior.value*100));
  return {expected:expected/100,variance:(Math.round(next.value*100)-expected)/100};
}

// Task #247: split each statement month into mortgage principal and interest, loan by loan, and
// everything else. Each loan's payment counts once. A posting is used as the payment only when its
// amount fits the recorded one; otherwise the recorded payment stands in, marked as an estimate.
// When in doubt the posting stays an expense too, so the floor errs high.
const mortgageWords=/mortgage|\bmtg\b|\bhome ?loan\b|\bloan (?:payment|pymt|pmt)\b/i;
const householdWords=/\b(?:home|primary|residence) (?:mortgage|loan)\b|primary residence/i;
const escrowWords=/\b(?:property|county|city|real estate) tax(?:es)?\b|\b(?:hazard|home ?owners?|property|dwelling|landlord) insurance\b/i;
const words=row=>[row.category,row.description,row.bankName].join(' ');
const recordedLoans=property=>loansOf(property).filter(l=>Number.isFinite(l?.payment)&&l.payment>0);
const total=list=>list.reduce((sum,v)=>sum+v,0);
const near=(a,b)=>b>0&&Math.abs(a-b)<=b*0.02;
const monthlyEscrow=(property,loans)=>loans.length&&Number.isFinite(property.escrow)?property.escrow:0;
// A transfer that looks like this property's payment has no other side on your accounts.
function mortgageMove(row,property){
  if(row.kind!=='move'||!(row.value>0)||!mortgageWords.test(words(row))) return false;
  const loans=recordedLoans(property);
  if(!loans.length) return true;
  return row.value>=Math.min(...loans.map(l=>l.payment))*0.98&&
    row.value<=(total(loans.map(l=>l.payment))+monthlyEscrow(property,loans))*1.25;
}
function rentalCosts(data,property,names,account,months){
  const loans=recordedLoans(property);
  const all=total(loans.map(l=>l.payment)), escrow=monthlyEscrow(property,loans);
  const open=l=>!(l.balance<=0.005);
  const home=data.homeDebt?.payment;
  const rows=(data.ledger?.rows??[]).filter(r=>!r.pending&&r.kind!=='balance');
  // Money moved between your own accounts is not a payment to a lender.
  const paired=row=>row.kind==='move'&&rows.some(o=>o.name!==row.name&&o.name!=='Other · review'&&o.name!=='Personal mortgage'&&
    o.value===-row.value&&Math.abs(Date.parse(o.date)-Date.parse(row.date))<=3*86400000);
  const found=[], household=new Set(), unsure=[];
  for(const row of rows){
    if(!(row.value>0)||paired(row)) continue;
    const tag=tagFor(row,data);
    if(tag.source==='hidden') continue;
    const own=row.name===account, tagged=names.includes(tag.budget);
    const worded=mortgageWords.test(words(row)+' '+tag.category);
    if(!(own?worded||row.kind==='expense':worded&&tagged)) continue;
    // Which loans this amount could be: one of them, or all in one draft.
    let pays=loans.filter(l=>near(row.value,l.payment)||near(row.value,l.payment+escrow))
      .sort((a,b)=>Number(open(b))-Number(open(a)));
    let combined=false;
    if(!pays.length&&loans.length){
      const current=loans.filter(open), pi=total(current.map(l=>l.payment))||all;
      const fits=near(row.value,all)||near(row.value,all+escrow)||
        worded&&row.value>=pi*0.98&&row.value<=(pi+escrow)*(tagged?1.5:1.25);
      if(fits){ pays=near(row.value,all)||near(row.value,all+escrow)||!current.length?loans:current; combined=true; }
    }
    if(pays.length||!loans.length&&worded) found.push({row,pays,combined,worded,own});
    else if(worded){
      // Far from this property's payment: the home's own mortgage is left out of the rental.
      if(!tagged&&home>0&&row.value>=home*0.98&&(householdWords.test(words(row)+' '+tag.category)||near(row.value,home))) household.add(row);
      unsure.push(row);
    }
  }
  const inMonth=(row,month)=>row.date.startsWith(month);
  // Part payments (two halves a month) that add up to the recorded payment are that payment.
  const parts={};
  for(const r of unsure) if(!household.has(r)) (parts[r.name+' '+r.date.slice(0,7)]??=[]).push(r);
  for(const group of Object.values(parts)){
    const value=total(group.map(r=>r.value));
    if(group.length<2||!(near(value,all)||near(value,all+escrow))) continue;
    group.forEach((row,i)=>found.push({row,pays:loans,combined:true,worded:true,own:row.name===account,
      value:i?0:value}));
    for(const row of group) unsure.splice(unsure.indexOf(row),1);
  }
  const separate=months.length?total(rows.filter(r=>r.name===account&&r.kind==='expense'&&escrowWords.test(words(r))&&
    !found.some(f=>f.row===r)&&months.some(m=>inMonth(r,m.month))).map(r=>r.value))/months.length:0;
  return months.map(({month,expenses})=>{
    const mine=found.filter(f=>inMonth(f.row,month))
      // Rental-account postings first, then the ones that say mortgage.
      .sort((a,b)=>Number(b.own)-Number(a.own)||Number(b.worded)-Number(a.worded));
    const mortgage={}, used=new Set();
    let drafted=0, covered=0;
    for(const f of mine){
      if(!loans.length){ mortgage['']=(mortgage['']??0)+f.row.value; used.add(f.row); continue; }
      const free=f.pays.filter(l=>!(l.id in mortgage));
      const take=f.combined?free:free.slice(0,1);
      if(!take.length){ if(f.worded) used.add(f.row); continue; }
      const share=total(take.map(l=>l.payment)), value=f.value??f.row.value;
      for(const l of take) mortgage[l.id]=value*l.payment/share;
      drafted+=value; covered+=share; used.add(f.row);
    }
    // Anything paid above principal and interest is the escrow inside that draft.
    const included=Math.min(escrow,Math.max(0,drafted-covered));
    let excess=included;
    for(const id of Object.keys(mortgage)){
      const cut=Math.min(excess,mortgage[id]);
      mortgage[id]-=cut; excess-=cut;
    }
    let estimated=unsure.some(r=>inMonth(r,month))||!loans.length&&used.size>0;
    for(const l of loans) if(open(l)&&!(l.id in mortgage)){ mortgage[l.id]=l.payment; estimated=true; }
    // Escrow not in the draft and not posted on its own is added from the record.
    const short=Math.max(0,escrow-included-separate);
    const gone=rows.filter(r=>r.name===account&&r.kind==='expense'&&inMonth(r,month)&&(used.has(r)||household.has(r)));
    return {expenses:expenses-total(gone.map(r=>r.value))+included+short,mortgage,estimated:estimated||short>0.005};
  });
}

export function statementMonths(ledger={},name,isPayment=()=>false){
  const history=[...(ledger.history??[]),ledger];
  const dates=new Set(history.map(h=>h.balances?.[name]?.date).filter(d=>d?.endsWith('-01')));
  const result=[];
  for(const first of [...dates].sort()){
    const until=new Date(first);
    until.setUTCMonth(until.getUTCMonth()+1);
    const end=until.toISOString().slice(0,10);
    if(!dates.has(end)) continue;
    const prior=history.findLast(h=>h.balances?.[name]?.date===first).balances[name];
    const next=history.findLast(h=>h.balances?.[name]?.date===end).balances[name];
    const rows=(ledger.rows??[]).filter(r=>r.name===name&&r.date>=first&&r.date<end);
    const match=rollForward({balances:{[name]:prior},rows},next);
    // Task #247: a mortgage payment tagged as a transfer has no other side on your accounts.
    // It doesn't leave its month unreconciled.
    const unpaired=reconcile(ledger.rows??[]).pending.filter(r=>!isPayment(r));
    if(match?.variance!==0 || rows.some(r=>['review','credit'].includes(r.kind)) || unpaired.some(r=>rows.includes(r))) continue;
    const sum=kind=>rows.filter(r=>r.kind===kind).reduce((s,r)=>s+Math.round(r.value*100),0)/100;
    result.push({month:first.slice(0,7),expenses:sum('expense'),collected:-sum('rent')});
  }
  return result;
}

// Plaid-fed cash accounts get a recorded balance from the latest approved observation (#288).
// Only blank accounts and ones already recorded from Plaid are touched: a balance entered in
// Settings or from a statement is never overwritten. The prior value stays in history.
const promoted=['Personal','Expense','Travel'];
export function promoteBankBalances(ledger={},rentalNames=[]){
  const balances=retirementSafeBalances(ledger);
  let changed=JSON.stringify(balances)!==JSON.stringify(ledger.balances??{});
  const best=new Map();
  for(const o of ledger.observations??[]){
    if(!(promoted.includes(o.name)||rentalNames.includes(o.name))||!Number.isFinite(o.current))continue;
    if(o.account&&ledger.bankMapping?.[o.account]&&ledger.bankMapping[o.account]!==o.name)continue;
    const asOf=/^\d{4}-\d\d-\d\d/.test(o.asOf??'')?o.asOf.slice(0,10):null;
    const date=asOf??(/^\d{4}-\d\d-\d\d/.test(o.retrievedAt??'')?o.retrievedAt.slice(0,10):null);
    if(!date)continue;
    const next={value:o.current,date,source:'Plaid',dateBasis:asOf?'bank':'retrieved',account:o.account};
    const old=best.get(o.name);
    if(!old||date>old.date||date===old.date&&String(o.retrievedAt??'')>String(old.retrievedAt??'')){
      best.set(o.name,{...next,retrievedAt:o.retrievedAt});
    }
  }
  for(const [name,next] of best){
    if(new Set(ledger.observations.filter(o=>o.name===name).map(o=>o.account)).size>1)continue;
    const old=balances[name];
    if(old && Number.isFinite(old.value) && !String(old.source??'').startsWith('Plaid')){
      if(!old.date || old.date>=next.date)continue;
      // Keep the opening snapshot even when the first approval predates promotion.
      next.opening=old;
    }else if(old?.opening)next.opening=old.opening;
    if(Number.isFinite(old?.value)&&old.date>next.date)continue;
    if(old&&old.date===next.date&&old.retrievedAt&&old.retrievedAt>next.retrievedAt)continue;
    if(old&&old.value===next.value&&old.date===next.date&&old.source===next.source&&old.dateBasis===next.dateBasis&&old.account===next.account&&old.retrievedAt===next.retrievedAt)continue;
    balances[name]=next;changed=true;
  }
  return changed?{...ledger,balances}:ledger;
}

// Say what an account filed as 'Other · review' really is, without another bank trip (#421).
// Only purposes that are not spendable cash are offered, so no checking figure can change meaning.
export const ASSIGNABLE=['Personal mortgage','Brokerage','Retirement','Employer stock','Credit card'];
export function assignPurpose(ledger,account,purpose){
  if(!account||!ASSIGNABLE.includes(purpose)||ledger?.bankMapping?.[account]!=='Other · review')throw Error('Reload and try again.');
  const rename=item=>item.account===account?{...item,name:purpose}:item;
  const balances=Object.fromEntries(Object.entries(ledger.balances??{}).filter(([,value])=>value?.account!==account));
  return {...ledger,balances,bankMapping:{...ledger.bankMapping,[account]:purpose},
    rows:(ledger.rows??[]).map(rename),observations:(ledger.observations??[]).map(rename)};
}

// A bank sync is a complete view of the provider's posted rows. Removals
// and changes must not shift the owner's classification to a different row.
export function bankProposal(previous={},feed,mapping,snapshot={},confirmReconnect=false){
  const old=previous.rows??[];
  if(!Number.isInteger(feed.revision)||feed.revision<=(previous.bankRevision??0))throw Error('Refresh the bank preview.');
  const names=new Set(),accounts=new Map(),observations=[];
  for(const a of feed.accounts){
    const name=mapping[a.id];
    if(!name||accounts.has(a.id))throw Error('Choose a purpose for each account.');
    if(providerRetirement(a)&&name!=='Retirement')throw Error('Choose Retirement for the retirement account before approving this snapshot.');
    if(names.has(name)&&!['Retirement','Brokerage','Employer stock','Credit card','Personal mortgage','Other · review'].includes(name))throw Error('Choose a distinct checking or savings purpose for each account.');
    names.add(name);accounts.set(a.id,name);
    // The bank's own account label is kept for display only (#371). Purpose and account id still drive every figure.
    observations.push({name,account:a.id,current:a.current,asOf:a.asOf,retrievedAt:a.retrievedAt,source:a.source,
      ...(typeof a.name==='string'&&a.name.trim()?{providerLabel:a.name.trim().slice(0,250)}:{})});
  }
  const rows=[],resolutions={},prior=new Map(),seen=new Set();
  const copy=(r,i)=>{
    if(i!=null&&previous.resolutions?.[i])resolutions[rows.length]=previous.resolutions[i];
    rows.push(r);
  };
  // A changed provider identity is not a deletion. Preserve all approved rows
  // through the last posted day and require review before a new feed begins.
  const previousIds=Object.keys(previous.bankMapping??{});
  const lost=previousIds.filter(id=>!accounts.has(id));
  const fresh=[...accounts.keys()].filter(id=>!previousIds.includes(id));
  if(lost.length&&lost.length!==previousIds.length)throw Error('Partial account change. Reconnect all previous accounts before approving.');
  const reconnect=lost.length>0;
  if(reconnect&&!confirmReconnect)throw Error('Account references changed. Review the reconnection before approval.');
  const through=reconnect?old.filter(r=>r.source==='Plaid').map(r=>r.date).sort().at(-1):previous.bankThrough;
  const archived=new Set();
  old.forEach((r,i)=>{
    if(r.source!=='Plaid'){copy(r,i);return;}
    if(reconnect||r.archived){
      archived.add(r.id);
      copy({...r,archived:true},i);
    }else prior.set(r.id,i);
  });
  const key=r=>JSON.stringify([r.name,r.date,Math.round(r.value*100)]);
  const imports=new Set(rows.map(key));
  const counts={added:0,changed:0,removed:0,overlap:0,matched:0,held:0};
  let excluded=0;
  // New bank rows already recorded elsewhere (Rocket Money, statements) are skipped, the same
  // way the preview labels them. Anything that could match more than one entry stops (#278).
  const matched=new Set(),held=new Set();
  const recorded=rows.filter(r=>r.source!=='Plaid'&&!r.archived);
  const incoming=feed.rows.filter(r=>accounts.has(r.account)&&!prior.has(r.id)&&!(through&&r.date<=through)&&Number.isFinite(r.value));
  for(const name of new Set(incoming.map(r=>accounts.get(r.account)))){
    const mine=incoming.filter(r=>accounts.get(r.account)===name);
    const {pairs,held:maybe}=pairRows(mine,recorded.filter(r=>r.name===name));
    for(const r of pairs.keys())matched.add(r.id);
    for(const r of maybe.keys())held.add(r.id);
  }
  for(const r of feed.rows){
    const name=accounts.get(r.account);
    if(!name||!r.id||seen.has(r.id)||!Number.isFinite(r.value))throw Error('Invalid bank update.');
    seen.add(r.id);
    if(through&&r.date<=through){excluded++;continue;}
    if(archived.has(r.id))throw Error('Historical posting identity conflict.');
    if(matched.has(r.id)){counts.matched++;continue;}
    if(held.has(r.id)){counts.held++;continue;}
    // Keep Plaid's merchant name and category; they were dropped here before (#285).
    const next={name,account:r.account,date:r.date,id:r.id,source:'Plaid',value:r.value,kind:r.kind==='move'?'move':'review',
      ...(r.description?{description:r.description}:{}),...(r.bankName?{bankName:r.bankName}:{}),...(r.category?{category:r.category}:{})};
    const i=prior.get(r.id),before=old[i];
    const same=before&&before.account===next.account&&key(before)===key(next)&&before.kind===next.kind;
    if(!before)counts.added++;
    else if(!same)counts.changed++;
    if(imports.has(key(next)))counts.overlap++;
    if(!reconnect&&fresh.includes(r.account)&&old.some(o=>o.source==='Plaid'&&key(o)===key(next)))throw Error('Possible duplicate connection. Review the existing bank before adding another.');
    copy(next,same?i:null);
  }
  for(const id of prior.keys())if(!seen.has(id))counts.removed++;
  if(counts.held)throw Error(counts.held+(counts.held===1?' bank row could':' bank rows could')+' match more than one recorded entry. Review them in the preview before approving.');
  if(counts.overlap)throw Error('Possible duplicate statement activity. Resolve overlap before approval.');
  if(!feed.accounts.length||(!feed.rows.length&&(prior.size||reconnect)))throw Error('Empty response. Check the connection first.');
  const history=[...(previous.history??[]),{...snapshot,at:new Date().toISOString(),count:rows.length,
    balances:previous.balances??{},bank:observations,changes:counts}];
  // Observations become recorded balances for Personal, Expense and Travel with their source and
  // date (#288). A cached balance without an as-of time is labelled "retrieved", never left blank.
  return {counts,reconnect,through,excluded,ledger:promoteBankBalances({...previous,bankThrough:through,balances:previous.balances??{},history,rows,resolutions,
    bankRevision:feed.revision,bankMapping:{...mapping},observations})};
}

// One-tap sync (#279): approve a bank batch only when it's clean. Uses the saved account
// mapping and the same checks as the manual button; anything unusual goes back to review.
export function autoSync(previous={},feed,snapshot={}){
  const mapping=previous.bankMapping??{};
  if(!Object.keys(mapping).length)return {ok:false,reason:'Approve your first bank snapshot by hand so each account has a purpose.'};
  if(feed.accounts.some(a=>providerRetirement(a)&&mapping[a.id]&&mapping[a.id]!=='Retirement'))return {ok:false,reason:'Review the retirement account purpose before syncing.'};
  if(feed.accounts.some(a=>!mapping[a.id]))return {ok:false,reason:'A bank account has no purpose yet. Choose one below.'};
  if(Number.isInteger(feed.revision)&&feed.revision<=(previous.bankRevision??0)){
    // Observations approved before #288 were never promoted. Do it once, without a new bank pull.
    const ledger=promoteBankBalances(previous);
    return ledger===previous?{ok:true,upToDate:true}:{ok:true,upToDate:true,ledger};
  }
  const posted={...feed,rows:feed.rows.filter(r=>!r.pending)};
  let proposal;
  try{proposal=bankProposal(previous,posted,Object.fromEntries(feed.accounts.map(a=>[a.id,mapping[a.id]])),snapshot,false);}
  catch(e){return {ok:false,reason:e.message};}
  const {counts}=proposal;
  if(counts.changed||counts.removed)return {ok:false,reason:counts.changed+' corrected and '+counts.removed+' removed bank rows need a look.',counts};
  return {ok:true,ledger:proposal.ledger,counts};
}
