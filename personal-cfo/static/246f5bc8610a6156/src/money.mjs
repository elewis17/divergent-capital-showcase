// Money screens (builder package 3.2–3.6, task #185): transaction tags, Rocket Money rules,
// and the rollups behind Budget, Spending and Safe to spend.
//
// A tag is a budget plus a category, for example "Household · Dining". The category is the
// owner's own Rocket Money category (never a new taxonomy). The budget groups it:
// a rental's category goes to that property, "Business" to Business, the rest to Household.
// The owner can move a category to another budget; nothing is regrouped silently.
//
// Sign convention follows the Rocket Money export: positive is money out.

import { NOT_SPENDING, HOUSEHOLD_CHOICES, cleanCategory, excludedFromSpending, isRawCode } from './categories.mjs';
import { merchantKey, rowKey } from './merchant-rules.mjs';
import { countedSpending } from './engine.mjs';

export const HOUSEHOLD = 'Household';
export const BUSINESS = 'Business';
export const salaryCategory=c=>/^(?:salary(?:\s*\/\s*w-?2)?(?: income)?|w-?2(?: income)?|paychecks?)$/i.test(String(c??'').trim());
export const mortgageDebit=(row,tag)=>row.value>0&&(/mortgage/i.test(tag.category??'')||
  ((tag.source!=='you'||/business rental/i.test(tag.category))&&/\b(?:mortgage|mtg pymt)\b/i.test([row.description,row.bankName].join(' '))));
const TRANSFER = /^(internal transfers?|transfers?|credit card payments?)$/i;
const cents = value => Math.round(Number(value) * 100);

// ---------- Rocket Money rules ----------
//
// A rule: { conditions: [{ field: 'name' | 'amount' | 'date', op, value }], category, tag? }
// Ops: name contains / exactly; amount is (Rocket Money's wording) or exactly, both compare the
// absolute amount to the cent; date after. A rule whose action is unknown is kept but never applied.

// When several rules match, the most specific wins (#295): more conditions first, then an
// exact name over a partial one, then the longer name. Ties keep your rule order.
export function ruleScore(rule) {
  return (rule.conditions ?? []).reduce((n, c) => n + 100 + (c.op === 'exactly' ? 20 : 0) + Math.min(String(c.value ?? '').length, 19), 0);
}
export function bestRule(rules, row) {
  let best = null, score = -1;
  for (const r of rules ?? []) if (matchRule(r, row)) { const s = ruleScore(r); if (s > score) { best = r; score = s; } }
  return best;
}

// Rules that disagree on a transaction you actually have: same row, different categories.
export function ruleConflicts(data) {
  const rules = data?.ledger?.rocketRules ?? [], seen = new Map();
  for (const row of data?.ledger?.rows ?? []) {
    const hits = rules.filter(r => matchRule(r, row));
    if (new Set(hits.map(r => JSON.stringify([r.budget ?? budgetFor(r.category, data), r.category]))).size < 2) continue;
    const winner = bestRule(rules, row);
    const key = hits.map(r => rules.indexOf(r)).sort((a, b) => a - b).join(',');
    if (!seen.has(key)) seen.set(key, { rules: hits, winner, example: row.description || null, count: 0 });
    seen.get(key).count++;
  }
  return [...seen.values()];
}

export function matchRule(rule, row) {
  if (!rule?.category || rule.unknown || !rule.conditions?.length) return false;
  // Rules match the cleaned merchant name or the bank's original text, since Rocket Money
  // rules were written against the original descriptor (#289).
  const names = [row.description, row.bankName].filter(Boolean).map(n => String(n).trim().toLowerCase());
  if (!names.length) names.push('');
  return rule.conditions.every(({ field, op, value }) => {
    const want = String(value).trim().toLowerCase();
    if (field === 'name') return names.some(name => op === 'exactly' ? name === want : name.includes(want));
    if (field === 'account') return String(row.name ?? '').trim().toLowerCase() === want;
    if (field === 'amount') return Number.isFinite(Number(value)) && Math.abs(cents(row.value)) === Math.abs(cents(value));
    if (field === 'date') return op === 'after' && String(row.date) > String(value);
    return false;
  });
}

// Reads the owner's transcribed rule list ("12. Name exactly matches "X" AND amount is $1.00 -> Category
// + Tax Deductible tag"). Lines it can't read in full come back as flagged, never half-applied.
export function parseRocketRules(text) {
  const rules = [], flagged = [];
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.trim().replace(/[“”]/g, '"');
    const head = line.match(/^(\d+)\.\s+(.*?)\s*->\s*(.+)$/);
    if (!head) continue;
    const [, number, when, then] = head;
    const action = then.match(/^(.*?)(?:\s*\+\s*(.+?)\s+tag)?\s*$/i);
    const category = action[1].replace(/\s*\(.*\)\s*$/, '').trim();
    const tag = action[2]?.trim() || null;
    const conditions = [];
    let readable = true;
    for (const part of when.split(/\s+AND\s+/i)) {
      let m;
      if ((m = part.match(/^Name\s+(contains|exactly matches)\s+"(.+)"(?:\s+with .*)?$/i))) {
        if (/\[[^\]]*private\]/i.test(m[2])) readable = false;
        conditions.push({ field: 'name', op: /exactly/i.test(m[1]) ? 'exactly' : 'contains', value: m[2] });
      } else if ((m = part.match(/^amount\s+(?:is|exactly|is exactly)\s+\$?(-?[\d,]+(?:\.\d{1,2})?)$/i))) {
        conditions.push({ field: 'amount', op: 'exactly', value: Number(m[1].replace(/,/g, '')) });
      } else if ((m = part.match(/^date\s+after\s+(\d{4}-\d{2}-\d{2})$/i))) {
        conditions.push({ field: 'date', op: 'after', value: m[1] });
      } else readable = false;
    }
    const unknown = /^unknown\b/i.test(category) || category.includes('_');
    const rule = { id: 'rocket-' + number, number: Number(number), conditions, category: unknown ? null : category, tag, unknown, text: line };
    if (!readable || unknown || !conditions.length) flagged.push({ ...rule, reason: unknown ? 'Action unknown in the screenshots. Not applied.' :
      'Part of this rule is hidden or unreadable in this copy. Not applied.' });
    else rules.push(rule);
  }
  return { rules, flagged };
}

// ---------- Budgets ----------

const leadingNumber = text => String(text ?? '').match(/^\s*(\d+)\b/)?.[1];

// Property names come from the household's own data, never from code.
// A transfer is your own when the same amount leaves another of your accounts within 3 days.
function ownTransfer(row, ledger) {
  const day = d => Date.parse(String(d).slice(0, 10)) / 864e5;
  return (ledger?.rows ?? []).some(r => r !== row && r.name !== row.name && cents(r.value) === -cents(row.value) && Math.abs(day(r.date) - day(row.date)) <= 3);
}

export function propertyNames(data) {
  const names = [...(data?.propertyCashPlans ?? []).map(p => p.name), ...(data?.properties ?? []).map(p => p.name)];
  return [...new Set(names.filter(Boolean))];
}

export function budgetFor(category, data, groups = data?.ledger?.budgetGroups ?? {}) {
  if (!category) return null;
  if (groups[category]) return groups[category];
  const exact = propertyNames(data).find(name => name.toLowerCase() === String(category).toLowerCase());
  if (exact) return exact;
  if (/business rental/i.test(category)) {
    const number = leadingNumber(category);
    const property = number && propertyNames(data).find(name => leadingNumber(name) === number);
    return property ?? BUSINESS;
  }
  if (/^(business|basement rent|rental income)$/i.test(category)) return BUSINESS;
  return HOUSEHOLD;
}

export function budgets(data) {
  return [HOUSEHOLD, BUSINESS, ...propertyNames(data)];
}

const isMove = row => row.kind === 'move' || row.move || TRANSFER.test(row.category ?? '');
const moveLabel = c => !c || isRawCode(c) ? 'Transfer' : c;

// One tag per transaction. Precedence: your own choice for that row, then your Rocket Money
// rules in order, then a merchant rule, then the category Rocket Money already gave it.
// Anything left needs your tag. Transfers are moves, never spending or income.
export function tagFor(row, data, extra = {}) {
  const ledger = { ...data?.ledger, ...extra };
  // Raw Plaid codes never show: they map to an approved category or need a tag (#289).
  // Hidden transactions stay listed under Hidden but leave every total (#303).
  if (ledger.hiddenRows?.[rowKey(row)]) return { budget: null, category: null, tag: null, source: 'hidden' };
  const finish = (raw, source, tag = null, budget = null) => {
    let category = cleanCategory(raw);
    // Renamed, merged or deleted on the Categories screen (#302). Deleted means needs a tag.
    if (category && Object.hasOwn(ledger.categoryMap ?? {}, category)) category = ledger.categoryMap[category];
    if (!category || category.includes('_')) return { budget: null, category: null, tag: null, source: 'review' };
    return { budget: budget ?? budgetFor(category, data, ledger.budgetGroups), category, tag, source };
  };
  const override = ledger.categoryOverrides?.[rowKey(row)];
  const chosen=override?(typeof override==='string'?finish(override,'you'):finish(override.category,'you',override.tag??null,override.budget)):null;
  // Keep the owner's displayed category. The matching loan receipt is not another cash flow.
  const loanSide=row.value<0&&['Other · review','Mortgage · in equity','Other liability'].includes(row.name);
  const label=[row.description,row.bankName].join(' ');
  if(loanSide&&chosen?.category==='Tax/insurance escrow offset'&&/\b(?:tax|insurance) pymt\b/i.test(label)){
    return {...chosen,nonCash:'Escrow disbursement already funded through the mortgage'};
  }
  if(loanSide&&(!chosen||chosen.category==='Primary mortgage payment')&&/\b(?:MTG PYMT|mortgage payment|loan payment)\b/i.test(label)){
    const eligible=r=>!r.pending&&r.kind!=='balance'&&Math.abs(cents(r.value))===Math.abs(cents(row.value))&&!ledger.hiddenRows?.[rowKey(r)];
    const near=(a,b)=>Math.abs(Date.parse(a.date)-Date.parse(b.date))<=3*86400000;
    const outgoing=(ledger.rows??[]).filter(r=>r.value>0&&['Personal','Expense'].includes(r.name)&&near(r,row)&&eligible(r)&&
      /mortgage|mtg pymt|loan payment/i.test([r.description,r.bankName,r.category].join(' ')));
    if(outgoing.length===1){
      const debit=tagFor(outgoing[0],data,extra);
      const peers=ledger.rows.filter(r=>r.value<0&&near(r,outgoing[0])&&eligible(r));
      if(peers.length===1&&peers[0]===row&&debit.budget===HOUSEHOLD&&debit.source!=='move'&&!excludedFromSpending(debit.category)){
        return chosen?{...chosen,nonCash:'Loan receipt matched to a checking payment'}:
          {budget:null,category:'Loan payment received',tag:null,source:'move'};
      }
    }
    return chosen?{...chosen,unmatchedLoan:true}:finish(null,'review');
  }
  if(chosen)return chosen;
  const sourceText=[row.description,row.bankName].filter(Boolean).join(' ');
  if (Number(row.value)<0 && /\bsecurity deposit\b|\breimbursements?\b/i.test(sourceText))
    return finish(/security deposit/i.test(sourceText)?'Security deposit':'Reimbursement','account-policy',null,HOUSEHOLD);
  const policy=cleanCategory(row.category);
  if(NOT_SPENDING.includes(policy))return finish(policy,'account-policy',null,HOUSEHOLD);
  if(Number(row.value)<0 && /escrow/i.test(sourceText) && /tax|insurance/i.test(sourceText))
    return finish(/insurance/i.test(sourceText)?'Insurance':'Tax','account-policy',null,HOUSEHOLD);
  const rule = bestRule(ledger.rocketRules, row);
  const genericPayment=rule && rule.conditions.length===1 && rule.conditions[0].field==='name' &&
    /^(venmo|zelle|echeck)$/i.test(String(rule.conditions[0].value).trim());
  if (rule && !genericPayment && !TRANSFER.test(rule.category)) return finish(rule.category, 'rule', rule.tag, rule.budget ?? null);
  // A transfer is decided after your own tags and rules, so a rule can correct one the bank
  // locked as a transfer, like rent arriving by transfer (#294).
  // Money in on a rental's account is that property's rent (#294), and money in on Financial
  // Freedom is basement rent (#306), even when the bank calls it a transfer. A transfer only stays a
  // move when the other side shows up on one of your own accounts.
  const inflow = Number(row.value) < 0, account = String(row.name ?? '').toLowerCase();
  // Bank interest is interest, not rent (Muse, #308).
  const interest = /interest/i.test(String(row.category ?? '') + ' ' + String(row.description ?? '') + ' ' + String(row.bankName ?? ''));
  const rentEvidence=/\b(rent|tenant|rental|airbnb|move sales|basement)\b/i.test(sourceText+' '+String(row.category??'').replaceAll('_',' '));
  const property = inflow && !interest && propertyNames(data).find(n => n.toLowerCase() === account);
  const basement = inflow && !interest && account === 'financial freedom';
  // Your own transfer into the account (Personal → Financial Freedom, say) is never income, whether
  // or not the bank marked it as a transfer (#315).
  const ownWords = /\b(online |internal |account )?transfer (from|to)\b|\bxfer\b|\bfrom (checking|savings|share)\b/i.test(String(row.description ?? '') + ' ' + String(row.bankName ?? ''));
  if ((property || basement) && (rentEvidence || (!ownWords && /venmo|zelle|echeck/i.test(sourceText))) && !ownTransfer(row, ledger) && !/escrow|cashback|refund|credit card payment/i.test(sourceText)) {
    const source = isMove(row) ? 'account-transfer' : 'account';
    return property ? { budget: property, category: 'Rental income', tag: null, source } : { budget: BUSINESS, category: 'Basement rent', tag: null, source };
  }
  if ((property||basement) && !ownWords && !ownTransfer(row,ledger) && !interest && isMove(row))
    return finish(null,'review');
  if(rule && TRANSFER.test(rule.category))return {budget:null,category:moveLabel(rule.category),tag:null,source:'move'};
  if (isMove(row)) return { budget: null, category: moveLabel(row.category), tag: null, source: 'move' };
  if(genericPayment)return finish(rule.category,'rule',rule.tag,rule.budget??null);
  const merchant = [row.description, row.bankName].map(merchantKey).filter(Boolean).map(k => ledger.merchantRules?.[k]).find(m => m && cleanCategory(typeof m === 'string' ? m : m.category));
  if (merchant) return typeof merchant === 'string' ? finish(merchant, 'merchant') : finish(merchant.category, 'merchant', null, merchant.budget);
  // Rocket Money already filed it. A refund or one-time deposit still keeps its category here;
  // the ledger reconciles it separately.
  if (row.category) return finish(row.category, 'rocket money');
  return { budget: null, category: null, tag: null, source: 'review' };
}

// Account purpose, not the merchant category, determines whether a posting
// belongs to household operating activity. Keep the raw rows and tags intact.
export const retirementPosting = (row, data) => row.name === 'Retirement' ||
  (row.account && data?.ledger?.bankMapping?.[row.account] === 'Retirement');

export function categoriesByBudget(data, rows = data?.ledger?.rows ?? []) {
  const out = Object.fromEntries(budgets(data).map(b => [b, new Set()]));
  const add = (budget, category) => { if (budget && category && out[budget]) out[budget].add(category); };
  for (const r of rows) { const t = tagFor(r, data); add(t.budget, t.category); }
  for (const r of data?.ledger?.rocketRules ?? []) if (cleanCategory(r.category) && !TRANSFER.test(r.category)) add(r.budget ?? budgetFor(r.category, data), r.category);
  // Approved household categories, income and non-spending homes are always offered (#294).
  for (const c of HOUSEHOLD_CHOICES) add(HOUSEHOLD, c);
  for (const p of propertyNames(data)) add(p, 'Rental income');
  add(BUSINESS, 'Basement rent');
  for (const c of data?.ledger?.customCategories ?? []) add(HOUSEHOLD, c);
  for (const set of Object.values(out)) for (const old of Object.keys(data?.ledger?.categoryMap ?? {})) set.delete(old);
  for (const s of data?.spending ?? []) if (s.review !== 'excluded') add(HOUSEHOLD, s.name);
  return Object.fromEntries(Object.entries(out).map(([b, set]) => [b, [...set].sort((x, y) => x.localeCompare(y))]));
}

// ---------- Transactions ----------

export function taggedRows(data, rows = data?.ledger?.rows ?? []) {
  return rows.filter(row=>!row.pending).map(row => ({ row, tag: tagFor(row, data) }))
    .sort((a, b) => String(b.row.date).localeCompare(String(a.row.date)));
}

export function filterRows(list, { budget, category, view } = {}) {
  return list.filter(({ tag }) => (!budget || tag.budget === budget) && (!category || tag.category === category) &&
    (view !== 'review' || tag.source === 'review'));
}

// ---------- Spending (actuals from tagged transactions) ----------

export function periodRange(period, today) {
  const end = String(today).slice(0, 10);
  const d = new Date(end + 'T00:00:00Z');
  const iso = x => x.toISOString().slice(0, 10);
  if (period === 'week') { const s = new Date(d); s.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return { from: iso(s), to: end }; }
  if (period === 'quarter') return { from: iso(new Date(Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / 3) * 3, 1))), to: end };
  if (period === 'year') return { from: d.getUTCFullYear() + '-01-01', to: end };
  return { from: end.slice(0, 8) + '01', to: end };
}

// Household spending by category. Refunds net against their category; transfers and business
// lines are left out (business shows in Budget). Untagged activity is reported separately.
export function spendingSummary(data, rows, { from, to }) {
  const lines = new Map(), largest = [];
  let total = 0, untagged = 0, transfers = 0, business = 0, out = 0, refunds = 0, excluded = 0;
  const inPeriod = periodActivity({...data,ledger:{...data.ledger,rows}},{from,to});
  // Money in only nets against a category that also has spending (a refund). Pay and other
  // income never count as negative spending.
  // Untagged money in never nets: it's probably pay, not a refund, until you tag it.
  const spent = new Set(inPeriod.filter(({ row, tag }) => Number(row.value) > 0 && tag.budget===HOUSEHOLD && tag.category).map(({ tag }) => tag.category));
  for (const { row, tag } of inPeriod) {
    const amount = Number(row.value);
    if (tag.nonCash||tag.source === 'move') { transfers++; continue; }
    if (tag.source === 'hidden') continue;
    if(tag.unmatchedLoan)continue;
    if (tag.budget && tag.budget !== HOUSEHOLD) { business++; continue; }
    // Income, reimbursements and security deposits are never spending (#294).
    if (excludedFromSpending(tag.category)||salaryCategory(tag.category)) { excluded++; continue; }
    if (amount < 0 && !spent.has(tag.category) && !/escrow/i.test([row.description,row.bankName].join(' '))) continue;
    const name = tag.category ?? 'Needs tag';
    if (!tag.category) { untagged += amount; continue; }
    lines.set(name, (lines.get(name) ?? 0) + amount);
    total += amount;
    if (amount > 0) out += amount; else refunds -= amount;
    if (amount > 0) largest.push({ description: row.description || 'Unnamed', amount, date: row.date });
  }
  const sorted = [...lines].sort((a, b) => b[1] - a[1])
    .map(([category, amount]) => ({ category, amount, share: total > 0 ? amount / total : null }));
  return { total, out, refunds, lines: sorted, largest: largest.sort((a, b) => b.amount - a.amount).slice(0, 3), untagged, transfers, business, excluded };
}

// ---------- Statements actuals (task #297) ----------
// Actual income, spending and rental P&L for a period, from tagged transactions only. Forecast
// and assumed figures never enter here. Transfers and hidden rows are left out. Money in or out
// with no tag is counted apart as "needs a tag", never guessed into a line. No transactions in
// the period means unknown (null), not zero.
export function actualStatements(data, rows, { from, to }) {
  const inPeriod = periodActivity({...data,ledger:{...data.ledger,rows}},{from,to});
  if (!inPeriod.length) return null;
  const c = n => Math.round(n * 100) / 100;
  const house = spendingSummary(data, rows, { from, to });
  let paychecks = 0, otherIncome = 0, notIncome = 0, needsTagIn = 0, needsTagOut = 0, moves = 0;
  const props = new Map();
  const prop = name => { if (!props.has(name)) props.set(name, { name, income: 0, mortgage: 0, expenses: 0 }); return props.get(name); };
  for (const { row, tag } of inPeriod) {
    const amount = Number(row.value);
    if (tag.nonCash||tag.source === 'move') { moves++; continue; }
    if (tag.source === 'hidden') continue;
    if (tag.unmatchedLoan||!tag.category) { if (amount < 0) needsTagIn -= amount; else needsTagOut += amount; continue; }
    if (NOT_SPENDING.includes(tag.category)) { if(amount<0)notIncome-=amount; continue; }
    if (tag.budget === HOUSEHOLD) {
      // Reimbursements and security deposits come in but aren't income (#315).
      if (amount < 0 && (excludedFromSpending(tag.category)||salaryCategory(tag.category))) { if (salaryCategory(tag.category)) paychecks -= amount; else otherIncome -= amount; }
    } else if (tag.budget) {
      // Every rental sits under Business. Basement rent is its own rental line (#315).
      // Basement rent is its own line and links to Business · Basement rent. Other Business rows with
      // no property are 'Other business', so the one Business line never reads like a rental (#316).
      const basementRow = tag.budget === BUSINESS && (/basement/i.test(tag.category) || (row.name==='Financial Freedom' && /business rental|rental income/i.test(tag.category)));
      const p = prop(basementRow ? 'Basement' : tag.budget === BUSINESS ? 'Other business' : tag.budget);
      p.budget = basementRow || tag.budget === BUSINESS ? BUSINESS : tag.budget;
      p.category = basementRow ? tag.category : null;
      if (amount < 0) p.income -= amount;
      else if (mortgageDebit(row,tag)) p.mortgage += amount;
      else p.expenses += amount;
    }
  }
  const properties = [...props.values()].map(p => ({ ...p, income: c(p.income), mortgage: c(p.mortgage), expenses: c(p.expenses), net: c(p.income - p.mortgage - p.expenses) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const rental = { income: c(properties.reduce((n, p) => n + p.income, 0)), mortgage: c(properties.reduce((n, p) => n + p.mortgage, 0)),
    expenses: c(properties.reduce((n, p) => n + p.expenses, 0)) };
  rental.net = c(rental.income - rental.mortgage - rental.expenses);
  const income = c(paychecks + otherIncome);
  return { from, to, household: { paychecks: c(paychecks), otherIncome: c(otherIncome), notIncome: c(notIncome), income, spending: c(house.total), refunds: c(house.refunds),
      surplus: c(income - house.total) },
    rental, properties, needsTag: { moneyIn: c(needsTagIn), moneyOut: c(needsTagOut), partial: needsTagIn > 0 || needsTagOut > 0 || house.untagged > 0 },
    transfers: moves, operating: c(income - house.total + rental.net) };
}

// ---------- Budget (the monthly plan, business first) ----------

const sum = (list, key) => list.reduce((total, item) => total + (Number(item[key]) || 0), 0);

// Business P&L from the forecast month: one mortgage line that already includes escrow, so
// interest, taxes and insurance are never broken out or counted twice.
export function businessPlan(position) {
  if (!position) return null;
  const rentals = position.rentals ?? [];
  const rent = sum(rentals, 'rent') - sum(rentals, 'vacancy');
  const distributions = Number(position.investmentCash) || 0;
  const basement = Number.isFinite(position.basement) ? position.basement : 0;
  const income = rent + distributions + basement;
  const expenses = sum(rentals, 'expenses');
  const mortgage = sum(rentals, 'principal') + sum(rentals, 'interest') + sum(rentals, 'escrow');
  const fixed = sum(rentals, 'capex') + sum(rentals, 'reserve') + sum(rentals, 'tax');
  const profit = income - expenses - mortgage - fixed;
  return { income, rent, distributions, basement: Number.isFinite(position.basement) ? position.basement : null,
    expenses, mortgage, fixed, profit, properties: rentals.map(r => r.name) };
}

// Household plan: Bills & utilities separate from spending budgets, the way Rocket Money keeps
// them. The owner can choose which budgets count as bills (ledger.billBudgets).
export function householdPlan(data, position) {
  const isBill = name => isBillsCategory(data, name);
  // Same rows the forecast counts (audit item 17), so the Budget total can't drift from Forecast.
  const lines = countedSpending(data?.spending).filter(s => Number.isFinite(s.amount));
  const bills = lines.filter(s => isBill(s.name)).map(s => ({ name: s.name, amount: s.amount }));
  const spending = lines.filter(s => !isBill(s.name)).map(s => ({ name: s.name, amount: s.amount }));
  const listed = sum(bills, 'amount') + sum(spending, 'amount');
  const total = Number.isFinite(position?.normalizedSpending) ? position.normalizedSpending : lines.length ? listed : null;
  // The forecast total can include items that aren't budget lines (escrow, the home loan, growth).
  const other = total == null ? 0 : total - listed;
  return { bills, spending, billsTotal: sum(bills, 'amount'), spendingTotal: sum(spending, 'amount'), other: Math.abs(cents(other)) >= 100 ? other : 0, total };
}

// ---------- Accounts ----------

export const accountPurpose = {
  Personal: 'Paycheck hub · personal spending',
  // Audit item 13: Expense is a checking account that pays the card and utilities, not the card itself.
  Expense: 'Checking · pays the credit card and utilities',
  Travel: 'Travel fund',
  'Financial Freedom': 'House payoff'
};
export const rentalPurpose = 'Rent in · mortgage + expenses out';

// ---------- Statements (3.7a balance sheet, 3.7b income statement, 3.7c cash flow) ----------

const known = value => Number.isFinite(value) ? value : null;
const total = values => values.every(v => v != null) ? values.reduce((n, v) => n + v, 0) : null;

// Balance sheet. Net worth is the same figure Today shows: the fictional sample's own history
// in UAT, Master Data's estimate when signed in. Master Data keeps property equity (already
// net of mortgages), so mortgages are never subtracted a second time.
// The owner confirmed the linked retirement accounts cover the recorded A04
// aggregate. Replace that one aggregate only; A03 and other assets are untouched.
// A partial, ambiguous or older snapshot is not a replacement.
export function approvedPurposeValuation(data, records, purpose, observations = data?.ledger?.observations ?? []) {
  const mapping = data?.ledger?.bankMapping ?? {};
  const ids = Object.keys(mapping).filter(id => mapping[id] === purpose);
  if (!ids.length) return null;
  const selected = observations.filter(o => o.name === purpose || ids.includes(o.account));
  // The set for each approved purpose must be unique, complete and dated.
  if (selected.length !== ids.length) return null;
  const dates = [];
  let cents = 0;
  for (const id of ids) {
    const matches = selected.filter(o => o.account === id && o.name === purpose);
    if (matches.length !== 1) return null;
    const o = matches[0], date = String(o.asOf || o.retrievedAt || '').slice(0,10);
    if (!Number.isFinite(o.current) || (!['Emergency','Other cash'].includes(purpose) && o.current < 0) || !Number.isSafeInteger(Math.round(o.current * 100)) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0,10) !== date || date < (records?.effectiveDate?.slice(0,10) ?? '')) return null;
    cents += Math.round(o.current * 100);
    dates.push(date);
  }
  if (!Number.isSafeInteger(cents)) return null;
  dates.sort();
  return {value:cents/100, first:dates[0], last:dates.at(-1), asOf:selected.every(o=>Boolean(o.asOf))};
}


export const retirementValuation = (data,records,observations) =>
  approvedPurposeValuation(data,records,'Retirement',observations);

// These purposes distinguish distinct financial balances from already-counted
// Master Data holdings. Other · review remains unresolved until the owner
// approves a purpose; no provider name alone can determine overlap.
export const wealthPurposes=['Retirement','Employer stock','Brokerage','Emergency','Other cash','Other investments','Other liability'];
export function wealthAdjustments(data,records){
  const ledger=data?.ledger??{};
  const mapped=new Set(Object.values(ledger.bankMapping??{}));
  const groups=Object.fromEntries(wealthPurposes.filter(p=>mapped.has(p)).map(p=>[p,approvedPurposeValuation(data,records,p)]));
  const missing=Object.keys(groups).filter(p=>!groups[p]);
  const add=(...purposes)=>purposes.reduce((n,p)=>n+(groups[p]?.value??0),0);
  const dates=Object.values(groups).filter(Boolean);
  return {groups,missing,cash:add('Emergency','Other cash'),investments:add('Brokerage','Other investments'),
    debt:add('Other liability'),employer:groups['Employer stock'],retirement:groups.Retirement,
    aligned:date=>!missing.length&&dates.every(v=>v.asOf&&v.first===date&&v.last===date),
    dated:date=>!missing.length&&dates.every(v=>v.first===date&&v.last===date),
    hasExtra:Object.keys(groups).some(p=>p!=='Retirement')};
}

export function balanceSheet(records, sample, data) {
  if (sample) {
    const groups = { cash: 0, investments: 0, properties: 0, mortgages: 0, cards: 0 };
    for (const [id, name, value] of sample.accounts) {
      const text = id + ' ' + name;
      const group = /mortgage|loan/i.test(text) ? 'mortgages' : value < 0 ? 'cards' : /home|house|property|equity/i.test(text) ? 'properties' :
        /brokerage|retirement|portfolio|invest|stock|401|ira\b/i.test(text) ? 'investments' : 'cash';
      groups[group] += Math.abs(value);
    }
    const netWorth = sample.history.at(-1)[1] / 100;
    // The fictional household's net worth includes property the account list doesn't name.
    const rest = netWorth - (groups.cash + groups.investments + groups.properties - groups.mortgages - groups.cards);
    const restIsProperty = Math.abs(rest) >= 1;
    return {
      assets: [{ label: 'Cash', value: groups.cash }, { label: 'Investments', value: groups.investments },
        { label: 'Properties', value: groups.properties + (restIsProperty ? rest : 0), sub: restIsProperty ? 'Equity · fictional' : null }],
      liabilities: [{ label: 'Mortgages', value: groups.mortgages || null, sub: groups.mortgages ? null : 'Counted inside property equity', counted: !groups.mortgages },
        { label: 'Cards', value: groups.cards || null, text: groups.cards ? null : 'Paid monthly' }],
      netWorth
    };
  }
  const rows = records?.sections?.find(section => section.id === 'position')?.rows ?? [];
  const balance = id => known(rows.find(row => row[0] === id)?.[2]);
  const adjustments = wealthAdjustments(data, records);
  const cash = total([balance('A01'), balance('A02'), adjustments.cash]);
  const retirement = adjustments.retirement ?? null;
  const hasRetirement = Object.values(data?.ledger?.bankMapping ?? {}).includes('Retirement') ||
    data?.ledger?.observations?.some(o=>o.name==='Retirement');
  const investments = total([adjustments.employer?.value ?? balance('A03'), retirement?.value ?? balance('A04'), adjustments.investments]);
  const retirementNote = retirement ? 'Retirement · approved linked balances · ' +
    (retirement.asOf ? 'as of ' : 'balance or retrieval date ') + retirement.first +
    (retirement.first !== retirement.last ? ' to '+retirement.last : '') :
    hasRetirement ? 'Master Data · linked retirement balances incomplete, ambiguous or older' : null;
  const properties = balance('A05');
  return {
    assets: [{ label: 'Cash', value: cash }, { label: 'Investments', value: investments, ...(retirementNote ? {sub:retirementNote} : {}) }, { label: 'Properties', value: properties, sub: 'Equity, net of mortgages' }],
    liabilities: [{ label: 'Mortgages', value: null, sub: 'Counted inside property equity', counted: true },
      { label: 'Cards', value: null, sub: 'Balance not recorded · not subtracted, so net worth is partial' },
      ...(Object.hasOwn(adjustments.groups,'Other liability')?[{label:'Other liabilities',value:adjustments.groups['Other liability']?adjustments.debt:null,sub:'Approved linked balances'}]:[])],
    netWorth: total([cash, investments, properties, -adjustments.debt]),
    // Audit item 4: an unknown liability is not zero, so the total is partial, never firm.
    partial: true, unknown: ['card balances',...adjustments.missing], retirement, retirementNote, adjustments
  };
}

// Income statement and cash flow for the forecast month, from the same numbers as Budget.
// Transfers move money between your own accounts: never income, never spending.
export function statements(data, position) {
  const business = businessPlan(position);
  const home = householdPlan(data, position);
  const pay = known(position?.w2);
  const obligations = known(position?.obligations) ?? 0;
  const spent = home.total == null ? null : home.total + obligations;
  const surplus = pay == null || spent == null ? null : pay - spent;
  const costs = business ? business.expenses + business.mortgage + business.fixed : null;
  const basement = known(position?.basement);
  const transfers = [
    { key: 'freedom', label: 'To Financial Freedom', value: known(position?.payoffTransfer) ?? 0 },
    { key: 'sweeps', label: 'Quarterly sweeps', value: position && Object.hasOwn(position, 'sweeps') ? known(position.sweeps) : 0 },
    // Basement rent comes in (business income) and goes straight to Financial Freedom, so it
    // nets to zero here even when it isn't recorded yet.
    // No bank ledger means no basement deposit to track (not applicable, not unknown).
    { key: 'basement', label: 'Basement rent to Financial Freedom', value: data?.flow ? basement : 0, nets: true, na: !data?.flow }
  ];
  if (known(position?.contribution) > 0) transfers.push({ key: 'invest', label: 'To investments', value: position.contribution });
  if (known(data?.flow?.travel) > 0) transfers.push({ key: 'travel', label: 'To the travel fund', value: data.flow.travel });
  const operating = business && surplus != null ? business.profit + surplus : null;
  // Audit item 5: cash pools. A transfer leaves one pool and lands in another, so it changes the
  // pools but never the total. Sweeps only happen in a sweep month (Mar, Jun, Sep, Dec).
  const value = key => transfers.find(t => t.key === key)?.value;
  const toFreedom = value('freedom'), sweeps = value('sweeps'), invest = value('invest') ?? 0, travel = value('travel') ?? 0;
  const sweepMonth = (position?.rentals ?? []).some(r => r.quarter) || (known(sweeps) ?? 0) > 0;
  const rentalProfit = business ? business.profit - business.distributions - (business.basement ?? 0) : null;
  const pools = [
    { key: 'household', label: 'Household checking', sub: 'Personal + Expense · paychecks and distributions in; bills, spending and transfers out',
      value: surplus == null || toFreedom == null ? null : surplus + (business?.distributions ?? 0) - toFreedom - travel - invest },
    { key: 'rental', label: 'Rental checking', sub: sweepMonth ? 'Rental profit less this quarter\'s sweep' : 'Rental profit · no sweep this month',
      value: rentalProfit == null || sweeps == null ? null : rentalProfit - sweeps },
    { key: 'freedom', label: 'Financial Freedom', sub: 'Transfers, sweeps and basement rent in',
      value: toFreedom == null || sweeps == null || (data?.flow && basement == null) ? null : toFreedom + sweeps + (data?.flow ? basement : 0) }
  ];
  if (travel > 0) pools.push({ key: 'travel', label: 'Travel fund', sub: 'Monthly transfer in', value: travel });
  // Money that leaves cash for investment accounts is the only transfer that lowers total cash.
  const netChange = operating == null ? null : operating - invest;
  return { business, home, pay, spent, surplus, costs, transfers, operating, pools, sweepMonth, rentalProfit, netChange,
    poolTotal: total(pools.map(p => p.value)) };
}

// Rename, merge or delete a category everywhere it's used (#302). Rename and merge are the same
// move: old name to new. Delete sends its transactions back to Needs tag.
export function changeCategory(ledger = {}, from, to) {
  const next = { ...ledger, categoryMap: { ...ledger.categoryMap, [from]: to ?? null } };
  for (const [k, v] of Object.entries(next.categoryMap)) if (v === from) next.categoryMap[k] = to ?? null;
  if (to) delete next.categoryMap[to];
  const swap = v => typeof v === 'string' ? (v === from ? to : v) : v && v.category === from ? { ...v, category: to } : v;
  if (to) {
    next.rocketRules = (ledger.rocketRules ?? []).map(r => r.category === from ? { ...r, category: to } : r);
    next.categoryOverrides = Object.fromEntries(Object.entries(ledger.categoryOverrides ?? {}).map(([k, v]) => [k, swap(v)]));
    next.merchantRules = Object.fromEntries(Object.entries(ledger.merchantRules ?? {}).map(([k, v]) => [k, swap(v)]));
  }
  next.customCategories = (ledger.customCategories ?? []).filter(c => c !== from);
  if (to && !(ledger.customCategories ?? []).includes(to)) next.customCategories.push(to);
  return next;
}

// Read-only projection for Settings and Money. Never infer a reserve from general savings.
export function reserveSource(raw, records) {
  if (!raw || Number.isFinite(raw.ledger?.balances?.Emergency?.value)) return raw;
  const reserves = raw.reserves ?? [];
  const matches = reserves.filter(r => r.kind === 'emergency' || /^emergency/i.test(r.name));
  if (matches.length > 1 || Number.isFinite(matches[0]?.balance)) return raw;
  const candidates = [];
  for (const section of records?.sections ?? []) for (const row of section.rows ?? []) {
    if (section.id === 'position' && /^emergency(?: fund| reserve)?(?: balance)?$/i.test(String(row[1]).trim())) candidates.push(row[2]);
    if (section.id === 'forecast' && /^emergency (fund|reserve) balance$/i.test(String(row.at(-2)).trim())) candidates.push(row.at(-1));
  }
  if (candidates.length !== 1 || !Number.isFinite(candidates[0]) || candidates[0] < 0) return raw;
  const item = {...(matches[0] ?? {name:'Emergency',kind:'emergency',target:0}), balance:candidates[0]};
  return {...raw, reserves:matches.length ? reserves.map(r => r === matches[0] ? item : r) : [...reserves,item]};
}

export function approvedCards(ledger = {}) {
  const cards = (ledger.observations ?? []).filter(o => o.name === 'Credit card');
  const ids = new Set(cards.map(o => o.account));
  const expected = Object.entries(ledger.bankMapping ?? {}).filter(([,name]) => name === 'Credit card');
  if (!cards.length || ids.size !== cards.length || expected.some(([id]) => !ids.has(id)) ||
      cards.some(o => !o.account || !Number.isFinite(o.current) || !/^\d{4}-\d\d-\d\d/.test(o.asOf || o.retrievedAt || '') ||
        (ledger.bankMapping?.[o.account] && ledger.bankMapping[o.account] !== o.name))) return null;
  const dates = cards.map(o => (o.asOf || o.retrievedAt).slice(0,10)).sort();
  return {count: cards.length, value: cards.reduce((n,o) => n + Math.round(o.current * 100),0)/100,
    date: dates[0] === dates.at(-1) ? dates[0] : dates[0] + ' to ' + dates.at(-1),
    basis: cards.every(o => o.asOf) ? 'as of' : cards.every(o => !o.asOf) ? 'retrieved' : 'balance or retrieval dates'};
}

// Use the same transaction boundary for a category, its variance and its drill-down.
export function periodActivity(data,range) {
  const items=taggedRows(data).filter(({row,tag})=>row.date>=range.from && row.date<=range.to &&
    row.kind!=='balance' && !row.pending && tag.source!=='hidden' && !retirementPosting(row,data));
  const spent=new Set(items.filter(({tag,row})=>tag.budget===HOUSEHOLD && row.value>0 && tag.category).map(i=>i.tag.category));
  return items.map(({row,tag})=>{
    let group;
    if(tag.nonCash)group='held';
    else if(tag.unmatchedLoan)group='review';
    else if(tag.source==='move')group='transfer';
    else if(!tag.category)group='review';
    else if(NOT_SPENDING.includes(tag.category))group='held';
    else if(tag.budget!==HOUSEHOLD)group='business';
    else if(excludedFromSpending(tag.category)||salaryCategory(tag.category))group='income';
    else if(row.value<0&&!spent.has(tag.category)&&!/escrow/i.test([row.description,row.bankName].join(' ')))group='credit';
    else group='spending';
    const property=group==='business' ? (tag.budget!==BUSINESS ? tag.budget :
      (/basement/i.test(tag.category) || (row.name==='Financial Freedom' && /business rental|rental income/i.test(tag.category)))?'Basement':'Other business') : null;
    return {row,tag,group,property};
  });
}

// Review credits in their posting month even when a wider report contains unrelated debits.
export function reviewActivity(data){
  const activity=periodActivity(data,{from:'0001-01-01',to:'9999-12-31'});
  const key=i=>JSON.stringify([i.row.date.slice(0,7),i.tag.category]);
  const spent=new Set(activity.filter(i=>i.group==='spending'&&i.row.value>0).map(key));
  return activity.filter(i=>i.group==='review'||i.group==='credit'||(i.group==='spending'&&i.row.value<0&&
    !spent.has(key(i))&&!/escrow/i.test([i.row.description,i.row.bankName].join(' '))));
}

export function budgetActivity(data,range) {
  const activity=periodActivity(data,range);
  const categories=new Map();
  for(const item of activity){
    if(!['business','spending'].includes(item.group))continue;
    const key=JSON.stringify([item.property,item.tag.category]);
    if(!categories.has(key))categories.set(key,{category:item.tag.category,property:item.property,amount:0,count:0,merchants:new Set()});
    const v=categories.get(key);
    v.amount+=cents(item.row.value);
    v.count++;
    if(item.row.description)v.merchants.add(item.row.description);
  }
  return {activity,lines:[...categories.values()].map(v=>({...v,amount:v.amount/100})).sort((a,b)=>Math.abs(b.amount)-Math.abs(a.amount))};
}

// Presentation partitions share the owner-configured bill set. They never change tags.
export function isBillsCategory(data, category) {
  const chosen = data?.ledger?.billBudgets;
  return Array.isArray(chosen) ? chosen.includes(category) : /bills?\b.*utilit|utilit/i.test(category ?? '');
}

export function businessExpenseLine(category) {
  if (/repair|maintenance/i.test(category ?? '')) return 'repairs';
  if (/general.*admin|administrative|g&a|phone|internet/i.test(category ?? '')) return 'admin';
  return 'expenses';
}
