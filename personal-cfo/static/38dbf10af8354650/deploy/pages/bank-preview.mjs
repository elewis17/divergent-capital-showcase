// Read-only reconciliation preview for Connect Bank (task #174).
// Shows what an import would do. Nothing here approves an import or changes balances,
// the dashboard or DealStack. "Save mapping" stores only which account goes where.
import { EXCLUDE, mappingTargets, previewReconciliation, resolveMapping, suggestMapping, reviewMapping, importMapping } from '../../src/bank-reconcile.mjs';
import { formatMoney } from '../../src/format.mjs';
import { tagFor } from '../../src/money.mjs';

const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const cash = n => n == null ? 'Unavailable' : formatMoney(n, { statement: true });
const span = r => r ? (r.from === r.to ? r.from : `${r.from} to ${r.to}`) : 'None';

export function mountBankPreview(host, data, feed, { saveMapping, saveBudgets, sample = false, unified = false, initialChoices, onChoices, onApprove, onDiscard } = {}) {
  const saved = data.ledger?.bankAccountMap ?? {};
  const suggestions = suggestMapping(feed.accounts, data, unified ? reviewMapping(data,feed) : saved);
  const targets = mappingTargets(data);
  const choices = unified ? {...reviewMapping(data,feed),...initialChoices} : sample ? { ...(sample.choices ?? {}) } : {};
  const panel = el('section', null, 'panel bank-preview');
  panel.setAttribute('aria-label', 'Bank reconciliation preview');
  const status = el('p');
  status.setAttribute('role', 'status');
  const body = el('div');
  const approval=el('div');
  approval.className='bank-preview-approval';
  host.replaceChildren(panel);

  let review;
  function render() {
    const mapping = resolveMapping(suggestions, choices);
    const preview = previewReconciliation({ data, feed, mapping });
    body.replaceChildren();

    body.append(el('h3', 'Linked accounts'));
    body.append(el('p', unified ? 'Confirm one import purpose for each account. Loan and exclusion choices are for comparison only; they cannot be approved as imports. Uncertain matches are held.' : 'Match each account to one you already track, or exclude it. Excluding keeps it linked. Uncertain matches stay unmapped and their rows are held.', 'muted'));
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
      if(unified){group('Import purposes',targets.filter(t=>t.kind!=='loan'));group('Recorded loans · comparison only',targets.filter(t=>t.kind==='loan'));}
      else group(s.type === 'loan' ? 'Recorded loans' : 'Accounts', targets.filter(t => (s.type === 'loan') === (t.kind === 'loan')));
      pick.append(new Option('Exclude · keep linked', EXCLUDE));
      pick.value = mapping[s.account] ?? '';
      pick.onchange = () => { choices[s.account] = pick.value || null; approval.replaceChildren(); onChoices?.({...choices}); render(); };
      label.append(pick);
      body.append(label);
    }

    if(unified&&feed.accounts.some(a=>saved[a.id]&&data.ledger?.bankMapping?.[a.id]&&saved[a.id]!=='purpose:'+data.ledger.bankMapping[a.id]))body.append(el('p','A previous preview choice differs from an approved import purpose. The approved purpose is shown; review before changing it.','muted'));
    if(unified&&review){try{importMapping(data,feed,mapping);review.disabled=false;}catch{review.disabled=true;}}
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
    // One queue (#292): categories apply automatically on import. Anything left goes to
    // Transactions → Need you, so nothing gets categorized twice.
    const tagData = { ...data, ledger: { ...data.ledger, rows: [] } };
    const needs = preview.rows.added.filter(r => !r.move && tagFor({ ...r, kind: 'review' }, tagData).source === 'review').length;
    const note = el('p', `Categories apply automatically after import. ${needs ? needs + (needs === 1 ? ' new transaction' : ' new transactions') + ' will need a tag in ' : 'Nothing new should need a tag. Check '}`);
    const go = el('a', 'Transactions → Need you'); go.href = (document.documentElement?.dataset?.basePath || './')+'transactions/?view=review'; note.append(go, document.createTextNode('.'));
    body.append(note);
    // #304: Settings shows counts only. Transaction detail lives in Transactions.
    // Held rows stay listed because they block approval until they're sorted out.
    const groups = [['added', 'would be added'], ['matched', 'already recorded'], ['held', 'held'], ['pending', 'pending at the bank'], ['excluded', 'from excluded accounts']];
    body.append(el('p', groups.map(([key, title]) => preview.rows[key].length + ' ' + title).join(' · ')));
    if (preview.rows.held.length) {
      const details = el('details'); details.open = true;
      details.append(el('summary', `Held for your review · ${preview.rows.held.length}`));
      for (const r of preview.rows.held) {
        const line = el('p', `${r.date} · ${r.accountName} · `);
        const what = el('span', r.description ?? 'No description'); what.setAttribute('data-verbatim', '');
        line.append(what, document.createTextNode(` · ${cash(r.value)}`));
        line.append(el('small', ' ' + r.reason, 'muted'));
        details.append(line);
      }
      body.append(details);
    }
    status.textContent = unified ? (()=>{try{importMapping(data,feed,mapping);return preview.readyForReview?'Every import purpose is selected. Review bank changes before approval.':preview.unmapped.length+' accounts to map · '+preview.rows.held.length+' rows held for review.';}catch(error){return error.message;}})() : preview.readyForReview
      ? 'Every account is mapped and nothing is held. Approving an import is a separate step.'
      : `${preview.unmapped.length} account${preview.unmapped.length === 1 ? '' : 's'} to map · ${preview.rows.held.length} row${preview.rows.held.length === 1 ? '' : 's'} held. Nothing has changed.`;
  }

  panel.append(el('h2', sample ? 'Reconciliation preview · fictional example' : 'Reconciliation preview'),
    el('p', 'Read only. Nothing is imported and your dashboard, ledger and DealStack stay as they are.', 'muted'), status, body);
  const actions = el('div', null, 'bank-preview-actions');
  if(unified&&onApprove){
    review=el('button','Review bank changes');review.type='button';review.className='btn primary';
    review.onclick=()=>{approval.replaceChildren();try{onApprove(importMapping(data,feed,resolveMapping(suggestions,choices)),approval);}catch(error){status.textContent=error.message;}};
    actions.append(review);
  }
  if (saveMapping && !sample && !unified) {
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
  const discard = el('button', 'Discard preview');
  discard.type = 'button';
  discard.className = 'btn';
  discard.onclick = () => { onDiscard?.(); host.replaceChildren(el('p', 'Preview discarded. Nothing changed.', 'muted')); };
  actions.append(discard);
  panel.append(actions,approval);
  render();
}
