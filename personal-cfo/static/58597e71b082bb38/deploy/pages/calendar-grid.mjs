// Task #243: a real month calendar (wireframe 3.9). Days with money in or out get a mark;
// each marked day lists what happened below the grid. Posted rows come from the imported
// ledger. "Expected" rows are only repeats of something that posted in at least two of the
// last three months, placed on the day it last posted. They are estimates and say so.
import { formatMoney } from '../../src/format.mjs';
import { HOUSEHOLD, tagFor, retirementPosting } from '../../src/money.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const monthOf = date => String(date).slice(0, 7);
const shift = (month, n) => { const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const daysIn = month => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const weekday = date => new Date(date + 'T00:00:00Z').getUTCDay();
const longMonth = month => new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(month + '-01T00:00:00Z'));
const dayLabel = date => new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));
const key = text => String(text ?? '').toLowerCase().replace(/[#*\d]+/g, ' ').replace(/\s+/g, ' ').trim();
const compact = v => { const a = Math.abs(v), sign = v < 0 ? '−' : '+'; return sign + (a >= 1000 ? '$' + (a / 1000).toFixed(a >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : '$' + Math.round(a)); };
const pad = n => String(n).padStart(2, '0');

// Money in is positive here (the ledger stores money out as positive). Transfers are skipped:
// they move money between your own accounts and are neither income nor spending.
export function calendarItems(data, month, today) {
  const rows = (data?.ledger?.rows ?? []).filter(r => /^\d{4}-\d\d-\d\d/.test(r.date ?? '') && Number.isFinite(Number(r.value)))
    .filter(r => {
      if(r.pending||r.kind==='balance'||retirementPosting(r,data))return false;
      const tag=tagFor(r,data);
      return !tag.nonCash&&!tag.unmatchedLoan&&!['move','hidden'].includes(tag.source);
    });
  // Muse finding #266-6: rental rows name their property, so two rentals' mortgages don't look doubled.
  const where = r => { const b = tagFor(r, data).budget; return b && b !== HOUSEHOLD ? ' · ' + b : ''; };
  const item = (r, expected = false, date = r.date.slice(0, 10)) => ({ date, label: (r.description || r.category || 'Unnamed') + where(r), amount: -Number(r.value), expected, key: key(r.description) + where(r) });
  const posted = rows.filter(r => monthOf(r.date) === month).map(r => item(r));
  const expected = [];
  if (today && month >= monthOf(today)) {
    const history = [1, 2, 3].map(n => shift(month, -n));
    const groups = new Map();
    for (const r of rows) {
      const m = monthOf(r.date);
      if (!history.includes(m) || !key(r.description)) continue;
      const g = groups.get(key(r.description)) ?? { months: new Set(), last: null };
      g.months.add(m);
      if (!g.last || r.date > g.last.date) g.last = r;
      groups.set(key(r.description), g);
    }
    // Each occurrence in the latest month it posted is projected to the same day this month,
    // unless the same thing already posted within three days of it (a twice-monthly paycheck
    // keeps its second date).
    for (const [k, g] of groups) {
      if (g.months.size < 2) continue;
      const latest = monthOf(g.last.date);
      for (const r of rows.filter(r => key(r.description) === k && monthOf(r.date) === latest)) {
        const day = Math.min(Number(r.date.slice(8, 10)), daysIn(month));
        const date = month + '-' + pad(day);
        if (date < today) continue;
        if (posted.some(p => p.key === key(r.description) + where(r) && Math.abs(Number(p.date.slice(8, 10)) - day) <= 3)) continue;
        expected.push(item(r, true, date));
      }
    }
  }
  for (const p of data?.flow?.payments ?? []) if (monthOf(p.date) === month && (!today || p.date >= today))
    expected.push({ date: p.date, label: p.kind === 'bonus' ? 'Bonus · confirmed' : 'Refund · confirmed', amount: p.amount, expected: true });
  return [...posted, ...expected].sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
}

export function calendarGrid(data, { month, today, url, forecastRows=[], asOf }) {
  const current = monthOf(today);
  const view = /^\d{4}-\d\d$/.test(month ?? '') ? month : current;
  const items = calendarItems(data, view, today);
  const projection=asOf && forecastRows.find(r=>shift(asOf.slice(0,7),r.month)===view);
  const quarter=Number(view.slice(-2))%3===0;
  const expected=projection && view>=current && quarter && projection.rentals?.length ?
    (Number.isFinite(projection.sweeps)?'Expected sweep · '+formatMoney(projection.sweeps):'Sweep needs closing balances') : '';

  const byDay = new Map();
  for (const i of items) { if (!byDay.has(i.date)) byDay.set(i.date, []); byDay.get(i.date).push(i); }
  const hasRows = (data?.ledger?.rows ?? []).length > 0;
  const blanks = Array.from({ length: weekday(view + '-01') }, () => '<span class="cal-day blank" aria-hidden="true"></span>');
  const days = Array.from({ length: daysIn(view) }, (_, i) => {
    const date = view + '-' + pad(i + 1), list = byDay.get(date) ?? [];
    const net = list.reduce((s, x) => s + x.amount, 0);
    const marks = (list.some(x => x.amount > 0) ? '<i class="in"></i>' : '') + (list.some(x => x.amount < 0) ? '<i class="out"></i>' : '');
    const cls = ['cal-day', date === today ? 'today' : '', list.length ? 'has' : '', list.length && list.every(x => x.expected) ? 'expected' : ''].filter(Boolean).join(' ');
    const label = dayLabel(date) + (list.length ? ', ' + list.length + (list.length === 1 ? ' item' : ' items') : '');
    const inner = '<b>' + (i + 1) + '</b>' + (list.length ? '<span class="cal-marks">' + marks + '</span><small>' + escape(compact(net)) + '</small>' : '');
    if(expected && i+1===daysIn(view))return '<a class="cal-day has expected" href="#month-end" aria-label="'+escape(label+' · '+expected)+'">'+inner+'<small>Sweep</small></a>';
    return list.length ? '<a class="' + cls + '" href="#d-' + date + '" aria-label="' + escape(label) + '">' + inner + '</a>'
      : '<span class="' + cls + '" aria-label="' + escape(label) + '">' + inner + '</span>';
  });
  const shown = v => Math.round(v * 100) === 0 ? '$0 · verified none' : formatMoney(v);
  // Muse finding #266-5: totals add the amounts as listed (whole dollars), so they always match.
  const sum = test => items.filter(test).reduce((s, x) => s + Math.round(x.amount), 0);
  const totals = !hasRows ? '' : '<div class="cal-totals"><div><span>Money in</span><b>' + escape(shown(sum(x => !x.expected && x.amount > 0))) + '</b></div>' +
    '<div><span>Money out</span><b>' + escape(shown(-sum(x => !x.expected && x.amount < 0))) + '</b></div>' +
    (items.some(x => x.expected) ? '<div><span>Expected net, rest of month</span><b>' + escape(formatMoney(sum(x => x.expected))) + '</b></div>' : '') + '</div>';
  const nav = '<div class="cal-head"><a href="' + url('/calendar?m=' + shift(view, -1)) + '" aria-label="Previous month">‹</a><h2>' + escape(longMonth(view)) +
    '</h2>' + (view < shift(current, forecastRows.length>12?59:12) ? '<a href="' + url('/calendar?m=' + shift(view, 1)) + '" aria-label="Next month">›</a>' : '<span></span>') + '</div>';
  const agenda = [...byDay.entries()].map(([date, list]) => '<section class="cal-agenda-day" id="d-' + date + '"><h3>' + escape(dayLabel(date)) + (date === today ? ' · Today' : '') + '</h3><ul>' +
    list.map(x => '<li class="' + (x.amount > 0 ? 'in' : 'out') + (x.expected ? ' expected' : '') + '"><span>' + escape(x.label) + (x.expected ? ' <em>Expected</em>' : '') + '</span><b>' +
      escape((x.amount > 0 ? '+' : '') + formatMoney(x.amount)) + '</b></li>').join('') + '</ul></section>').join('');
  const empty = !hasRows ? '<p class="extra">No transactions are imported yet, so the days are empty. Connect a bank or import the Rocket Money export in <a href="' + url('/inputs#ledger') + '">Settings</a>.</p>'
    : !items.length ? '<p class="extra">Nothing posted or expected this month.</p>' : '';
  return '<section class="book cal-month" id="month-calendar">' + nav +
    '<div class="cal-grid" role="grid" aria-label="' + escape(longMonth(view)) + '">' + ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(d => '<span class="cal-dow" aria-hidden="true">' + d + '</span>').join('') +
    blanks.join('') + days.join('') + '</div>' + totals +
    (expected ? '<div class="month-end" id="month-end">'+escape(expected)+' · internal transfer'+(byDay.has(view+'-'+daysIn(view))?' <a href="#d-'+view+'-'+daysIn(view)+'">Day activity</a>':'')+'</div>':'') +

    '<p class="extra cal-key"><i class="in"></i> Money in <i class="out"></i> Money out · Dashed days are expected, based on what repeated in at least two of the last three months. Transfers between your accounts are left out.</p>' +
    empty + '<div class="cal-agenda">' + agenda + '</div></section>';
}
