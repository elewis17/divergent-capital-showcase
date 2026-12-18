// Read-only bank reconciliation preview (task #174).
//
// Takes the bank preview staged by Connect Bank and shows what an import WOULD do: how each
// linked account maps to the household's books, which rows would be added, matched or held,
// and how balances would roll forward. Nothing here saves, approves or changes the ledger,
// the dashboard or DealStack. Same inputs always give the same result.
//
// Sign convention (same as Plaid and the Rocket Money export): a positive value is money out
// of the account. Cash accounts go down by value; card and loan balances owed go up by value.
import { loans } from './engine.mjs';
import { purposes, registry } from './ledger.mjs';

const DAY = 86400000;
const MATCH_DAYS = 3;
const cents = n => Math.round(n * 100);
const money = c => c / 100;
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const shift = (date, n) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
const CARD_PURPOSES = new Set(['Credit card']);
const INVESTMENT_PURPOSES = new Set(['Retirement', 'Brokerage', 'Employer stock']);
const STOP = new Set(['the', 'and', 'pos', 'purchase', 'payment', 'debit', 'credit', 'card', 'ach', 'online', 'store', 'inc', 'llc', 'com', 'www', 'account', 'checking', 'savings']);

export const EXCLUDE = 'exclude';

// Every place a linked account can land. Loans come only from what the household already
// records; this never creates a new liability.
export function mappingTargets(data) {
  const targets = purposes(data).map(name => ({
    key: 'purpose:' + name, purpose: name, label: name,
    kind: CARD_PURPOSES.has(name) ? 'card' : INVESTMENT_PURPOSES.has(name) ? 'investment' : 'cash',
  }));
  if (data.homeDebt) targets.push({ key: 'loan:home', kind: 'loan', label: 'Primary residence mortgage', balance: data.homeDebt.balance ?? null });
  for (const p of data.properties ?? []) {
    for (const loan of loans(p)) {
      targets.push({ key: `loan:${p.id}:${loan.id ?? 'mortgage'}`, kind: 'loan', label: `${p.name} mortgage`, balance: loan.balance ?? null, property: p.name });
    }
  }
  return targets;
}

// What kind of account the bank says this is. Falls back to the account name.
export function accountType(a) {
  const text = `${a.type ?? ''} ${a.subtype ?? ''} ${a.name ?? ''}`.toLowerCase();
  if (/\b(loan|mortgage|heloc)\b/.test(text)) return 'loan';
  if (/\bcredit\b|\bcard\b/.test(text)) return 'card';
  if (/\b(investment|brokerage|401k|ira|retirement)\b/.test(text)) return 'investment';
  return 'cash';
}

const tokens = s => String(s ?? '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(t => t.length >= 3 && !STOP.has(t));
// How alike two descriptions are, 0 to 1. Tokens count as shared when they share a 4-letter prefix.
export function similarity(a, b) {
  const x = tokens(a), y = tokens(b);
  if (!x.length || !y.length) return 0;
  const shared = x.filter(t => y.some(u => t === u || (t.length >= 4 && u.length >= 4 && t.slice(0, 4) === u.slice(0, 4)))).length;
  return shared / Math.max(x.length, y.length);
}

// Suggest a home for each linked account. A suggestion is only marked confident when exactly
// one target fits; anything uncertain is left for Erick to decide.
export function suggestMapping(feedAccounts, data, saved = {}) {
  const targets = mappingTargets(data);
  return feedAccounts.map(a => {
    const type = accountType(a);
    if (saved[a.id]) return { account: a.id, type, key: saved[a.id], confident: true, reason: 'Saved choice' };
    const pool = targets.filter(t => t.kind === type);
    let fits = [];
    if (type === 'loan') {
      // Name or balance must point at one recorded loan. Payments are never used to guess a balance.
      fits = pool.filter(t => similarity(a.name, t.label) >= 0.5 ||
        (Number.isFinite(a.current) && Number.isFinite(t.balance) && t.balance > 0 && Math.abs(a.current - t.balance) / t.balance <= 0.02));
      if (!pool.length) return { account: a.id, type, key: null, confident: false, reason: 'No recorded loan to match. Nothing will be created.' };
    } else if (type === 'card') {
      fits = pool;
    } else {
      fits = pool.filter(t => similarity(a.name, t.label) >= 0.5);
    }
    if (fits.length === 1) return { account: a.id, type, key: fits[0].key, confident: true, reason: type === 'loan' ? 'Matches one recorded loan' : 'Matches by name' };
    return { account: a.id, type, key: null, confident: false, reason: fits.length ? `${fits.length} possible matches. Choose one.` : 'No clear match. Choose one.' };
  });
}

// Explicit choices win; otherwise only confident suggestions apply. Unmapped means held.
export function resolveMapping(suggestions, choices = {}) {
  return Object.fromEntries(suggestions.map(s => [s.account, Object.hasOwn(choices, s.account) ? choices[s.account] : s.confident ? s.key : null]));
}

const isMove = r => r.kind === 'move' || /transfer|credit card payment|card settlement|loan payment/i.test(r.category ?? '');
const order = (a, b) => a.date.localeCompare(b.date) || String(a.id ?? '').localeCompare(String(b.id ?? '')) || cents(a.value) - cents(b.value);

function opening(data, purpose) {
  const saved = data.ledger?.balances?.[purpose];
  if (saved && Number.isFinite(saved.value)) return { value: saved.value, date: saved.date, source: saved.source ?? 'Statement' };
  const entry = registry(data).entries.find(e => e.name === purpose);
  return entry && Number.isFinite(entry.value) ? { value: entry.value, date: entry.date, source: entry.source } : null;
}

// Pair feed rows with rows already in the household's history. A pair is made only when both
// sides point at each other and at nothing else; otherwise both wait for review. Once a history
// row is confidently paired it is off the table, so a feed row left with no candidates is new.
function pairRows(feedRows, historyRows) {
  const near = (f, h) => cents(f.value) === cents(h.value) && Math.abs(days(f.date, h.date)) <= MATCH_DAYS;
  const best = (row, cands) => {
    if (cands.length === 1) return cands[0];
    const scored = cands.map(c => [similarity(row.description, c.description), c]).sort((a, b) => b[0] - a[0]);
    return scored.length > 1 && scored[0][0] >= 0.5 && scored[1][0] <= 0.25 ? scored[0][1] : null;
  };
  const pairs = new Map(), taken = new Set();
  for (let changed = true; changed;) {
    changed = false;
    const openFeed = feedRows.filter(f => !pairs.has(f)), openHistory = historyRows.filter(h => !taken.has(h));
    for (const f of openFeed) {
      const cands = openHistory.filter(h => !taken.has(h) && near(f, h));
      const h = cands.length && best(f, cands);
      if (!h) continue;
      const back = best(h, openFeed.filter(g => !pairs.has(g) && near(g, h)));
      if (back === f) { pairs.set(f, h); taken.add(h); changed = true; }
    }
  }
  const held = new Map();
  for (const f of feedRows) {
    if (pairs.has(f)) continue;
    const left = historyRows.filter(h => !taken.has(h) && near(f, h)).length;
    if (left) held.set(f, left);
  }
  return { pairs, held };
}

export function previewReconciliation({ data, feed, mapping }) {
  const targets = new Map(mappingTargets(data).map(t => [t.key, t]));
  const accounts = new Map(feed.accounts.map(a => [a.id, a]));
  const ledgerRows = (data.ledger?.rows ?? []).filter(r => !r.archived);
  const approvedIds = new Set(ledgerRows.filter(r => r.id).map(r => r.id));
  const rows = { added: [], matched: [], held: [], pending: [], excluded: [] };
  const describe = (f, extra) => ({ id: f.id, account: f.account, accountName: accounts.get(f.account)?.name ?? f.account,
    date: f.date, value: f.value, description: f.description ?? null, category: f.category ?? null, move: isMove(f), ...extra });

  // Pending rows never count. A pending row replaced by its posted version just disappears.
  const replaced = new Set(feed.rows.filter(r => !r.pending && r.pendingId).map(r => r.pendingId));
  const posted = [];
  for (const r of [...feed.rows].sort(order)) {
    if (r.pending) { if (!replaced.has(r.id)) rows.pending.push(describe(r, { reason: 'Pending at the bank. Not counted until it posts.' })); }
    else posted.push(r);
  }

  const byTarget = new Map();
  for (const r of posted) {
    const key = mapping[r.account];
    if (key === EXCLUDE) { rows.excluded.push(describe(r, { reason: 'Account excluded. It stays linked.' })); continue; }
    const target = key && targets.get(key);
    if (!target) { rows.held.push(describe(r, { reason: 'Account needs a mapping.' })); continue; }
    if (target.kind === 'loan') { rows.held.push(describe(r, { target: target.label, reason: 'Loan activity is shown, not applied. The loan balance comes from your records.' })); continue; }
    if (!byTarget.has(key)) byTarget.set(key, []);
    byTarget.get(key).push(r);
  }

  const summaries = [];
  for (const [key, feedRows] of byTarget) {
    const target = targets.get(key);
    const history = ledgerRows.filter(r => r.name === target.purpose).sort(order);
    const fresh = [];
    for (const f of feedRows) {
      if (approvedIds.has(f.id)) rows.matched.push(describe(f, { target: target.label, reason: 'Already approved in the ledger.' }));
      else fresh.push(f);
    }
    const { pairs, held } = pairRows(fresh, history.filter(h => h.source !== 'Plaid'));
    const added = [];
    for (const f of fresh) {
      if (pairs.has(f)) {
        const h = pairs.get(f);
        rows.matched.push(describe(f, { target: target.label, reason: `Matches ${h.source ?? 'history'} ${h.date}${h.description ? ' · ' + h.description : ''}.` }));
      } else if (held.has(f)) {
        rows.held.push(describe(f, { target: target.label, reason: `${held.get(f)} possible matches in history. Not merged.` }));
      } else {
        added.push(f);
        rows.added.push(describe(f, { target: target.label, reason: 'New. Not in history.' }));
      }
    }

    const open = opening(data, target.purpose);
    const owed = target.kind === 'card';
    const counted = [...history, ...added].filter(r => open?.date && r.date >= open.date);
    const roll = open ? counted.reduce((c, r) => c + (owed ? 1 : -1) * cents(r.value), cents(open.value)) : null;
    const linked = feed.accounts.filter(a => mapping[a.id] === key);
    const providerKnown = linked.length && linked.every(a => Number.isFinite(a.current));
    const provider = providerKnown ? linked.reduce((c, a) => c + cents(a.current), 0) : null;
    const feedDates = feedRows.map(r => r.date).sort();
    const historyDates = history.map(r => r.date).sort();
    const feedStart = feedDates[0] ?? null;
    const coveredUntil = [open?.date ? shift(open.date, -1) : null, historyDates.at(-1)].filter(Boolean).sort().at(-1);
    const gap = feedStart && coveredUntil && days(coveredUntil, feedStart) > 1 ? { from: shift(coveredUntil, 1), to: shift(feedStart, -1) } : null;
    summaries.push({
      key, label: target.label, owed,
      accounts: linked.map(a => ({ id: a.id, name: a.name, current: a.current, asOf: a.asOf ?? null })),
      current: open ? { value: open.value, date: open.date, source: open.source } : null,
      proposed: roll == null ? null : money(roll),
      provider: provider == null ? null : money(provider),
      providerAsOf: linked.map(a => a.asOf).filter(Boolean).sort()[0] ?? null,
      unexplained: roll == null || provider == null ? null : money(provider - roll),
      feedDates: feedStart ? { from: feedStart, to: feedDates.at(-1) } : null,
      historyDates: historyDates.length ? { from: historyDates[0], to: historyDates.at(-1) } : null,
      missingBackfill: gap,
      heldRows: rows.held.filter(r => r.target === target.label).length,
      note: !open ? 'No opening balance recorded. Proposed balance unavailable.' : null,
    });
  }

  // Loans: compare the recorded balance with the bank's, nothing more.
  for (const a of feed.accounts) {
    const target = targets.get(mapping[a.id]);
    if (target?.kind !== 'loan') continue;
    summaries.push({ key: target.key, label: target.label, owed: true, loan: true,
      accounts: [{ id: a.id, name: a.name, current: a.current, asOf: a.asOf ?? null }],
      current: Number.isFinite(target.balance) ? { value: target.balance, date: data.asOf ?? null, source: 'Your records' } : null,
      proposed: Number.isFinite(target.balance) ? target.balance : null,
      provider: Number.isFinite(a.current) ? a.current : null, providerAsOf: a.asOf ?? null,
      unexplained: Number.isFinite(target.balance) && Number.isFinite(a.current) ? money(cents(a.current) - cents(target.balance)) : null,
      note: 'Loan balance stays as recorded. Bank activity is not used to estimate payoff.' });
  }

  for (const list of Object.values(rows)) list.sort(order);
  summaries.sort((a, b) => a.label.localeCompare(b.label));
  // Spending: purchases that would count after import (history plus added), never moves.
  const countedSpending = [...byTarget.keys()].flatMap(key => {
    const t = targets.get(key), open = opening(data, t.purpose);
    const hist = ledgerRows.filter(r => r.name === t.purpose && (!open?.date || r.date >= open.date));
    const add = rows.added.filter(r => r.target === t.label);
    return [...hist, ...add].filter(r => !isMove(r));
  });
  const spending = money(countedSpending.reduce((c, r) => c + cents(r.value), 0));
  const unmapped = feed.accounts.filter(a => !mapping[a.id]).map(a => a.id);
  return { summaries, rows, spending, unmapped,
    counts: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.length])),
    readyForReview: unmapped.length === 0 && rows.held.length === 0 };
}
