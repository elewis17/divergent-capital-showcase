import { normalizeSavingsInputs } from '../../src/savings.mjs';
export function householdProfile(input){
  const {household,displayName,zone,currency}=input;
  if(![household,displayName].every(v=>typeof v==='string'&&v.trim()&&v.length<=80))throw Error('Enter both names, up to 80 characters each.');
  if(currency!=='USD'||!Intl.supportedValuesOf('timeZone').includes(zone))throw Error('Choose a valid time zone and USD currency.');
  return {household:household.trim(),displayName:displayName.trim(),zone,currency};
}
export function settingsGroups(sections,stub,local){
  const profile=document.createElement('details');
  profile.innerHTML='<summary>Profile + household</summary><form class="v14-form"><label>Household name<input name="household" required maxlength="80"></label><label>Display name<input name="displayName" required maxlength="80"></label><label>Time zone<select name="zone"></select></label><label>Currency<select name="currency"><option value="USD">USD · US dollar</option></select></label><p>Signed-in household members retain existing access. Profile fields do not change bank ownership or permissions.</p><button class="btn primary" type="submit">Save changes</button> <button type="reset" class="btn">Cancel</button><output role="status"></output></form>';
  const form=profile.querySelector('form');
  const fields=form.elements;
  const saved=stub.profile()??{};
  for(const name of ['household','displayName'])fields[name].defaultValue=saved[name]??'';
  for(const zone of Intl.supportedValuesOf('timeZone')){
    const selected=zone===(saved.zone??'America/New_York');
    fields.zone.add(new Option(zone.replaceAll('_',' ').replaceAll('/',' / '),zone,selected,selected));
  }
  const status=form.querySelector('output');
  let dirty=false;
  form.oninput=()=>{dirty=true;status.textContent='Unsaved changes';};
  window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue=true;}});
  form.onreset=()=>{dirty=false;profile.open=false;status.textContent='';};
  form.onsubmit=async e=>{
    e.preventDefault();
    const input=Object.fromEntries(new FormData(form));
    const controls=[...form.querySelectorAll('button,input,select')];
    controls.forEach(c=>c.disabled=true);
    status.textContent='Saving…';
    try{
      const next=householdProfile(input);
      const error=await stub.saveProfile(next);
      if(error){status.textContent=error;return;}
      for(const name of ['household','displayName'])fields[name].value=fields[name].defaultValue=next[name];
      for(const option of fields.zone.options)option.defaultSelected=option.value===next.zone;
      dirty=false;
      status.textContent='Changes saved.';
    }catch(error){status.textContent=error.message==='Enter both names, up to 80 characters each.'?error.message:'Could not save. Your changes are still here.';}
    finally{controls.forEach(c=>c.disabled=false);}
  };
  sections.children[0].replaceWith(profile);
  const management=document.createElement('details');
  management.id='data-management';
  management.innerHTML='<summary>Data management</summary>';
  for(const [text,path] of [['Imports','/settings?section=master-data'],['Categories','/settings?group=data&tool=categories'],['Transaction rules','/transactions?view=rules']]){
    const a=document.createElement('a');a.href=local(path);a.textContent=text+' ›';a.className='linkrow';management.append(a);
  }
  sections.children[3].replaceWith(management);
  const prefs=sections.lastElementChild;
  if(stub.saveSavingsInputs)prefs.before(savingsForm(stub));
  prefs.innerHTML='<summary>Security + preferences</summary><h3>Sign-in</h3><p>Google sign-in. Authentication and MFA are managed through your existing sign-in provider.</p><a href="https://myaccount.google.com/security" target="_blank" rel="noopener noreferrer">Open Google security settings ↗</a><h3>Appearance</h3><label>Theme<select><option value="">Follow device</option><option value="dark">Dark</option><option value="light">Light</option></select></label><output role="status"></output>';
  const select=prefs.querySelector('select');
  try{select.value=localStorage.getItem('dc-theme')||'';}catch{}
  select.onchange=()=>{
    try{
      if(select.value)localStorage.setItem('dc-theme',select.value);else localStorage.removeItem('dc-theme');
      location.reload();
    }catch{prefs.querySelector('output').textContent='Unable to store theme on this device.';}
  };
}

// Task #363: the three figures the savings rate needs and no transaction shows.
function savingsForm(stub){
  const group=document.createElement('details');
  group.id='savings-inputs';
  group.innerHTML='<summary>Savings rate inputs</summary><form class="v14-form" novalidate><label>Gross pay per year ($)<input name="grossPay" inputmode="decimal" autocomplete="off"></label><label>Roth 401(k) contribution (% of gross pay)<input name="rothPercent" inputmode="decimal" autocomplete="off"></label><label>Employer match (% of gross pay)<input name="matchPercent" inputmode="decimal" autocomplete="off"></label><p>Used only for the savings rate, as estimates. Blank means not recorded. The forecast and income replacement do not use these.</p><button class="btn primary" type="submit">Save changes</button> <button type="reset" class="btn">Cancel</button><output role="status"></output></form>';
  const form=group.querySelector('form');
  const fields=form.elements;
  const names=['grossPay','rothPercent','matchPercent'];
  const saved=stub.savingsInputs()??{};
  for(const name of names)fields[name].defaultValue=saved[name]??'';
  const status=form.querySelector('output');
  form.oninput=()=>{status.textContent='Unsaved changes';};
  form.onreset=()=>{group.open=false;status.textContent='';};
  form.onsubmit=async e=>{
    e.preventDefault();
    let next;
    try{next=normalizeSavingsInputs(Object.fromEntries(new FormData(form)));}
    catch(error){status.textContent=error.message;return;}
    const button=form.querySelector('[type=submit]');
    button.disabled=true;
    status.textContent='Saving…';
    try{
      const error=await stub.saveSavingsInputs(next);
      if(error){status.textContent=error;return;}
      for(const name of names)fields[name].value=fields[name].defaultValue=next[name]??'';
      status.textContent='Changes saved.';
    }catch{status.textContent='Could not save. Your changes are still here.';}
    finally{button.disabled=false;}
  };
  return group;
}
