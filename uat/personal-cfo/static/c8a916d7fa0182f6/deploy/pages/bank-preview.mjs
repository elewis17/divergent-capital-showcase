// Read-only reconciliation preview for Connect Bank (task #174).
// Shows what an import would do. Nothing here approves an import or changes balances,
// the dashboard or DealStack. "Save mapping" stores only which account goes where.
import { EXCLUDE, mappingTargets, previewReconciliation, resolveMapping, suggestMapping } from '../../src/bank-reconcile.mjs';
import { formatMoney } from '../../src/format.mjs';
import { budgetFor, budgetNames, rowKey } from '../../src/merchant-rules.mjs';

const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const cash = n => n == null ? 'Unavailable' : formatMoney(n, { statement: true });
const span = r => r ? (r.from === r.to ? r.from : `${r.from} to ${r.to}`) : 'None';

export function mountBankPreview(host, data, feed, { saveMapping, saveBudgets, sample = false } = {}) {
  const saved = data.ledger?.bankAccountMap ?? {};
  const suggestions = suggestMapping(feed.accounts, data, saved);
  const targets = mappingTargets(data);
  const choices = sample ? { ...(sample.choices ?? {}) } : {};
  const rules = data.ledger?.merchantRules ?? sample?.rules ?? {};
  const overrides = { ...(data.ledger?.categoryOverrides ?? {}) };
  const names = budgetNames(data);
  let budgetsChanged = false;
  const panel = el('section', null, 'panel bank-preview');
  panel.setAttribute('aria-label', 'Bank reconciliation preview');
  const status = el('p');
  status.setAttribute('role', 'status');
  const body = el('div');
  host.replaceChildren(panel);

  function render() {
    const mapping = resolveMapping(suggestions, choices);
    const preview = previewReconciliation({ data, feed, mapping });
    body.replaceChildren();

    body.append(el('h3', 'Linked accounts'));
    body.append(el('p', 'Match each account to one you already track, or exclude it. Excluding keeps it linked. Uncertain matches stay unmapped and their rows are held.', 'muted'));
    for (const s of suggestions) {
      const account = feed.accounts.find(a => a.id === s.account);
      const label = el('label', `${account.name} · ${cash(account.current)}${account.asOf ? ' · as of ' + account.asOf.slice(0, 10) : ''}`);
      const pick = el('select');
      pick.append(new Option(s.confident ? 'Needs review' : `Needs review · ${s.reason}`, ''));
      const group = (name, list) => {
        if (!list.length) return;
        const og = document.createElement('optgroup');
        og.label = name;
        for (const t of list) og.append(new Option(t.label + (t.key === s.key ? ' · suggested' : ''), t.key));
        pick.append(og);
      };
      group(s.type === 'loan' ? 'Recorded loans' : 'Accounts', targets.filter(t => (s.type === 'loan') === (t.kind === 'loan')));
      pick.append(new Option('Exclude · keep linked', EXCLUDE));
      pick.value = mapping[s.account] ?? '';
      pick.onchange = () => { choices[s.account] = pick.value || null; render(); };
      label.append(pick);
      body.append(label);
    }

    body.append(el('h3', 'Balances'));
    for (const s of preview.summaries) {
      const card = el('div', null, 'bank-preview-account');
      card.append(el('h4', s.label + (s.owed ? ' · amount owed' : '')));
      const facts = [
        ['Current', s.current ? `${cash(s.current.value)} · ${s.current.date ?? 'date unknown'} · ${s.current.source}` : 'No opening balance recorded'],
        ['Proposed', s.loan ? `${cash(s.proposed)} · stays as recorded` : cash(s.proposed)],
        ['Bank says', `${cash(s.provider)}${s.providerAsOf ? ' · as of ' + s.providerAsOf.slice(0, 10) : ''}`],
        ['Unexplained difference', s.unexplained == null ? 'Unavailable' : s.unexplained === 0 ? 'None' : cash(s.unexplained)],
      ];
      if (!s.loan) facts.push(['Bank activity dates', span(s.feedDates)], ['History dates', span(s.historyDates)],
        ['Missing backfill', s.missingBackfill ? span(s.missingBackfill) : 'None']);
      const list = el('dl');
      for (const [k, v] of facts) list.append(el('dt', k), el('dd', v));
      card.append(list);
      if (s.note) card.append(el('p', s.note, 'muted'));
      if (s.heldRows) card.append(el('p', `${s.heldRows} held row${s.heldRows === 1 ? '' : 's'} not counted until reviewed.`, 'muted'));
      body.append(card);
    }

    body.append(el('h3', 'Transactions'));
    body.append(el('p', `Purchases after import: ${cash(preview.spending)}. Card payments and transfers are moves, not spending.`));
    const groups = [['added', 'Would be added'], ['matched', 'Already recorded · matched'], ['held', 'Held for your review'], ['pending', 'Pending at the bank · not counted'], ['excluded', 'From excluded accounts']];
    for (const [key, title] of groups) {
      const rows = preview.rows[key];
      const details = el('details');
      if (key === 'held' && rows.length) details.open = true;
      details.append(el('summary', `${title} · ${rows.length}`));
      for (const r of rows) {
        const line = el('p', `${r.date} · ${r.accountName} · ${r.description ?? 'No description'} · ${cash(r.value)}${r.move ? ' · move' : ''}`);
        line.append(el('small', ' ' + r.reason, 'muted'));
        details.append(line);
        if (key === 'excluded' || key === 'pending' || r.move) continue;
        // Proposed budget (#181): your choice, then the merchant rule, otherwise review.
        const b = budgetFor(r, { rules, overrides });
        const label = el('label', b.budget ? `Budget · ${b.budget} (${b.source === 'override' ? 'your choice' : 'rule'})` : `Budget · uncategorized, ${b.reason.toLowerCase()}`, 'muted');
        const pick = el('select');
        pick.setAttribute('aria-label', `Budget for ${r.description ?? 'this transaction'} on ${r.date}`);
        pick.append(new Option(b.source === 'rule' ? `Use rule · ${b.budget}` : 'Leave for review', ''));
        for (const n of names) pick.append(new Option(n, n, false, overrides[rowKey(r)] === n));
        pick.onchange = () => { if (pick.value) overrides[rowKey(r)] = pick.value; else delete overrides[rowKey(r)]; budgetsChanged = true; render(); };
        label.append(pick);
        details.append(label);
      }
      body.append(details);
    }
    status.textContent = preview.readyForReview
      ? 'Every account is mapped and nothing is held. Approving an import is a separate step.'
      : `${preview.unmapped.length} account${preview.unmapped.length === 1 ? '' : 's'} to map · ${preview.rows.held.length} row${preview.rows.held.length === 1 ? '' : 's'} held. Nothing has changed.`;
  }

  panel.append(el('h2', sample ? 'Reconciliation preview · fictional example' : 'Reconciliation preview'),
    el('p', 'Read only. Nothing is imported and your dashboard, ledger and DealStack stay as they are.', 'muted'), status, body);
  const actions = el('div', null, 'bank-preview-actions');
  if (saveMapping && !sample) {
    const save = el('button', 'Save mapping');
    save.type = 'button';
    save.className = 'btn';
    save.onclick = async () => {
      save.disabled = true;
      const map = { ...saved };
      for (const s of suggestions) if (Object.hasOwn(choices, s.account)) { if (choices[s.account]) map[s.account] = choices[s.account]; else delete map[s.account]; }
      status.textContent = (await saveMapping(map)) ? 'Could not save the mapping. Reload and try again.' : 'Mapping saved. No balances changed.';
      save.disabled = false;
    };
    actions.append(save);
  }
  if (saveBudgets && !sample) {
    const keep = el('button', 'Save budget choices');
    keep.type = 'button';
    keep.className = 'btn';
    keep.onclick = async () => {
      if (!budgetsChanged) { status.textContent = 'No budget changes to save.'; return; }
      keep.disabled = true;
      status.textContent = (await saveBudgets({ ...overrides })) ? 'Could not save budget choices. Reload and try again.' : 'Budget choices saved. No balances changed.';
      keep.disabled = false;
    };
    actions.append(keep);
  }
  const discard = el('button', 'Discard preview');
  discard.type = 'button';
  discard.className = 'btn';
  discard.onclick = () => { host.replaceChildren(el('p', 'Preview discarded. Nothing changed.', 'muted')); };
  actions.append(discard);
  panel.append(actions);
  render();
}
