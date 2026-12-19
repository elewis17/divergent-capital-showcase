// Money screens from the builder package (3.2 Accounts, 3.3 Transactions, 3.4 Budget,
// 3.5 Spending, 3.6 Safe to spend) and Statements (3.7a-c). Tasks #185 and #186.
//
// Everything renders from the household's data: the Supabase ledger when signed in, the
// fictional sample in UAT. Missing values say Unknown or Unrecorded; nothing is filled in.

import { datedPosition, monthLabel } from '../../src/engine.mjs';
import { formatDate, formatMoney, formatMonth, formatPercent } from '../../src/format.mjs';
import { merchantKey, rowKey } from '../../src/merchant-rules.mjs';
import { HOUSEHOLD, BUSINESS, accountPurpose, budgets, businessPlan, categoriesByBudget, filterRows, householdPlan,
  parseRocketRules, periodRange, rentalPurpose, spendingSummary, tagFor, taggedRows, balanceSheet, statements } from '../../src/money.mjs';
import { BASEMENT_RULE, cashPools, costGapNote, costGaps, householdBridge, takeHome } from '../../src/plan-facts.mjs';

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
  if (href && /\/transactions\/?\?/.test(href) && /[?&]from=/.test(href)) href += '&' + new URLSearchParams({ line: label, planned: value }).toString();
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
    rule(7, 'Housing', 'Housing'), rule(8, 'W-2', 'Paychecks'), rule(9, 'Brokerage contribution', 'Internal Transfers')];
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
  const label = tag.source === 'review' ? 'Needs tag' : tag.source === 'move' ? 'Transfer · not spending' : tag.budget + ' · ' + tag.category;
  const hint = tag.source === 'review' ? 'choose budget + category' : tag.source === 'move' ? '' : 'tap tag to change';
  const button = '<button type="button" class="chip" data-colour="' + colour + '"' + (key ? ' data-tag-key="' + escape(key) + '"' : '') +
    (tag.source === 'move' ? ' disabled' : '') + '>' + escape(label) + (tag.tag ? ' · ' + escape(tag.tag) : '') + '</button>';
  return button + (hint ? '<span class="hint">' + hint + '</span>' : '');
}

function transactionRow({ row, tag }, data, selectable) {
  const key = rowKey(row);
  return '<div class="m-txn" data-row-key="' + escape(key) + '" data-merchant="' + escape(merchantKey(row.description)) + '">' +
    (selectable ? '<label class="pick"><input type="checkbox" data-pick aria-label="Select ' + escape(row.description || 'transaction') + '"></label>' : '') +
    '<span class="who"><span class="name">' + escape(row.description || 'No merchant name') + '</span><small>' + escape(formatDate(row.date)) +
    (row.note ? ' · ' + escape(row.note) : '') + '</small><span class="tags">' + chip(tag, data, key) + '</span></span>' +
    '<b>' + escape(formatMoney(-row.value, { statement: true })) + '</b></div>';
}

// ---------- 3.2 Accounts ----------

export function accountsScreen({ data, sample, records, url, banking }) {
  const add = banking ? '<a class="cta" href="' + url('/inputs#banking') + '">+ Add account with Plaid</a>' : '';
  if (sample) {
    const label = { checking: accountPurpose.Personal, rental: rentalPurpose, card: 'Credit card · paid monthly from Checking' };
    // Same checking figure Safe to spend starts from.
    const checking = sample.checking / 100;
    // Same breakdown as signed in, from the fictional accounts (Muse finding 2 on task #250).
    const of = id => sample.accounts.filter(a => a[0] === id).reduce((n, a) => n + a[2], 0);
    const rental = of('rental'), savings = of('savings'), owed = -of('card');
    // Same pool lines as signed in (Muse finding 1 on task #250): travel and Financial Freedom
    // are named even when the sample has none, and investments say why they aren't cash.
    const reconcile = card('How the totals add up', [
      line('Household checking', 'Same as the total above', money(checking)), line('+ Travel fund', 'None in this sample', money(0) + ' · verified none'),
      line('+ Rental checking', 'Each keeps its six-month floor', money(rental)),
      line('= Checking', 'Household + travel + rental', money(checking + rental), null, true), line('+ Financial Freedom', 'House payoff fund (sample Savings)', money(savings)),
      line('= All cash', 'Checking + Financial Freedom', money(checking + rental + savings), null, true),
      line('Not in All cash', 'Brokerage and retirement are investments, counted in net worth', money(of('brokerage') + of('retirement'))),
      line('Card balance', 'Owed, not cash · subtracted in net worth', owed > 0 ? '−' + money(owed) : money(0) + ' · verified none')].join('') +
      '<p class="copy">Fictional balances. ' + escape(BASEMENT_RULE) + '</p>');
    // Muse finding #250-4: the headline is household checking only; "Checking" below adds rentals.
    return card('Household checking', '<div class="m-big">' + money(checking) + '</div><p class="copy">Fictional balances · not connected to a bank</p>') +
      card('Accounts', sample.accounts.map(([id, name, value]) => line(name, label[id] ?? '', money(value))).join('')) + reconcile +
      add;
  }
  if (!data.flow) {
    const rows = records?.sections?.find(section => section.id === 'position')?.rows ?? [];
    return card('Accounts', rows.length ? rows.map(([, name, value]) => line(name, 'Saved in Master Data', money(value), url('/master-data'))).join('') :
      '<p class="copy">No account balances are saved yet.</p>') + add;
  }
  const synced = new Map();
  for (const o of data.ledger?.observations ?? []) if (!synced.has(o.name) || o.retrievedAt > synced.get(o.name).retrievedAt) synced.set(o.name, o);
  const rentals = new Set((data.propertyCashPlans ?? []).map(p => p.name));
  const status = entry => {
    const o = synced.get(entry.name);
    if (o) return 'Synced ' + formatDate(String(o.retrievedAt).slice(0, 10)) + ' · Plaid';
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
  const other = entries.filter(e => !main.includes(e) && e.value != null);
  const counted = main.filter(e => e.name !== 'Financial Freedom');
  const missing = counted.filter(e => !Number.isFinite(e.value));
  const total = counted.reduce((n, e) => n + (Number.isFinite(e.value) ? e.value : 0), 0);
  const newest = [...synced.values()].sort((a, b) => String(b.retrievedAt).localeCompare(String(a.retrievedAt)))[0];
  const head = card('Checking · excluding Financial Freedom', '<div class="m-big">' + (missing.length ? 'Unknown' : money(total)) + '</div>' +
    '<p class="copy">' + (missing.length ? escape(missing.length + (missing.length === 1 ? ' account is' : ' accounts are') + ' unrecorded · ' + money(total) + ' recorded so far') :
      newest ? 'Synced ' + escape(formatDate(String(newest.retrievedAt).slice(0, 10))) + ' · Plaid' : 'Not connected to a bank yet') + '</p>');
  const entryLine = e => line(e.name, (accountPurpose[e.name] ?? rentalPurpose) + ' · ' + status(e),
    e.value == null ? 'Unrecorded' : money(e.value) + (e.value === 0 ? ' · verified zero' : ''), url('/transactions'));
  const pools = cashPools(data);
  const reconcile = card('How the totals add up', pools.lines.map(l => line(l.label, l.sub, l.value == null ? 'Unknown' : money(l.value), null, l.total)).join('') +
    '<p class="copy">These are the cash definitions every screen uses. ' + escape(BASEMENT_RULE) +
    (other.length ? ' Not in All cash: ' + escape(other.map(e => e.name).join(', ')) + '. Reserves, investments and retirement are counted in net worth, not as spendable cash.' : '') + '</p>');
  return head + card('Accounts', main.map(entryLine).join('')) + reconcile +
    (other.length ? card('Other accounts', other.map(e => line(e.name, status(e), money(e.value))).join('')) : '') +
    add;
}

// ---------- 3.3 Transactions ----------

// Household money out, split into bills and spending the same way Budget splits its lines.
const billLike = (name, data) => Array.isArray(data?.ledger?.billBudgets) ? data.ledger.billBudgets.includes(name) : /bills?\b|utilit/i.test(name ?? '');
function inGroup({ row, tag }, group, data) {
  if (tag.source === 'move') return false;
  // Muse finding 1 on task #250: business Income lists only money in, Expenses only money out.
  if (group === 'in') return Number(row.value) < 0;
  if (!(Number(row.value) > 0)) return false;
  if (group === 'expenses') return !/mortgage/i.test((tag.category ?? '') + ' ' + (row.description ?? ''));
  return group === 'out' || (group === 'bills') === billLike(tag.category, data);
}

export function transactionsScreen({ data, url, params, signedIn }) {
  const view = ['recent', 'rules'].includes(params?.get('view')) ? params.get('view') : 'review';
  const budget = params?.get('budget') || null, category = params?.get('category') || null;
  const group = ['bills', 'spending', 'out', 'in', 'expenses'].includes(params?.get('group')) ? params.get('group') : null;
  const all = taggedRows(data);
  const review = all.filter(item => item.tag.source === 'review');
  // Audit item 30: with nothing imported, "0 need you" would read as "all tagged".
  const tabs = [['review', all.length ? 'Need you · ' + review.length : 'Need you · nothing imported'], ['recent', 'Recent'], ['rules', 'Rules']];
  const chips = '<div class="m-chips" role="navigation" aria-label="Transaction views">' + tabs.map(([key, label]) =>
    '<a href="' + url('/transactions?view=' + key) + '"' + (key === view && !budget && !category ? ' aria-current="page"' : '') + '>' + escape(label) + '</a>').join('') + '</div>';
  const filtered = budget || category;
  if (!all.length && view !== 'rules' && !filtered) return chips + card('Transactions', '<p class="copy">No transactions are imported yet, so what needs tagging is unknown. Connect a bank or import the Rocket Money export in Settings.</p>' +
    '<a class="quiet-link" href="' + url('/inputs#ledger') + '">Open the account ledger</a>');
  if (view === 'rules') return chips + rulesView(data, signedIn);
  const editable = signedIn || data.ledger?.sample;
  if (budget || category) {
    const list = budget === '*transfer' ? all.filter(i => i.tag.source === 'move') :
      filterRows(all, { budget: budget === '*business' ? null : budget, category }).filter(i => budget !== '*business' || (i.tag.budget && i.tag.budget !== HOUSEHOLD))
        .filter(i => !group || inGroup(i, group, data));
    const lineName = params.get('line');
    const title = budget === '*transfer' ? 'Transfers · not income or spending' : budget === '*business' ? 'Business and rentals' + (group ? ' · ' + { in: 'Money in', out: 'Money out', expenses: 'Expenses, not mortgage' }[group] : '') :
      [budget, category ?? (group ? lineName ?? { bills: 'Bills & utilities', spending: 'Spending', out: 'Money out' }[group] : null)].filter(Boolean).join(' · ');
    const [sourceName, sourcePath] = SOURCES[params.get('from')] ?? [];
    const planned = params.get('planned');
    // Signed the same way as the rows and the planned amount: money out is negative.
    const actual = list.reduce((n, i) => n - (Number(i.row.value) || 0), 0);
    const dates = all.map(i => String(i.row.date ?? '')).filter(Boolean).sort();
    const span = dates.length ? formatDate(dates[0]) + ' to ' + formatDate(dates.at(-1)) : '';
    const context = '<div class="m-chips m-filter" role="group" aria-label="Filter"><span aria-current="true">Filter · ' + escape(title) + '</span>' +
      '<a href="' + url('/transactions?view=recent') + '" aria-label="Clear filter">Clear ✕</a></div>' +
      (sourceName ? '<a class="quiet-link m-back" href="' + url(sourcePath) + '">← Back to ' + escape(sourceName) + '</a>' : '') +
      card('From ' + (sourceName ?? 'a link') + (lineName ? ' · ' + lineName : ''), [
        planned ? line('Planned', 'Monthly plan, as shown on ' + (sourceName ?? 'the source screen'), planned) : '',
        // Muse finding 9 on task #250: say which dates Actual covers, since Planned is a full month.
        line('Actual · listed below', (list.length ? list.length + ' transaction' + (list.length === 1 ? '' : 's') : 'None in the imported transactions') +
          (span ? ' · imported ' + span + (planned ? ', so compare with a full month carefully' : '') : ''),
          !all.length ? 'Unknown · nothing imported' : list.length ? formatMoney(actual) : '$0 · verified none')].join(''));
    if (!all.length) return chips + context + card(title, '<p class="copy">No transactions are imported yet, so there\'s nothing to compare with the plan. Connect a bank or import the Rocket Money export in Settings.</p>' +
      '<a class="quiet-link" href="' + url('/inputs#ledger') + '">Open the account ledger</a>');
    return chips + context + card(title, (list.length ? list.slice(0, 100).map(i => transactionRow(i, data, editable)).join('') :
      '<p class="copy">No transactions are tagged ' + escape(title) + ' yet.</p>') + '<a class="quiet-link" href="' + url('/transactions?view=recent') + '">Show all transactions</a>') + editor(editable);
  }
  const recent = all.filter(i => i.tag.source !== 'review').slice(0, 50);
  return chips + (view === 'review' ? card('Review', review.length ? review.slice(0, 50).map(i => transactionRow(i, data, editable)).join('') :
    '<p class="copy">Every transaction has a tag.</p>') : '') +
    card('Recent', recent.length ? recent.map(i => transactionRow(i, data, editable)).join('') : '<p class="copy">Nothing tagged yet.</p>') +
    (editable ? '<button type="button" class="cta" data-rule-from-selection disabled>Create rule from selection</button>' : '') + editor(editable);
}

function describe(rule) {
  const part = c => c.field === 'name' ? 'Name ' + (c.op === 'exactly' ? 'is' : 'contains') + ' "' + c.value + '"' :
    c.field === 'amount' ? 'amount ' + formatMoney(c.value) : 'after ' + c.value;
  return (rule.conditions ?? []).map(part).join(' and ');
}

function rulesView(data, signedIn) {
  const rules = data.ledger?.rocketRules ?? [], flagged = data.ledger?.rocketFlagged ?? [];
  const merchants = Object.entries(data.ledger?.merchantRules ?? {});
  const list = rules.length ? rules.map(r => line(describe(r), (r.tag ? r.tag + ' tag · ' : '') + budgetLabel(r.category, data), r.category)).join('') :
    '<p class="copy">No Rocket Money rules are imported yet.</p>';
  return card('Rocket Money rules · in order', list) +
    (flagged.length ? card('Not applied', flagged.map(r => line(r.text, r.reason, 'Flagged')).join('')) : '') +
    card('Merchant rules', merchants.length ? merchants.slice(0, 50).map(([key, value]) => line(key, 'Future transactions from this merchant', typeof value === 'string' ? value : value.category)).join('') :
      '<p class="copy">Tag a transaction and tick "future transactions" to add one.</p>') +
    (signedIn ? card('Import Rocket Money rules',
      '<p class="copy">Paste your private rules list (one numbered rule per line). It stays in your signed-in records, never in GitHub or the public site. Rules it can\'t read in full are flagged, not guessed.</p>' +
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
    '<p role="status" data-editor-status></p><div class="actions"><button value="cancel" class="btn">Cancel</button>' +
    '<button type="button" class="btn primary" data-editor-save>Save tag</button></div></form></dialog>';
}

// ---------- 3.4 Budget, business first ----------

export function budgetScreen({ data, baseline, url, signedIn }) {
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
    q.set('from', 'budget');
    return url('/transactions?' + q.toString());
  };
  const month = position && data.asOf ? formatMonth(monthLabel(data.asOf, position.month)) : null;
  const businessCard = business ? card('Business · P&L', [
    line('Income', ['Rent', business.distributions ? 'distributions' : null, business.basement != null ? 'basement' : null].filter(Boolean).join(' + '), plan(business.income), drill('*business', null, 'in')),
    line('Expenses', 'Operating costs', out(business.expenses), drill('*business', null, 'expenses')),
    line('Mortgage', 'Includes escrow: interest + taxes + insurance', out(business.mortgage), drill('*business', 'Mortgage')),
    line('Fixed costs', 'Capital, reserves and tax set-aside', out(business.fixed), drill('*business', null, 'out')),
    line('Business profit', costGapNote(gaps), plan(business.profit), drill('*business'), true)].join('')) :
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
  const share = business && home.total > 0 ? business.profit / home.total : null;
  const sentence = flow == null ? 'Unknown until both business profit and household spending are known.' :
    'Business profit equals ' + formatPercent(share) + ' of household spending (coverage, which adds basement rent and distributions, is on Plan).' + (flow < 0 ? ' The gap is covered by paychecks (W-2).' : ' The rest builds savings.');
  const bills = signedIn && home.bills.length + home.spending.length ? '<details class="m-card m-bills"><summary>Choose which budgets are bills</summary>' +
    [...home.bills.map(b => [b.name, true]), ...home.spending.map(s => [s.name, false])].map(([name, on]) =>
      '<label class="toggle"><input type="checkbox" data-bill="' + escape(name) + '"' + (on ? ' checked' : '') + '> ' + escape(name) + '</label>').join('') +
    '<button type="button" class="btn" data-bills-save>Save</button><p role="status" data-bills-status></p></details>' : '';
  return (month ? '<p class="copy m-period">Monthly plan · ' + escape(month) + (baseline.provisional ? ' · Provisional' : '') + '</p>' : '') +
    businessCard + householdCard +
    card('Total cash flow · before paychecks', '<div class="m-big' + (flow < 0 ? ' neg' : '') + '">' + (flow == null ? 'Unknown' : formatMoney(flow) + (gaps.length ? ' · provisional' : '')) + '</div><p class="copy">' + escape(sentence) + (gaps.length ? ' ' + escape(costGapNote(gaps)) + '.' : '') + '</p>', ' data-total') +
    '<p class="copy m-note">Select any line to see its transactions, filtered by tag. Other planned costs open Settings, where they are recorded. Total cash flow is worked out from the lines above, so it has no transactions of its own.</p>' + bills;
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
      url('/transactions?' + new URLSearchParams(l.category === 'Needs tag' ? { view: 'review' } : { budget: HOUSEHOLD, category: l.category })))).join('') :
      '<p class="copy">No household spending in this period.</p>') +
    // Muse finding 3 on task #250: show how this total lines up with Budget's household Actual.
    card('How this matches Budget', line('Household money out', 'Same transactions as Budget → Household total → Actual', money(s.out), url('/transactions?' + new URLSearchParams({ budget: HOUSEHOLD, group: 'out', from: 'budget' }))) +
      line('− Refunds', 'Money back in a category you also spent in', s.refunds > 0 ? '−' + money(s.refunds) : '$0 · verified none') +
      line('= Household spending', label + (s.untagged ? ' · includes ' + money(s.untagged) + ' that needs a tag' : ''), money(s.total), null, true) +
      '<p class="copy">Business costs (rentals) and transfers are left out here and shown in Budget\'s P&amp;L. Budget compares a full month; this screen shows ' + escape(label.toLowerCase()) + ' so far.</p>') +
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
  if (!r || !Number.isFinite(opening)) return card('Safe to spend', '<div class="m-big">Unknown</div><p class="copy">Opening Personal and Expense balances aren\'t recorded, so there\'s nothing safe to measure yet.</p>') +
    card('What\'s needed · ' + missing.length + (missing.length === 1 ? ' item' : ' items'), missing.map(([label, why, path, done]) => line((done ? '✓ ' : '') + label, why, done ? 'Recorded' : 'Missing', url(path))).join('') +
      '<p class="copy">Once these are in, Safe to spend shows what\'s left after bills and the reserve this month.</p>');
  const incoming = [r.w2, r.investmentCash, r.draw, r.saleProceeds].reduce((n, v) => n + (Number(v) || 0), 0);
  const known = Number.isFinite(r.cash);
  const going = known ? opening + incoming - r.cash : null;
  const reserved = r.reserveAsset == null ? null : r.reservedCash;
  const safe = Number.isFinite(r.afterReserves) ? r.afterReserves : null;
  const month = formatMonth(monthLabel(data.asOf, r.month));
  return card('Safe to spend', '<div class="m-big gold">' + (safe == null ? 'Unknown' : formatMoney(safe)) + '</div><p class="copy">Through the end of ' + escape(month) + ' · Personal + Expense</p>') +
    card('Breakdown', [line('Current checking', 'Personal + Expense', money(opening)), line('Coming in', 'Take-home pay and distributions', money(incoming)),
      line('Bills, spending and transfers', 'Everything planned to go out', going == null ? 'Unknown' : out(going)),
      line('Kept in reserve', reserved == null ? 'Emergency balance unrecorded' : 'Household holdback until the emergency fund is full', reserved == null ? 'Unknown' : out(reserved)),
      line('Safe to spend', 'What\'s left after bills and the reserve', safe == null ? 'Unknown' : formatMoney(safe), null, true)].join('')) +
    card('Watch', '<p class="copy">' + (r.reserveAsset == null ? 'The emergency balance isn\'t recorded, so the reserve can\'t be measured.' :
      safe != null && safe < 0 ? 'Planned spending runs past the reserve this month.' : 'Rental checking and Travel are kept separate and aren\'t counted as safe to spend.') + '</p>' +
      '<a class="quiet-link" href="' + url('/calendar') + '">See the calendar</a>');
}

// ---------- Client behaviour: tag editor, selection, rules import, bill choices ----------

export function bindMoney(document, { data, stub, signedIn }) {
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
}

function bindEditor(document, dialog, data, stub, live) {
  const byKey = new Map(taggedRows(data).map(item => [rowKey(item.row), item]));
  const groups = categoriesByBudget(data);
  const budgetSelect = dialog.querySelector('[data-editor-budget]'), categorySelect = dialog.querySelector('[data-editor-category]');
  const fresh = dialog.querySelector('[data-editor-new]'), ruleBox = dialog.querySelector('[data-editor-rule]');
  const status = dialog.querySelector('[data-editor-status]');
  let keys = [];
  budgetSelect.replaceChildren(...budgets(data).map(b => new Option(b, b)));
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
  selection?.addEventListener('click', () => open(picked()));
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

export function statementsScreen({ data, baseline, records, sample, url, params }) {
  const view = ['income', 'cash'].includes(params?.get('view')) ? params.get('view') : 'balance';
  const chips = '<div class="m-chips" role="navigation" aria-label="Statements">' + [['balance', 'Balance sheet'], ['income', 'Income'], ['cash', 'Cash flow']].map(([key, label]) =>
    '<a href="' + url('/statements' + (key === 'balance' ? '' : '?view=' + key)) + '"' + (key === view ? ' aria-current="page"' : '') + '>' + label + '</a>').join('') + '</div>';
  const drillTo = (u, budget, category, group) => drillToSource(u, budget, category, view === 'balance' ? 'statements' : 'statements-' + view, group);
  if (view === 'balance') {
    const sheet = balanceSheet(records, sample);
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
  const pay = takeHome(data, position);
  const month = position && data.asOf ? formatMonth(monthLabel(data.asOf, position.month)) : null;
  const period = month ? '<p class="copy m-period">Monthly plan · ' + escape(month) + (baseline.provisional ? ' · Provisional' : '') + '</p>' : '';
  const signedMoney = value => value == null ? 'Unknown' : planZero(value) ?? formatMoney(value);
  if (view === 'income') {
    const business = s.business ? card('Business', [
      line('Income', 'Rent, distributions and basement', plan(s.business.income), drillTo(url, '*business', null, 'in')),
      line('Expenses + mortgage + fixed', 'Mortgage includes escrow', out(s.costs), drillTo(url, '*business', null, 'out')),
      line('Business profit', costGapNote(costGaps(data)), signedMoney(s.business.profit), null, true)].join('')) :
      card('Business', '<p class="copy">Unknown. The rental and investment forecast isn\'t ready. Check Settings.</p>');
    return chips + period + business + card('Household', [
      line('Paycheck income', (pay.grown ? 'W-2 after tax · ' + money(pay.base) + ' in Settings, grown for this month' : 'W-2 after tax · same as Settings'), plan(s.pay), drillTo(url, HOUSEHOLD, 'Paychecks')),
      line('Bills + spending', 'Same total as Budget', out(s.spent), drillTo(url, HOUSEHOLD)),
      line('Household surplus', '', signedMoney(s.surplus), null, true)].join('')) +
      '<p class="copy m-note">Select any line for its transactions. Transfers never count as income or spending. ' + escape(BASEMENT_RULE) + '</p>';
  }
  const transfer = t => t.value == null ? 'Unknown' :
    t.value === 0 ? (t.key === 'sweeps' || t.na ? '$0 · not applicable' : '$0 · assumed zero') : formatMoney(t.value);
  const note = s.transfers.some(t => t.nets && t.value == null) ? ' Basement rent isn\'t recorded yet. It comes in and goes straight to Financial Freedom, so it doesn\'t change the total.' : '';
  return chips + period +
    // Muse finding 2 on task #250: show the paycheck so the operating total can be checked.
    card('Operating', [line('Business profit', '', s.business ? signedMoney(s.business.profit) : 'Unknown'),
      line('Paychecks (W-2) in', 'After tax', s.pay == null ? 'Unknown' : formatMoney(s.pay)),
      line('Bills + spending out', 'Same total as Budget', s.spent == null ? 'Unknown' : formatMoney(-s.spent)),
      line('Household surplus', 'Paychecks less bills and spending', signedMoney(s.surplus)),
      line('= Operating cash', 'Business profit + household surplus', signedMoney(s.operating), null, true)].join('')) +
    card('Transfers · not income or spending', s.transfers.map(t => line(t.label, t.key === 'sweeps' ? (s.sweepMonth ? 'Sweep month · rental cash above the six-month floor' : 'Quarterly · none this month') : t.nets && t.value == null ? 'Not recorded yet' : '', transfer(t), drillTo(url, '*transfer'))).join('')) +
    card('By cash pool', s.pools.map(p => line(p.label, p.sub, signedMoney(p.value))).join('') +
      remainderLines(s) +
      line('= Pools added up', s.poolTotal == null ? s.pools.filter(p => p.value == null).map(p => p.label).join(', ') + ' unknown' : 'Matches net change in cash below', s.poolTotal == null ? 'Unknown · partial' : signedMoney(s.poolTotal), null, true) +
      '<p class="copy">Transfers move money between pools, so they change the pools but not the total. Household checking differs from Budget\'s household surplus because it adds distributions and takes out the transfers to Financial Freedom, travel and investments.</p>') +
    card('Net change in cash', '<div class="m-big' + (s.netChange < 0 ? ' neg' : '') + '">' + (s.netChange == null ? 'Unknown' : signedMoney(s.netChange) + (s.poolTotal == null ? ' · partial' : '')) + '</div>' +
      '<p class="copy">Operating cash, less money moved to investments. Internal transfers don\'t change it.' + escape(note) +
      (s.netChange != null && s.poolTotal == null ? ' Partial: the total is known, but it can\'t be checked against the pools until every pool is known.' : '') + '</p>');
}
