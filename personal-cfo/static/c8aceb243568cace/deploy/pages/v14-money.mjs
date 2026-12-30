import {calendarCategoryEnabled, calendarFacts, monthlyBudgetFacts, monthRange, validMonth} from '../../src/v14-domain.mjs';
import {monthAt} from '../../src/performance.mjs';
import {formatDate, formatMoney} from '../../src/format.mjs';
import {registry} from '../../src/ledger.mjs';
import {categoriesByBudget, taggedRows, retirementPosting} from '../../src/money.mjs';
import {evaluate, floorHold, sweepPlan} from '../../src/engine.mjs';
import {accountsScreen,transactionsScreen} from './money-screens.mjs';

export const html = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const money = value => Number.isFinite(value) ? formatMoney(value) : 'Not recorded';
// Event movement can include an internal transfer. Household totals use amount,
// which the authoritative calendar read model sets to zero for those transfers.
const sum = items => items.reduce((total, item) => total + Math.round(item.amount * 100), 0) / 100;
const monthName = month => new Date(month + '-01T00:00:00Z').toLocaleDateString('en-US', {month:'long', year:'numeric', timeZone:'UTC'});
const dayName = date => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', {weekday:'long', month:'long', day:'numeric', timeZone:'UTC'});
const paramsWith = (params, changes) => new URLSearchParams({...Object.fromEntries(params ?? []), ...changes});
const localLink = (url, path, params, changes) => url(path + '?' + paramsWith(params, changes));
const currentMonth = (params, today) => validMonth(params?.get('m')) ? params.get('m') : today.slice(0,7);
const monthControls = (url, path, params, month) => '<div class="v14-month-control">' +
  '<a aria-label="Previous month" href="' + html(localLink(url,path,params,{m:monthAt(month,-1),day:''})) + '">‹</a>' +
  '<strong>' + html(monthName(month)) + '</strong><a aria-label="Next month" href="' +
  html(localLink(url,path,params,{m:monthAt(month,1),day:''})) + '">›</a></div>';

function scheduleDialog() {
  return '<dialog data-schedule-dialog aria-labelledby="schedule-title"><form class="v14-form" data-schedule-form>' +
    '<h2 id="schedule-title">Scheduled item</h2><p>Expected · forecast assumption only</p><input type="hidden" name="id">' +
    '<label>Date<input name="date" type="date" required></label><label>Account movement<input name="amount" type="number" step="0.01" required></label>' +
    '<div class="actions"><button type="submit" class="btn primary">Save changes</button><button type="button" class="btn" data-schedule-close>Cancel</button></div><output role="status"></output></form></dialog>';
}

function categoryTrend(category, history, link) {
  const values=history.map(h=>h.amount).filter(Number.isFinite);
  if(!values.length)return '<p>No recorded category history for the previous six months.</p>';
  const low=Math.min(...values), high=Math.max(...values);
  const points=history.map(({amount},i)=>Number.isFinite(amount)?{
    x: (i+.5)*420/history.length, y: high===low?65:106-82*(amount-low)/(high-low)
  }:null);
  const line=points.map((p,i)=>p?(points[i-1]?'L':'M')+p.x+' '+p.y:'').join(' ');
  return '<figure class="category-trend"><figcaption>Monthly category history · Actuals</figcaption>'+
    '<svg viewBox="0 0 420 132" role="img" aria-label="'+html(category)+' · recorded amounts by month">'+
    '<path d="M0 24H420 M0 65H420 M0 106H420" stroke="currentColor" opacity=".15"/>'+
    '<path d="'+line+'" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>'+
    points.map((p,i)=>p?'<circle cx="'+p.x+'" cy="'+p.y+'" r="5" stroke="currentColor" stroke-width="2" fill="'+
      (history[i].complete?'currentColor':'var(--dc-surface)')+'"><title>'+html(monthName(history[i].month)+' · '+money(history[i].amount))+'</title></circle>':'').join('')+
    '</svg><div>'+history.map(h=>{
      const label=html(monthName(h.month).slice(0,3));
      if(h.amount==null)return '<span aria-label="'+html(monthName(h.month))+' unavailable">'+label+'<b>—</b></span>';
      return '<a href="'+html(link(h.month))+'" aria-label="'+html(monthName(h.month)+' · '+money(h.amount)+(h.complete?'':' · partial'))+'">'+label+
        '<b>'+html(money(h.amount))+'</b></a>';
    }).join('')+'</div>'+(history.some(h=>h.amount!=null&&!h.complete)?'<small>Open dots show partial records.</small>':'')+
    (history.some(h=>h.amount==null)?'<small>— No verified activity</small>':'')+'</figure>';
}

function categoryDetail({data,today,facts, category, selected, month, url}) {
  const budget=calendarCategoryEnabled(data,category) ? monthlyBudgetFacts(data,month,today).rows.find(row=>row.category===category) : null;
  const history=budget?.history ?? Array.from({length:6},(_,i)=>monthAt(month,i-6)).filter(m=>m<today.slice(0,7)).map(m=>{
    const prior=calendarFacts(data,m,today,category).items.filter(item=>!item.expected);
    const complete=data.ledger?.coverage?.[m]==='complete';
    return {month:m,complete,amount:prior.length?sum(prior.map(item=>({amount:item.movement}))):null};
  });
  const recorded = facts.items.filter(item => !item.expected);
  const expected = facts.items.filter(item => item.expected);
  const back = url('/calendar?' + new URLSearchParams({m:month,day:selected}));
  const rows = facts.items.map(item => '<div class="v14-detail-row"><span><strong>' + html(item.label) + '</strong><small>' +
    html(item.account + ' · ' + formatDate(item.date) + ' · ' + (item.expected ? 'Expected' : 'Recorded')) + '</small></span><b>' + money(item.movement) + '</b></div>').join('');
  const transactions = url('/transactions?' + new URLSearchParams({view:'recent',category,m:month,day:selected,from:'calendar',start:monthRange(month).from,end:monthRange(month).to}));
  return '<section class="v14-category-detail"><h3>' + html(category) + ' · <span class="v14-phone-only">Calendar</span><span class="v14-desktop-only">category detail</span></h3>' +
    '<p>' + html(monthName(month)) + '</p>' + rows + '<dl><div><dt>Recorded total</dt><dd>' + (recorded.length ? money(sum(recorded)) : 'No recorded events') +
    '</dd></div><div><dt>Expected remaining</dt><dd>' + (expected.length ? money(sum(expected)) : 'No approved events') + '</dd></div></dl>' +
    '<a class="quiet-link" href="' + html(transactions) + '">View category transactions ›</a><a class="quiet-link" href="' + html(back) + '">Back to ' + html(formatDate(selected)) + ' calendar ›</a>' +
    '<small>Recorded and expected amounts remain separate. Visibility does not change accounting totals.</small>' +
    categoryTrend(category,history,m=>url('/calendar?'+new URLSearchParams({category,m})))+'</section>';
}

// Task #442: a day square shows one dot and count per direction, never item text, so it keeps one size.
// Internal transfers are neither money in nor money out (the day's net leaves them out), so they are grey.
const dayKinds = [['in','money in'],['out','money out'],['move','transfer']];
const dayKind = item => item.transfer || !item.movement ? 'move' : item.movement > 0 ? 'in' : 'out';
function dayDots(items) {
  return dayKinds.map(([kind]) => {
    const list = items.filter(item => dayKind(item) === kind);
    if (!list.length) return '';
    // Solid = recorded, ring = expected; a day holding both shows both beside the one count.
    return '<span class="v14-dots ' + kind + '" aria-hidden="true">' + (list.some(item => !item.expected) ? '<i></i>' : '') +
      (list.some(item => item.expected) ? '<i class="expected"></i>' : '') + list.length + '</span>';
  }).join('');
}
function dayMarkLabel(date, items) {
  const counts = dayKinds.flatMap(([kind,label]) => [false,true].map(expected => {
    const n = items.filter(item => dayKind(item) === kind && item.expected === expected).length;
    return n ? n + (expected ? ' expected ' : ' ') + label + (kind === 'move' && n > 1 ? 's' : '') : '';
  })).filter(Boolean);
  return formatDate(date) + ', ' + items.length + (items.length === 1 ? ' event' : ' events') + (counts.length ? ': ' + counts.join(', ') : '');
}

export function calendarView({data, today, url, params}) {
  const month = currentMonth(params,today);
  const category = params?.get('category') ?? '';
  const facts = calendarFacts(data,month,today,category);
  const bounds = monthRange(month);
  const requested = params?.get('day');
  const selected = requested?.startsWith(month) && requested >= bounds.from && requested <= bounds.to ? requested : today.startsWith(month) ? today : bounds.from;
  const dayCount = Number(bounds.to.slice(8));
  const offset = (new Date(bounds.from + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const categoryHref = value => localLink(url,'/calendar',params,{m:month,day:selected,category:value});
  const grid = Array.from({length:Math.ceil((offset + dayCount) / 7) * 7}, (_,index) => {
    const n = index - offset + 1;
    if (n < 1 || n > dayCount) return '<span class="v14-day blank" aria-hidden="true"></span>';
    const date = month + '-' + String(n).padStart(2,'0');
    const items = facts.days.get(date) ?? [];
    return '<button type="button" class="v14-day' + (date === today ? ' today' : '') + '" data-day="' + date + '" aria-pressed="' + (date === selected) +
      '" aria-controls="calendar-day-detail" aria-label="' + html(dayMarkLabel(date, items)) + '"><b>' + n + '</b>' + dayDots(items) + '</button>';
  }).join('');
  const panels = Array.from({length:dayCount}, (_,index) => month + '-' + String(index + 1).padStart(2,'0')).map(date => {
    const items = facts.days.get(date) ?? [];
    const posted = items.filter(item => !item.expected);
    const expected = items.filter(item => item.expected);
    const rows = items.map(item => {
      const record = item.expected ? '' : url('/transactions?' + new URLSearchParams({record:item.id,view:'recent',from:'calendar',m:month,day:date,account:item.account,start:date,end:date}));
      const action = item.expected ? '<button class="quiet-link" type="button" data-schedule-view="' + html(item.id) + '">View / edit scheduled ' + (item.transfer ? 'transfer' : 'item') + ' ›</button>' :
        '<a class="quiet-link" href="' + html(record) + '">View transaction ›</a>';
      return '<div class="v14-event-detail"><div class="v14-detail-row"><span><strong>' + html(item.label) + '</strong><small>' +
        html(item.account + ' · ' + item.category + ' · ' + (item.expected ? 'Expected' : 'Recorded')) + '</small>' +
        (item.transfer && !item.expected && !item.paired ? '<small>Transfer counterpart unconfirmed</small>' : '') + '</span><b>' + money(item.movement) + '</b></div>' +
        '<div class="v14-event-actions">' + action + '<a class="quiet-link" href="' + html(categoryHref(item.category)) + '" data-calendar-state>View category ›</a></div></div>';
    }).join('');
    return '<section data-day-panel="' + date + '"' + (date === selected ? '' : ' hidden') + '><h3>' + html(dayName(date)) + '</h3>' +
      (items.length ? rows + '<div class="v14-detail-row"><strong>Net household cash flow</strong><b>' + (posted.length ? money(sum(posted)) : 'No recorded events') +
        '</b></div><small>Recorded events only. Internal transfers excluded from net.</small>' +
        (expected.length ? '<p class="v14-expected-note">Expected cash effect · ' + money(sum(expected)) + ' · forecast only</p>' : '') : '<p>No recorded or approved expected events in the enabled categories.</p>') + '</section>';
  }).join('');
  const aside = category ? categoryDetail({data,today,facts,category,selected,month,url}) : '';
  return '<div class="v14-calendar-layout' + (category ? ' has-category' : '') + '"><section class="v14-calendar"><div class="v14-section-head"><h2><span class="v14-phone-only">Timeline</span><span class="v14-desktop-only">Calendar</span></h2>' +
    monthControls(url,'/calendar',params,month) + '</div><div class="v14-grid" role="group" aria-label="' + html(monthName(month)) + '">' +
    ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day => '<span class="v14-weekday">' + day + '</span>').join('') + grid + '</div>' +
    '<p class="v14-calendar-key">' + [['in','Money in'],['out','Money out'],['move','Transfer']].map(([kind,label]) => '<span class="v14-dots ' + kind + '"><i></i>' + label + '</span>').join('') +
    '<span class="v14-dots move"><i class="expected"></i>Ring = expected</span></p>' +
    '<div id="calendar-day-detail" aria-live="polite">' + panels + '</div></section>' + (aside?'<aside>'+aside+'</aside>':'')+'</div>' + scheduleDialog();
}

export function calendarCategoryView(data,url,params) {
  const rows=(data.ledger?.rows??[]).filter(row=>!retirementPosting(row,data));
  const categories = [...new Set([...Object.values(categoriesByBudget(data,rows)).flat(), ...taggedRows(data,rows).map(item => item.tag.category).filter(Boolean)])].sort();
  const back = params?.get('from') === 'settings' ? url('/settings?group=data') : url('/calendar?' + new URLSearchParams({m:params?.get('m') ?? '',day:params?.get('day') ?? ''}));
  return '<a class="quiet-link" href="' + html(back) + '">Back ›</a><form class="v14-form" data-calendar-categories><h2>Categories</h2><p>Data management · Categories</p>' +
    categories.map(category => '<label class="v14-toggle"><span><strong>' + html(category) + '</strong><small>Show on calendar</small></span><input name="category" type="checkbox" value="' + html(category) + '"' +
      (calendarCategoryEnabled(data,category) ? ' checked' : '') + '></label>').join('') + '<button class="btn primary" type="submit">Save changes</button><output role="status"></output></form>';
}

function budgetDetail(row,facts,url,params,month) {
  if (!row) return '<section class="v14-budget-detail"><p>No category records or budget targets are available.</p></section>';
  const drill = range => url('/transactions?' + new URLSearchParams({
    view:'recent',category:row.category,start:range.from,end:range.to,from:'budget',m:month,report:'spending',line:row.category,planned:range.from.startsWith(month)&&row.budget!=null?money(row.budget):''
  }));
  const transactions=drill(facts.range);
  const rows=row.transactions.map(item=>'<div class="v14-detail-row"><span><strong>'+html(item.label)+'</strong><small>'+
    html(item.account+' · '+formatDate(item.date))+'</small></span><b>'+money(item.value)+'</b></div>').join('');
  return '<section class="v14-budget-detail" data-statement><a class="quiet-link v14-phone-only" href="' + html(localLink(url,'/budget',params,{category:'',m:month})) + '">All categories ›</a><h3>' + html(row.category) + '</h3>' +
    '<form data-monthly-budget data-month="' + month + '" data-category="' + html(row.category) + '"><label>Monthly budget<input name="target" type="number" step="0.01" min="0" required value="' + (row.budget ?? '') + '"></label>' +
    '<small>' + html(row.budgetSource ?? 'Budget not set') + ' · ' + html(monthName(month)) + '</small><button class="btn primary" type="submit">Save budget</button><output role="status"></output></form>' +
    '<dl><div><dt>Spent this month</dt><dd><a href="' + html(transactions) + '">' + money(row.spent) + '</a></dd></div><div><dt>Remaining</dt><dd>' + money(row.remaining) +
    '</dd></div><div><dt>Average / month</dt><dd>' + (row.average == null ? 'No comparable record' : money(row.average)) + '</dd></div></dl><small>Previous six complete months · ' + row.covered + ' covered. Missing months are excluded.</small>' +
    (rows||'<p>No recorded transactions for this month.</p>')+
    '<a class="quiet-link" href="' + html(transactions) + '">View category transactions ›</a>'+
    categoryTrend(row.category,row.history,m=>drill(monthRange(m)))+'</section>';
}

export function monthlyBudgetView({data,today,url,params}) {
  const month = currentMonth(params,today);
  const facts = monthlyBudgetFacts(data,month,today);
  const chosen = params?.get('category');
  const row = facts.rows.find(item => item.category === chosen) ?? facts.rows.find(item => item.category === 'Groceries') ?? facts.rows[0];
  const detail = budgetDetail(row,facts,url,params,month);
  const remaining = facts.budget != null && facts.total != null ? facts.budget - facts.total : null;
  const provisional = facts.unresolved>0&&Number.isFinite(facts.knownTotal)&&facts.rows.some(row=>row.count>0);
  const shown = provisional ? facts.knownTotal : facts.total;
  const list = '<section class="v14-budget-overview" data-statement><div class="v14-budget-summary"><small>Monthly household budget</small><strong>' + money(shown) + ' / ' +
    (facts.budget == null ? 'Budget not set' : money(facts.budget)) + '</strong><small>' + (provisional ? 'Provisional · categorized spending only' : remaining == null ? 'Complete categorized coverage needed' : money(remaining) + ' left') + '</small></div>' +
    (facts.unresolved ? '<p><a href="' + url('/transactions?view=review') + '">' + facts.unresolved + ' transactions need review and may change spending.</a></p>' : '') +
    '<div class="v14-budget-list">' + facts.rows.map(item => '<a class="v14-budget-row' + (item.remaining < 0 ? ' over' : '') + '" href="' + html(localLink(url,'/budget',params,{m:month,category:item.category})) + '"' + (item.category === chosen ? ' aria-current="true"' : '') + '><span><strong>' + html(item.category) +
      '</strong><b>' + money(item.spent) + ' / ' + (item.budget == null ? 'Budget not set' : money(item.budget)) + '</b></span><progress max="100" value="' +
      Math.min(100,Math.max(0,(item.used ?? 0) * 100)) + '" aria-label="' + html(item.category) + ' budget used"></progress><small>' +
      (item.used == null ? 'Usage unavailable' : Math.round(item.used * 100) + '% used') + ' · ' + item.covered + '-month avg ' + (item.average == null ? 'No comparable record' : money(item.average)) + '</small></a>').join('') + '</div></section>';
  return '<div class="v14-section-head"><h2>How much of my budget is left?</h2>' + monthControls(url,'/budget',params,month) + '</div><div class="v14-budget-workspace" data-category-selected="' + Boolean(chosen) + '">' + list + detail + '</div>';
}

export function accountsView({data,url,params,records,sample}) {
  const book = data.flow ?? registry(data);
  const selected = params?.get('account');
  // Task #247: each rental account shows the reserve floor the forecast and sweeps use.
  const rentals = new Set((data.propertyCashPlans ?? []).map(plan => plan.name));
  const floors = !sample && data.flow && rentals.size ? sweepPlan(data, evaluate(data).baseline) : [];
  const planFor = name => {
    const short = name.replace(/\b(?:rental|property|checking|account)\b/gi,'').replace(/^[ ·-]+|[ ·-]+$/g,'').trim();
    return floors.find(plan => plan.name === name || plan.name === short);
  };
  // Held against the balance shown on the row. No total unless every rental account has one.
  const holds = [...rentals].map(name => floorHold(book.entries?.find(entry => entry.name === name)?.value, planFor(name)?.floor));
  const reserved = holds.length && holds.every(Boolean) ? holds.reduce((n, hold) => n + Math.round(hold.reserved * 100), 0) / 100 : null;
  const floorNote = (name, balance) => {
    if (sample || !data.flow || !rentals.has(name)) return '';
    const plan = planFor(name), floor = plan?.floor;
    if (!Number.isFinite(floor)) return '<small class="floor-note">Reserve floor pending</small>';
    const hold = floorHold(balance, floor);
    const basis = plan.floorBasis !== 'year' ? 'provisional, under 12 reconciled months in a row'
      : plan.floorEstimated ? 'estimate, includes forecast months' : '12-month average';
    const note = plan.estimateNote ? ' · ' + plan.estimateNote : '';
    // A covered floor is the reserved amount, so it's written once.
    const covered = hold && !(hold.short > 0);
    return '<small class="floor-note">Reserve floor ' + money(floor) + (covered ? ' · reserved, not available to spend' : '') + ' · ' + basis + note + '</small>' +
      (hold && !covered ? '<small class="floor-note">Reserved ' + money(hold.reserved) + ' · not available to spend · <span class="floor-short">' + money(hold.short) + ' short of the floor</span></small>' : '');
  };
  const renderAccount = (item,status) => {
    const source = status;
    const destination = url('/?' + new URLSearchParams({tab:'money',section:'accounts',account:item.name,view:'recent'}));
    const detail = selected === item.name ? '<div class="v14-account-detail"><p>' + html(source) + '</p><p>Balance basis: ' + html(item.dateBasis === 'retrieved' ? 'retrieval date; balance date unavailable' : 'recorded balance date') + '</p><a class="quiet-link" href="' +
      html(url('/transactions?' + new URLSearchParams({account:item.name,view:'recent'}))) + '">View account transactions ›</a><details><summary>Connection details</summary><p>Recorded source: ' + html(source) + '</p><p>For institution status and reconnection use the existing banking portal.</p><a class="quiet-link" href="#banking">Connect / sync ›</a></details></div>' : '';
    return '<a class="v14-account-row" href="' + html(destination) + '"' + (selected === item.name ? ' aria-current="true"' : '') + '><span><strong>' + html(item.name) + '</strong><small>' + html(source) + '</small>' + floorNote(item.name, item.value) + '</span><b>' + money(item.value) + '</b></a>' + detail;
  };
  return '<section class="v14-accounts money" data-statement><h2>Accounts</h2>'+
    accountsScreen({data:data.flow||records?data:{...data,flow:book},records,sample,url,renderAccount,reserved})+
    '<a class="quiet-link" href="#account-tools">Connect / sync ›</a></section>';
}

export function sharedMoneyView({data,url,params,signedIn,focus='transactions',records,sample}) {
  const names = [...new Set([...(data.ledger?.rows ?? []).map(row=>row.name),
    ...(data.flow?.entries??[]).filter(entry=>Number.isFinite(entry.value)).map(entry=>entry.name),
    params?.get('account')].filter(Boolean))].sort();
  const selected = params?.get('account') ?? '';
  return '<div class="v14-money-workspace" data-pane="' + focus + '"><aside class="v14-accounts-pane">' + accountsView({data,url,params,records,sample}) +
    '<div id="account-tools"></div></aside><section class="v14-transactions-pane"><h2>Transactions</h2><label class="v14-account-filter">Account<select data-account-filter><option value="">All accounts</option>' +
    names.map(name => '<option' + (selected === name ? ' selected' : '') + '>' + html(name) + '</option>').join('') + '</select></label>' + transactionsScreen({data,url,params,signedIn}) + '</section></div>';
}

export function bindV14Money(document,{stub}) {
  async function save(form,ledger) {
    const output = form.querySelector('output');
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    output.textContent = 'Saving…';
    try {
      const error = await stub.saveLedger(ledger);
      if (error) throw Error(error);
      output.textContent = 'Saved.';
      form.dataset.saved = 'true';
      location.reload();
    } catch (error) {
      output.textContent = (error.message || 'Could not save.') + ' Your edits are preserved. Try again.';
    } finally {button.disabled = false;}
  }
  const budget = document.querySelector('[data-monthly-budget]');
  if (budget) budget.onsubmit = event => {
    event.preventDefault();
    if (!budget.reportValidity()) return;
    const ledger = stub.data().ledger ?? {};
    const month = budget.dataset.month;
    return save(budget,{...ledger,monthlyBudgets:{...ledger.monthlyBudgets,[month]:{...ledger.monthlyBudgets?.[month],[budget.dataset.category]:budget.elements.target.valueAsNumber}}});
  };
  const categories = document.querySelector('[data-calendar-categories]');
  if (categories) categories.onsubmit = event => {
    event.preventDefault();
    const ledger = stub.data().ledger ?? {};
    const chosen = Object.fromEntries([...categories.querySelectorAll('input[name="category"]')].map(input => [input.value,input.checked]));
    return save(categories,{...ledger,calendarCategories:{...ledger.calendarCategories,...chosen}});
  };
  const calendar = document.querySelector('.v14-grid');
  if (calendar) {
    const select = button => {
      if (!button) return;
      for (const day of calendar.querySelectorAll('[data-day]')) day.setAttribute('aria-pressed',String(day === button));
      for (const panel of document.querySelectorAll('[data-day-panel]')) panel.hidden = panel.dataset.dayPanel !== button.dataset.day;
      const next = new URL(location.href);
      next.searchParams.set('day',button.dataset.day);
      history.replaceState(null,'',next);
      for (const anchor of document.querySelectorAll('[data-calendar-state]')) {
        const destination = new URL(anchor.href);
        destination.searchParams.set('day',button.dataset.day);
        anchor.href = destination.pathname + destination.search + destination.hash;
      }
    };
    calendar.onclick = event => select(event.target.closest('[data-day]'));
    calendar.onkeydown = event => {
      const delta = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key];
      if (!delta) return;
      const days = [...calendar.querySelectorAll('[data-day]')];
      const next = days[days.indexOf(document.activeElement) + delta];
      if (next) {event.preventDefault();next.focus();}
    };
  }
  const filter = document.querySelector('[data-account-filter]');
  if (filter) filter.onchange = () => {
    const next = new URL(location.href);
    if(filter.value)next.searchParams.set('account',filter.value);
    else next.searchParams.delete('account');
    if(!next.searchParams.has('view'))next.searchParams.set('view','recent');
    location.assign(next);
  };
  const dialog = document.querySelector('[data-schedule-dialog]');
  if (dialog) {
    const form = dialog.querySelector('form');
    let origin,dirty = false;
    form.oninput = () => {dirty = true;};
    const close = () => {if (!dirty || confirm('Discard unsaved schedule changes?')) dialog.close();};
    dialog.querySelector('[data-schedule-close]').onclick = close;
    dialog.oncancel = event => {if (dirty && !confirm('Discard unsaved schedule changes?')) event.preventDefault();};
    dialog.onclose = () => origin?.focus();
    for (const button of document.querySelectorAll('[data-schedule-view]')) button.onclick = () => {
      const item = stub.data().ledger?.calendarSchedules?.find(item => item.id === button.dataset.scheduleView);
      if (!item) return;
      origin = button;dirty = false;
      form.elements.id.value = item.id;
      form.elements.date.value = item.date;
      form.elements.amount.value = item.amount;
      dialog.showModal();form.elements.date.focus();
    };
    form.onsubmit = event => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      const ledger = stub.data().ledger ?? {};
      const schedules = (ledger.calendarSchedules ?? []).map(item => item.id === form.elements.id.value ? {...item,date:form.elements.date.value,amount:form.elements.amount.valueAsNumber,approved:true} : item);
      return save(form,{...ledger,calendarSchedules:schedules});
    };
  }
  for (const form of document.querySelectorAll('[data-monthly-budget],[data-calendar-categories]')) {
    let dirty = false;
    form.addEventListener('input',() => {dirty = true;});
    window.addEventListener('beforeunload',event => {if (dirty && form.dataset.saved !== 'true') {event.preventDefault();event.returnValue = '';}});
  }
}
