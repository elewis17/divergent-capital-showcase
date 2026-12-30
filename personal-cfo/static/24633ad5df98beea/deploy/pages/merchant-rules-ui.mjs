// Editable merchant-to-budget rules in Inputs (task #181). Saving stores only the rules.
import { budgetNames, merchantKey, seedRules } from '../../src/merchant-rules.mjs';
import { cleanCategory, isRawCode } from '../../src/categories.mjs';

const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};

function budgetSelect(names, value, label) {
  const pick = el('select');
  pick.setAttribute('aria-label', label);
  pick.append(new Option('Choose a budget', ''));
  for (const n of names) pick.append(new Option(n, n, false, n === value));
  if (value && !names.includes(value) && !isRawCode(value)) pick.append(new Option(value, value, false, true));
  return pick;
}

export function mountMerchantRules(container, data, stub) {
  const panel = el('details', null, 'merchant-rules');
  panel.append(el('summary', 'Merchant rules · which budget each merchant counts toward'));
  const status = el('p');
  status.setAttribute('role', 'status');
  const body = el('div');
  panel.append(el('p', 'A rule files every transaction from a merchant under one budget. A choice you make on a single transaction wins over its rule. Merchants without a rule stay uncategorized for review.', 'muted'), status, body);
  container.append(panel);

  const names = budgetNames(data);
  const draft = { ...(data.ledger?.merchantRules ?? {}) };
  const { rules: seeded, mixed } = seedRules(data.ledger?.rows ?? []);
  let dirty = false;
  // Rules saved earlier against raw Plaid codes move to the approved category, or are dropped
  // when the code has no approved home. Saving makes it stick (#289).
  let remapped = 0, dropped = 0;
  for (const [m, b] of Object.entries(draft)) {
    const target = typeof b === 'string' ? b : b?.category;
    if (!isRawCode(target)) continue;
    const clean = cleanCategory(target);
    if (clean) { draft[m] = typeof b === 'string' ? clean : { ...b, category: clean }; remapped++; } else { delete draft[m]; dropped++; }
    dirty = true;
  }

  function render() {
    body.replaceChildren();
    if (remapped || dropped) body.append(el('p', `${remapped} rule${remapped === 1 ? '' : 's'} moved from bank codes to approved categories, ${dropped} removed with no approved match. Save rules to keep this.`, 'muted'));
    const suggestions = Object.entries(seeded).filter(([m]) => !(m in draft));
    if (suggestions.length) {
      const box = el('div', null, 'merchant-rules-suggest');
      box.append(el('h4', `Suggested from Rocket Money · ${suggestions.length}`),
        el('p', 'These merchants were always filed under one category.', 'muted'));
      for (const [m, b] of suggestions.slice(0, 50)) box.append(el('p', `${m} → ${b}`));
      if (suggestions.length > 50) box.append(el('p', `…and ${suggestions.length - 50} more`, 'muted'));
      const take = el('button', `Add all ${suggestions.length} suggested rules`);
      take.type = 'button'; take.className = 'btn';
      take.onclick = () => { for (const [m, b] of suggestions) draft[m] = b; dirty = true; render(); };
      box.append(take);
      body.append(box);
    }
    const undecided = mixed.filter(x => !(x.merchant in draft));
    if (undecided.length) {
      body.append(el('h4', `Needs your choice · ${undecided.length}`),
        el('p', 'Rocket Money filed these merchants more than one way, so no rule was guessed.', 'muted'));
      for (const x of undecided.slice(0, 50)) {
        const label = el('label', `${x.merchant} · was ${x.categories.join(', ')}`);
        const pick = budgetSelect(names, '', `Budget for ${x.merchant}`);
        pick.onchange = () => { if (pick.value) { draft[x.merchant] = pick.value; dirty = true; render(); } };
        label.append(pick);
        body.append(label);
      }
    }
    const entries = Object.entries(draft).sort(([a], [b]) => a.localeCompare(b));
    body.append(el('h4', `Your rules · ${entries.length}`));
    for (const [m, b] of entries) {
      const row = el('div', null, 'merchant-rule');
      const label = el('label', m);
      const pick = budgetSelect(names, typeof b === 'string' ? b : b?.category, `Budget for ${m}`);
      pick.onchange = () => { if (pick.value) draft[m] = typeof b === 'string' ? pick.value : {...b,category:pick.value}; else delete draft[m]; dirty = true; render(); };
      const remove = el('button', 'Remove');
      remove.type = 'button'; remove.className = 'btn';
      remove.setAttribute('aria-label', `Remove rule for ${m}`);
      remove.onclick = () => { delete draft[m]; dirty = true; render(); };
      label.append(pick);
      row.append(label, remove);
      body.append(row);
    }
    const add = el('div', null, 'merchant-rule-add');
    const merchant = el('input');
    merchant.type = 'text'; merchant.placeholder = 'Merchant name'; merchant.setAttribute('aria-label', 'Merchant name for a new rule');
    const pick = budgetSelect(names, '', 'Budget for the new rule');
    const addButton = el('button', 'Add rule');
    addButton.type = 'button'; addButton.className = 'btn';
    const updateAdd=()=>{addButton.disabled=!merchantKey(merchant.value)||!pick.value;};
    merchant.addEventListener('input',updateAdd);pick.addEventListener('change',updateAdd);updateAdd();
    addButton.onclick = () => {
      const key = merchantKey(merchant.value);
      if (!key || !pick.value) { status.textContent = 'Enter a merchant name and choose a budget.'; return; }
      const old=draft[key];
      if((typeof old==='string'?old:old?.category)===pick.value)return;
      draft[key] = old&&typeof old==='object'?{...old,category:pick.value}:pick.value; dirty = true; render();
    };
    add.append(merchant, pick, addButton);
    body.append(add);
    const save = el('button', 'Save rules');
    save.type = 'button'; save.className = 'btn primary'; save.disabled = !dirty;
    save.onclick = async () => {
      save.disabled = true;
      const failed = await stub.saveLedger({ ...stub.data().ledger, merchantRules: { ...draft } });
      status.textContent = failed ? 'Could not save rules. Reload and try again.' : 'Rules saved. Balances and history are unchanged.';
      if (!failed) dirty = false;
      save.disabled = !dirty;
    };
    body.append(save);
  }
  render();
}
