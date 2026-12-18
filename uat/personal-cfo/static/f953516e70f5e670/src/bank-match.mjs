// Matching bank rows to rows the household already has (Rocket Money, statements). Shared by the
// reconciliation preview and the approval itself, so what the preview promises is what saves (#278).
const DAY = 86400000;
export const MATCH_DAYS = 3;
const cents = n => Math.round(n * 100);
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const STOP = new Set(['the', 'and', 'pos', 'purchase', 'payment', 'debit', 'credit', 'card', 'ach', 'online', 'store', 'inc', 'llc', 'com', 'www', 'account', 'checking', 'savings']);

const tokens = s => String(s ?? '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(t => t.length >= 3 && !STOP.has(t));
// How alike two descriptions are, 0 to 1. Tokens count as shared when they share a 4-letter prefix.
export function similarity(a, b) {
  const x = tokens(a), y = tokens(b);
  if (!x.length || !y.length) return 0;
  const shared = x.filter(t => y.some(u => t === u || (t.length >= 4 && u.length >= 4 && t.slice(0, 4) === u.slice(0, 4)))).length;
  return shared / Math.max(x.length, y.length);
}

// Pair feed rows with rows already in the household's history. A pair is made only when both
// sides point at each other and at nothing else; otherwise both wait for review. Once a history
// row is confidently paired it is off the table, so a feed row left with no candidates is new.
export function pairRows(feedRows, historyRows) {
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
