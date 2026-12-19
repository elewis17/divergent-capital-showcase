import { cleanCategory, isRawCode } from './categories.mjs';
// Merchant-to-budget rules (task #181).
//
// Precedence for each transaction: a manual override for that row, then a rule for its
// merchant, otherwise uncategorized for review. Rocket Money categories seed the first rules,
// but only for merchants that were always filed one way. Plaid's own category is shown for
// context and never guessed into a budget.

const NOISE = new Set(['the', 'and', 'inc', 'llc', 'co', 'com', 'www', 'pos', 'debit', 'credit', 'card', 'purchase', 'payment', 'online', 'store', 'ach', 'sq', 'tst', 'paypal']);

// A stable key for a merchant: lowercase words, no store numbers or punctuation.
// "TRADER JOE S #552" and "Trader Joe's" both become "trader joe".
export function merchantKey(description) {
  const words = String(description ?? '').toLowerCase().replace(/'s\b/g, '').replace(/[^a-z\s]/g, ' ').split(/\s+/)
    .filter(w => w.length > 1 && !NOISE.has(w))
    // Banks drop apostrophes ("TRADER JOES"), so treat a trailing s the same either way.
    .map(w => w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
  return words.slice(0, 3).join(' ');
}

// A key for one transaction, used to remember a manual override.
export const rowKey = r => r.id ? 'id:' + r.id : ['row', r.date, r.name ?? r.account, Math.round(r.value * 100), merchantKey(r.description)].join(':');

// Suggest rules from history: one rule per merchant that Rocket Money always filed under a
// single category. Mixed history is uncertain, so it gets no rule.
export function seedRules(rows) {
  const seen = new Map();
  for (const r of rows ?? []) {
    // Suggestions only ever point at approved categories, never a raw Plaid code (#289).
    const category = cleanCategory(r.category);
    if (r.kind === 'move' || !category || !r.description) continue;
    const key = merchantKey(r.description);
    if (!key) continue;
    if (!seen.has(key)) seen.set(key, new Map());
    const counts = seen.get(key);
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  const rules = {}, mixed = [];
  for (const [key, counts] of [...seen].sort(([a], [b]) => a.localeCompare(b))) {
    if (counts.size === 1) rules[key] = [...counts.keys()][0];
    else mixed.push({ merchant: key, categories: [...counts.keys()].sort() });
  }
  return { rules, mixed };
}

export function budgetFor(row, { rules = {}, overrides = {} } = {}) {
  if (row.kind === 'move' || row.move) return { budget: null, source: 'move', reason: 'Transfers and card payments are not spending.' };
  // Money screens (task #185) may save { budget, category }; this view only needs the category.
  const name = value => typeof value === 'string' ? value : value?.category;
  const override = name(overrides[rowKey(row)]);
  if (override) return { budget: override, source: 'override', reason: 'Set by you.' };
  const key = merchantKey(row.description);
  if (key && cleanCategory(name(rules[key]))) return { budget: name(rules[key]), source: 'rule', reason: `Rule for "${key}".` };
  return { budget: null, source: 'review', reason: row.description ? 'No rule for this merchant yet.' : 'No merchant name.' };
}

// Budget names to choose from: the household's spending lines plus every Rocket Money
// category already in history and every budget a rule already uses.
export function budgetNames(data) {
  const names = new Set((data.spending ?? []).filter(s => s.review !== 'excluded').map(s => s.name));
  for (const r of data.ledger?.rows ?? []) if (r.category && r.kind !== 'move') names.add(cleanCategory(r.category));
  for (const b of Object.values(data.ledger?.merchantRules ?? {})) names.add(cleanCategory(typeof b === 'string' ? b : b?.category));
  return [...names].filter(n => n && !isRawCode(n)).sort((a, b) => a.localeCompare(b));
}
