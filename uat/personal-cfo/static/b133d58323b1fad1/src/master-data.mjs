export function masterDataTotals(records) {
  const table = id => records.sections.find(section => section.id === id)?.rows ?? [];
  const balance = id => table('position').find(row => row[0] === id)?.[2];
  const total = values => values.length && values.every(Number.isFinite) ? values.reduce((sum, value) => sum + value, 0) : null;
  const cash = total(['A01', 'A02'].map(balance));
  const financialAssets = total([cash, balance('A03'), balance('A04')]);
  const monthlyGrossRent = total(table('properties').map(row => row[3]));
  const grossCompensation = total(table('employment').filter(row => ['I01', 'I02'].includes(row[0])).map(row => row[3]));
  const annualRentalNetEstimate = table('rental-performance').find(row => row[0] === 'Estimated net rental cash flow')?.[1];
  const annualGrossRent = monthlyGrossRent == null ? null : monthlyGrossRent * 12;
  const impliedAnnualRentalCosts = annualGrossRent != null && Number.isFinite(annualRentalNetEstimate) ? annualGrossRent - annualRentalNetEstimate : null;
  const mortgage = table('mortgage').find(row => row[0] === 'L01');
  const annualEscrow = total([mortgage?.[6], mortgage?.[7]]);
  const annualPiti = Number.isFinite(mortgage?.[4]) ? mortgage[4] * 12 : null;
  const annualPrincipalInterest = annualEscrow != null && annualPiti != null && annualPiti >= annualEscrow ? annualPiti - annualEscrow : null;
  return {
    cash, financialAssets, estimatedNetWorth: total([financialAssets, balance('A05')]),
    grossCompensation, monthlyGrossRent, annualGrossRent, annualRentalNetEstimate,
    impliedAnnualRentalCosts, impliedMonthlyRentalCosts: impliedAnnualRentalCosts == null ? null : impliedAnnualRentalCosts / 12,
    monthlyRentalNetEstimate: Number.isFinite(annualRentalNetEstimate) ? annualRentalNetEstimate / 12 : null,
    annualRentByProperty: Object.fromEntries(table('properties').map(row => [row[0], Number.isFinite(row[3]) ? row[3] * 12 : null])),
    balancesByAsset: Object.fromEntries(table('position').map(row => [row[0], row[2]])),
    annualPiti, monthlyEscrow: annualEscrow == null ? null : annualEscrow / 12,
    monthlyPrincipalInterest: annualPrincipalInterest == null ? null : annualPrincipalInterest / 12, annualPrincipalInterest
  };
}

// Applies one Master Data section edit. Returns the next records, or 'bad-form' / 'stale'.
// Used by the Pages build (#20).
export function applyMasterDataEdit(saved, form) {
  const section = saved.sections.find(section => section.id === form.section);
  if (!section || !form.cell || typeof form.cell !== 'object') return 'bad-form';
  if (saved.revision !== Number(form.revision)) return 'stale';
  const rows = section.rows.map((row, rowIndex) => row.map((value, colIndex) => {
    if (colIndex === 0 && section.rowIds) return value;
    const cell = form.cell[rowIndex]?.[colIndex];
    if (cell === null) return null;
    if (section.columns[colIndex].type === 'currency' || section.columns[colIndex].type === 'number') {
      if (!Number.isFinite(cell) || Math.abs(cell) > Number.MAX_SAFE_INTEGER) throw new Error('Invalid amount');
      return cell;
    }
    if (typeof cell !== 'string' || cell.length > 500) throw new Error('Invalid text');
    return cell.trim();
  }));
  return { effectiveDate: saved.effectiveDate, sections: saved.sections.map(item => item === section ? { ...item, rows } : item) };
}

// Master Data feeds the forecast (#95). When an Inputs field is still blank after saved Inputs and the
// private settings, fill it from saved Master Data at load time. Saved Inputs always win. Every filled
// value is an estimate with source "Master Data <effective date>", listed in Data Confidence.
// Rows are matched by section and ID where the layout is fixed (position, mortgage L01, accounts) and
// by their label where it isn't (take-home, spending, horizon, inflation, contribution, transfer).
const blank = value => value == null || value === '' || (Array.isArray(value) && value.length === 0);
const finiteCell = value => Number.isFinite(value) ? value : null;
const nonNegative = value => Number.isFinite(value) && value >= 0;
const textOf = row => row.filter(cell => typeof cell === 'string').join(' ');

// "3%" → 0.03, "30 years" → 360 (with months), "360" → 360, 0.03 → 0.03.
function parseValue(value, kind) {
  if (Number.isFinite(value)) return kind === 'rate' && Math.abs(value) > 1 ? value / 100 : value;
  if (typeof value !== 'string') return null;
  const match = value.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  if (!match) return null;
  const number = Number(match[0]);
  if (kind === 'rate') return /%/.test(value) || Math.abs(number) > 1 ? number / 100 : number;
  if (kind === 'months') return /year/i.test(value) ? Math.round(number * 12) : Math.round(number);
  return number;
}

function monthlyAmount(section, row) {
  const index = pattern => section.columns.findIndex((column, i) => pattern.test(column.label) && finiteCell(row[i]) != null);
  const monthly = index(/month/i);
  if (monthly >= 0) return row[monthly];
  const annual = index(/annual|year/i);
  if (annual >= 0) return row[annual] / 12;
  const first = row.findIndex((cell, i) => i > 0 && finiteCell(cell) != null);
  return first >= 0 ? row[first] : null;
}

function find(records, pattern, ids = null) {
  for (const section of records.sections ?? []) {
    if (ids && !ids.includes(section.id)) continue;
    const row = section.rows?.find(row => pattern.test(textOf(section.rowIds ? row.slice(1) : row)));
    if (row) return { section, row };
  }
  return null;
}

// Months until a loan is paid off at its current payment, or null if the payment never covers interest.
function payoffMonths(balance, annualRate, payment) {
  if (!(balance > 0) || !(payment > 0)) return null;
  const rate = annualRate / 12;
  if (rate === 0) return Math.ceil(balance / payment);
  if (payment <= balance * rate) return null;
  return Math.ceil(-Math.log(1 - rate * balance / payment) / Math.log(1 + rate));
}

export function fillFromMasterData(data, records) {
  if (!records || !Array.isArray(records.sections)) return data;
  const effective = typeof records.effectiveDate === 'string' ? records.effectiveDate : '';
  const source = ('Master Data ' + effective).trim();
  const basis = { kind: 'estimate', source, asOf: effective };
  const filled = { ...data, basis: { ...data.basis } };
  const estimated = [];
  const fields = [];
  const note = (label, href, ...paths) => {
    estimated.push({ label, href, reason: 'Estimate from ' + source, estimated: true });
    fields.push(...paths);
  };
  const table = id => records.sections.find(section => section.id === id);
  const position = table('position')?.rows ?? [];
  const balanceOf = id => finiteCell(position.find(row => row[0] === id)?.[2]);

  if (blank(data.asOf)) {
    const start = find(records, /start/i, ['forecast'])?.row.find(cell => typeof cell === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(cell));
    if (start) { filled.asOf = start; note('Forecast start month', '/inputs#assumptions', 'asOf'); }
  }
  if (blank(data.horizon)) {
    const row = find(records, /horizon/i, ['forecast'])?.row;
    const months = row && parseValue(row.at(-1), 'months');
    if (Number.isInteger(months) && months >= 12 && months <= 1200) { filled.horizon = months; note('Forecast horizon', '/inputs#assumptions', 'horizon'); }
  }
  const inflationRow = find(records, /inflation/i, ['forecast'])?.row;
  const inflation = inflationRow && parseValue(inflationRow.at(-1), 'rate');
  if (Number.isFinite(inflation) && inflation > -1 && inflation <= 1) {
    let used = false;
    for (const name of ['conservative', 'base', 'optimistic']) {
      if (!Number.isFinite(data.assumptions?.[name]?.spendingGrowth)) {
        filled.assumptions = { ...filled.assumptions, [name]: { ...filled.assumptions?.[name], spendingGrowth: inflation } };
        fields.push(`assumptions.${name}.spendingGrowth`);
        used = true;
      }
    }
    if (used) note('Forecast scenario spending growth (inflation)', '/inputs#assumptions');
  }
  if (blank(data.w2)) {
    const match = find(records, /take.?home|net pay|after.?tax (pay|income)/i);
    const amount = match && monthlyAmount(match.section, match.row);
    if (nonNegative(amount)) { filled.w2 = amount; filled.basis.w2 = basis; note('After-tax employment income', '/inputs#income', 'w2'); }
  }
  if (blank(data.spending)) {
    const match = find(records, /(household|monthly|living) (spending|expenses|budget)|spending total/i);
    const amount = match && monthlyAmount(match.section, match.row);
    if (amount > 0) {
      filled.spending = [{ name: 'Household spending · Master Data', amount, review: 'included', evidence: basis }];
      filled.basis.spending = basis;
      note('Household monthly spending categories', '/inputs#spending', 'spending');
    }
  }
  // Cash is household savings and checking. Rental cash stays with the properties' reserves.
  const cashRows = position.filter(row => /cash|savings|checking/i.test(textOf(row.slice(1))) && !/rental|property|emergency/i.test(textOf(row.slice(1))));
  if (blank(data.cash) && cashRows.length && cashRows.every(row => finiteCell(row[2]) != null)) {
    filled.cash = cashRows.reduce((sum, row) => sum + row[2], 0);
    filled.basis.cash = basis;
    note('Cash and liquidity', '/inputs#cash', 'cash');
  }
  const emergency = position.find(row => /emergency/i.test(textOf(row.slice(1))));
  if (blank(data.reserves) && finiteCell(emergency?.[2]) != null) {
    filled.reserves = [{ name: 'Emergency', kind: 'emergency', balance: emergency[2], target: 0 }];
    filled.basis.reserves = basis;
    note('Required reserve balances and targets', '/inputs#reserves', 'reserves');
  }
  // Primary mortgage: L01 holds the full payment (PITI) and the annual tax and insurance (escrow).
  const loan = table('mortgage')?.rows?.find(row => row[0] === 'L01');
  // A partial mortgage (for example balance and rate from the private profile) keeps what it has and
  // takes only the missing fields. An explicit null means "no mortgage" and is left alone.
  const current = data.homeDebt;
  if (loan && current !== null && (current === undefined || typeof current === 'object')) {
    const [balance, annualRate, fullPayment, , tax, insurance] = loan.slice(2).map(finiteCell);
    const escrow = tax != null && insurance != null ? (tax + insurance) / 12 : null;
    const merged = {
      balance: finiteCell(current?.balance) ?? balance,
      annualRate: finiteCell(current?.annualRate) ?? annualRate,
      payment: finiteCell(current?.payment) ?? (fullPayment != null && escrow != null && fullPayment >= escrow ? fullPayment - escrow : null)
    };
    merged.payoffMonth = Number.isInteger(current?.payoffMonth) ? current.payoffMonth : payoffMonths(merged.balance, merged.annualRate, merged.payment);
    const changed = ['balance', 'annualRate', 'payment', 'payoffMonth'].some(key => merged[key] !== current?.[key]);
    if (changed && merged.balance >= 0 && merged.annualRate >= 0 && merged.payment > 0 && merged.payoffMonth != null) {
      filled.homeDebt = { ...current, ...merged };
      if (!data.basis?.homeDebt?.source) filled.basis.homeDebt = basis;
      // Only the fields Master Data supplied count as filled; the owner's own fields stay theirs.
      const paths = current === undefined ? ['homeDebt']
        : ['balance', 'annualRate', 'payment', 'payoffMonth'].filter(key => merged[key] !== current[key]).map(key => 'homeDebt.' + key);
      note('Primary residence mortgage balance, rate and payoff or confirmed none', '/inputs#mortgage', ...paths);
    }
  }
  // Investment accounts: the accounts list, with balances from Financial Position. Accounts already
  // counted as cash or as the emergency reserve above are left out so they aren't counted twice.
  const accountSection = table('accounts');
  if (blank(data.accounts) && accountSection) {
    const returnColumn = accountSection.columns.findIndex(column => /return/i.test(column.label));
    const counted = [...cashRows, ...(emergency ? [emergency] : [])];
    const accounts = accountSection.rows.filter(row => !counted.some(item => item[0] === row[0]) && balanceOf(row[0]) != null)
      .map(row => ({ id: 'master-' + row[0], name: String(row[1] || row[0]), mode: 'distribution', distribution: 0,
        balance: balanceOf(row[0]), ...(returnColumn >= 0 ? { annualReturn: parseValue(row[returnColumn], 'rate') } : {}) }));
    if (accounts.length) {
      filled.accounts = accounts;
      for (const account of accounts) filled.basis['accounts.' + account.id + '.balance'] = basis;
      note('Investment accounts', '/inputs#investments', 'accounts');
    }
  }
  if (blank(data.contribution)) {
    const match = find(records, /contribution/i);
    const amount = match && monthlyAmount(match.section, match.row);
    const accounts = filled.accounts ?? [];
    // Keep the account the owner already picked; choose one only when none is saved.
    const account = accounts.find(item => item.id === data.contributionAccount)
      ?? accounts.find(item => /retire|401|ira/i.test(item.name)) ?? accounts[0];
    if (nonNegative(amount) && account) {
      filled.contribution = amount;
      filled.contributionAccount = account.id;
      note('Monthly contribution', '/inputs#investments', 'contribution', ...(account.id === data.contributionAccount ? [] : ['contributionAccount']));
    }
  }
  if (blank(data.mortgageSavings?.monthlyTransfer)) {
    const match = find(records, /transfer/i);
    const amount = match && monthlyAmount(match.section, match.row);
    if (nonNegative(amount)) {
      filled.mortgageSavings = { ...data.mortgageSavings, monthlyTransfer: amount };
      note('Mortgage savings monthly transfer', '/inputs#cash-plans', 'mortgageSavings.monthlyTransfer');
    }
  }
  return estimated.length ? { ...filled, estimated: [...(data.estimated ?? []), ...estimated],
    masterDataFields: [...(data.masterDataFields ?? []), ...fields] } : data;
}

const read = (object, path) => path.split('.').reduce((value, key) => value?.[key], object);

// Saving reshapes records (normalizeInputs adds empty fields). Those don't count as edits; any field
// Master Data set that changed, or any extra field the owner filled in, does.
const empty = value => value == null || value === '' || (typeof value === 'object' && Object.values(value).every(empty));
function sameAsFilled(saved, filled) {
  if (Array.isArray(filled)) return Array.isArray(saved) && saved.length === filled.length && filled.every((item, i) => sameAsFilled(saved[i], item));
  if (filled && typeof filled === 'object') {
    return saved != null && typeof saved === 'object'
      && Object.entries(filled).every(([key, value]) => value === undefined || sameAsFilled(saved[key], value))
      && Object.keys(saved).every(key => key in filled || empty(saved[key]));
  }
  return saved === filled;
}

// Before Inputs are saved: a value still exactly as Master Data filled it stays blank, so the next read
// fills it again and keeps listing it as an estimate. Anything the owner changed is saved as theirs.
// An owner who confirmed a source (Actual, another source, or the confirm box) has verified the value.
// Saving can downgrade an untouched estimate to an assumption; with the Master Data source it's still unverified.
const fromMasterData = record => record?.kind !== 'actual' && /^Master Data\b/.test(record?.source ?? '') && !record?.confirmed;
// Verified means the owner recorded new evidence in this save: a different kind or source than what was
// shown, or the confirm box. Evidence that was already there doesn't vouch for newly filled values.
function verified(next, shown, path) {
  const key = path.split('.')[0];
  const names = key === 'accounts'
    ? [...new Set([...Object.keys(next.basis ?? {}), ...Object.keys(shown.basis ?? {})])].filter(name => name.startsWith('accounts.'))
    : [key];
  return names.some(name => {
    const record = next.basis?.[name];
    const before = shown.basis?.[name];
    if (!record || fromMasterData(record) || record.kind === 'assumption' || !(record.kind || record.source)) return false;
    return record.kind !== before?.kind || record.source !== before?.source || (record.confirmed && !before?.confirmed);
  });
}

export function withoutMasterDataFills(next, shown) {
  const result = structuredClone(next);
  const kept = path => !sameAsFilled(read(result, path), read(shown, path)) || verified(result, shown, path);
  for (const path of shown?.masterDataFields ?? []) {
    // A kept contribution keeps its destination, or the forecast would drop it.
    if (kept(path) || (path === 'contributionAccount' && result.contribution !== undefined && kept('contribution'))) continue;
    const keys = path.split('.');
    const parent = keys.length > 1 ? read(result, keys.slice(0, -1).join('.')) : result;
    if (parent && typeof parent === 'object') delete parent[keys.at(-1)];
  }
  return result;
}
