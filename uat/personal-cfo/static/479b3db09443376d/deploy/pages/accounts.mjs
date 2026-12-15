import {parseExport,approve,reconcile,purposes} from '../../src/ledger.mjs';
import {evaluate,monthLabel,payoffBridge,datedPosition} from '../../src/engine.mjs';
import {formatMoney} from '../../src/format.mjs';
const cash=n=>formatMoney(n,{statement:true,missing:'Unrecorded'})+(n===0?' · verified zero':'');
const el=(tag,label)=>{
  const element=document.createElement(tag);
  if(label!=null) element.textContent=label;
  return element;
};
export function mountAccounts(data,stub,live){
  const root=document.querySelector('main');
  if(!root||!data.flow) return;
  const book=el('details');
  book.id='ledger';
  book.className='panel';
  book.append(el('summary','Account ledger · balances and monthly close'));
  const flow=data.flow;
  book.append(el('p','Personal receives pay and funds Expense, Travel and Financial Freedom. Card settlements are moves. Only purchases count toward spending.'));
  for(const entry of flow.entries){
    book.append(el('p',[entry.name,cash(entry.value),entry.source,entry.date,entry.earmarked?'Separate':'Household checking'].filter(Boolean).join(' · ')));
  }
  const b=evaluate(data).baseline;
  const projection=payoffBridge(data,b);
  const snapshot={target:projection?.target,crossing:monthLabel(data.asOf,projection?.crossing),fi:monthLabel(data.asOf,b.durable),
    spending:datedPosition(data,b)?.normalizedSpending,asset:flow.asset};
  book.append(el('p','Personal + Expense + Travel · '+cash(flow.gross)+' · before Travel earmark. Personal + Expense · '+cash(flow.liquid)));
  const history=data.ledger?.history??[];
  for(const old of history.slice().reverse()){
    const record=el('details');
    record.append(el('summary',old.at.slice(0,10)+' · '+old.count+' transactions · prior payoff estimate '+old.crossing));
    for(const [name,r] of Object.entries(old.balances)) record.append(el('p',name+' · '+cash(r.value)+' · '+r.date));
    book.append(record);
  }
  book.append(el('p','Plaid disconnected. Statement format uses Date,Account Name,Balance with YYYY-MM-DD dates. Rocket Money activity is separate. Save other edits before approving.'));
  const rules=el('details');
  rules.append(el('summary','Review automatic transfers and dated net deposits'));
  const fields={};
  function input(key,label,type,value){
    const group=el('label',label),field=el('input');
    field.type=type;
    if(type==='number'){field.min='0'; field.step='0.01';}
    if(value!=null) field.value=value;
    fields[key]=field;
    group.append(field); rules.append(group);
  }
  for(const [key,role] of [['expenseMonthly','Expense'],['travelMonthly','Travel']]){
    const months=new Map();
    for(const r of flow.paired.pairs.filter(r=>r.from==='Personal'&&r.to===role)){
      const month=r.date.slice(0,7);
      months.set(month,(months.get(month)??0)+r.value);
    }
    for(const [month,v] of [...months].sort().slice(-3)) rules.append(el('p',month+' · Personal → '+role+' · '+cash(v)));
    input(key,'Personal → '+role+' monthly','number',data.ledger?.[key]);
  }
  for(const event of flow.payments) rules.append(el('p',event.date+' · '+event.kind+' · '+cash(event.amount)));
  const select=el('select');
  select.setAttribute('aria-label','Net deposit type');
  select.append(new Option('Bonus','bonus'),new Option('Refund','refund'));
  rules.append(select);
  input('date','Confirmed payment date','date');
  input('amount','Net amount directed to payoff savings','number');
  rules.append(el('p','A confirmed deposit replaces the same type and date. Annual estimates are excluded.'));
  const apply=el('button','Approve changes to plan');
  apply.type='button';
  apply.onclick=async()=>{
    const ledger={...data.ledger};
    if(Object.values(fields).some(f=>!f.checkValidity())||Boolean(fields.date.value)!==Boolean(fields.amount.value)){
      message.textContent='Check amounts and payment date.'; return;
    }
    for(const key of ['expenseMonthly','travelMonthly']) ledger[key]=fields[key].value===''?null:fields[key].valueAsNumber;
    if(fields.date.value){
      const event={kind:select.value,date:fields.date.value,amount:fields.amount.valueAsNumber};
      ledger.events=[...(ledger.events??[]).filter(e=>e.kind!==event.kind||e.date!==event.date),event];
    }
    ledger.history=[...history,{...snapshot,at:new Date().toISOString(),balances:ledger.balances??{},count:ledger.rows?.length??0,
      previousEvents:data.ledger?.events??[],expenseMonthly:flow.expense,travelMonthly:flow.travel}];
    apply.disabled=true;
    try{
      if(await stub.saveLedger(ledger))throw Error();
      location.reload();
    }catch{message.textContent='Could not save. Reload and review the latest revision.';apply.disabled=false;}
  };
  rules.append(apply);book.append(rules);
  const preview=el('div'),message=el('p');
  message.setAttribute('role','status');
  function stage(input){
    preview.replaceChildren();
    const rows=parseExport(input);
    const choices=new Map();
    for(const name of new Set(rows.map(r=>r.name))){
      const label=el('label',name);
      const select=el('select');
      select.append(new Option('Choose purpose',''));
      for(const role of purposes(data)) select.append(new Option(role,role,false,role===name));
      select.onchange=()=>result.replaceChildren();
      label.append(select); preview.append(label);
      choices.set(name,select);
    }
    const check=el('button','Review changes'),result=el('div');
    check.type='button';
    check.onclick=()=>{
      result.replaceChildren();
      try{
        const batch=rows.map(r=>({...r,name:choices.get(r.name).value}));
        const ledger=approve(data.ledger,batch,snapshot);
        const {pairs,pending}=reconcile(ledger.rows);
        result.append(el('p',ledger.rows.length+' posted rows · '+pairs.length+' proposed pairs · '+pending.length+' need review. No automatic spending edits.'));
        for(const r of batch.filter(r=>r.kind==='balance')){
          const prior=flow.entries.find(e=>e.name===r.name);
          result.append(el('p',r.name+' · '+cash(prior?.value)+' → '+cash(r.value)+' · '+r.date));
        }
        const save=el('button','Approve ledger snapshot');
        save.type='button';
        save.onclick=async()=>{
          save.disabled=true;
          try{
            const error=await stub.saveLedger(ledger);
            if(error) throw Error(error);
            location.reload();
          } catch {message.textContent='Could not save this snapshot. Reload to check the latest revision.';save.disabled=false;}
        };
        result.append(save);
      } catch(e){message.textContent=e.message;}
    };
    preview.append(check,result);
  }
  if(live){
    const file=el('input');
    file.type='file';file.accept='.csv';file.setAttribute('aria-label','Review CSV');
    file.onchange=async()=>{
      preview.replaceChildren();message.textContent='';
      try {if(file.files[0]) stage(await file.files[0].text());}catch(e){message.textContent=e.message;}
    };
    book.append(file);
  }else{
    const demo=el('button','Review fictional statement');
    demo.type='button';
    demo.onclick=()=>stage('Date,Account Name,Balance\n'+['Personal','Travel','Expense'].map((name,i)=>data.asOf+'-01,'+name+','+(1000+i*250)).join('\n'));
    book.append(demo);
  }
  book.append(message,preview);
  const rows=data.ledger?.rows??[];
  const months=[...new Set(rows.map(r=>r.date.slice(0,7)))].sort().reverse();
  for(const month of months){
    const posted=rows.filter(r=>r.date.startsWith(month));
    const expenses=posted.filter(r=>r.kind==='expense'&&['Personal','Expense','Credit card'].includes(r.name));
    const actual=expenses.reduce((s,r)=>s+r.value,0);
    const plan=b.forecasts.base?.find(r=>monthLabel(data.asOf,r.month)===month);
    const section=el('details');
    section.append(el('summary',month+' · partial activity · household expenses '+(expenses.length?cash(actual):'Unavailable')));
    section.append(el('p','Plan '+cash(plan?.spending)+' · observed difference '+cash(plan&&expenses.length?actual-plan.spending:null)+' · reconcile before updating Inputs'));
    for(const pair of flow.paired.pairs.filter(p=>p.date.startsWith(month))) section.append(el('p',pair.date+' · '+pair.from+' → '+pair.to+' · '+cash(pair.value)));
    for(const r of flow.paired.pending.filter(r=>r.date.startsWith(month))) section.append(el('p','Review · '+r.date+' · '+r.name+' · '+cash(r.value)));
    book.append(section);
  }
  root.prepend(book);
}
