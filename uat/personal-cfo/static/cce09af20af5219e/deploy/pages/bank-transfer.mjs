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
    known.add(a.id);
    return {id:a.id,name:a.name,current:a.current,asOf:a.asOf,retrievedAt:a.retrievedAt,source:a.source};
  });
  const rows=feed.rows.map(r=>{
    requireValid(known.has(r.account)&&id(r.id)&&!seen.has(r.id)&&Number.isFinite(r.value));
    requireValid(typeof r.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(r.date)&&new Date(r.date).toISOString().startsWith(r.date));
    requireValid(['review','move'].includes(r.kind));
    seen.add(r.id);
    return {id:r.id,account:r.account,date:r.date,value:r.value,kind:r.kind,source:'Plaid'};
  });
  return {environment:'production',fixture:false,revision:feed.revision,accounts,rows};
}

export function launchBank(view,receive,notice){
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
    port.postMessage({ready:true});
    notice('Complete the review in the banking tab. Your ledger is unchanged.');
  };
  view.addEventListener('message',handshake);
  view.addEventListener('pagehide',stop);
  const timer=view.setTimeout(()=>{stop();notice('Bank preview expired. Reopen banking.');},15*60*1000);
  return stop;
}
