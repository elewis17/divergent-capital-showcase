// The dashboard never receives a bank session, hosted URL, or provider token.
export const dashboard='https://divergentcapitalllc.com';
export const portal='https://cfo.divergentcapitalllc.com';
export const topic='personal-cfo:preview:v1';
const requireValid=ok=>{if(!ok)throw Error('Invalid bank preview')};
const id=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{43}$/.test(s);
const timestamp=s=>typeof s==='string'&&s.length<=40&&Number.isFinite(Date.parse(s));

export function cleanPreview(feed){
  requireValid(feed?.environment==='production'&&feed.fixture===false&&Number.isSafeInteger(feed.revision)&&feed.revision>0);
  requireValid(Array.isArray(feed.accounts)&&feed.accounts.length>0&&feed.accounts.length<=500);
  requireValid(Array.isArray(feed.rows)&&feed.rows.length<=100000);
  const known=new Set(), seen=new Set();
  const accounts=feed.accounts.map(a=>{
    requireValid(id(a.id)&&!known.has(a.id)&&typeof a.name==='string'&&a.name.length<=250);
    requireValid(a.current===null||Number.isFinite(a.current));
    requireValid(timestamp(a.retrievedAt)&&(a.asOf===null||timestamp(a.asOf))&&['Balance request','Cached'].includes(a.source));
    const kind=s=>s===undefined||s===null||(typeof s==='string'&&s.length<=40&&/^[a-z0-9 -]*$/i.test(s));
    requireValid(kind(a.type)&&kind(a.subtype));
    known.add(a.id);
    return {id:a.id,name:a.name,current:a.current,asOf:a.asOf,retrievedAt:a.retrievedAt,source:a.source,
      ...(a.type?{type:a.type}:{}),...(a.subtype?{subtype:a.subtype}:{})};
  });
  const rows=feed.rows.map(r=>{
    requireValid(known.has(r.account)&&id(r.id)&&!seen.has(r.id)&&Number.isFinite(r.value));
    requireValid(typeof r.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(r.date)&&new Date(r.date).toISOString().startsWith(r.date));
    requireValid(['review','move'].includes(r.kind));
    // Optional detail for the reconciliation preview (#174). Older portals simply omit it.
    requireValid(r.pending===undefined||typeof r.pending==='boolean');
    requireValid(r.pendingId===undefined||r.pendingId===null||id(r.pendingId));
    requireValid(r.description===undefined||r.description===null||(typeof r.description==='string'&&r.description.length<=250));
    requireValid(r.category===undefined||r.category===null||(typeof r.category==='string'&&r.category.length<=100));
    requireValid(r.bankName===undefined||r.bankName===null||(typeof r.bankName==='string'&&r.bankName.length<=250));
    seen.add(r.id);
    return {id:r.id,account:r.account,date:r.date,value:r.value,kind:r.kind,source:'Plaid',
      ...(r.pending?{pending:true}:{}),...(r.pendingId?{pendingId:r.pendingId}:{}),
      ...(r.description?{description:r.description}:{}),...(r.bankName?{bankName:r.bankName}:{}),...(r.category?{category:r.category}:{})};
  });
  return {environment:'production',fixture:false,revision:feed.revision,accounts,rows};
}

export function launchBank(view,receive,notice,{sync=false}={}){
  requireValid(view.location.origin===dashboard&&view.self===view.top);
  const nonce=view.crypto.randomUUID();
  const child=view.open(portal+'/#'+nonce,'_blank');
  if(!child)throw Error('Allow pop-ups for Personal CFO and try again.');
  let port,done=false;
  const stop=()=>{
    done=true;
    view.removeEventListener('message',handshake);
    view.removeEventListener('pagehide',stop);
    view.clearTimeout(timer);
    port?.close();
  };
  const handshake=e=>{
    if(done||port||e.source!==child||e.origin!==portal||e.data?.topic!==topic||
       e.data.nonce!==nonce||e.ports.length!==1)return;
    view.removeEventListener('message',handshake);
    port=e.ports[0];
    port.onmessage=event=>{
      if(done)return;
      if(event.data?.cancel){stop();notice('Banking closed. No changes made.');return;}
      try{
        const preview=cleanPreview(event.data);
        receive(preview);
        port.postMessage({received:true});
      }catch{notice('Invalid preview. Your ledger is unchanged.');}
      finally{stop();}
    };
    // sync asks the banking tab to send the saved feed without extra taps (#279).
    port.postMessage(sync?{ready:true,sync:true}:{ready:true});
    notice('Complete the review in the banking tab. Your ledger is unchanged.');
  };
  view.addEventListener('message',handshake);
  view.addEventListener('pagehide',stop);
  const timer=view.setTimeout(()=>{stop();notice('Bank preview expired. Reopen banking.');},15*60*1000);
  return stop;
}

// A preview is private, tab-scoped and bound to the authenticated household/user.
// The feed has already passed the origin/nonce and field allowlist checks. No token is stored.
const pendingKey='cfo:bank-review:v1';
export function pendingBankReview(storage, owner) {
  let memory=null;
  const clear=()=>{memory=null;try{storage.removeItem(pendingKey);}catch{}};
  const read=()=>{
    if(!owner)return null;
    if(memory)return memory;
    try {
      const raw=storage.getItem(pendingKey);
      if(!raw)return memory;
      const saved=JSON.parse(raw);
      if(saved.owner!==owner){clear();return null;}
      const feed=cleanPreview(saved.feed);
      const ids=new Set(feed.accounts.map(a=>a.id));
      const choices=Object.fromEntries(Object.entries(saved.choices??{}).filter(([id,value])=>ids.has(id)&&(value===null||typeof value==='string'&&value.length<=300)));
      return {feed,choices,persisted:true};
    }catch{clear();return null;}
  };
  return {read,clear,write(feed,choices={}){
    if(!owner)return false;
    const clean=cleanPreview(feed);
    memory={feed:clean,choices,persisted:false};
    try{storage.setItem(pendingKey,JSON.stringify({owner,feed:clean,choices}));memory.persisted=true;return true;}
    catch{return false;}
  }};
}
export function clearPendingBankReview(storage){try{storage.removeItem(pendingKey);}catch{}}
