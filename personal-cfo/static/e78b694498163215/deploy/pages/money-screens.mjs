import { ASSIGNABLE, assignPurpose } from '../../src/ledger.mjs';
import {performance} from '../../src/performance.mjs';
// Money screens from the builder package (3.2 Accounts, 3.3 Transactions, 3.4 Budget,
// 3.5 Spending, 3.6 Safe to spend) and Statements (3.7a-c). Tasks #185 and #186.
//
// Everything renders from the household's data: the Supabase ledger when signed in, the
// fictional sample in UAT. Missing values say Unknown or Unrecorded; nothing is filled in.

import { datedPosition, monthLabel } from '../../src/engine.mjs';
import { formatDate, formatMoney, formatMonth, formatPercent } from '../../src/format.mjs';
import { merchantKey, rowKey } from '../../src/merchant-rules.mjs';
import { mountMerchantRules } from './merchant-rules-ui.mjs';
import { approvedCards, HOUSEHOLD, BUSINESS, accountPurpose, budgets, budgetFor, businessPlan, categoriesByBudget, filterRows, householdPlan,
  budgetActivity, periodActivity, retirementPosting, reviewActivity, parseRocketRules, ruleConflicts, changeCategory, periodRange, rentalPurpose, spendingSummary, tagFor, taggedRows, balanceSheet, retirementValuation, statements, actualStatements, salaryCategory } from '../../src/money.mjs';
import { reconcileChecks } from '../../src/reconcile-checks.mjs';
import { BASEMENT_RULE, cashPools, closeNote, costGaps, householdBridge, takeHomeNote } from '../../src/plan-facts.mjs';

// Rentals are part of Business (#315), so pickers say so.
const budgetName = b => b === HOUSEHOLD || b === BUSINESS ? b : 'Business · ' + b;
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icon = name => '<svg aria-hidden="true"><use href="#' + name + '"/></svg>';
const money = value => formatMoney(value);
// A zero in the plan is an assumption, so it says so (the page labels any bare $0 as missing evidence).
const planZero = value => Math.round(value) === 0 ? '$0 · assumed zero' : null;
const out = value => value == null ? 'Unknown' : planZero(value) ?? formatMoney(-value);
const plan = value => value == null ? 'Unknown' : planZero(value) ?? formatMoney(value);
export const card = (label, body, extra = '') => '<section class="m-card"' + extra + '><h2 class="eyebrow">' + escape(label) + '</h2>' + body + '</section>';
export const line = (label, sub, value, href, strong) => {
  const inner = '<span><' + (strong ? 'strong' : 'span') + '>' + escape(label) + '</' + (strong ? 'strong' : 'span') + '>' +
    (sub ? '<small>' + escape(sub) + '</small>' : '') + '</span><b>' + escape(value) + '</b>';
  // Audit item 8: a drill-down keeps the line it came from and its planned amount.
  // A link that already names its line, or a report of actuals, has no planned amount to carry (#207).
  if (href && /\/transactions\/?\?/.test(href) && /[?&]from=/.test(href) && !/[?&]line=/.test(href))
    href += '&' + new URLSearchParams({ line: label, ...(/[?&]report=/.test(href) ? {} : { planned: value }) }).toString();
  return href ? '<a class="m-line" href="' + escape(href) + '">' + inner + icon('next') + '</a>' : '<div class="m-line">' + inner + '</div>';
};

// ---------- The fictional sample, shaped like the owner's ledger ----------
//
// UAT only. Fictional rules tag the fictional transactions the same way Rocket Money rules tag
// real ones, so every chip, filter and rollup here runs the same code as production.
export function sampleLedger(sample, data) {
  const property = (data.propertyCashPlans ?? [])[0]?.name ?? 'Rental';
  const asset = new Set(sample.accounts.map(([id]) => id));
  const rows = sample.december.map(entry => {
    const legs = Object.entries(entry.legs);
    const [account, amount] = legs[0];
    const move = legs.length > 1 && legs.slice(1).every(([id]) => asset.has(id));
    const value = -amount / 100;
    return { id: 'sample-' + entry.id, date: entry.date, name: account, description: entry.description, value,
      kind: move ? 'move' : entry.review ? 'review' : value > 0 ? 'expense' : 'credit', note: entry.review ?? null };
  });
  const rule = (number, name, category, op = 'exactly') => ({ id: 'sample-' + number, number, category,
    conditions: [{ field: 'name', op, value: name }], text: 'Name ' + (op === 'exactly' ? 'exactly matches' : 'contains') + ' "' + name + '" -> ' + category });
  if (sample.rules) return { ...data, ledger: { ...data.ledger, rows, rocketRules: sample.rules.map(([name, category], i) => rule(i + 1, name, category)), budgetGroups: {}, sample: true } };
  const rocketRules = [rule(1, 'Rent', 'Rental income'), rule(2, 'Mortgage', 'Mortgage'), rule(3, 'Management and HOA', 'Management and HOA'),
    rule(4, 'Groceries', 'Groceries'), rule(5, 'Dining', 'Dining & Drinks'), rule(6, 'Utilities', 'Bills & Utilities'),
    rule(7, 'Housing', 'Housing'), rule(8, 'W-2', 'Salary/W2 Income'), rule(9, 'Brokerage contribution', 'Internal Transfers')];
  const budgetGroups = { 'Rental income': property, Mortgage: property, 'Management and HOA': property };
  // Muse findings #250-3 and #266-6: the sample has one mortgage and one management fee per
  // rental on the same day. The second of each pair belongs to the second rental, not a repeat.
  const second = (data.propertyCashPlans ?? [])[1]?.name;
  const categoryOverrides = {};
  if (second) {
    const seen = new Set();
    for (const r of rows) {
      const k = r.date + '|' + r.description;
      if (seen.has(k) && /^(Mortgage|Management and HOA|Rent)$/.test(r.description))
        categoryOverrides[rowKey(r)] = { category: r.description === 'Rent' ? 'Rental income' : r.description, budget: second };
      seen.add(k);
    }
  }
  return { ...data, ledger: { ...data.ledger, rows, rocketRules, budgetGroups, categoryOverrides: { ...data.ledger?.categoryOverrides, ...categoryOverrides }, sample: true } };
}

const today = (data, sample) => sample ? sample.history.at(-1)[0] : data.flow?.today ?? new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(new Date());

// ---------- Tag chips ----------

export function chip(tag, data, key) {
  const palette = budgets(data);
  const colour = tag.source === 'review' ? 'review' : tag.source === 'move' ? 'move' : String(Math.max(0, palette.indexOf(tag.budget)) % 6);
  const category = String(tag.category ?? '').replaceAll('_', ' ').replace(/ Business Rental$/i, tag.budget === BUSINESS ? ' rental' : ' Business Rental');
  const label = tag.source === 'review' ? 'Needs tag' : tag.source === 'move' ? 'Transfer · not spending' : tag.budget + ' · ' + category;
  const button = '<button type="button" class="chip" aria-haspopup="dialog" data-colour="' + colour + '"' + (key ? ' data-tag-key="' + escape(key) + '"' : '') +
    '>' + escape(label) + (tag.tag ? ' · ' + escape(tag.tag) : '') + '</button>';
  return button;
}

const TAG_SOURCE = { 'account-policy':'Account classification', hidden: 'Hidden · not counted', you: 'Set by you', rule: 'Rocket Money rule', merchant: 'Merchant rule', move: 'Transfer · a rule or your tag can change it', review: 'Needs tag', account: 'Rent by account (rental or Financial Freedom)', 'account-transfer': 'Rent by account · arrived as a transfer with no match on your accounts. Hide or retag if it isn\'t rent' };
export function provenance(row, tag) {
  const from = tag.source === 'rocket money' ? (row.source === 'Plaid' ? 'Bank category' : 'Rocket Money category') : TAG_SOURCE[tag.source] ?? tag.source;
  const bank = row.bankName && row.bankName !== row.description ? row.bankName : null;
  const category = row.category && row.category !== tag.category ? String(row.category).replaceAll('_',' ').toLowerCase() : null;
  const bits = [from, row.source, bank, category, tag.nonCash].filter(Boolean);
  return '<small class="provenance" data-provenance>' + [...new Set(bits)].map(escape).join(' · ') + '</small>';
}

function transactionRow({ row, tag }, data, selectable, hideable = selectable) {
  const key = rowKey(row);
  return '<div class="m-txn" data-row-key="' + escape(key) + '" data-merchant="' + escape(merchantKey(row.description)) + '">' +
    (selectable ? '<label class="pick"><input type="checkbox" data-pick aria-label="Select ' + escape(row.description || 'transaction') + '"></label>' : '') +
    '<div class="who"><span class="name">' + escape(row.description || 'No merchant name') + '</span><small>' + escape(formatDate(row.date)) +
    ' · ' + escape(row.name || 'Account unavailable') + '</small><span class="tags">' + chip(tag, data, key) + '</span>' +
    '<details class="brief"><summary aria-label="Transaction details">•••</summary>' + provenance(row, tag) + (row.note ? '<small>' + escape(row.note) + '</small>' : '') +
    (hideable ? '<button type="button" class="quiet-link m-hide" data-hide-key="' + escape(key) + '">' + (tag.source === 'hidden' ? 'Unhide' : 'Hide') + '</button>' : '') + '</details></div>' +
    '<b>' + escape(formatMoney(-row.value, { statement: true })) + '</b></div>';
}

// ---------- 3.2 Accounts ----------

// Task #377: the cash breakdown stays available, collapsed. It sits above the account list (#447).
const breakdown = body => '<section class="m-card"><details class="brief"><summary>How the totals add up</summary>' + body + '</details></section>';

// Task #447: the account list folds away. It's a native details element, open on every load.
const accountList = body => '<section class="m-card"><details class="m-accounts" open><summary><h2 class="eyebrow">Accounts</h2></summary>' + body + '</details></section>';

// One row per approved bank account outside the cash purposes. An account whose purpose was
// later changed is left out, and the newest observation of an account wins.
function linkedAccounts(data, cash) {
  const mapping = data.ledger?.bankMapping ?? {};
  const byAccount = new Map();
  for (const o of data.ledger?.observations ?? []) {
    if (!o?.account || !o.name || cash.has(o.name) || (mapping[o.account] && mapping[o.account] !== o.name)) continue;
    const prior = byAccount.get(o.account);
    if (!prior || String(o.retrievedAt ?? '') > String(prior.retrievedAt ?? '')) byAccount.set(o.account, o);
  }
  const accounts = [...byAccount.values()];
  return accounts.map(o => ({ ...o, shared: accounts.filter(a => a.name === o.name).length > 1 }));
}

export function accountsScreen({ data, sample, records, url, banking, renderAccount, reserved }) {
  if (sample) {
    const label = { checking: accountPurpose.Personal, rental: rentalPurpose, card: 'Credit card · paid monthly from Checking' };
    // Same checking figure Safe to spend starts from.
    const checking = sample.checking / 100;
    // Same breakdown as signed in, from the fictional accounts (Muse finding 2 on task #250).
    const of = id => sample.accounts.filter(a => a[0] === id).reduce((n, a) => n + a[2], 0);
    const rental = of('rental'), savings = of('savings'), owed = -of('card');
    // Same pool lines as signed in (Muse finding 1 on task #250): travel and Financial Freedom
    // are named even when the sample has none, and investments say why they aren't cash.
    const reconcile = breakdown([
      line('Household checking', 'Same as the total above', money(checking)), line('+ Travel fund', 'None in this sample', money(0) + ' · verified none'),
      line('+ Rental checking', 'Each keeps its six-month floor', money(rental)),
      line('= Checking', 'Household + travel + rental', money(checking + rental), null, true), line('+ Financial Freedom', 'House payoff fund (sample Savings)', money(savings)),
      line('= All cash', 'Checking + Financial Freedom', money(checking + rental + savings), null, true),
      line('Not in All cash', 'Brokerage and retirement are investments, counted in net worth', money(of('brokerage') + of('retirement'))),
      line('Card balance', 'Owed, not cash · subtracted in net worth', owed > 0 ? '−' + money(owed) : money(0) + ' · verified none')].join('') +
      '<p class="copy">Fictional balances. ' + escape(BASEMENT_RULE) + '</p>');
    // Muse finding #250-4: the headline is household checking only; "Checking" below adds rentals.
    return card('Household checking', '<div class="m-big">' + money(checking) + '</div><p class="copy">Fictional balances · not connected to a bank</p>') +
      reconcile + accountList(sample.accounts.map(([id, name, value]) => line(name, label[id] ?? '', money(value))).join(''));
  }
  if (!data.flow) {
    const rows = records?.sections?.find(section => section.id === 'position')?.rows ?? [];
    return accountList(rows.length ? rows.map(([, name, value]) => line(name, 'Saved in Master Data', money(value), url('/master-data'))).join('') :
      '<p class="copy">No account balances are saved yet.</p>');
  }
  const synced = new Map();
  for (const o of data.ledger?.observations ?? []) if (!synced.has(o.name) || o.retrievedAt > synced.get(o.name).retrievedAt) synced.set(o.name, o);
  const rentals = new Set((data.propertyCashPlans ?? []).map(p => p.name));
  const status = entry => {
    const o = synced.get(entry.name);
    if (entry.value != null && String(entry.source ?? '').startsWith('Plaid')) return 'Recorded · ' + (entry.dateBasis === 'retrieved' || /retrieved/.test(entry.source) ? 'Plaid · retrieved ' : 'Plaid · as of ') + formatDate(entry.date);
    if (o && !entry.source) return 'Synced ' + formatDate(String(o.retrievedAt).slice(0, 10)) + ' · Plaid';
    return entry.value == null ? 'Unrecorded · not connected' : (entry.source ?? 'Recorded') + (entry.date ? ' · ' + entry.date : '');
  };
  // Each real account once (audit item 13): when the same name comes from two sources, keep the
  // one with a recorded balance, newest first. Unnamed placeholders aren't accounts.
  const byName = new Map();
  for (const e of data.flow.entries) {
    if (!e?.name || /^(other|placeholder|unnamed)$/i.test(e.name.trim())) continue;
    const prior = byName.get(e.name);
    const better = !prior || (prior.value == null && e.value != null) || (e.value != null && String(e.date ?? '') > String(prior.date ?? ''));
    if (better) byName.set(e.name, e);
  }
  const entries = [...byName.values()];
  const main = entries.filter(e => accountPurpose[e.name] || rentals.has(e.name));
  // Task #377: retirement, brokerage, card and review accounts live only in the approved bank
  // observations. List each once, in place of any saved entry for the same purpose. Display only.
  const linked = linkedAccounts(data, new Set(main.map(e => e.name)));
  const listed = new Set(linked.map(a => a.name));
  const other = entries.filter(e => !main.includes(e) && e.value != null && !listed.has(e.name));
  const counted = main.filter(e => e.name !== 'Financial Freedom');
  const missing = counted.filter(e => !Number.isFinite(e.value));
  const cashAmount = value => formatMoney(value, { statement: true });
  const recorded = rows => {
    const known = rows.filter(e => Number.isFinite(e.value));
    return known.length ? cashAmount(known.reduce((sum,e) => sum + Math.round(e.value * 100), 0) / 100) : 'No balances recorded';
  };
  const missingNames = rows => rows.filter(e => !Number.isFinite(e.value)).map(e => e.name).join(', ');
  const newest = [...synced.values()].sort((a, b) => String(b.retrievedAt).localeCompare(String(a.retrievedAt)))[0];
  const head = card('Checking · excluding Financial Freedom', '<div class="m-big">' + recorded(counted) + '</div>' +
    '<p class="copy">' + (missing.length ? escape('Recorded so far · missing ' + missingNames(counted)) :
      newest ? 'Synced ' + escape(formatDate(String(newest.retrievedAt).slice(0, 10))) + ' · Plaid' : 'Not connected to a bank yet') + '</p>');
  const entryLine = e => renderAccount ? renderAccount(e,status(e)) : line(e.name, (rentals.has(e.name)?rentalPurpose+' · ':'')+status(e),
    e.value == null ? 'Unrecorded' : cashAmount(e.value) + (e.value === 0 ? ' · verified zero' : ''), url('/transactions'));
  const pools = cashPools(data);
  // Task #371: the same retirement figure net worth uses, apart from cash.
  const retired = linked.some(a => a.name === 'Retirement') ? retirementValuation(data, records) : undefined;
  const retirementTotal = retired === undefined ? '' : line('Retirement total',
    retired ? 'Not cash · counted in net worth' : 'Linked balances are incomplete or older than Master Data',
    retired ? money(retired.value) : 'Unavailable', null, true);
  const reconcile = breakdown(pools.lines.map(l => {
    const rows = { household: main.filter(e => ['Personal','Expense'].includes(e.name)),
      rental: main.filter(e => rentals.has(e.name)), travel: main.filter(e => e.name === 'Travel'),
      freedom: main.filter(e => e.name === 'Financial Freedom'), checking: counted, all: main }[l.key];
    const held = l.key === 'rental' && Number.isFinite(reserved) && reserved > 0 ? ' · ' + formatMoney(reserved, { statement: true }) + ' reserved, not available to spend' : '';
    return line(l.label, l.value == null ? 'Recorded so far · missing ' + missingNames(rows) : l.sub + held,
      l.value == null ? recorded(rows) : cashAmount(l.value), null, l.total);
  }).join('') + retirementTotal +
    '<details class="brief"><summary>Account purposes</summary><p>'+escape(BASEMENT_RULE)+'</p>' +
    main.map(e => line(e.name,accountPurpose[e.name] ?? rentalPurpose,'')).join('') +
    (other.length || listed.size ? '<p>Excluded from cash · ' + escape([...other.map(e=>e.name), ...listed].join(', ')) + '</p>' : '') + '</details>');
  // Findings inbox (#298): checks on this month's transactions, read-only, no figures in the list.
  const range = periodRange('month', today(data, null));
  const checks = data.ledger?.rows?.length ? reconcileChecks(data, data.ledger.rows, range) : null;
  const inbox = !checks?.findings.length ? '' : card('Review this month · ' + checks.findings.length,
    checks.findings.map(f => '<details class="brief"><summary>' + escape(f.severity==='blocker' ? 'Blocked · '+f.title : f.title) + '</summary><p>' +
      escape(f.evidence) + ' ' + escape(f.fix) + '</p></details>').join(''));
  // Task #377: every account once, in one list. Retirement and the rest get no section of their own.
  const rest = other.map(e => renderAccount ? entryLine(e) : line(e.name, status(e), money(e.value)));
  const purposePicker = account => account.name !== 'Other · review' || data.ledger?.bankMapping?.[account.account] !== account.name ? '' :
    '<div class="account-purpose"><label>What is this account?<select data-purpose-account="' + escape(account.account) + '"><option value="">Choose…</option>' +
    ASSIGNABLE.map(name => '<option>' + escape(name) + '</option>').join('') + '</select></label><button type="button" class="btn" data-purpose-save>Save</button><p role="status"></p></div>';
  const linkedLine = account => {
    const retrieved = !account.asOf;
    const source = [account.providerLabel, account.shared ? 'Ref ' + account.account.slice(-6) : null, ['Credit card','Personal mortgage'].includes(account.name) ? 'Balance owed' : null,
      'Plaid · ' + (retrieved ? 'retrieved ' : 'as of ') + formatDate(String(account.asOf || account.retrievedAt || '').slice(0, 10), { missing: 'unknown' })
    ].filter(Boolean).join(' · ');
    const value = Number.isFinite(account.current) ? account.current : null;
    // A purpose held once opens like any other account. Retirement has no household
    // transactions, and accounts that share a purpose have no separate drill-down.
    if (renderAccount && !account.shared && account.name !== 'Retirement')
      return renderAccount({ name: account.name, value }, source) + purposePicker(account);
    const shown = value == null ? 'Not recorded' : money(value);
    return renderAccount ? '<div class="v14-account-row"><span><strong>' + escape(account.name) + '</strong><small>' + escape(source) +
      '</small></span><b>' + escape(shown) + '</b></div>' + purposePicker(account) : line(account.name, source, shown);
  };
  return head + inbox + reconcile + accountList(main.map(entryLine).join('') + rest.join('') + linked.map(linkedLine).join(''));
}

// ---------- 3.3 Transactions ----------

// Household money out, split into bills and spending the same way Budget splits its lines.
const billLike = (name, data) => Array.isArray(data?.ledger?.billBudgets) ? data.ledger.billBudgets.includes(name) : /bills?\b|utilit/i.test(name ?? '');
function inGroup({ row, tag }, group, data) {
  if (tag.source === 'move') return false;
  // Muse finding 1 on task #250: business Income lists only money in, Expenses only money out.
  if (group === 'in') return Number(row.value) < 0;
  // The Paychecks line opens only what it totals.
  if (group === 'pay') return Number(row.value) < 0 && salaryCategory(tag.category);
  if (!(Number(row.value) > 0)) return false;
  if (group === 'expenses') return !/mortgage/i.test((tag.category ?? '') + ' ' + (row.description ?? ''));
  return group === 'out' || (group === 'bills') === billLike(tag.category, data);
}

export function transactionsScreen({ data, url, params, signedIn }) {
  const view = ['recent', 'rules', 'hidden'].includes(params?.get('view')) ? params.get('view') : 'review';
  const account = params?.get('account') || '';
  const matchesAccount = item => !account || item.row.name === account;
  const budget = params?.get('budget') || null, category = params?.get('category') || null;
  const group = ['bills', 'spending', 'out', 'in', 'pay', 'expenses'].includes(params?.get('group')) ? params.get('group') : null;
  if(params?.has('line')&&!params.has('from')&&!params.has('report')&&params.has('start')&&params.has('end')){
    const range={from:params.get('start'),to:params.get('end')};
    const property=params.get('property')||'';
    const result=performance(data,range,property);
    const key=params.get('line');
    const list=(Object.hasOwn(result.lines,key)?result.lines[key]:[]).filter(matchesAccount);
    const back=url('/?'+new URLSearchParams({tab:'plan',period:params.get('period'),property,...params.get('at')?{at:params.get('at')}:{}})+'#profit');
    const name=Object.hasOwn(PLAN_LINES,key)?PLAN_LINES[key]:key;
    const heading=[name,property,formatDate(range.from)+' – '+formatDate(range.to)].filter(Boolean).join(' · ');
    const canEdit=signedIn||data.ledger?.sample;
    const partial=result.incomplete&&Number.isFinite(result.postedSubtotal(key));
    const note=partial?'<p class="copy">Provisional · categorized transactions only. '+result.unresolved+' unresolved '+(result.unresolved===1?'transaction':'transactions')+' excluded. <a href="'+escape(url('/transactions?view=review'))+'">Review ›</a></p>':'';
    return '<div class="m-chips m-filter" role="group" aria-label="Filter"><span aria-current="true">Filter · '+pillText(heading)+'</span>'+
      '<a href="'+url('/transactions?view=recent')+'" aria-label="Clear filter">Clear ✕</a></div>'+
      '<a class="quiet-link m-back" href="'+escape(back)+'">← Plan</a>'+card('From Plan · '+name,
      note+(list.map(item=>transactionRow(item,data,canEdit)).join('')||'No posted activity'))+editor(canEdit);
  }
  const all = taggedRows(data).filter(matchesAccount);
  const review = reviewActivity(data).filter(matchesAccount);
  if (params?.has('record')) {
    const item = all.find(item => rowKey(item.row) === params.get('record'));
    const context = params.get('from');
    const back = context === 'calendar' ? '/calendar?' + new URLSearchParams({m:params.get('m') || '',day:params.get('day') || ''}) : '/transactions?' + new URLSearchParams({view:'recent',account});
    return '<a class="quiet-link" href="'+escape(url(back))+'">← Back to '+(context === 'calendar' ? 'calendar' : 'transactions')+'</a>'+
      card('Transaction',item ? transactionRow(item,data,signedIn || data.ledger?.sample) : '<p>No matching imported record. The account and source context have been retained.</p>')+editor(signedIn || data.ledger?.sample);
  }
  const reviewRows=new Set(review.map(i=>i.row));
  // Audit item 30: with nothing imported, "0 need you" would read as "all tagged".
  const hidden = all.filter(item => item.tag.source === 'hidden');
  const tabs = [['review', all.length ? 'Need you · ' + review.length : 'Need you · nothing imported'], ['recent', 'Recent'], ['rules', 'Rules'], ['hidden', 'Hidden · ' + hidden.length]];
  const chips = '<div class="m-chips" role="navigation" aria-label="Transaction views">' + tabs.map(([key, label]) =>
    '<a href="' + url('/transactions?' + new URLSearchParams({view:key,...(account ? {account} : {})})) + '"' + (key === view && !budget && !category ? ' aria-current="page"' : '') + '>' + escape(label) + '</a>').join('') + '</div>';
  const filtered = budget || category;
  // An account with no rows isn't an empty import when other accounts have activity (#229).
  const missing = account && taggedRows(data).length ? 'No transactions are imported for ' + escape(account) + ', so what needs tagging there is unknown. Choose All accounts to see the rest.' :
    'No transactions are imported yet, so what needs tagging is unknown. Connect a bank or import the Rocket Money export in Settings.';
  if (!all.length && view !== 'rules' && !filtered) return chips + card('Transactions', '<p class="copy">' + missing + '</p>' +
    '<a class="quiet-link" href="' + url('/?tab=money&section=accounts#ledger') + '">Open the account ledger</a>');
  if (view === 'rules') return chips + rulesView(data, signedIn || data.ledger?.sample, params, url, matchesAccount);
  if (view === 'hidden') return chips + card('Hidden · left out of every total', hidden.map(i => transactionRow(i, data, false, signedIn || data.ledger?.sample)).join('') || '<p class="copy">Nothing hidden.</p>');
  const editable = signedIn || data.ledger?.sample;
  const start = /^\d{4}-\d{2}-\d{2}$/.test(params?.get('start') ?? '') ? params.get('start') : null;
  const end = /^\d{4}-\d{2}-\d{2}$/.test(params?.get('end') ?? '') ? params.get('end') : null;
  const report=params?.get('report');
  if(report && start && end) {
    const property=params.get('property');
    const list=periodActivity(data,{from:start,to:end}).filter(i=>
      (i.group===report || (i.group==='business' && (report==='business-in' && i.row.value<0 || report==='business-out' && i.row.value>0))) &&
      (!property || property===i.property) && (!category || category===i.tag.category) && matchesAccount(i));
    const origin=params.get('from')?.startsWith('statements')?SOURCES[params.get('from')]:null;
    const back=url(origin?withPeriod(origin[1],params):'/budget?'+new URLSearchParams(params.has('m')?
      {m:params.get('m'),category:category||''}:{scope:params.get('scope')||'household',period:'month'}));
    const heading=[property,category,formatDate(start)+' – '+formatDate(end)].filter(Boolean).join(' · ');
    const source=params.get('line');
    const filter='<div class="m-chips m-filter" role="group" aria-label="Filter"><span aria-current="true">Filter · '+pillText(heading)+'</span>'+
      '<a href="'+url('/transactions?view=recent')+'" aria-label="Clear filter">Clear ✕</a></div>';
    return chips+filter+'<a class="quiet-link" href="'+escape(back)+'">'+(origin?'← Back to '+escape(origin[0]):params.has('m')?'← Back to Budget':'← Budget')+'</a>'+card('From '+(origin?.[0]??'Budget')+' · '+(source||heading),
      (params.get('planned')?line('Planned','Monthly budget',params.get('planned')):'')+
      line('Net activity',list.length+' transactions',list.length?formatMoney(-list.reduce((n,i)=>n+Number(i.row.value),0),{statement:true}):'No matching activity')+
      list.map(i=>transactionRow(i,data,editable)).join(''))+editor(editable);
  }
  if (budget || category) {
    const reportRows=params?.has('from') ? all.filter(i=>!retirementPosting(i.row,data)) : all;
    const list = budget === '*transfer' ? reportRows.filter(i => i.tag.source === 'move' && (!start||i.row.date>=start)&&(!end||i.row.date<=end)) :
      filterRows(reportRows, { budget: budget === '*business' ? null : budget, category }).filter(i => budget !== '*business' || (i.tag.budget && i.tag.budget !== HOUSEHOLD))
        .filter(i => !group || inGroup(i, group, data))
        // A drill-down keeps the period it came from (#296).
        .filter(i => (!start || String(i.row.date) >= start) && (!end || String(i.row.date) <= end));
    const lineName = params.get('line');
    const title = budget === '*transfer' ? 'Transfers · not income or spending' : budget === '*business' ? 'Business and rentals' + (group ? ' · ' + { in: 'Money in', out: 'Money out', expenses: 'Expenses, not mortgage' }[group] : '') :
      [budget, category ?? (group ? lineName ?? { bills: 'Bills & utilities', spending: 'Spending', out: 'Money out' }[group] : null)].filter(Boolean).join(' · ');
    const sourceName = params.get('from') === 'calendar' ? 'Calendar' : params.get('from') === 'budget' ? 'Budget' : SOURCES[params.get('from')]?.[0];
    const sourcePath = params.get('from') === 'calendar' ? '/calendar?'+new URLSearchParams({m:params.get('m') || '',day:params.get('day') || '',category:category || ''}) : params.get('from') === 'budget' ? '/budget?'+new URLSearchParams({m:params.get('m') || '',category:category || ''}) : withPeriod(SOURCES[params.get('from')]?.[1], params);
    const planned = params.get('planned');
    // Signed the same way as the rows and the planned amount: money out is negative.
    const actual = list.reduce((n, i) => n - (Number(i.row.value) || 0), 0);
    const dates = all.map(i => String(i.row.date ?? '')).filter(Boolean).sort();
    const span = start ? '' : dates.length ? formatDate(dates[0]) + ' to ' + formatDate(dates.at(-1)) : '';
    const context = '<div class="m-chips m-filter" role="group" aria-label="Filter"><span aria-current="true">Filter · '+pillText(title)+'</span>' +
      '<a href="' + url('/transactions?view=recent') + '" aria-label="Clear filter">Clear ✕</a></div>' +
      (sourceName ? '<a class="quiet-link m-back" href="' + url(sourcePath) + '">← Back to ' + escape(sourceName) + '</a>' : '') +
      card('From ' + (sourceName ?? 'a link') + (lineName ? ' · ' + lineName : ''), [
        planned ? line('Planned', 'Monthly plan, as shown on ' + (sourceName ?? 'the source screen'), planned) : '',
        // Muse finding 9 on task #250: say which dates Actual covers, since Planned is a full month.
        line('Actual · listed below · ' + (start ? formatDate(start) + ' to ' + formatDate(end ?? start) : 'all imported dates'), (list.length ? list.length + ' transaction' + (list.length === 1 ? '' : 's') : 'None in the imported transactions') +
          (span ? ' · imported ' + span + (planned ? ', so compare with a full month carefully' : '') : ''),
          !all.length ? 'Unknown · nothing imported' : list.length ? formatMoney(actual) : '$0 · verified none')].join(''));
    if (!all.length) return chips + context + card(title, '<p class="copy">No transactions are imported yet, so there\'s nothing to compare with the plan. Connect a bank or import the Rocket Money export in Settings.</p>' +
      '<a class="quiet-link" href="' + url('/?tab=money&section=accounts#ledger') + '">Open the account ledger</a>');
    return chips + context + card(title, (list.length ? list.map(i => transactionRow(i, data, editable)).join('') :
      '<p class="copy">No transactions are tagged ' + escape(title) + ' yet.</p>') + '<a class="quiet-link" href="' + url('/transactions?view=recent') + '">Show all transactions</a>') + editor(editable);
  }
  const recent = all.filter(i => !reviewRows.has(i.row) && i.tag.source !== 'hidden' && (!start || i.row.date >= start) && (!end || i.row.date <= end)).slice(0, 50);
  return chips + (view === 'review' ? card('Review', review.length ? review.map(i => (i.tag.category?'<small>Check unmatched credit</small>':'')+transactionRow(i, data, editable)).join('') :
    '<p class="copy">No missing tags or unmatched credits.</p>') : '') +
    card('Recent', recent.length ? recent.map(i => transactionRow(i, data, editable)).join('') : '<p class="copy">Nothing tagged yet.</p>') +
    (editable ? '<button type="button" class="cta" data-rule-from-selection disabled>Create rule from selection</button>' : '') + editor(editable);
}

function describe(rule) {
  const part = c => c.field === 'name' ? 'Name ' + (c.op === 'exactly' ? 'is' : 'contains') + ' "' + c.value + '"' : c.field === 'account' ? 'account ' + c.value :
    c.field === 'amount' ? 'amount ' + formatMoney(c.value) : 'after ' + c.value;
  return (rule.conditions ?? []).map(part).join(' and ');
}

// Rules editor (#301): create, edit or delete a rule from the screen.
function ruleForm(data, params) {
  const accounts = [...new Set([...(data.ledger?.rows ?? []).map(r => r.name), ...(data.ledger?.rocketRules ?? []).flatMap(r => r.conditions?.filter(c=>c.field==='account').map(c=>String(c.value)) ?? [])].filter(Boolean))].sort();
  const groups = categoriesByBudget(data);
  const opt = (v, label = v) => '<option value="' + escape(v) + '">' + escape(label) + '</option>';
  return card('Add or edit a rule', '<form id="rule-form" data-rule-form class="m-rule-form">' +
    '<input type="hidden" data-rule-index value="">' +
    '<label>Name<select data-rule-op>' + opt('contains') + opt('exactly', 'is exactly') + '</select></label>' +
    '<label>Text<input type="text" data-rule-name value="' + escape(params?.get('name') ?? '') + '" placeholder="e.g. Venmo"></label>' +
    '<label>Amount (optional)<input type="text" inputmode="decimal" data-rule-amount placeholder="Any amount"></label>' +
    '<label>Account (optional)<select data-rule-account>' + opt('', 'Any account') + accounts.map(a => opt(a)).join('') + '</select></label>' +
    '<label>Budget<select data-rule-budget>' + [...new Set([...budgets(data), ...(data.ledger?.rocketRules ?? []).map(r=>r.budget).filter(Boolean)])].map(b => opt(b, budgetName(b))).join('') + '</select></label>' +
    '<label>Category<select data-rule-category>' + (groups[budgets(data)[0]] ?? []).map(c => opt(c)).join('') + '</select></label>' +
    '<script type="application/json" data-rule-groups>' + JSON.stringify(groups).replace(/</g, '\\u003c') + '</script>' +
    '<button type="submit" class="btn primary" data-rule-save disabled>Save rule</button> <button type="button" class="btn" data-rule-reset>Clear</button>' +
    '<p role="status" data-rule-status></p></form>');
}

// Category manager (#302): add, rename, merge or delete.
function categoryManager(data) {
  const used = new Map();
  for (const { tag } of taggedRows(data)) if (tag.category && tag.source !== 'move' && tag.source !== 'hidden') used.set(tag.category, (used.get(tag.category) ?? 0) + 1);
  const all = [...new Set([...Object.values(categoriesByBudget(data)).flat(), ...used.keys()])].sort((a, b) => a.localeCompare(b));
  const opt = c => '<option value="' + escape(c) + '">' + escape(c) + (used.get(c) ? ' · ' + used.get(c) : '') + '</option>';
  return card('Categories', '<form data-cat-form class="m-rule-form" onsubmit="return false">' +
    '<label>Category<select data-cat-from>' + all.map(opt).join('') + '</select></label>' +
    '<label>Change<select data-cat-action><option value="rename">Rename to</option><option value="merge">Merge into</option><option value="delete">Delete</option></select></label>' +
    '<label data-cat-to-wrap>New name<input type="text" data-cat-to></label>' +
    '<label data-cat-into-wrap hidden>Into<select data-cat-into>' + all.map(opt).join('') + '</select></label>' +
    '<button type="button" class="btn primary" data-cat-apply disabled>Apply</button>' +
    '<label>Add a category<input type="text" data-cat-new placeholder="New category name"></label><button type="button" class="btn" data-cat-add disabled>Add</button>' +
    '<p role="status" data-cat-status></p></form>');
}

function rulesView(data, signedIn, params, url, matchesAccount) {
  const rules = data.ledger?.rocketRules ?? [], flagged = data.ledger?.rocketFlagged ?? [];
  const merchants = Object.entries(data.ledger?.merchantRules ?? {});
  const list = rules.length ? rules.map((r, i) => line(describe(r), (r.tag ? r.tag + ' tag · ' : '') + (r.budget ?? budgetLabel(r.category, data)), r.category) +
    (signedIn ? '<div class="m-rule-actions"><button type="button" class="quiet-link" data-rule-edit="' + i + '">Edit</button><button type="button" class="quiet-link" data-rule-delete="' + i + '">Delete</button></div>' : '')).join('') :
    '<p class="copy">No rules yet. Add one below.</p>';
  const posted = taggedRows(data).filter(matchesAccount).filter(item=>item.tag.source!=='hidden');
  const counts = {
    matched:posted.filter(({tag})=>['rule','merchant'].includes(tag.source)).length,
    manual:posted.filter(({tag})=>tag.source==='you').length,
    review:reviewActivity(data).filter(matchesAccount).length
  };
  const conflicts = ruleConflicts({...data,ledger:{...data.ledger,rows:posted.map(i=>i.row)}});
  const reviewUrl=url('/transactions?'+new URLSearchParams({view:'review',account:params?.get('account')||''}));
  const rerun=card('Rules','<p>Saved rules apply automatically to posted transactions. Manual tags stay in place.</p>'+
    '<button type="button" class="btn primary" data-rerun>Rerun Rules</button><section hidden data-results role="status"><h3>Review complete</h3>'+
    '<p class="flex">Matched saved rules <b>'+counts.matched+'</b></p><p class="flex">Manual tags preserved <b>'+counts.manual+'</b></p>'+
    '<a class="linkrow" href="'+escape(reviewUrl)+'">Need your review <b>'+(taggedRows(data).some(matchesAccount)?counts.review:'Unknown · nothing imported')+'</b></a>'+
    (conflicts.length?'<a class="linkrow" href="#rule-conflicts">Rule conflicts <b>'+conflicts.length+'</b></a>':'<p>Rule conflicts 0</p>')+'</section>');
  const conflictCard = conflicts.length ? card('Rules that disagree · ' + conflicts.length, '<p class="copy">The most specific rule wins. Change or remove one if the winner is wrong.</p>' +
    conflicts.map(c => line(c.rules.map(r=>describe(r)+' → '+(r.budget??budgetFor(r.category,data))+' / '+r.category).join(' · vs · '), c.count + (c.count === 1 ? ' transaction' : ' transactions') + (c.example ? ', e.g. ' + c.example : '') + ' · uses ' + (c.winner.budget??budgetFor(c.winner.category,data))+' / '+c.winner.category, c.winner.category)).join('')) : '';
  return rerun + '<div id="rule-conflicts">'+conflictCard+'</div>' + card('Rules · most specific wins', list) + (signedIn ? ruleForm(data, params) + categoryManager(data) : '') +
    (flagged.length ? card('Not applied', flagged.map(r => line(r.text, r.reason, 'Flagged')).join('')) : '') +
    card('Merchant rules', signedIn ? '<div id="merchant-rule-tools"></div>' : merchants.length ? merchants.slice(0, 50).map(([key, value]) => line(key, 'Future transactions from this merchant', typeof value === 'string' ? value : value.category)).join('') :
      '<p class="copy">Tag a transaction and tick "future transactions" to add one.</p>') +
    (signedIn ? card('Import Rocket Money rules',
      '<p class="copy">Paste one numbered rule per line. Rules that cannot be read in full are flagged for review.</p>' +
      '<label class="sr-only" for="rocket-rules">Rocket Money rules</label><textarea id="rocket-rules" rows="6" data-rocket-text></textarea>' +
      '<button type="button" class="btn" data-rocket-preview disabled>Preview import</button><p class="copy" data-rocket-hint>Paste at least one numbered rule to preview.</p><p role="status" data-rocket-status></p>' +
      '<button type="button" class="btn primary" data-rocket-save hidden>Save rules</button>') : '');
}

const budgetLabel = (category, data) => {
  const tag = tagFor({ description: '', category, kind: 'expense' }, { ...data, ledger: { ...data.ledger, rocketRules: [], merchantRules: {}, categoryOverrides: {} } });
  return tag.budget ?? 'Transfer';
};

function editor(editable) {
  if (!editable) return '';
  return '<dialog class="tag-editor" data-tag-editor aria-labelledby="tag-editor-title"><form method="dialog">' +
    '<h2 id="tag-editor-title">Change tag</h2><p class="copy" data-editor-what></p>' +
    '<label>Budget<select data-editor-budget></select></label>' +
    '<label>Category<select data-editor-category></select></label>' +
    '<label>Or a new category<input data-editor-new maxlength="100" autocomplete="off"></label>' +
    '<label class="toggle"><input type="checkbox" data-editor-rule> Also tag future transactions from <span data-editor-merchant>this merchant</span></label>' +
    '<a class="quiet-link" data-editor-detail href="?view=rules">Make a detailed rule (amount or account)</a>' +
    '<p role="status" data-editor-status></p><div class="actions"><button value="cancel" class="btn">Cancel</button>' +
    '<button type="button" class="btn primary" data-editor-save>Save tag</button></div></form></dialog>';
}

// ---------- 3.4 Budget, business first ----------

export function costDetails(gaps) {
  if (!gaps?.length) return '';
  const groups = new Map();
  for (const gap of gaps) {
    const i = gap.lastIndexOf(' · ');
    const name = gap.slice(0,i);
    if (!groups.has(name)) groups.set(name,[]);
    groups.get(name).push(gap.slice(i+3));
  }
  return '<details class="brief"><summary>Estimate · ' + gaps.length + (gaps.length===1?' cost':' costs') +
    ' assumed zero</summary>' + [...groups].map(([name,items])=>'<p><strong>'+escape(name)+'</strong><br>'+escape(items.join(', '))+'</p>').join('') + '</details>';
}

export function budgetScreen({ data, baseline, url, signedIn, sample }) {
  const month0 = periodRange('month', today(data, sample));
  const position = datedPosition(data, baseline) ?? baseline.current;
  const business = businessPlan(position);
  const home = householdPlan(data, position);
  const gaps = costGaps(data);
  const bridge = householdBridge(data, position);
  // A category list keeps a drill-down to exactly the budget lines it came from (Muse finding 1 on task #250).
  // Transaction tags use Rocket Money categories, not budget line names, so household lines filter
  // by money out (and bills vs spending) instead of by name (Muse finding 1 on task #250).
  const drill = (budget, category, group) => {
    const q = new URLSearchParams();
    if (budget) q.set('budget', budget);
    if (category) q.set('category', category);
    if (group) q.set('group', group);
    q.set('start', month0.from); q.set('end', month0.to);
    q.set('from', 'budget');
    return url('/transactions?' + q.toString());
  };
  const month = position && data.asOf ? formatMonth(monthLabel(data.asOf, position.month)) : null;
  const businessCard = business ? card('Business · P&L', [
    line('Income', ['Rent', business.distributions ? 'distributions' : null, business.basement != null ? 'basement' : null].filter(Boolean).join(' + '), plan(business.income), drill('*business', null, 'in')),
    line('Expenses', 'Operating costs', out(business.expenses), drill('*business', null, 'expenses')),
    line('Mortgage', 'Principal, interest and escrow', out(business.mortgage), drill('*business', 'Mortgage')),
    line('Fixed costs', 'Capital, reserves and tax set-aside', out(business.fixed), drill('*business', null, 'out')),
    line('Business profit', gaps.length ? 'Provisional · '+gaps.length+' cost'+(gaps.length===1?'':'s')+' assumed zero' : '', plan(business.profit), drill('*business'), true)].join('')) :
    card('Business · P&L', '<p class="copy">Unknown. The rental and investment forecast isn\'t ready. Check Settings.</p>');
  const nested = home.spending.map(s => line('· ' + s.name, '', out(s.amount), drill(HOUSEHOLD, s.name))).join('');
  const householdCard = card('Household', [
    line('Bills & utilities', home.bills.map(b => b.name).join(' · ') || 'No bill budgets chosen', out(home.billsTotal), drill(HOUSEHOLD, null, 'bills')),
    line('Spending', home.spending.map(s => s.name).slice(0, 4).join(' · ') + (home.spending.length > 4 ? ' · …' : ''), out(home.spendingTotal), drill(HOUSEHOLD, null, 'spending')),
    '<details class="m-nest"><summary>Spending budgets</summary>' + nested + '</details>',
    home.other ? '<details class="m-nest"><summary>Other planned costs · ' + escape(formatMoney(-home.other)) + '</summary>' +
      bridge.rows.slice(1).map(([name, value, why]) => line('· ' + name, why, value == null ? 'Unknown' : out(value), url('/inputs#spending'))).join('') + '</details>' : '',
    line('Household total', '', out(home.total), drill(HOUSEHOLD, null, 'out'), true)].join(''));
  const flow = business && home.total != null ? business.profit - home.total : null;
  const bills = signedIn && home.bills.length + home.spending.length ? '<details class="m-card m-bills"><summary>Choose which budgets are bills</summary>' +
    [...home.bills.map(b => [b.name, true]), ...home.spending.map(s => [s.name, false])].map(([name, on]) =>
      '<label class="toggle"><input type="checkbox" data-bill="' + escape(name) + '"' + (on ? ' checked' : '') + '> ' + escape(name) + '</label>').join('') +
    '<button type="button" class="btn" data-bills-save>Save</button><p role="status" data-bills-status></p></details>' : '';
  return (month ? '<p class="copy m-period">Monthly plan · ' + escape(month) + (baseline.provisional ? ' · Provisional' : '') + '</p>' : '') +
    '<p class="copy">Select any line with an arrow to see transactions. Total cash flow is worked out from the lines above it.</p>' +
    businessCard + householdCard +
    card('Total cash flow · before paychecks', '<div class="m-big' + (flow < 0 ? ' neg' : '') + '">' +
      (flow == null ? 'Plan incomplete' : formatMoney(flow)+(gaps.length?' · provisional':'')) + '</div>' + costDetails(gaps), ' data-total') + bills;
}

// ---------- 3.5 Spending ----------

export function spendingScreen({ data, sample, url, params }) {
  const period = ['week', 'quarter', 'year'].includes(params?.get('period')) ? params.get('period') : 'month';
  const range = periodRange(period, today(data, sample));
  const chips = '<div class="m-chips" role="navigation" aria-label="Period">' + [['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']].map(([key, label]) =>
    '<a href="' + url('/spending?period=' + key) + '"' + (key === period ? ' aria-current="page"' : '') + '>' + label + '</a>').join('') + '</div>';
  const rows = data.ledger?.rows ?? [];
  if (!rows.length) return chips + card('This ' + period, '<p class="copy">No transactions are imported yet, so spending is unknown.</p>');
  const s = spendingSummary(data, rows, range);
  const label = { week: 'This week', month: 'This month', quarter: 'This quarter', year: 'This year' }[period];
  // Audit item 32: a period with no imported transactions is unknown, not $0.
  const dated = rows.filter(r => r.kind !== 'balance' && r.date).map(r => String(r.date)).sort();
  if (!dated.some(d => d >= range.from && d <= range.to)) return chips + card(label, '<p class="copy">No transactions are imported for ' +
    escape(formatDate(range.from) + ' to ' + formatDate(range.to)) + ', so spending here is unknown, not zero.' +
    (dated.length ? ' Imported transactions run from ' + escape(formatDate(dated[0]) + ' to ' + formatDate(dated.at(-1))) + '.' : '') + '</p>');
  return chips + card(label, donut(s) + '<p class="copy">' + escape(formatDate(range.from) + ' to ' + formatDate(range.to)) + '</p>') +
    card('Household only · business shown in Budget', s.lines.length ? s.lines.map(l => line(l.category, '', money(l.amount) + ' · ' + formatPercent(l.share),
      url('/transactions?' + new URLSearchParams(l.category === 'Needs tag' ? { view: 'review' } : { budget: HOUSEHOLD, category: l.category, start: range.from, end: range.to })))).join('') :
      '<p class="copy">No household spending in this period.</p>') +
    // Muse finding 3 on task #250: show how this total lines up with Budget's household Actual.
    card('How this matches Budget', line('Household money out', 'Before refunds', money(s.out), url('/transactions?' + new URLSearchParams({ budget: HOUSEHOLD, group: 'out', from: 'budget', start: range.from, end: range.to }))) +
      line('− Refunds', 'Matched to spending categories', s.refunds > 0 ? '−' + money(s.refunds) : '$0 · verified none') +
      line('= Household spending', label + (s.untagged ? ' · includes ' + money(s.untagged) + ' that needs a tag' : ''), money(s.total), null, true) +
      '<p class="copy">Excludes business expenses and transfers.</p>') +
    (s.largest.length ? card('Largest', s.largest.map(l => line(l.description, formatDate(l.date), money(l.amount))).join('')) : '') +
    card('Non-spending', line('Transfers between accounts', s.transfers + ' this period', 'Excluded') + line('Business expenses', 'Rentals and business', 'Budget · P&L', url('/budget')));
}

// Ring segments per category, drawn without inline styles (the Pages CSP blocks them).
function donut(s) {
  let start = 0, arcs = '';
  const r = 70, point = t => [90 + r * Math.sin(2 * Math.PI * t), 90 - r * Math.cos(2 * Math.PI * t)].map(v => v.toFixed(2));
  s.lines.forEach((l, i) => {
    const share = Math.max(0, l.share ?? 0);
    if (share <= 0) return;
    const end = Math.min(1, start + share);
    const [x1, y1] = point(start), [x2, y2] = point(Math.max(start, end - 0.004));
    arcs += '<path data-slice="' + (l.category === 'Needs tag' ? 'review' : i % 6) + '" d="M' + x1 + ' ' + y1 + 'A' + r + ' ' + r + ' 0 ' + (end - start > 0.5 ? 1 : 0) + ' 1 ' + x2 + ' ' + y2 + '"/>';
    start = end;
  });
  return '<svg class="m-donut" viewBox="0 0 180 180" role="img" aria-label="Household spending ' + escape(money(s.total)) + '"><circle cx="90" cy="90" r="70"/>' + arcs +
    '<text x="90" y="98" text-anchor="middle">' + escape(money(s.total)) + '</text></svg>';
}

// ---------- 3.6 Safe to spend ----------

// What Safe to spend needs, in the order to fix them. Each links to the exact Settings section.
export function safeMissing(data, r) {
  const f = data.flow ?? {};
  const has = name => (f.entries ?? []).some(e => e.name === name && Number.isFinite(e.value));
  return [
    ['Personal checking balance', 'Opening balance for the month', '/inputs#ledger', has('Personal')],
    ['Expense checking balance', 'Opening balance for the month', '/inputs#ledger', has('Expense')],
    ['Emergency fund balance', 'Sets how much is kept in reserve', '/inputs#reserves', f.asset != null],
    ['Monthly take-home pay', 'What comes in', '/inputs#income', Number.isFinite(data.w2)],
    ['Household spending budgets', 'What goes out', '/inputs#spending', (data.spending ?? []).length > 0]
  ];
}

export function safeScreen({ data, baseline, sample, url, compare }) {
  if (sample) {
    const { entries, low, gap } = compare(sample);
    const floor = sample.floor ?? 300000;
    const incoming = entries.filter(e => e.amount > 0).reduce((n, e) => n + e.amount, 0);
    const going = entries.filter(e => e.amount < 0).reduce((n, e) => n - e.amount, 0);
    // Can be negative: that's how far the lowest balance falls below the floor.
    const safe = low.balance - floor;
    const bills = entries.filter(e => e.amount < 0).length, pay = entries.filter(e => e.amount > 0).length;
    return card('Safe to spend', '<div class="m-big' + (safe > 0 ? ' gold' : '') + '">' + money(safe / 100) + '</div><p class="copy">' + (safe > 0 ? '' : 'Nothing is safe to spend · ') + 'Next ' + entries.length + ' scheduled items · ' + bills + ' bills · ' + pay + ' deposits · fictional</p>') +
      card('Breakdown', [line('Current checking', '', money(sample.checking / 100)), line('Coming in', 'Paychecks and deposits', money(incoming / 100)),
        line('Needed for bills and transfers', '', out(going / 100)), line('Lowest projected balance', formatDate(low.date), money(low.balance / 100)),
        line('Kept as the floor', 'So checking never runs dry', out(floor / 100)), line('Safe to spend', 'Lowest balance minus the floor', money(safe / 100), null, true)].join('')) +
      card('Watch', '<p class="copy">' + (gap ? 'Checking may dip below the floor on ' + escape(formatDate(low.date)) + '. Spending more before then makes it worse.' :
        'Checking stays above the floor through the scheduled items.') + '</p><a class="quiet-link" href="' + url('/calendar') + '">See the calendar</a>');
  }
  const r = data.flow ? datedPosition(data, baseline) : null;
  const opening = r?.opening?.cash;
  // Audit item 33: an unknown answer lists exactly what's missing, each with a link to where it's fixed.
  const missing = safeMissing(data, r);
  if (!r || !Number.isFinite(opening)) return card('Safe to spend', '<div class="m-big">Unknown</div><p class="copy">Opening Personal and Expense balances aren\'t recorded, so there\'s nothing safe to measure yet.</p>' +
    (data.flow?.missingClose?.length ? '<p class="copy">Missing: ' + escape(data.flow.missingClose.join(' and ')) + '.</p>' : '')) +
    card('What\'s needed · ' + missing.length + (missing.length === 1 ? ' item' : ' items'), missing.map(([label, why, path, done]) => line((done ? '✓ ' : '') + label, why, done ? 'Recorded' : 'Missing', url(path))).join('') +
      '<p class="copy">Once these are in, Safe to spend shows what\'s left after bills and the reserve this month.</p>');
  if (data.flow.partial || data.flow.asset == null || data.flow.unknownReserves || r.withheld) {
    const f = data.flow;
    const needs = [];
    if (r.withheld) needs.push('Today’s checking is below what a full month of bills and the reserve need. Which bills have cleared isn’t known.');
    if (f.missingClose?.length) needs.push('Record ' + f.missingClose.join(' and ') + '.');
    else if (f.partial) needs.push('Reconcile Personal and Expense through the midmonth balance date.');
    if (f.asset == null) needs.push('Check the emergency fund assignment in Settings.');
    if (f.unknownReserves) needs.push('Match recorded balances and targets for ' + data.reserves.filter(x => x.kind !== 'emergency' && !/^emergency/i.test(x.name) && (!Number.isFinite(x.balance) || !Number.isFinite(x.target))).map(x => x.name).join(', ') + '.');
    return card('Safe to spend', '<p class="copy">Month-end amount withheld until the checks below are complete.</p>') +
      card('Current checking', line('Personal + Expense', 'Before bills and reserves', formatMoney(f.liquid,{statement:true}),url('/?tab=money')) +
        line('Emergency target','Six months of planned spending',money(r.emergencyTarget),url('/inputs#reserves')) +
        line('Emergency savings','Separate from checking',f.asset == null ? 'Not identified' : money(f.asset),url('/?tab=money&section=accounts#ledger'))) +
      card('Full month plan · ' + formatMonth(monthLabel(data.asOf,r.month)),line('Paychecks','Planned take-home pay' + (takeHomeNote(data,r) ? ' · ' + takeHomeNote(data,r) : ''),money(r.w2)) +
        line('Spending and bills','Before transfers',out(r.spending)) +
        line('To Financial Freedom','Internal transfer',out(r.payoffTransfer)) +
        '<p class="copy">Some items may already have cleared.</p>') +
      card('What needs checking',needs.map(n=>'<p class="copy">'+escape(n)+'</p>').join('') +
        '<a class="quiet-link" href="'+url('/?tab=money&section=accounts#ledger')+'">Review account sources</a>');
  }
  const grownPay = takeHomeNote(data, r);
  const incoming = [r.w2, r.investmentCash, r.draw, r.saleProceeds].reduce((n, v) => n + (Number(v) || 0), 0);
  const known = Number.isFinite(r.cash);
  const going = known ? opening + incoming - r.cash : null;
  const reserved = r.reserveAsset == null ? null : r.reservedCash;
  const safe = Number.isFinite(r.afterReserves) ? r.afterReserves : null;
  const month = formatMonth(monthLabel(data.asOf, r.month));
  // Task #444: when today's balance sets the figure, the breakdown starts from it.
  const held = safe != null && r.supported != null && known && Math.abs(r.cash - r.supported) < 0.01;
  if (held) return card('Safe to spend', '<div class="m-big gold">' + formatMoney(safe) + '</div><p class="copy">Through the end of ' + escape(month) + ' · Personal + Expense</p><p class="copy">' + escape(closeNote(data)) + '</p>') +
    card('Breakdown', [line('Current checking', 'Personal + Expense', money(data.flow.liquid)),
      line('Full month of bills', 'Which have cleared isn\'t known', out(data.flow.liquid - r.supported)),
      line('Kept in reserve', 'Household holdback until the emergency fund is full', out(r.reservedCash)),
      line('Safe to spend', 'No pay still to come is counted', formatMoney(safe), null, true)].join(''));
  return card('Safe to spend', '<div class="m-big gold">' + (safe == null ? 'Unknown' : formatMoney(safe)) + '</div><p class="copy">Through the end of ' + escape(month) + ' · Personal + Expense</p>' + (data.flow.fromClose ? '<p class="copy">' + escape(closeNote(data)) + '</p>' : '')) +
    card('Breakdown', [data.flow.fromClose ? line('Opening checking', 'Forecast · Personal + Expense', money(opening)) : line('Current checking', 'Personal + Expense', money(opening)), line('Coming in', 'Take-home pay and distributions' + (grownPay ? ' · take-home ' + money(r.w2) + ': ' + grownPay : ''), money(incoming)),
      line('Bills, spending and transfers', 'Everything planned to go out', going == null ? 'Unknown' : out(going)),
      line('Kept in reserve', reserved == null ? 'Emergency balance unrecorded' : 'Household holdback until the emergency fund is full', reserved == null ? 'Unknown' : out(reserved)),
      line('Safe to spend', 'What\'s left after bills and the reserve', safe == null ? 'Unknown' : formatMoney(safe), null, true)].join('')) +
    card('Watch', '<p class="copy">' + (r.reserveAsset == null ? 'The emergency balance isn\'t recorded, so the reserve can\'t be measured.' :
      safe != null && safe < 0 ? 'Planned spending runs past the reserve this month.' : 'Rental checking and Travel are kept separate and aren\'t counted as safe to spend.') + '</p>' +
      '<a class="quiet-link" href="' + url('/calendar') + '">See the calendar</a>');
}

// ---------- Client behaviour: tag editor, selection, rules import, bill choices ----------

export function bindMoney(document, { data, stub, signedIn }) {
  const rerun=document.querySelector('[data-rerun]');
  if(rerun)rerun.onclick=()=>{
    const url=new URL(location.href);
    url.searchParams.set('checked','1');
    location.replace(url);
  };
  if(rerun&&new URL(location.href).searchParams.has('checked')){
    const output=document.querySelector('[data-results]');
    output.hidden=false;
    output.tabIndex=-1;
    output.focus();
    const url=new URL(location.href);
    url.searchParams.delete('checked');
    history.replaceState(history.state,'',url);
  }
  const dialog = document.querySelector('[data-tag-editor]');
  const live = signedIn && stub?.saveLedger && !data.ledger?.sample;
  if (dialog) bindEditor(document, dialog, data, stub, live);
  const preview = document.querySelector('[data-rocket-preview]');
  if (preview && live) {
    let parsed;
    const status = document.querySelector('[data-rocket-status]'), save = document.querySelector('[data-rocket-save]');
    // Audit item 31: preview stays off until there's something to read.
    const text = document.querySelector('[data-rocket-text]'), hint = document.querySelector('[data-rocket-hint]');
    const ready = () => { const has = /\S/.test(text.value); preview.disabled = !has; if (hint) hint.hidden = has; };
    text.addEventListener('input', ready); ready();
    preview.onclick = () => {
      parsed = parseRocketRules(text.value);
      status.textContent = parsed.rules.length || parsed.flagged.length ? parsed.rules.length + ' rules ready · ' + parsed.flagged.length + ' flagged and not applied'
        : 'No numbered rules found. Paste one rule per line, starting with its number.';
      save.hidden = !parsed.rules.length;
    };
    save.onclick = async () => {
      save.disabled = true;
      const ledger = { ...stub.data().ledger, rocketRules: parsed.rules, rocketFlagged: parsed.flagged };
      if (await stub.saveLedger(ledger)) { status.textContent = 'Could not save. Reload and try again.'; save.disabled = false; } else location.reload();
    };
  }
  const bills = document.querySelector('[data-bills-save]');
  if (bills && live) bills.onclick = async () => {
    const chosen = [...document.querySelectorAll('[data-bill]')].filter(b => b.checked).map(b => b.dataset.bill);
    bills.disabled = true;
    if (await stub.saveLedger({ ...stub.data().ledger, billBudgets: chosen })) {
      document.querySelector('[data-bills-status]').textContent = 'Could not save. Reload and try again.'; bills.disabled = false;
    } else location.reload();
  };
  if (live) for (const box of document.querySelectorAll('.account-purpose')) {
    const pick = box.querySelector('select'), button = box.querySelector('[data-purpose-save]'), status = box.querySelector('[role=status]');
    button.onclick = async () => {
      if (!pick.value) { status.textContent = 'Choose what this account is first.'; return; }
      button.disabled = true;
      try {
        if (await stub.saveLedger(assignPurpose(stub.data().ledger, pick.dataset.purposeAccount, pick.value))) throw Error('Could not save. Reload and try again.');
        location.reload();
      } catch (error) { status.textContent = error.message; button.disabled = false; }
    };
  }
  if (live) {
    const merchantTools=document.getElementById('merchant-rule-tools');
    if(merchantTools)mountMerchantRules(merchantTools,data,stub);
    bindControls(document, stub, data);
  }
}

// #301-#303: hide rows, edit rules and manage categories from the screen.
function bindControls(document, stub, data) {
  const save = async (ledger, status) => {
    if (await stub.saveLedger(ledger)) { if (status) status.textContent = 'Could not save. Reload and try again.'; return false; }
    location.reload(); return true;
  };
  const profitEditor=document.querySelector('[data-profit-budget]');
  if(profitEditor){
    const {month,scope,target}=profitEditor.elements;
    const read=()=>{target.value=stub.data().ledger?.profitBudgets?.[month.value]?.[scope.value]??'';};
    month.onchange=scope.onchange=read;
    read();
    profitEditor.onsubmit=async e=>{
      e.preventDefault();
      if(!profitEditor.reportValidity()||!Number.isFinite(target.valueAsNumber))return;
      const ledger=stub.data().ledger??{};
      const budgets=ledger.profitBudgets??{};
      const entry={...budgets[month.value],[scope.value]:target.valueAsNumber};
      const button=profitEditor.querySelector('button');
      button.disabled=true;
      try{await save({...ledger,profitBudgets:{...budgets,[month.value]:entry}},profitEditor.querySelector('output'));}
      finally{button.disabled=false;}
    };
  }
  for (const b of document.querySelectorAll('[data-hide-key]')) b.onclick = async event => {
    event.preventDefault(); event.stopPropagation(); b.disabled = true;
    const ledger = { ...stub.data().ledger }, hidden = { ...(ledger.hiddenRows ?? {}) };
    if (hidden[b.dataset.hideKey]) delete hidden[b.dataset.hideKey]; else hidden[b.dataset.hideKey] = true;
    if (!await save({ ...ledger, hiddenRows: hidden })) b.disabled = false;
  };
  const form = document.querySelector('[data-rule-form]');
  if (form) {
    const q = sel => form.querySelector(sel), groups = JSON.parse(q('[data-rule-groups]').textContent || '{}');
    const budget=q('[data-rule-budget]'), category=q('[data-rule-category]'), button=q('[data-rule-save]');
    const status=q('[data-rule-status]');
    let original=null, initial=null;
    const read=()=>({name:q('[data-rule-name]').value.trim(), op:q('[data-rule-op]').value,
      amount:q('[data-rule-amount]').value.replace(/[$,\s]/g,''), account:q('[data-rule-account]').value,
      budget:budget.value, category:category.value});
    const fill = (want) => {
      const list = [...(groups[budget.value] ?? [])];
      if(want&&!list.includes(want))list.push(want);
      category.replaceChildren(...list.map(c=>new Option(c,c,false,c===want)));
      if(want)category.value=want;
    };
    const valid=state=>Boolean(state.category&&state.budget&&
      (!state.amount||Number.isFinite(Number(state.amount)))&&
      (state.name||state.amount||state.account||original?.conditions?.some(c=>!['name','amount','account'].includes(c.field))));
    const update=()=>{const state=read();button.disabled=!valid(state)||Boolean(initial&&JSON.stringify(state)===JSON.stringify(initial));};
    budget.onchange=()=>{fill();update();};
    form.addEventListener('input',update); form.addEventListener('change',update);
    const reset=()=>{original=null;initial=null;form.reset();q('[data-rule-index]').value='';fill();update();status.textContent='';};
    q('[data-rule-reset]').onclick=reset;fill();update();
    for (const b of document.querySelectorAll('[data-rule-edit]')) b.onclick = () => {
      const rule = (stub.data().ledger.rocketRules ?? [])[Number(b.dataset.ruleEdit)]; if (!rule) return;
      original=rule;
      const cond = f => rule.conditions.find(c => c.field === f);
      q('[data-rule-index]').value = b.dataset.ruleEdit;
      q('[data-rule-op]').value = cond('name')?.op === 'exactly' ? 'exactly' : 'contains';
      q('[data-rule-name]').value = cond('name')?.value ?? '';
      q('[data-rule-amount]').value = cond('amount')?.value ?? '';
      q('[data-rule-account]').value = cond('account')?.value ?? '';
      budget.value = rule.budget ?? budgetFor(rule.category,data);
      fill(rule.category);initial=read();update();
      form.scrollIntoView({ block: 'center' }); status.textContent = 'Editing rule. Change a field to save.';
    };
    for (const b of document.querySelectorAll('[data-rule-delete]')) b.onclick = async () => {
      if (!confirm('Delete this rule?')) return;
      const ledger = { ...stub.data().ledger }, rules = [...(ledger.rocketRules ?? [])];
      rules.splice(Number(b.dataset.ruleDelete), 1); await save({ ...ledger, rocketRules: rules });
    };
    form.onsubmit = async event => {
      event.preventDefault();
      const state=read();
      if(button.disabled||!valid(state)||Boolean(initial&&JSON.stringify(state)===JSON.stringify(initial)))return;
      const ledger = { ...stub.data().ledger }, rules = [...(ledger.rocketRules ?? [])], at = q('[data-rule-index]').value;
      const old = at === '' ? null : rules[Number(at)];
      if(at!==''&&(!old||JSON.stringify(old)!==JSON.stringify(original))){status.textContent='Rule changed elsewhere. Reload and review.';return;}
      const proposed={
        name:state.name?{field:'name',op:state.op,value:state.name}:null,
        amount:state.amount?{field:'amount',op:'exactly',value:Number(state.amount)}:null,
        account:state.account?{field:'account',op:'exactly',value:state.account}:null
      };
      const conditions=old?[...old.conditions]:[];
      for(const field of ['name','amount','account']){
        if(old&&state[field]===initial[field]&&(field!=='name'||state.op===initial.op))continue;
        const index=conditions.findIndex(c=>c.field===field);
        if(index<0){if(proposed[field])conditions.push(proposed[field]);}
        else if(proposed[field])conditions[index]=proposed[field];
        else conditions.splice(index,1);
      }
      if(!conditions.length){status.textContent='Add at least one condition.';return;}
      const rule={...(old??{}),id:old?.id??'rule-'+Date.now(),conditions,category:state.category,unknown:false};
      if(!old||state.budget!==initial.budget||Object.hasOwn(old,'budget'))rule.budget=state.budget;
      delete rule.text;
      if(old)rules[Number(at)]=rule;else rules.push(rule);
      button.disabled=true;
      status.textContent='Saving…';
      try {
        const error=await stub.saveLedger({...ledger,rocketRules:rules});
        if(error){status.textContent=error;button.disabled=false;return;}
        const next=new URL(location.href);
        next.searchParams.delete('name');
        next.searchParams.set('checked','1');
        next.hash='';
        location.replace(next);
      } catch {
        status.textContent='Save could not be confirmed. Review your saved rules before retrying.';
        button.disabled=false;
      }
    };
  }
  const cat = document.querySelector('[data-cat-form]');
  if (cat) {
    const q = sel => cat.querySelector(sel), status = q('[data-cat-status]');
    const sync = () => { const a = q('[data-cat-action]').value, from=q('[data-cat-from]').value; q('[data-cat-to-wrap]').hidden = a !== 'rename'; q('[data-cat-into-wrap]').hidden = a !== 'merge'; const to=a==='merge'?q('[data-cat-into]').value:q('[data-cat-to]').value.trim(); q('[data-cat-apply]').disabled=(!from||(a!=='delete'&&(!to||to===from))); q('[data-cat-add]').disabled=!q('[data-cat-new]').value.trim(); };
    cat.addEventListener('input',sync);cat.addEventListener('change',sync);sync();
    q('[data-cat-apply]').onclick = async () => {
      const from = q('[data-cat-from]').value, a = q('[data-cat-action]').value;
      const to = a === 'delete' ? null : a === 'merge' ? q('[data-cat-into]').value : q('[data-cat-to]').value.trim();
      if (a !== 'delete' && (!to || to === from)) { status.textContent = 'Pick a different name.'; return; }
      const n = q('[data-cat-from]').selectedOptions[0]?.textContent.split(' · ')[1] ?? '0';
      const say = a === 'delete' ? 'Delete ' + from + '? ' + n + ' transactions go back to Need you.' : (a === 'merge' ? 'Merge ' : 'Rename ') + from + ' into ' + to + '? ' + n + ' transactions change.';
      if (!confirm(say)) return;
      await save(changeCategory(stub.data().ledger, from, to), status);
    };
    q('[data-cat-add]').onclick = async () => {
      const name = q('[data-cat-new]').value.trim(); if (!name) return;
      const ledger = { ...stub.data().ledger };
      const map = { ...(ledger.categoryMap ?? {}) }; delete map[name];
      await save({ ...ledger, categoryMap: map, customCategories: [...new Set([...(ledger.customCategories ?? []), name])] }, status);
    };
  }
}

function bindEditor(document, dialog, data, stub, live) {
  const byKey = new Map(taggedRows(data).map(item => [rowKey(item.row), item]));
  const groups = categoriesByBudget(data);
  const budgetSelect = dialog.querySelector('[data-editor-budget]'), categorySelect = dialog.querySelector('[data-editor-category]');
  const fresh = dialog.querySelector('[data-editor-new]'), ruleBox = dialog.querySelector('[data-editor-rule]');
  const status = dialog.querySelector('[data-editor-status]');
  let keys = [];
  budgetSelect.replaceChildren(...budgets(data).map(b => new Option(budgetName(b), b)));
  const fill = (budget, selected) => categorySelect.replaceChildren(...(groups[budget] ?? []).map(c => new Option(c, c, false, c === selected)));
  budgetSelect.onchange = () => fill(budgetSelect.value);
  const open = list => {
    keys = list.filter(k => byKey.has(k));
    if (!keys.length) return;
    const first = byKey.get(keys[0]);
    const budget = first.tag.budget ?? HOUSEHOLD;
    budgetSelect.value = budget; fill(budget, first.tag.category); fresh.value = '';
    const merchants = [...new Set(keys.map(k => merchantKey(byKey.get(k).row.description)).filter(Boolean))];
    dialog.querySelector('[data-editor-what]').textContent = keys.length === 1 ? (first.row.description || 'Transaction') + ' · ' + formatDate(first.row.date) : keys.length + ' transactions';
    dialog.querySelector('[data-editor-merchant]').textContent = merchants.length === 1 ? merchants[0] : merchants.length + ' merchants';
    const detail=dialog.querySelector('[data-editor-detail]');
    if(detail){
      const source=new URL(location.href);
      const target=new URL(document.documentElement.dataset.basePath+'transactions/',source);
      target.searchParams.set('view','rules');
      for(const key of ['account','build']){
        if(source.searchParams.has(key))target.searchParams.set(key,source.searchParams.get(key));
      }
      if(merchants.length===1)target.searchParams.set('name',merchants[0]);
      target.hash='rule-form';
      detail.href=target.href;
    }
    ruleBox.checked = keys.length > 1; ruleBox.disabled = !merchants.length;
    dialog.querySelector('[data-editor-save]').textContent = keys.length === 1 ? 'Save tag' : 'Change ' + keys.length + ' transactions';
    status.textContent = live ? '' : 'Fictional preview · changes show here but aren\'t saved.';
    dialog.showModal();
  };
  const selection = document.querySelector('[data-rule-from-selection]');
  const picked = () => [...document.querySelectorAll('[data-pick]:checked')].map(box => box.closest('[data-row-key]').dataset.rowKey);
  // Tapping a tag on a ticked row changes every ticked row, not just that one (#289).
  document.addEventListener('click', event => {
    const tagButton = event.target.closest('[data-tag-key]');
    if (!tagButton) return;
    const ticked = picked();
    open(ticked.includes(tagButton.dataset.tagKey) ? ticked : [tagButton.dataset.tagKey]);
  });
  document.addEventListener('change', event => { if (event.target.matches('[data-pick]') && selection) selection.disabled = !picked().length; });
  selection?.addEventListener('click', () => {
    open(picked());
    if(dialog.open && !ruleBox.disabled)ruleBox.checked=true;
  });
  dialog.querySelector('[data-editor-save]').onclick = async () => {
    const budget = budgetSelect.value, category = fresh.value.trim() || categorySelect.value;
    if (!category) { status.textContent = 'Choose or type a category.'; return; }
    // Keep a plain category when the budget is the usual one, so older views still read it.
    const value = budget === (tagFor({ category, kind: 'expense' }, { ...data, ledger: { ...data.ledger, rocketRules: [], merchantRules: {}, categoryOverrides: {} } }).budget) ? category : { budget, category };
    if (!live) {
      for (const k of keys) {
        const chipButton = document.querySelector('[data-row-key="' + CSS.escape(k) + '"] [data-tag-key]');
        if (chipButton) { chipButton.textContent = budget + ' · ' + category; chipButton.dataset.colour = String(Math.max(0, budgets(data).indexOf(budget)) % 6); }
      }
      dialog.close();
      return;
    }
    const ledger = { ...stub.data().ledger };
    ledger.categoryOverrides = { ...ledger.categoryOverrides };
    for (const k of keys) ledger.categoryOverrides[k] = value;
    const changed = keys.filter(k => ledger.categoryOverrides[k] === value).length;
    if (ruleBox.checked) {
      ledger.merchantRules = { ...ledger.merchantRules };
      for (const k of keys) { const m = merchantKey(byKey.get(k).row.description); if (m) ledger.merchantRules[m] = value; }
    }
    status.textContent = 'Saving…';
    if (await stub.saveLedger(ledger)) { status.textContent = 'Could not save. Reload and try again.'; return; }
    status.textContent = 'Changed ' + changed + ' of ' + keys.length + ' transactions.';
    setTimeout(() => location.reload(), 900);
  };
}

export { BUSINESS };

// ---------- 3.7 Statements ----------

const drillToSource = (url, budget, category, from = 'statements', group) => url('/transactions?' + new URLSearchParams(Object.entries({ budget, category, group, from }).filter(([, v]) => v)).toString());
const SOURCES = { budget: ['Budget', '/budget'], statements: ['Statements', '/statements'], 'statements-income': ['Statements · Income', '/statements?view=income'],
  'statements-cash': ['Statements · Cash flow', '/statements?view=cash'] };
// Going back returns to the same Statements period the drill-down came from.
const withPeriod = (path, params) => path?.startsWith('/statements?') && params.get('period') ? path + '&period=' + encodeURIComponent(params.get('period')) : path;
// A narrow filter pill may wrap, but not inside a date or ahead of a separator (#406).
const pillText = text => escape(text).replace(/\b([A-Z][a-z]{2}) (\d{1,2}), (\d{4})/g, '$1&nbsp;$2,&nbsp;$3')
  .replace(/ ([·–]) /g, '&nbsp;$1 ');

// Plan's business and household table rows, by the line key their links carry.
const PLAN_LINES = { rent: 'Rent income', expenses: 'Other rental expenses', mortgage: 'Mortgage + escrow', repairs: 'Repairs & maintenance',
  admin: 'General & administrative', profit: 'Business profit', salary: 'Salary / W2', other: 'Interest + other', income: 'Total income',
  bills: 'Bills & utilities', household: 'Household spending', free: 'Free cash flow' };

// Muse finding 2 on task #250: when one pool is unknown, show what the known pools add up to and
// the remainder the net change implies for the unknown one. It's implied, never a recorded balance.
export function remainderLines(s) {
  if (s.poolTotal != null || s.netChange == null) return '';
  const unknown = s.pools.filter(p => p.value == null);
  if (unknown.length !== 1) return '';
  const known = s.pools.filter(p => p.value != null).reduce((n, p) => n + p.value, 0);
  return line('Known pools added up', s.pools.filter(p => p.value != null).map(p => p.label).join(' + '), formatMoney(known)) +
    line('Implied · ' + unknown[0].label, 'Net change less the known pools. Not a recorded balance', formatMoney(s.netChange - known));
}


// Task #297: Actual comes only from tagged transactions in the chosen period. The plan below it is
// labelled Forecast · Assumed and is never added to, or mixed into, the Actual lines.
function actualBlock(data, sample, url, params, view) {
  const period = ['week', 'quarter', 'year'].includes(params?.get('period')) ? params.get('period') : 'month';
  const range = periodRange(period, today(data, sample));
  const chips = '<div class="m-chips" role="navigation" aria-label="Period">' + [['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']].map(([key, label]) =>
    '<a href="' + url('/statements?view=' + view + '&period=' + key) + '"' + (key === period ? ' aria-current="page"' : '') + '>' + label + '</a>').join('') + '</div>';
  const title = 'Actual · from transactions · ' + formatDate(range.from) + ' to ' + formatDate(range.to);
  const a = data.ledger?.rows?.length ? actualStatements(data, data.ledger.rows, range) : null;
  if (!a) return chips + card(title, '<p class="copy">No transactions are imported for this period, so actuals are unknown, not zero. The plan below is a forecast, not actuals.</p>');
  const from = 'statements-' + view;
  const drill = (budget, category, group, name) => url('/transactions?' + new URLSearchParams(Object.entries({ budget, category, group, start: range.from, end: range.to, period, from, line: name }).filter(([, v]) => v)));
  const partial = a.needsTag.partial ? '<p class="copy m-partial">Partial · some transactions still need a tag, so they are not in a line below. <a href="' + url('/transactions?view=review') + '">Tag them</a></p>' : '';
  const net = v => planZero(v) ?? formatMoney(v);
  if (view === 'income') {
    return chips + card(title, [
      line('Paychecks', 'Tagged Salary or paycheck', money(a.household.paychecks), drill(HOUSEHOLD, null, 'pay', 'Paychecks')),
      line('Other household income', 'Interest and other income', money(a.household.otherIncome)),
      ...(a.household.notIncome ? [line('Reimbursements and deposits', 'Money in that is not income · not counted', money(a.household.notIncome))] : []),
      line('Household spending', 'Same total as Spending', out(a.household.spending), url('/spending?period=' + period)),
      line('Household surplus', '', net(a.household.surplus), null, true)].join('') + partial) +
      card('Business · rentals · actual', a.properties.length ? a.properties.map(p => line(p.name, 'Rent in ' + money(p.income) + ' · mortgage ' + money(p.mortgage) + ' · expenses ' + money(p.expenses),
        net(p.net), url('/transactions?'+new URLSearchParams({report:'business',property:p.name,scope:'business',period,start:range.from,end:range.to,from,line:p.name})))).join('') + line('All rentals', '', net(a.rental.net), null, true) :
        '<p class="copy">No rental transactions are tagged in this period, so rental actuals are unknown.</p>') +
      '';
  }
  return chips + card(title, [
    line('Money in · household', 'Paychecks and other income', money(a.household.income)),
    line('Money out · household', 'Spending, refunds netted', out(a.household.spending)),
    line('Rentals · net', 'Rent in less mortgage and expenses', net(a.rental.net)),
    line('= Operating cash', 'Before transfers, which only move money between accounts', net(a.operating), null, true),
    line('Transfers left out', a.transfers + ' this period', 'Excluded')].join('') + partial);
}

export function statementsScreen({ data, baseline, records, sample, url, params }) {
  const view = ['income', 'cash'].includes(params?.get('view')) ? params.get('view') : 'balance';
  const chips = '<div class="m-chips" role="navigation" aria-label="Statements">' + [['balance', 'Balance sheet'], ['income', 'Income'], ['cash', 'Cash flow']].map(([key, label]) =>
    '<a href="' + url('/statements' + (key === 'balance' ? '' : '?view=' + key)) + '"' + (key === view ? ' aria-current="page"' : '') + '>' + label + '</a>').join('') + '</div>';
  const drillTo = (u, budget, category, group) => drillToSource(u, budget, category, view === 'balance' ? 'statements' : 'statements-' + view, group);
  if (view === 'balance') {
    const sheet = balanceSheet(records, sample, data);
    if (!sample && data.ledger?.observations?.length) {
      const cards = approvedCards(data.ledger);
      const cash = cashPools(data);
      const recorded = data.flow?.entries?.filter(e => ['Personal','Expense','Travel','Financial Freedom',...(data.propertyCashPlans??[]).map(p=>p.name)].includes(e.name)) ?? [];
      const complete = recorded.length === 4 + (data.propertyCashPlans?.length ?? 0) && recorded.every(e=>Number.isFinite(e.value));
      const assets = sheet.assets.map(a => a.label === 'Cash' ? {...a,value:complete ? cash.all : null,sub:'All cash · includes Financial Freedom once'} : a);
      const stamp = records?.effectiveDate?.slice(0,10);
      const aligned = (!sheet.retirement || sheet.retirement.asOf && sheet.retirement.first===stamp && sheet.retirement.last===stamp) && stamp && cards?.date === stamp && cards.basis === 'as of' && recorded.every(e => e.date === stamp && e.dateBasis !== 'retrieved');
      const pending = data.ledger.observations.some(o=>o.name==='Other · review');
      const ready = aligned && !pending && assets.every(a=>Number.isFinite(a.value));
      const amount = n => formatMoney(n,{statement:true});
      const why = [!cards && 'Refresh the card balances in Settings.',pending && 'Identify the account marked Other · review.',
        ...assets.filter(a=>!Number.isFinite(a.value)).map(a=>'Reconcile '+a.label+' with the account ledger.'),
        !aligned && 'Align cash, card and asset valuation dates.'].filter(Boolean);
      return chips + card('Assets',assets.map(a=>line(a.label,a.sub || 'Master Data',Number.isFinite(a.value)?amount(a.value):'Balance not matched',a.label==='Cash'?url('/?tab=money'):url('/master-data'))).join('')) +
        card('Liabilities',line('Mortgages','Already deducted from property equity','Included above')+
          line('Cards',cards ? cards.count+' approved · Plaid · '+cards.basis+' '+cards.date : 'Missing a unique dated card balance',cards ? amount(cards.value) : 'Check card records',url('/?tab=money&section=accounts#ledger'))) +
        card('Net worth',ready ? '<div class="m-big">'+amount(assets.reduce((sum,a)=>sum+a.value,0)-cards.value)+'</div>' :
          '<p class="copy">Total withheld. '+escape(why.join(' '))+'</p>');
    }
    const value = item => item.value == null ? (item.counted ? 'Included above' : 'Unknown') : money(item.value);
    const source = sample ? 'Fictional balances · same net worth as Today' : 'Estimate · Master Data · same net worth as Today';
    return chips +
      card('Assets', sheet.assets.map(a => line(a.label, a.sub, value(a), sample ? null : url('/master-data'))).join('')) +
      card('Liabilities', sheet.liabilities.map(l => line(l.label, l.sub, l.value == null ? (l.text ?? (l.counted ? 'Included above' : 'Unknown')) : formatMoney(l.value))).join('')) +
      card('Net worth', '<div class="m-big">' + (sheet.netWorth == null ? 'Unknown' : money(sheet.netWorth)) + '</div>' +
        (sheet.partial && sheet.netWorth != null ? '<p class="copy m-partial">Partial · ' + escape(sheet.unknown.join(' and ')) + ' not recorded, so not subtracted</p>' : '') +
        '<p class="copy">Assets minus liabilities · ' + escape(source) + '</p>');
  }
  const position = datedPosition(data, baseline) ?? baseline.current;
  const s = statements(data, position);
  const payNote = takeHomeNote(data, position);
  const month = position && data.asOf ? formatMonth(monthLabel(data.asOf, position.month)) : null;
  const period = month ? '<p class="copy m-period">Monthly forecast · ' + escape(month) + (baseline.provisional ? ' · Provisional' : '') + '</p>' : '';
  const signedMoney = value => value == null ? 'Unknown' : planZero(value) ?? formatMoney(value);
  if (view === 'income') {
    const business = s.business ? card('Business', [
      line('Income', 'Rent, distributions and basement', plan(s.business.income), drillTo(url, '*business', null, 'in')),
      line('Expenses + mortgage + fixed', 'Mortgage includes escrow', out(s.costs), drillTo(url, '*business', null, 'out')),
      line('Business profit', '', signedMoney(s.business.profit), null, true)].join('') + costDetails(costGaps(data))) :
      card('Business', '<p class="copy">Unknown. The rental and investment forecast isn\'t ready. Check Settings.</p>');
    return chips + actualBlock(data, sample, url, params, 'income') + period + business + card('Household', [
      line('Paycheck income', (payNote ? 'W-2 after tax · ' + payNote : 'W-2 after tax · same as Settings'), plan(s.pay), drillTo(url, HOUSEHOLD, 'Paychecks')),
      line('Bills + spending', 'Same total as Budget', out(s.spent), drillTo(url, HOUSEHOLD)),
      line('Household surplus', '', signedMoney(s.surplus), null, true)].join('')) +
      '<p class="copy m-note">Transfers excluded.</p>';
  }
  const pendingSweep = s.transfers.some(t=>t.key==='sweeps' && t.value==null);
  const openRentals = (position?.rentals??[]).filter(r=>r.sweep==null).map(r=>r.name).join(', ');
  const beforeSweep = pendingSweep && Number.isFinite(s.rentalProfit) && Number.isFinite(position?.basement) && Number.isFinite(position?.payoffTransfer);
  const pools = s.pools.map(p=>!beforeSweep ? p : p.key==='rental' ? {...p,value:s.rentalProfit,sub:'Before the quarterly transfer'} :
    p.key==='freedom' ? {...p,value:position.payoffTransfer+position.basement,sub:'Payoff transfers plus basement rent before the sweep'} : p);
  const poolSum = pools.every(p=>Number.isFinite(p.value)) ? pools.reduce((n,p)=>n+p.value,0) : null;
  const tied = Number.isFinite(poolSum) && Number.isFinite(s.netChange) && Math.round(poolSum*100)===Math.round(s.netChange*100);
  const transfer = t => t.value == null ? (t.key==='sweeps' ? 'Needs quarter close' : 'Unknown') :
    t.value === 0 ? (t.key === 'sweeps' || t.na ? '$0 · not applicable' : '$0 · assumed zero') : formatMoney(t.value);
  const note = s.transfers.some(t => t.nets && t.value == null) ? ' Basement rent isn\'t recorded yet. It comes in and goes straight to Financial Freedom, so it doesn\'t change the total.' : '';
  return chips + actualBlock(data, sample, url, params, 'cash') + period +
    // Muse finding 2 on task #250: show the paycheck so the operating total can be checked.
    card('Operating', [line('Business profit', '', s.business ? signedMoney(s.business.profit) : 'Unknown'),
      line('Paychecks (W-2) in', 'After tax', s.pay == null ? 'Unknown' : formatMoney(s.pay)),
      line('Bills + spending out', 'Same total as Budget', s.spent == null ? 'Unknown' : formatMoney(-s.spent)),
      line('Household surplus', 'Paychecks less bills and spending', signedMoney(s.surplus)),
      line('= Operating cash', 'Business profit + household surplus', signedMoney(s.operating), null, true)].join('') +
      // Audit item 29: say why this paycheck differs from the Settings figure.
      (payNote ? '<p class="copy">Paychecks: ' + payNote + '.</p>' : '')) +
    card('Transfers · not income or spending', s.transfers.map(t => line(t.label, t.key === 'sweeps' ? (pendingSweep ? (openRentals || 'Rental checking') + ' · reconcile quarter-end balances against six months of expenses. Midmonth balances cannot establish the sweep.' : s.sweepMonth ? 'Sweep month · rental cash above the six-month floor' : 'Quarterly · none this month') : t.nets && t.value == null ? 'Not recorded yet' : '', transfer(t), drillTo(url, '*transfer'))).join('')) +
    card(beforeSweep ? 'By cash pool · before sweeps' : 'By cash pool', pools.map(p => line(p.label, p.sub, signedMoney(p.value))).join('') +
      remainderLines(s) +
      line('= Pools added up', tied ? 'Matches net change in cash below' : pools.filter(p=>p.value==null).map(p=>p.label).join(', ') || 'Check the difference against operating cash', poolSum == null ? 'Incomplete' : signedMoney(poolSum), null, true) +
      '<p class="copy">Household checking differs from Budget’s household surplus because transfers move cash between accounts. Internal transfers leave total cash unchanged.</p>') +
    card('Net change in cash', '<div class="m-big' + (s.netChange < 0 ? ' neg' : '') + '">' + (s.netChange == null ? 'Unknown' : signedMoney(s.netChange) + (!tied ? ' · partial' : '')) + '</div>' +
      '<p class="copy">Operating cash, less money moved to investments. Internal transfers don\'t change it.' + escape(note) +
      (s.netChange != null && !tied ? ' The pool amounts have not reconciled to the total.' : '') + '</p>');
}

// One period selector and one source of posted rows for Budget and Spending.
export function budgetWorkspace({data,baseline,url,signedIn,sample,params,ledger=data}) {
  const now=today(ledger,sample);
  const period='month';
  const scope=params?.get('scope')==='business'?'business':'household';
  const range=periodRange(period,now);
  const {activity,lines}=budgetActivity(ledger,range);
  const business=scope==='business';
  const choose=(options,selected,key)=>'<div class="m-chips" role="navigation" aria-label="'+key+'">'+options.map(k=>
    '<a href="'+escape(url('/budget?'+new URLSearchParams({period,scope,[key]:k})))+'"'+(selected===k?' aria-current="page"':'')+'>'+k[0].toUpperCase()+k.slice(1)+'</a>').join('')+'</div>';
  const controls=choose(['household','business'],scope,'scope');
  const periodName=formatDate(range.from)+' – '+formatDate(range.to);
  const tx=(group,category='',property='')=>url('/transactions?'+new URLSearchParams({report:group,category,property,start:range.from,end:range.to,period,scope,from:'budget'}));
  const plans=householdPlan(data,datedPosition(data,baseline)??baseline.current);
  const history=ledger.ledger?.rows??[];
  const at=new Date(range.from+'T00:00:00Z');
  if(period==='week')at.setUTCDate(at.getUTCDate()-7);
  else at.setUTCMonth(at.getUTCMonth()-({month:1,quarter:3,year:12}[period]));
  const priorStart=at.toISOString().slice(0,10);
  const prior=budgetActivity(ledger,{from:priorStart,to:new Date(Date.parse(range.from)-86400000).toISOString().slice(0,10)});
  const selected=lines.filter(l=>Boolean(l.property)===business);
  const counts=activity.filter(i=>i.group==='review').length;
  const actual=actualStatements(ledger,history,range);
  const fmt=n=>formatMoney(n,{statement:true});
  const exception=counts?line('Need you','Unassigned transactions',String(counts),tx('review')):'';
  const totals=business && actual && actual.properties.length ? [
    line('Business income','Rent and other tagged credits',fmt(actual.rental.income),tx('business-in')),
    line('Business expenses','Includes mortgage payments',fmt(actual.rental.expenses+actual.rental.mortgage),tx('business-out')),
    line('Net cash flow','After expenses',fmt(actual.rental.net),tx('business'),true)
  ].join(''):!business && selected.length ? line('Tagged spending','Net of matched refunds',fmt(selected.reduce((n,l)=>n+l.amount,0)),tx('spending'),true):'';
  const dates=history.filter(r=>!r.pending && r.kind!=='balance').map(r=>r.date).filter(Boolean).sort();
  const empty=activity.length?'No tagged activity for this selection.':
    (dates.length?'Imported transactions run from '+formatDate(dates[0])+' to '+formatDate(dates.at(-1))+'. ':'')+
    (!dates.length&&!business?'No transactions imported. Household spending is unknown.':'No posted activity in this period, so '+(business?'business cash flow':'spending')+' here is unknown, not zero.');
  const head=card('Actual · '+periodName,(totals||'<p class="copy">'+escape(empty)+'</p>')+exception+
    '<p class="copy">All loaded accounts · excludes transfers, hidden rows, deposits held and reimbursements.</p>');
  const rows=selected.map(l=>{
    const matches=[...plans.bills,...plans.spending].filter(x=>x.name.toLowerCase()===l.category.toLowerCase());
    const plan=!business&&period==='month'&&matches.length===1?matches[0].amount:null;
    const last=prior.lines.find(p=>p.category===l.category&&p.property===l.property);
    const title=(l.property?l.property+' · ':'')+l.category;
    return '<details class="brief budget-row"><summary><span>'+escape(title)+'</span><strong>'+escape(fmt(business?-l.amount:l.amount))+'</strong></summary>'+
      (Number.isFinite(plan)?line('Monthly budget','',fmt(plan))+line('Remaining','',fmt(plan-l.amount)):'')+
      (business&&last?line('Previous full '+period,'Loaded activity',fmt(business?-last.amount:last.amount)):'')+
      '<p>'+escape([...l.merchants].slice(0,3).join(' · '))+'</p>'+
      line('Transactions',periodName,String(l.count),tx(business?'business':'spending',l.category,l.property||''))+
      '<a class="quiet-link" href="'+url('/transactions?view=rules')+'">Manage rules</a></details>';
  }).join('');
  const spending=!business && selected.length?spendingSummary(ledger,history,range):null;
  const bridge=spending?'<details class="brief"><summary>How this matches Budget</summary>'+
    line('Household money out','Same transactions as Budget',fmt(spending.out))+
    line('− Refunds','Credits matched to spending categories',fmt(-spending.refunds))+
    line('= Household spending','Net of refunds',fmt(spending.total),tx('spending'),true)+'</details>':'';
  const breakdown=business&&actual?.properties.length?card('Property cash flow',actual.properties.map(p=>
    line(p.name,'In '+fmt(p.income)+' · out '+fmt(p.expenses+p.mortgage),fmt(p.net),tx('business','',p.name))).join('')):'';
  const comparison=!business && period==='month' && selected.length && Number.isFinite(plans.total)?
    card('Monthly household budget',line('Budget','Full month',fmt(plans.total))+
      line('Actual','Tagged spending to date',fmt(actual.household.spending),tx('spending'))+
      line('Remaining','Before unassigned activity',fmt(plans.total-actual.household.spending),null,true)):'';
  const profitForm=business&&signedIn&&!sample?'<form class="m-card" data-profit-budget><h3>Business profit budget</h3>'+
    '<label>Month<input type="month" required name="month" value="'+now.slice(0,7)+'"></label>'+
    '<label>Property<select name="scope"><option value="all">All properties</option><option value="Basement">Basement</option>'+
    (data.propertyCashPlans??[]).map(p=>'<option>'+escape(p.name)+'</option>').join('')+'</select></label>'+
    '<label>Monthly profit target<input type="number" step="0.01" required name="target"></label><small>Each target applies only to the selected scope and month.</small><button class="btn" type="submit">Save budget</button><output></output></form>':'';
  const legacy=budgetScreen({data,baseline,url,signedIn,sample});
  return '<div class="budget-workspace">'+controls+profitForm+head+comparison+bridge+breakdown+(rows?card(business?'Net by category':'Spending by category',rows):'')+
    (business?'<details class="m-card brief"><summary>Monthly plan and bills</summary>'+legacy+'</details>':legacy)+'</div>';
}
