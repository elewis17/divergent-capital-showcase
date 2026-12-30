import {launchBank} from './bank-transfer.mjs';
import {mountBankPreview} from './bank-preview.mjs';
import {reviewMapping} from '../../src/bank-reconcile.mjs';
import {bankScenario} from './bank-sample.mjs';
import {autoSync,bankProposal,parseExport,approve,reconcile,purposes,rollForward} from '../../src/ledger.mjs';
import {w2NetRate} from '../../src/plan-facts.mjs';
import {evaluate,monthLabel,payoffBridge,datedPosition} from '../../src/engine.mjs';
import {formatMoney,formatDate} from '../../src/format.mjs';
const cash=n=>formatMoney(n,{statement:true,missing:'Unrecorded'})+(n===0?' · verified zero':'');
// DS-F (task #73): bank timestamps read as their day. Display only.
const day=value=>formatDate(value?.slice(0,10),{missing:'unknown'});
const el=(tag,label)=>{
  const element=document.createElement(tag);
  if(label!=null) element.textContent=label;
  return element;
};
const observationLabel=a=>a.account?a.name+' · ref '+a.account.slice(-6):a.name;
export function mountAccounts(data,stub,live,pending){
  const root=document.getElementById('account-tools') ?? document.getElementById('account-management');
  const manageOnly=root?.id==='account-management';
  if(!root||!data.flow) return;
  const book=el('details');
  book.id='ledger';
  book.className='panel';
  book.append(el('summary','Manage balances and monthly close'));
  const flow=data.flow;
  // Task #371: reconciliation history and diagnostics stay closed until asked for.
  const details=el('details');
  details.append(el('summary','Reconciliation details and history'));
  if(data.ledger?.observations?.length){
    const recorded=el('details');
    recorded.append(el('summary','Approved bank observations · separate from opening cash'));
    for(const a of data.ledger.observations)recorded.append(el('p',observationLabel(a)+' · '+cash(a.current)+' · '+a.source+' · as of '+day(a.asOf)+' · retrieved '+day(a.retrievedAt)));
    details.append(recorded);
  }
  details.append(el('p','Personal receives pay and funds Expense, Travel and Financial Freedom. Card settlements are moves. Only purchases count toward spending.'));
  for(const entry of flow.entries){
    details.append(el('p',[entry.name,cash(entry.value),entry.source,entry.date,entry.earmarked?'Separate':'Household checking'].filter(Boolean).join(' · ')));
  }
  const b=evaluate(data).baseline;
  const projection=payoffBridge(data,b);
  const snapshot={target:projection?.target,crossing:monthLabel(data.asOf,projection?.crossing),fi:monthLabel(data.asOf,b.durable),
    spending:datedPosition(data,b)?.normalizedSpending,asset:flow.asset};
  details.append(el('p','Personal + Expense + Travel · '+cash(flow.gross)+' · before Travel earmark. Personal + Expense · '+cash(flow.liquid)));
  const history=data.ledger?.history??[];
  details.append(el('p','Original goal '+(data.ledger?.originalTarget??snapshot.target??'unrecorded')+' · projected funding '+snapshot.crossing+' · original milestones preserved.'));
  for(const old of history.slice().reverse()){
    const record=el('details');
    record.append(el('summary',new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(new Date(old.at))+' · '+old.count+' transactions · prior payoff estimate '+old.crossing));
    for(const [name,r] of Object.entries(old.balances)) record.append(el('p',name+' · '+cash(r.value)+' · '+r.date));
    details.append(record);
  }
  book.append(details);
  book.append(el('p','Opening statements use Date,Account Name,Balance with YYYY-MM-DD dates. Rocket Money activity is separate. Save other edits before approving.'));
  const gateway=el('section');
  gateway.id='banking';
  gateway.className='panel';
  if(!manageOnly&&live&&stub.bank){
    const launch=el('button','Connect Bank'),notice=el('p'),review=el('div');
    launch.type='button';launch.className='btn primary';notice.setAttribute('role','status');
    let stop,activeReview=false,volatile=false;
    let sync;
    const guard=event=>{if(activeReview&&volatile){event.preventDefault();event.returnValue=true;}};
    window.addEventListener('beforeunload',guard);
    const buttons=()=>{launch.disabled=activeReview;if(sync)sync.disabled=activeReview;};
    const clear=()=>{pending?.clear();activeReview=false;volatile=false;buttons();};
    const stage=(feed,choices={},restored=false)=>{
      activeReview=true;buttons();
      const persist=next=>{
        volatile=!pending?.write(feed,next);
        notice.textContent=volatile?'Preview is open, but device storage is unavailable. Save or discard before leaving this page.':
          restored?'Saved review restored. Review before approving.':'Preview received. Review before approving.';
      };
      choices={...reviewMapping({...data,ledger:stub.data().ledger??data.ledger},feed),...choices};
      persist(choices);
      const onApprove=(mapping,summary)=>{
        const previous=stub.data().ledger??{};
        const lost=Object.keys(previous.bankMapping??{}).some(id=>!Object.hasOwn(mapping,id));
        const calculate=confirmed=>{
          summary.replaceChildren();
          try{
            if(Number.isInteger(previous.bankRevision)&&feed.revision<previous.bankRevision)throw Error('This preview predates your saved bank activity. Discard and reopen banking.');
            const posted={...feed,rows:feed.rows.filter(r=>!r.pending)};
            const {ledger,counts,through,excluded}=bankProposal(previous,posted,mapping,snapshot,confirmed);
            if(through)summary.append(el('p','History kept through '+through+' · '+excluded+' incoming entries excluded through that day. Reconcile late corrections separately.'));
            summary.append(el('p',counts.added+' new · '+counts.matched+' already recorded, skipped · '+counts.changed+' corrected · '+counts.removed+' removed. Changed rows need review. Saved Settings stay unchanged.'));
            const save=el('button','Approve bank snapshot');save.type='button';save.className='btn primary';
            const output=el('p');output.setAttribute('role','status');
            save.onclick=async()=>{
              save.disabled=true;
              try{
                if(JSON.stringify(stub.data().ledger??{})!==JSON.stringify(previous))throw Error('Saved records changed. Review bank changes again.');
                const error=await stub.saveLedger(ledger);
                if(error)throw Error(error);
                clear();notice.textContent='Bank snapshot saved.';location.reload();
              }catch(error){output.textContent=error.message||'Could not save. Your review remains available.';save.disabled=false;}
            };
            summary.append(save,output);
          }catch(error){summary.append(el('p',error.message||'Review unavailable.'));}
        };
        if(lost){
          const text=el('p','Account references changed. Retain approved history through the last posted day and review only later entries. Verify every assignment first.');
          const check=el('button','Review reconnection and retain history');check.type='button';check.className='btn';
          check.onclick=()=>calculate(true);summary.append(text,check);
        }else calculate(false);
      };
      mountBankPreview(review,{...data,ledger:stub.data().ledger??data.ledger},feed,{unified:true,initialChoices:choices,
        onChoices:persist,onApprove,onDiscard:()=>{clear();notice.textContent='Preview discarded. Nothing changed.';}});
      review.scrollIntoView({block:'nearest'});
    };
    launch.onclick=()=>{
      if(activeReview)return;
      stop?.();
      review.replaceChildren();
      notice.textContent='Opening banking in a separate tab…';
      try{stop=launchBank(window,feed=>stage(feed),message=>{notice.textContent=message;});}
      catch{notice.textContent='Allow pop-ups and open banking again.';}
    };
    const actions=el('div');actions.className='bank-actions';actions.append(launch);
    gateway.append(actions,notice,review);
    // One-tap sync (#279): keep the existing clean-batch path and send exceptions
    // to the same single review as Connect. Never replace an unapproved preview.
    if(Object.keys(data.ledger?.bankMapping??{}).length){
      sync=el('button','Sync bank');
      sync.type='button';sync.className='btn';
      sync.onclick=()=>{
        if(activeReview)return;
        stop?.();review.replaceChildren();notice.textContent='Opening banking to sync…';
        try{
          stop=launchBank(window,async feed=>{
            try {
              const result=autoSync(stub.data().ledger??{},feed,snapshot);
              if(result.ok&&result.upToDate){
                if(!result.ledger){notice.textContent='Already up to date. Nothing new from the bank.';return;}
                const error=await stub.saveLedger(result.ledger);
                notice.textContent=error?'Balances not saved: '+error:'Bank balances recorded.';
                if(!error)setTimeout(()=>location.reload(),1500);
                else stage(feed);
                return;
              }
              if(result.ok){
                const error=await stub.saveLedger(result.ledger);
                if(error){stage(feed);notice.textContent='Sync not saved: '+error+' Review remains available.';return;}
                notice.textContent='Synced · '+result.counts.added+' new · '+result.counts.matched+' already recorded, skipped.';
                setTimeout(()=>location.reload(),1500);
                return;
              }
              stage(feed);notice.textContent='Needs your review: '+result.reason;
            } catch {
              stage(feed);notice.textContent='Sync could not be confirmed. Review remains available. Check posted activity before retrying.';
            }
          },message=>{notice.textContent=message;},{sync:true});
        }catch{notice.textContent='Allow pop-ups and open banking again.';}
      };
      launch.after(sync);
    }
    const prior=pending?.read();
    if(prior)stage(prior.feed,prior.choices,true);
  }else if(!manageOnly&&stub.bank){
    const launch=el('button','Connect Bank');
    launch.type='button';launch.className='btn primary';
    gateway.append(launch,el('p','Plaid Sandbox · test accounts only'));
    const openSandbox=bankControls(gateway,data,stub,false,snapshot);
    launch.onclick=()=>{launch.hidden=true;openSandbox();};
  }
  if(!manageOnly&&!live){
    // UAT: try the reconciliation preview on Erick's fictional pass/fail case (#174).
    const sampleHost=el('div'),sampleButton=el('button','Preview reconciliation · fictional example');
    sampleButton.type='button';sampleButton.className='btn';
    sampleButton.onclick=()=>{const s=bankScenario();mountBankPreview(sampleHost,s.data,s.feed,{sample:s});};
    gateway.append(sampleButton,sampleHost);
  }
  if(!manageOnly){
    root.append(gateway);
    return;
  }
  const rules=el('details');
  rules.append(el('summary','Review automatic transfers and dated net deposits'));
  const fields={};
  function input(key,label,type,value){
    const group=el('label',label),field=el('input');
    field.type=type;
    if(type==='number'){field.min='0'; field.step='0.01';}
    if(value!=null) field.defaultValue=String(value);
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
  rules.append(el('p','A confirmed deposit replaces the same type and date. Annual estimates are excluded unless a year-end W-2 is entered below.'));
  // Year-end W-2 (#249): what was withheld sets the net rate for an expected bonus in the register.
  rules.append(el('h4','Year-end W-2 · net bonus rate'));
  for(const [key,label] of [['w2Year','W-2 year'],['w2Gross','Gross pay'],['w2Federal','Federal withheld'],['w2State','State withheld'],['w2SocialSecurity','Social Security withheld'],['w2Medicare','Medicare withheld']])
    input(key,label,'number',{w2Year:data.ledger?.w2?.year,w2Gross:data.ledger?.w2?.gross,w2Federal:data.ledger?.w2?.federal,w2State:data.ledger?.w2?.state,
      w2SocialSecurity:data.ledger?.w2?.socialSecurity,w2Medicare:data.ledger?.w2?.medicare}[key]);
  rules.append(el('p','With a W-2, expected bonuses in the register count once as net pay and every payoff screen says so. Without one, payoff excludes expected bonuses.'));
  const apply=el('button','Approve changes to plan');
  apply.type='button';
  const planState=()=>JSON.stringify([...Object.values(fields).map(f=>f.value),select.value]);
  const initialPlan=planState();
  const w2Keys=['w2Year','w2Gross','w2Federal','w2State','w2SocialSecurity','w2Medicare'];
  const w2Changed=()=>w2Keys.some(k=>fields[k].value!==fields[k].defaultValue);
  const readW2=()=>{const [year,gross,federal,state,socialSecurity,medicare]=w2Keys.map(k=>fields[k].valueAsNumber);return {year,gross,federal,state,socialSecurity,medicare};};
  const validPlan=()=>Object.values(fields).every(f=>f.checkValidity())&&Boolean(fields.date.value)===Boolean(fields.amount.value)&&(!w2Changed()||w2Keys.every(k=>fields[k].value==='')||w2NetRate(readW2())!=null);
  const updatePlan=()=>{apply.disabled=planState()===initialPlan||!validPlan();};
  rules.addEventListener('input',updatePlan);rules.addEventListener('change',updatePlan);updatePlan();
  apply.onclick=async()=>{
    if(apply.disabled||planState()===initialPlan)return;
    const ledger={...stub.data().ledger};
    if(Object.values(fields).some(f=>!f.checkValidity())||Boolean(fields.date.value)!==Boolean(fields.amount.value)){
      message.textContent='Check amounts and payment date.'; return;
    }
    for(const key of ['expenseMonthly','travelMonthly']) if(fields[key].value!==fields[key].defaultValue)ledger[key]=fields[key].value===''?null:fields[key].valueAsNumber;
    if(w2Changed()&&w2Keys.some(k=>fields[k].value!=='')){
      const w2=readW2();
      if(w2NetRate(w2)==null){message.textContent='Check the W-2: every box, a whole year, and withholding not above gross pay.';return;}
      ledger.w2=w2;
    }else if(w2Changed())delete ledger.w2;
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
      const suggested=purposes(data).includes(name)?name:rows.filter(r=>r.name===name).every(r=>r.card)?'Credit card':'Other · review';
      select.append(new Option('Choose purpose',''));
      for(const role of purposes(data)) select.append(new Option(role,role,false,role===suggested));
      select.onchange=()=>result.replaceChildren();
      label.append(select); preview.append(label);
      choices.set(name,select);
    }
    const check=el('button','Review changes'),result=el('div');
    check.type='button';
    check.onclick=()=>{
      result.replaceChildren();
      try{
        const batch=rows.map(r=>{
          const purpose=choices.get(r.name).value;
          if(r.kind==='balance' && ['Other · review','Personal & Travel'].includes(purpose)) throw Error('Map each statement to an individual account.');
          if(r.kind==='balance' && flow.entries.find(e=>e.name===purpose)?.date>r.date) throw Error('Statement predates existing evidence.');
          return {...r,name:purpose,kind:purpose==='Other · review'?'review':r.kind};
        });
        const ledger=approve(stub.data().ledger,batch,snapshot);
        const {pairs,pending}=reconcile(ledger.rows);
        result.append(el('p',ledger.rows.length+' posted rows · '+pairs.length+' proposed pairs · '+pending.length+' need review. No automatic spending edits.'));
        for(const r of batch.filter(r=>r.kind==='balance')){
          const prior=flow.entries.find(e=>e.name===r.name);
          const tie=rollForward(data.ledger,r);
          result.append(el('p',tie?'Posted balance '+cash(tie.expected)+' · statement variance '+cash(tie.variance):'No opening comparison available'));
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
  const reports=el('a','Review posted activity in Budget');
  reports.href=(document.documentElement.dataset.basePath || './')+'budget/';
  book.append(reports);
  const heading=root.querySelector(".screen-head");
  if (heading) heading.after(book); else root.prepend(book);

}

export function bankControls(book,data,stub,live,snapshot,feed){
  if(!stub.bank)return;
  const group=el('details'),status=el('p'),actions=el('div'),preview=el('div');
  status.setAttribute('role','status');
  group.append(el('summary',live?'Bank connection · Plaid':'Plaid Sandbox · test accounts only'),
    el('p','Review posted activity and cached balances before applying. This does not move money. A current bank observation is separate from a monthly opening statement.'),
    status,actions,preview);
  book.append(group);
  const button=(label,handler,target=actions)=>{
    const control=el('button',label);
    control.type='button';control.className='btn';
    control.onclick=async()=>{
      control.disabled=true;
      try{await handler();}
      catch(e){status.textContent=e.message||'Review unavailable.';}
      finally{control.disabled=false;}
    };
    target.append(control);
  };
  let busy=false;
  async function run(action,connection){
    if(busy)return;
    busy=true;
    preview.replaceChildren();actions.replaceChildren();
    status.textContent='Checking connection…';
    try{
      const result=feed??await stub.bank(action,connection);
      if(result.recovery){
        status.textContent='Connection outcome uncertain. Check connection again. If this persists, reconcile the existing grant before trying another link.';
        return;
      }
      if(action==='connect'||action==='repair'){
        const address=new URL(result.url);
        if(address.origin!=='https://secure.plaid.com')throw Error('Invalid link destination');
        const link=el('a','Continue securely at Plaid');
        link.href=address.href;link.target='_blank';link.rel='noopener noreferrer';
        preview.append(link);
        status.textContent='Complete bank consent in the new tab, then return here.';
        button('Check consent',()=>run('finish'));
      }else if(action==='sync'||action==='inbox'){
        if(result.environment!==(live?'production':'sandbox'))throw Error('Environment mismatch');
        const choices={};
        for(const a of result.accounts){
          const label=el('label',a.name+' · ref '+a.id.slice(-6)+' · '+cash(a.current)+' · '+a.source+' · as of '+day(a.asOf)+' · retrieved '+day(a.retrievedAt));
          const pick=el('select');
          pick.append(new Option('Choose purpose',''));
          for(const role of purposes(data))pick.append(new Option(role,role,false,(data.ledger?.bankMapping?.[a.id]??a.name)===role));
          choices[a.id]=pick;
          label.append(pick);preview.append(label);
        }
        const ready=result.rows.length+' posted entries available.';
        status.textContent=ready;
        const summary=el('div');
        const previous=stub.data().ledger??{};
        const lost=Object.keys(previous.bankMapping??{}).some(id=>!Object.hasOwn(choices,id));
        let confirm;
        if(lost){
          const label=el('label');
          confirm=el('input');confirm.type='checkbox';
          label.append(confirm,el('span','Account references changed. Retain approved history through the last posted day and review only later entries. Verify all account assignments first.'));
          preview.append(label);
        }
        preview.onchange=()=>{summary.replaceChildren();status.textContent=ready;};
        button('Review bank changes',()=>{
          summary.replaceChildren();
          const mapping=Object.fromEntries(Object.entries(choices).map(([id,node])=>[id,node.value]));
          const posted={...result,rows:result.rows.filter(r=>!r.pending)};
          const {ledger,counts,through,excluded}=bankProposal(previous,posted,mapping,snapshot,!!confirm?.checked);
          if(through)summary.append(el('p','History kept through '+through+' · '+excluded+' incoming entries excluded through that day. Reconcile late corrections separately.'));
          summary.append(el('p',counts.added+' new · '+counts.matched+' already recorded, skipped · '+counts.changed+' corrected · '+counts.removed+' removed. Changed rows need review. Saved Settings stay unchanged.'));
          {const p=el('p','After approving, see each transaction in ');const a=el('a','Transactions');a.href=(document.documentElement?.dataset?.basePath || './')+'transactions/?view=recent';p.append(a);summary.append(p);}
          if(result.fixture){summary.append(el('p','Disposable test only. No household changes allowed.'));return;}
          button('Approve bank snapshot',async()=>{
            const error=await stub.saveLedger(ledger);
            if(error)throw Error(error);
            location.reload();
          },summary);
        },preview);
        preview.append(summary);
      }else{
        status.textContent=result.pending?'Waiting for bank consent':(result.linked??0)+(result.linked===1?' linked institution':' linked institutions');
        if(result.pending){
          button('Check consent',()=>run('finish'));
          button('Cancel pending link',()=>run('cancel'));
          return;
        }
        if(result.duplicate)status.textContent='This institution is already linked. Repair its connection instead.';
        if(result.repaired)status.textContent='Connection repaired. Refresh posted activity to review changes.';
        if(result.refreshRequired)status.textContent='Connection saved. Refresh posted activity to finish loading.';
        if(!result.fixture)for(const bank of result.connections??[]){
          button('Repair '+bank.name,()=>run('repair',bank.ref));
        }
        if(!live&&!result.linked&&!result.pending)button('Start disposable webhook test',()=>run('fixture'));
        if(result.linked){
          if(result.fixture&&!live){
            status.textContent='Test revision '+result.revision+' · '+result.posted+' posted · '+(result.observed?'Test transaction received':result.requested?'Waiting for signed update':'Ready for test transaction');
            if(!result.requested)button('Add fictional transaction',()=>run('simulate'));
            else button('Resend test notification',()=>run('notify'));
          }else button('Refresh posted activity',()=>run('sync'));
          button('View saved bank feed',()=>run('inbox'));
          button('Disconnect all institutions',()=>{
            preview.replaceChildren(el('p','Previously approved ledger snapshots will remain.'));
            button('Confirm disconnect',()=>run('disconnect'),preview);
          });
        }
        if(!result.fixture)button(result.linked?'Add a different institution':'Start Plaid Link',()=>{
          if(!live)return run('connect');
          preview.replaceChildren(el('p','Use Repair for an existing connection. A new connection can consume a trial slot even if you disconnect it later.'));
          button('Continue with a new institution',()=>run('connect'),preview);
        });
      }
    }catch{
      status.textContent=action==='finish'?'Consent could not be confirmed. Check connection before retrying.':
        'Bank service unavailable. Check deployment, permissions and session.';
    }
    finally{busy=false;if(!feed)button('Check connection',()=>run('status'));}
  }
  if(feed){group.open=true;run('inbox');}
  else {
    button('Check connection',()=>run('status'));
    return ()=>{group.open=true;return run('status');};
  }
}
