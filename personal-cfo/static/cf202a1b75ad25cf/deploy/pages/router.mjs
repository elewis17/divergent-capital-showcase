import { readableDates, typedNames } from '../../src/format.mjs';
import {calendarCategoryView} from './v14-money.mjs';
import {settingsGroups} from './profile.mjs';
import { reserveSource } from '../../src/money.mjs';
import { household, promoteBankBalances } from '../../src/ledger.mjs';
import { mountAccounts } from './accounts.mjs';
import {pendingBankReview,clearPendingBankReview} from './bank-transfer.mjs';
import { bindJsonForms } from '../../assets/forms.js';
import { bindPayoffControls } from '../../assets/payoff.mjs';
import { evaluate } from '../../src/engine.mjs';
import { masterDataTotals, recordLine } from '../../src/master-data.mjs';
import { normalizeDecision } from '../../src/records.mjs';
import { decisionEffects, layout } from '../../src/views.mjs';
import { createAuth, protectPrivateView } from '../../src/client/auth.mjs';
import { alfredReview, alfredShell, bindAlfred, bindTheme, moneyData } from './alfred.mjs';
import { bindMoney } from './money-screens.mjs';
import config from './config.mjs';
import { demoDecisions, fictionalInputs, fictionalMasterData, reviewData } from './fixtures.mjs';
import { renderRoute } from './render.mjs';
import { pageUrl, placement, signedInPage } from './routes.mjs';
import { createDataStub } from './stub-data.mjs';
import { createSupabaseData } from './supabase-data.mjs';

const base = document.documentElement.dataset.basePath;
const buildId = new URL(import.meta.url).pathname.split('/').at(-4);
function versionLinks(root){
  for(const link of root.querySelectorAll('a[href]')){
    const raw=link.getAttribute('href');
    if(!raw||raw.startsWith('#')||link.origin!==location.origin||!link.pathname.startsWith(base)||!link.pathname.endsWith('/'))continue;
    const target=new URL(link.href);
    // A same-document hash on Settings would otherwise skip routing entirely.
    if(target.pathname===local('/settings') && target.hash==='#banking'){
      target.pathname=base;
      target.searchParams.set('tab','money');
      target.searchParams.set('section','accounts');
    }
    if (target.pathname === local('/sign-in') && !target.searchParams.has('next') && reviewRoute) {
      const destination = new URL(location.pathname, location.origin);
      for (const key of ['tab','period','property','at','view','m']) {
        if (params.has(key)) destination.searchParams.set(key, params.get(key));
      }
      destination.searchParams.set('build', buildId);
      target.searchParams.set('next', destination.pathname + destination.search);
    }
    target.searchParams.set('build',buildId);
    link.href=target.pathname+target.search+target.hash;
  }
}
const url = new URL(location.href);
const local = path => pageUrl(base, path);
const routeFor = pathname => pathname.startsWith(base) ? '/' + pathname.slice(base.length).replace(/\/$/, '') : null;
// Old /inputs/ links land on the renamed Settings page with the same query and anchor.
if (routeFor(url.pathname) === '/inputs') {
  location.replace(pageUrl(base, '/settings') + url.search + url.hash);
  await new Promise(() => {});
}
const originalRoute = routeFor(url.pathname);
// Preserve destinations in production bookmarks after Calendar moved to Money.
const planLink=originalRoute==='/' && url.searchParams.get('tab')==='plan';
const oldDay=/^#d-(\d{4}-\d{2}-\d{2})$/.exec(url.hash)?.[1];
if ((planLink || originalRoute==='/calendar') &&
    (oldDay || ['#month-calendar','#cash-calendar','#month-end'].includes(url.hash))) {
  const month=oldDay?.slice(0,7) || url.searchParams.get('m');
  const destination=new URL(local('/calendar'),location.origin);
  if(month)destination.searchParams.set('m',month);
  if(oldDay)destination.searchParams.set('day',oldDay);
  if(['#month-end','#cash-calendar'].includes(url.hash))destination.searchParams.set('section','cash');
  destination.searchParams.set('build',buildId);
  location.replace(destination.href);
  await new Promise(()=>{});
}
if(planLink && ['#payoff','#replacement'].includes(url.hash)){
  location.replace(local(url.hash==='#payoff'?'/decisions/payoff':'/forecast')+'?build='+buildId);
  await new Promise(()=>{});
}
// Money defaults to Calendar. Old banking bookmarks must still mount the
// account tools, including on phone where the Transactions pane hides them.
if (url.hash==='#ledger' && originalRoute==='/' && url.searchParams.get('tab')==='money'){
  location.replace(local('/settings')+'?group=data#ledger');await new Promise(()=>{});
}
if (['#banking','#account-tools'].includes(url.hash) &&
    (originalRoute==='/settings' || originalRoute==='/' && url.searchParams.get('tab')==='money')) {
  url.pathname=base;
  url.searchParams.set('tab','money');
  url.searchParams.set('section','accounts');
  if (originalRoute==='/settings') {
    location.replace(url.href);
    await new Promise(()=>{});
  } else if (location.href!==url.href) history.replaceState(history.state,'',url.href);
}
// Fragment-only navigation skips module initialization. Reuse the same route
// resolver for bookmarks opened over a page already showing the parent tab.
window.addEventListener('hashchange',()=>{
  const hash=location.hash;
  const target=document.getElementById(hash.slice(1));
  if(target){
    for(let panel=target.closest('details');panel;panel=panel.parentElement?.closest('details'))panel.open=true;
    target.scrollIntoView();
    return;
  }
  if((['#banking','#account-tools'].includes(hash) &&
      (originalRoute==='/settings'||originalRoute==='/'&&url.searchParams.get('tab')==='money'&&url.searchParams.get('section')!=='accounts')) ||
     (planLink&&['#payoff','#replacement'].includes(hash)) ||
     ((planLink||originalRoute==='/calendar')&&(/^#d-\d{4}-\d{2}-\d{2}$/.test(hash)||['#month-calendar','#month-end','#cash-calendar'].includes(hash))))location.reload();
});
const section = url.searchParams.get('section');
const requestedRoute = originalRoute==='/settings' && ['master-data','confidence'].includes(section) ? '/'+section :
  originalRoute==='/calendar' && section==='forecast' ? '/forecast' : originalRoute;
const screenRoutes = ['/transactions', '/budget', '/spending', '/safe', '/statements', '/calendar'];
const reviewRoute = requestedRoute === '/' || requestedRoute === '/alfred' || screenRoutes.includes(requestedRoute);
const route = requestedRoute === '/cockpit' ? '/' : requestedRoute === '/settings' ? '/inputs' : requestedRoute;
const params = url.searchParams;
if(route==='/sign-out')clearPendingBankReview(sessionStorage);
const demoToken = 'fictional-preview';
const halt = () => new Promise(() => {});
const panel = (title, body) => layout(title, '<section class="panel login">' + body + '</section>', undefined, '/', '', !(config?.live && !visitorDemo));

// Live mode (#20): Supabase sign-in, then the household's own records. Without a config the
// build stays the fictional in-browser preview from #19.
const auth = config && createAuth({ supabaseUrl: config.supabaseUrl, anonKey: config.anonKey, prefix: config.prefix, base });
if (auth && !protectPrivateView(window)) await halt();
let gate = null;
let stub;
let visitorDemo = false;
let bankReview;
const signOut=()=>{clearPendingBankReview(sessionStorage);if(auth)return auth.signOut();stub?.reset();location.assign(local('/sign-in'));};
if (!auth && reviewRoute && base === '/personal-cfo/') {
  gate = panel('Unavailable', '<p>Personal CFO sign-in is unavailable. Try again later.</p>');
} else if (!auth) {
  stub = createDataStub(base, sessionStorage);
} else if (route === '/auth/callback') {
  const callbackUrl = location.href;
  history.replaceState(null, '', location.pathname);
  const next = await auth.finishSignIn(callbackUrl);
  location.replace(signedInPage(next ?? local('/sign-in') + '?failed', buildId));
  await halt();
} else if (route === '/sign-in') {
  gate = panel('Sign in', '<p>Private. Owner sign-in required.</p>' +
    (params.has('failed') ? '<p role="alert">Sign-in didn\'t complete. Try again.</p>' : '') +
    '<button class="btn primary" type="button" data-google-sign-in>Continue with Google</button>');
} else {
  const access = await auth.access();
  if (access.status === 'signed-out') {
    clearPendingBankReview(sessionStorage);
    visitorDemo = true;
    const {scenario} = await import('./streamer.mjs');
    stub = createDataStub(base, sessionStorage, scenario);
  } else if (access.status === 'not-authorized') {
    clearPendingBankReview(sessionStorage);
    gate = panel('Not authorized', '<p>This account isn\'t allowed into Personal CFO.</p><button class="btn" type="button" data-sign-out>Sign out</button>');
  } else if (access.status !== 'ok') {
    gate = panel('Unavailable', '<p>Personal CFO storage isn\'t reachable right now. Try again in a minute.</p>');
  } else {
    if(config.live)bankReview=pendingBankReview(sessionStorage,JSON.stringify([access.householdId,access.session.userId]));
    try {
      stub = await createSupabaseData({ supabaseUrl: config.supabaseUrl, anonKey: config.anonKey, prefix: config.prefix,
        accessToken: access.session.accessToken, householdId: access.householdId, live: config.live,
        ownerId: access.session.userId,
        propertyOwnerId: route === '/decisions/payoff' ? access.session.userId : undefined,
        sample: config.live ? {} : fictionalInputs,
        fixtures: config.live ? {} : { rental: { properties: fictionalInputs.properties, rentalStatus: fictionalInputs.rentalStatus }, demoDecisions, reviewData, masterData: fictionalMasterData }
      }).load({ readOnly: reviewRoute });
    } catch {
      gate = panel('Unavailable', '<p>Personal CFO couldn\'t load your records. Reload to try again.</p>');
    }
  }
}
let raw = stub?.data(params.get('review'));
const inBooks=['/inputs','/','/alfred','/money-flow','/forecast','/decisions/payoff','/decisions'].includes(route)||screenRoutes.includes(route);
if(inBooks && !visitorDemo && raw && !gate)raw=reserveSource(raw,stub?.masterData());
// Task #211: the confidence and decision preview routes read the same bank balances.
if((inBooks || ['/confidence','/decisions/preview'].includes(route)) && !visitorDemo && raw?.ledger)raw={...raw,ledger:promoteBankBalances(raw.ledger,(raw.propertyCashPlans??[]).map(p=>p.name).concat('Financial Freedom'))};
const data = gate || (!(config?.live && !visitorDemo) && params.has('review')) ? raw : household(raw,stub?.masterData());
// Saved source lines carry ISO dates; show them as Nov 2026. Names, typed text and fields stay as typed.
function showReadableDates(root,sample){
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  const nodes=root.nodeType===Node.TEXT_NODE?[root]:[];
  while(walker.nextNode())nodes.push(walker.currentNode);
  let names;
  for(const node of nodes){
    if(node.parentElement?.closest('script,style,textarea,option,.name,[data-verbatim],[contenteditable]'))continue;
    if(readableDates(node.data)===node.data)continue;
    // Read the records only when a line has a date, and fresh each time so new entries count.
    names??=typedNames(data,raw,stub?.data(),stub?.masterData(),stub?.decisions?.(),bankReview,moneyData(data,sample));
    const next=readableDates(node.data,names);
    if(next!==node.data)node.data=next;
  }
}
function finishPage(sample){
  showReadableDates(document.body,sample);
  new MutationObserver(changes=>{
    for(const change of changes){
      if(change.type==='characterData')showReadableDates(change.target,sample);
      else for(const node of change.addedNodes)showReadableDates(node,sample);
    }
  }).observe(document.body,{subtree:true,childList:true,characterData:true});
  const main=document.querySelector('main');
  if(!main || gate) return;
  main.dataset.build=buildId;
  const month=params.get('m') || params.get('day')?.slice(0,7);
  for(const link of main.querySelectorAll('.subnav a[href]')){
    const dest=new URL(link.href);
    if(month && /^\d{4}-(0[1-9]|1[012])$/.test(month) &&
       [local('/calendar'),local('/budget')].includes(dest.pathname))dest.searchParams.set('m',month);
    if(dest.pathname===local('/transactions') && params.has('account'))dest.searchParams.set('account',params.get('account'));
    link.href=dest.pathname+dest.search+dest.hash;
  }
  if(params.get('group')==='data'){
    const group=document.getElementById('data-management');
    if(group){group.open=true;group.querySelector('summary').focus();}
  }
  if (visitorDemo) {
    // Audit item 38: signed out, the demo is marked as a demo before anything else, with a way to sign in.
    const label = document.createElement('div');
    label.className = 'demo-banner';
    label.setAttribute('role', 'note');
    label.dataset.demo = 'true';
    const text = document.createElement('p');
    text.textContent = 'You\'re not signed in. This is a demo with fictional data (Clutch McBling, a fictional gaming streamer), not your plan. Changes stay in this tab.';
    const link = document.createElement('a');
    link.className = 'btn primary';
    link.href = local('/sign-in');
    link.textContent = 'Sign in to see your plan';
    label.append(text, link);
    main.prepend(label);
  }
  // Unknown provenance must not be shown as a verified zero.
  function annotate(root){
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    while(walker.nextNode()){
      const node=walker.currentNode;
      if(!node.data.includes('$0')||node.parentElement.closest('[data-statement],input,textarea,option,script,style,svg')) continue;
      const next=node.data.replace(/\$0(?:\.00)?(?![.,]\d|\d| · (?:verified zero|assumed zero|unavailable|excluded|fully funded|evidence unavailable|not applicable|verified none))/gi,'$& · evidence unavailable');
      if(next!==node.data){
        node.data=next;
        if(/^[$]0(?:[.]00)? · evidence unavailable$/.test(next.trim())) node.parentElement.classList.add('zero-note');
      }
    }
  }
  annotate(main);
  const answer=document.querySelector('#ask-alfred');
  if(answer) new MutationObserver(()=>{annotate(answer);versionLinks(answer);}).observe(answer,{childList:true,subtree:true});
  if((document.getElementById('account-tools')||document.getElementById('account-management')) && !visitorDemo && !gate && !params.has('review')){
    mountAccounts(data,stub,Boolean(config?.live),bankReview);
    const target=document.getElementById(url.hash.slice(1));
    if(target){for(let panel=target.closest('details');panel;panel=panel.parentElement?.closest('details'))panel.open=true;target.scrollIntoView();}
  }
  new MutationObserver(changes=>{
    for(const change of changes) for(const child of change.addedNodes) {
      if(child.nodeType===1) annotate(child);
      else if(child.nodeType===3 && child.data.includes('$0')) annotate(change.target);
    }
  }).observe(main,{childList:true,subtree:true});
  for(const link of document.querySelectorAll('.bottom-nav a[href="/"],.side-nav a[href="/"],.back-link[href="/"]')){
    link.setAttribute('href','/cockpit');
  }
}
const notice = params.has('saved') ? 'Saved.' : '';

function renderPage() {
  return gate ?? renderRoute({ route, params, stub, data, notice, token: demoToken });
}

async function sendJson(destination, form, signal) {
  signal?.throwIfAborted();
  const target = routeFor(new URL(destination, location.href).pathname);
  const path = target === '/settings' ? '/inputs' : target;
  const fail = (message, status = 400) => Response.json({ message }, { status });
  const saved = path => ({ redirected: true, url: new URL(local(path), location.origin).href });
  if (params.has('review')) return fail('State reviews are read only.');
  switch (path) {
    case '/decisions/preview': {
      const decision = normalizeDecision(form);
      const result = evaluate(data, decision);
      return new Response(decisionEffects(data, result.baseline, result.decision));
    }
    case '/decisions': {
      const error = await stub.saveDecision(form);
      return error ? fail(error) : saved('/decisions?saved');
    }
    case '/inputs': {
      const error = await stub.saveInputs(form);
      return error ? fail(error, 409) : saved('/inputs?saved#spending');
    }
    case '/master-data': {
      const error = await stub.saveMasterData(form);
      return error ? fail(error) : saved('/master-data?saved#' + encodeURIComponent(form.section));
    }
    default:
      return fail('Page not found.', 404);
  }
}

function rebaseLinks(root) {
  for (const attribute of ['href', 'action', 'data-preview']) {
    for (const element of root.querySelectorAll('[' + attribute + '^="/"]')) {
      const path = element.getAttribute(attribute);
      if (!path.startsWith('//') && !path.startsWith(base)) element.setAttribute(attribute, local(path));
    }
  }
  versionLinks(root);
}

if (reviewRoute && !gate) {
  const sample = (config?.live && !visitorDemo) ? null : visitorDemo ? (await import('./streamer.mjs')).sample : (await import('./alfred-sample.mjs')).default;
  document.querySelector('link[href$="/assets/app.css"]')?.remove();
  document.title = 'Alfred · Personal CFO';
  document.body.innerHTML = alfredReview({ base, tab: params.get('tab'), screen: screenRoutes.includes(route) ? route.slice(1) : null, params, stub, data, sample, signedIn: !visitorDemo });
  document.querySelector('[data-sign-out]')?.addEventListener('click', signOut);
  bindAlfred(document, { base, data, stub, sample });
  bindMoney(document, { data: moneyData(data, sample), stub, signedIn: !visitorDemo });
  finishPage(sample);
  await import('../../assets/design.js');
  rebaseLinks(document.body);
  if(url.hash)document.getElementById(url.hash.slice(1))?.scrollIntoView();
  document.body.dataset.ready = 'true';
  await halt();
}
const rendered = new DOMParser().parseFromString(renderPage(), 'text/html');
rendered.body.querySelectorAll('script').forEach(script => script.remove());
document.title = (config?.live && !visitorDemo) ? rendered.title.replace(/ · Personal CFO UAT$/, ' · Personal CFO') : rendered.title;
document.body.className = rendered.body.className;
const detail=rendered.querySelector('main');
const [active, sub] = placement[requestedRoute] ?? ['plan'];
const sample = (config?.live && !visitorDemo) || gate ? null : visitorDemo ? (await import('./streamer.mjs')).sample : (await import('./alfred-sample.mjs')).default;
const signedIn = (!visitorDemo && !gate) || !!detail.querySelector('[data-sign-out]');
detail.querySelectorAll('.app-header,.back-link,[data-sign-out]').forEach(el=>el.remove());
document.body.innerHTML=alfredShell({base,active,sub:gate?null:sub,signedIn,sample});
const main=document.querySelector('main');
main.classList.add('detail');
main.append(...detail.childNodes);
if(!gate && ['/inputs','/master-data','/confidence'].includes(route)){
  main.classList.add('v-settings');
  const sections=document.createElement('div');
  sections.className='settings-sections';
  const paths=[
    ['Profile + household','/settings?section=master-data'],
    ['Financial assumptions','/settings#financial-settings'],
    ['Connected institutions','/?tab=money&section=accounts#banking'],
    ['Data management','/settings?section=confidence']
  ];
  for(const [label,path] of paths){
    const a=document.createElement('a');
    a.textContent=label;
    a.href=local(path);
    sections.append(a);
  }
  const preferences=document.createElement('details');
  const summary=document.createElement('summary');
  summary.textContent='Security + preferences';
  const note=document.createElement('p');
  note.textContent='Use the header to change theme or sign out. Sign-in security is managed by your Google account.';
  const version=document.createElement('p');
  version.textContent='Dashboard totals are rounded to whole dollars. Account balances show cents. Build '+buildId;
  preferences.append(summary,note,version);
  sections.append(preferences);
  if(stub?.profile)settingsGroups(sections,stub,local);
  if(route==='/inputs'&&!visitorDemo){
    const management=sections.querySelector('#data-management');
    if(management){const book=document.createElement('div');book.id='account-management';management.append(book);}
  }
  if(requestedRoute==='/settings' && params.get('tool')==='categories'){
    const management=sections.querySelector('#data-management');
    if(management){
      const form=document.createElement('div');
      form.className='v14-money';
      form.innerHTML=calendarCategoryView(data,path=>local(path),new URLSearchParams('from=settings'));
      management.append(form);
      management.open=true;
    }
  }
  const title=main.querySelector('.screen-head');
  if(title)title.after(sections);else main.prepend(sections);
  main.querySelector('.input-navigation')?.remove();
  for(const item of main.querySelectorAll('.input-disclosure'))item.open=false;
}
if(!gate && route==='/forecast'){
  const a=document.createElement('a');a.href=local('/calendar');a.textContent='← Timeline';main.prepend(a);
}
if(gate){
  document.querySelector('.frame > nav').remove();
  document.querySelector('#ask-alfred').remove();
  bindTheme(document);
}else{
  bindAlfred(document,{base,data,stub,sample});
  if(!config?.live && !visitorDemo){
    const badge=document.createElement('small');
    badge.textContent=base==='/review/'?'Fictional preview':'Fictional UAT';
    main.querySelector('.screen-head')?.append(badge);
  }
}
document.querySelector('[data-google-sign-in]')?.addEventListener('click', () => auth.startSignIn(params.get('next') ?? signedInPage(base, buildId)));
document.querySelector('[data-sign-out]')?.addEventListener('click', signOut);

const exportLink = document.querySelector('a[href="/master-data.json"]');
exportLink?.addEventListener('click', event => {
  event.preventDefault();
  const records = stub.masterData();
  const blob = new Blob([JSON.stringify({ ...records, totals: masterDataTotals(records) }, null, 2)], {
    type: 'application/json'
  });
  const link = document.createElement('a');
  link.download = (config?.live && !visitorDemo) ? 'personal-cfo-master-data.json' : 'personal-cfo-fictional-master-data.json';
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
finishPage(sample);
await import('../../assets/design.js');
rebaseLinks(document.body);
bindJsonForms(document, { sendJson, home: base });
bindPayoffControls(document);
if (!gate && !params.has('review') && ['/master-data', '/inputs'].includes(route)) mountReview();
// Panels mounted above (review, ledger) also go right under the title; keep the sub-nav first.
const inlineNav = main.querySelector('.subnav.inline');
if (inlineNav) main.querySelector('.screen-head')?.after(inlineNav);
if (!gate && ['/master-data','/confidence','/inputs'].includes(route)) {
  if(route==='/inputs'){
    const config=document.createElement('details');
    config.id='financial-settings';
    const heading=document.createElement('summary');
    heading.textContent='Financial assumptions';
    config.append(heading);
    const sections=main.querySelector('.settings-sections');
    sections.children[1].replaceWith(config);
    for(const item of [...main.children]){
      if(!item.matches('.screen-head,.settings-sections,.demo-banner,.glossary,script,style')&&!item.contains(config)&&!item.textContent.trim().startsWith('What these words mean'))config.append(item);
    }
    for(const item of config.querySelectorAll('details[open]'))item.open=false;
    // Settings groups the fields after the walkthrough has selected its target.
    if(config.querySelector('.walk')){
      config.open=true;
      for(let panel=config.querySelector('.spotlight')?.closest('details');panel;panel=panel.parentElement?.closest('details'))panel.open=true;
    }
    for(const node of main.querySelectorAll('h1'))node.textContent='Settings';
  }
}
if (url.hash) {
  const target = document.getElementById(url.hash.slice(1));
  for(let group=target?.closest('details');group;group=group.parentElement?.closest('details')) group.open=true;
  target?.scrollIntoView();
}
document.body.dataset.ready = 'true';

// A separate review avoids submitting the edited Inputs form or accepting
// client-supplied balances. Only allowlisted proposals are written by the store.
function mountReview() {
  const master = stub.masterData();
  if (!master?.sections) return;
  const changes = stub.reviewInputs();
  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    return node;
  };
  const box = el('details');
  box.className = 'panel';
  box.id = 'refresh-inputs';
  box.append(el('summary', 'Review Master Data → Settings · Revision ' + master.revision + ' · ' + changes.length + (changes.length === 1 ? ' proposal' : ' proposals')));
  box.append(el('p', 'As of ' + master.effectiveDate + '. Select only the changes you want. Amounts are estimates. Applying reloads this page, so save other edits first.'));
  const labelOf = key => key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  const display = (value, key) => {
    if (value == null || value === '') return 'Blank';
    if (typeof value === 'object') return Object.entries(value)
      .map(([k, v]) => labelOf(k) + ' ' + display(v, k)).join(' · ');
    if (!Number.isFinite(value)) return String(value);
    if (/rate|growth|return/i.test(key)) return (100 * value).toLocaleString('en-US', { maximumFractionDigits: 4 }) + '%';
    if (/month|horizon|days/i.test(key) && !/transfer/i.test(key)) return String(value);
    return value.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  };
  const form = el('form');
  const choices = changes.map(change => {
    const label = el('label');
    const check = el('input');
    check.type = 'checkbox';
    label.append(check, el('strong', change.label.replace(/([a-z])([A-Z])/g, '$1 $2')), el('span', 'Saved: ' + display(change.prior, change.path)),
      el('span', 'Proposed: ' + display(change.value, change.path)));
    form.append(label);
    return check;
  });
  const apply = el('button', 'Apply selected changes');
  apply.type = 'submit';
  apply.className = 'btn primary';
  apply.disabled = true;
  const cancel = el('button', 'Cancel');
  cancel.type = 'button';
  cancel.className = 'btn';
  const status = el('p');
  status.setAttribute('role', 'status');
  form.onchange = () => { apply.disabled = !choices.some(c => c.checked); };
  cancel.onclick = () => { form.reset(); apply.disabled = true; box.open = false; };
  form.onsubmit = async event => {
    event.preventDefault();
    const selected = changes.filter((_, i) => choices[i].checked).map(c => c.path);
    if (!selected.length || apply.disabled) return;
    apply.disabled = cancel.disabled = true;
    choices.forEach(c => { c.disabled = true; });
    try {
      const error = await stub.approveInputs(selected);
      if (error) status.textContent = error;
      else location.assign(local('/inputs?saved'));
    } catch { status.textContent = 'Could not confirm the update. Reload to check the saved values.'; }
  };
  if (changes.length) { const actions = el('div'); actions.className = 'form-actions'; actions.append(apply, cancel); form.append(actions, status); box.append(form); }
  box.append(el('p', 'Gross compensation and rental targets are reference values. The forecast uses take-home pay and DealStack rental cash after costs. No change to withholding or paycheck cadence.'));
  for (const section of master.sections.filter(s => ['employment','rental-performance','events','goals','rules','forecast','accounts','attributes','investment-attributes','ledger','properties','mortgage'].includes(s.id))) {
    const group = el('details');
    group.append(el('summary', section.title + ' · ' + section.rows.length + ' rows'));
    for (const row of section.rows) group.append(el('p', recordLine(section, row)));
    box.append(group);
  }
  document.querySelector('main .screen-head')?.after(box);
}
