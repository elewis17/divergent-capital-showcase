import { formatMoney } from './format.mjs';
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
    const start = monthKey(find(records, /start/i, ['forecast'])?.row.at(-1));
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
  const cashRows = position.filter(row => /cash|savings|checking/i.test(textOf(row.slice(1))) && !/rental|property|emergency|subject to reserves/i.test(textOf(row.slice(1))));
  if (blank(data.cash) && cashRows.length && cashRows.every(row => finiteCell(row[2]) != null)) {
    filled.cash = cashRows.reduce((sum, row) => sum + row[2], 0);
    filled.basis.cash = basis;
    note('Cash and liquidity', '/inputs#cash', 'cash');
  }
  const earmarks = cashRows.filter(r => /financial freedom|mortgage savings|payoff savings/i.test(r[1]));
  if (earmarks.length === 1 && nonNegative(earmarks[0][2])) {
    const value = earmarks[0][2];
    const total = cashRows.reduce((sum,r) => sum + r[2], 0);
    if (value === filled.cash || total === filled.cash) filled.payoffIncludedInCash = value;
    if (blank(filled.mortgageSavings?.balance) && /financial freedom/i.test(earmarks[0][1])) {
      filled.mortgageSavings = { ...filled.mortgageSavings, balance: value };
      note('Dedicated mortgage savings', '/inputs#cash-plans', 'mortgageSavings.balance');
    }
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
      annualRate: finiteCell(current?.annualRate) ?? (annualRate == null ? null : parseValue(annualRate, 'rate')),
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
    const counted = [...cashRows, ...(emergency ? [emergency] : []),
      ...position.filter(r => /subject to reserves|rental cash|property checking/i.test(textOf(r.slice(1))))];
    const accounts = accountSection.rows.filter(row => !counted.some(item => item[0] === row[0]) && balanceOf(row[0]) != null)
      .map(row => ({ id: 'master-' + row[0], name: String(row[1] || row[0]), mode: 'distribution', distribution: null,
        balance: balanceOf(row[0]), ...(returnColumn >= 0 ? { annualReturn: parseValue(row[returnColumn], 'rate') } : {}) }));
    if (accounts.length) {
      filled.accounts = accounts;
      for (const account of accounts) filled.basis['accounts.' + account.id + '.balance'] = basis;
      note('Investment accounts', '/inputs#investments', 'accounts');
    }
  }
  if (blank(data.contribution)) {
    const match = find(records, /contribution/i, ['employment', 'forecast']);
    const amount = match && monthlyAmount(match.section, match.row);
    const accounts = filled.accounts ?? [];
    // Keep the account the owner already picked; choose one only when none is saved.
    const account = accounts.find(item => item.id === data.contributionAccount)
      ?? (accounts.length === 1 ? accounts[0] : undefined);
    if (nonNegative(amount) && account) {
      filled.contribution = amount;
      filled.contributionAccount = account.id;
      note('Monthly contribution', '/inputs#investments', 'contribution', ...(account.id === data.contributionAccount ? [] : ['contributionAccount']));
    }
  }
  if (blank(data.mortgageSavings?.monthlyTransfer)) {
    const match = find(records, /(?:savings|mortgage|payoff).*transfer/i, ['employment', 'forecast']);
    const amount = match && monthlyAmount(match.section, match.row);
    if (nonNegative(amount)) {
      filled.mortgageSavings = { ...data.mortgageSavings, monthlyTransfer: amount };
      note('Mortgage savings monthly transfer', '/inputs#cash-plans', 'mortgageSavings.monthlyTransfer');
    }
  }
  enrich(filled, records, table, basis, note);
  return estimated.length || data.environment === 'live' ? { ...filled, estimated: [...(data.estimated ?? []), ...estimated],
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

function monthKey(value) {
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return value;
  const parts = /^([A-Za-z]+)\.?\s+(\d{4})$/.exec(String(value).trim());
  if (!parts) return null;
  const month = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(parts[1].slice(0, 3).toLowerCase());
  return month < 0 ? null : parts[2] + '-' + String(month + 1).padStart(2, '0');
}
function offset(start, when) {
  const key = monthKey(when);
  if (!monthKey(start) || !key) return null;
  return (Number(key.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(key.slice(5)) - Number(start.slice(5));
}
function decimal(cell) {
  if (typeof cell === 'string' && !/^[-+]?\d+(?:\.\d+)?\s*%?$/.test(cell.trim())) return null;
  const n = parseValue(cell, 'rate');
  return n != null && n > -1 && n <= 1 ? n : null;
}
function enrich(out, records, table, basis, note) {
  const config = table('forecast')?.rows ?? [];
  const setting = (pattern, scenario = '') => {
    const rows = config.filter(r => pattern.test(textOf(r.slice(0, -1))));
    const label = row => textOf(row.slice(0, -1)).toLowerCase();
    return ((scenario && rows.find(r => label(r).includes(scenario))) ||
      rows.find(r => !/conservative|optimistic|\bbase\b/i.test(label(r))))?.at(-1);
  };
  const assumptions = { rentGrowth: /rent(?:al)?(?: income)? growth/i, expenseGrowth: /property expense growth/i,
    returnChange: /return (?:change|adjustment)/i, incomeGrowth: /employment income growth|salary growth/i };
  for (const name of ['conservative', 'base', 'optimistic']) {
    for (const [key, pattern] of Object.entries(assumptions)) {
      const value = decimal(setting(pattern, name));
      if (value == null || !blank(out.assumptions?.[name]?.[key])) continue;
      out.assumptions = { ...out.assumptions, [name]: { ...out.assumptions?.[name], [key]: value } };
      note(name + ' ' + key, '/inputs#assumptions', 'assumptions.' + name + '.' + key);
    }
  }
  const days = parseValue(setting(/household.*freshness/i));
  if (blank(out.maxAgeDays) && Number.isInteger(days) && days > 0) {
    out.maxAgeDays = days;
    note('Household freshness', '/inputs#assumptions', 'maxAgeDays');
  }
  if (blank(out.irregularMonth) && /spread across/i.test(setting(/irregular/i))) {
    out.irregularMonth = 0;
    note('Irregular expense schedule', '/inputs#spending', 'irregularMonth');
  }
  const loan = table('mortgage')?.rows.find(r => r[0] === 'L01');
  const escrow = loan && nonNegative(loan[6]) && nonNegative(loan[7]) ? (loan[6] + loan[7]) / 12 : null;
  // The ledger supplies the category amounts. Preserve its original source and date.
  if (out.environment === 'live' && basis.asOf && out.spending?.length) {
    const origin = out.basis.spending;
    const dated = { kind: 'estimate', source: origin?.source || 'Saved Inputs · spending estimate',
      asOf: origin?.asOf || basis.asOf };
    out.spending = out.spending.map(r => {
      if (!nonNegative(r.amount)) return r;
      const mortgage = r.includesPrimaryMortgage || /primary mortgage/i.test(r.name);
      return { ...r, review: r.review || (r.classification === 'card-payment' ? 'excluded' : 'included'),
        classification: r.classification || 'category',
        evidence: { kind: r.evidence?.kind || dated.kind, source: r.evidence?.source || dated.source,
          asOf: r.evidence?.asOf || dated.asOf },
        ...(mortgage && blank(r.escrow) && escrow != null && escrow <= r.amount ? { escrow } : {}) };
    });
    if (!origin?.source) out.basis.spending = dated;
  }
  const configured = pattern => {
    const cell = setting(pattern);
    return nonNegative(cell) ? cell : typeof cell === 'string' && /^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(cell.trim()) ? parseValue(cell) : null;
  };
  const funded = configured(/^(?:F\d+ )?emergency (?:fund|reserve) balance$/i);
  if (!out.reserves?.length && funded != null) {
    out.reserves = [{ name: 'Emergency', kind: 'emergency', target: 0, balance: funded }];
    out.basis.reserves = basis;
    note('Emergency reserve balance', '/inputs#reserves', 'reserves');
  }
  const historical = records.sections.flatMap(s => s.rows ?? []).find(r => /^historical savings interest rate$/i.test(textOf(r.slice(0,-1))));
  const yieldCell = historical?.at(-1);
  const yieldRate = decimal(String(yieldCell).replace(/^approximately /i, ''));
  if (nonNegative(yieldRate)) out.savingsYield = yieldRate;
  if (out.environment === 'live' && !out.reserves?.length && out.emergencyReserveMonths > 0) {
    // A floor is computable even when no separate posted reserve balance exists.
    out.reserves = [{ name: 'Emergency', kind: 'emergency', target: 0, balance: null }];
    note('Emergency reserve policy', '/inputs#reserves', 'reserves');
  }
  if (out.environment === 'live') {
    const entries = id => table(id)?.rows ?? [];
    const totals = masterDataTotals(records);
    out.planningContext = {
      asOf: basis.asOf, grossCompensation: totals.grossCompensation,
      rentalNet: totals.monthlyRentalNetEstimate, events: entries('events'),
      goals: entries('goals'), rules: entries('rules'),
      income: entries('employment').filter(r => ['I01','I02'].includes(r[0])),
      mortgageTarget: loan?.[9], term: loan?.[5], payment: loan?.[4], escrow
    };
  }
  const accounts = table('accounts');
  const contribution = configured(/^(?:F\d+ )?monthly (?:investment )?contribution$/i);
  const destination = out.accounts?.find(a => a.id === out.contributionAccount) ??
    (out.accounts?.length === 1 ? out.accounts[0] : null);
  if (blank(out.contribution) && contribution != null && destination) {
    out.contribution = contribution;
    out.contributionAccount = destination.id;
    note('Monthly contribution', '/inputs#investments', 'contribution', 'contributionAccount');
  }
  const column = (row, re) => row?.[accounts?.columns.findIndex(c => re.test(c.label))];
  if (Array.isArray(out.accounts)) out.accounts = out.accounts.map((a, i) => {
    const matches = accounts?.rows.filter(r => a.id === r[0] || a.id === 'master-' + r[0] ||
      (a.name && String(r[1]).trim().toLowerCase() === a.name.trim().toLowerCase())) ?? [];
    const row = matches.length === 1 ? matches[0] : null;
    const next = { ...a };
    const access = column(row, /access/i);
    const start = offset(out.asOf, column(row, /earliest draw/i));
    if (access && out.environment === 'live') next.accessNote = String(access);
    const income=column(row,/monthly (gross )?(cash )?(distributions?|dividends?)/i);
    const values = {
      distribution: nonNegative(income) && a.mode!=='draw' ? income : null,
      annualReturn: decimal(column(row, /expected return|annual return/i)) ?? decimal(setting(/^(?:F\d+ )?(?:annual |expected )?investment return$/i)),
      taxRate: decimal(column(row, /tax rate|tax drag/i)) ?? decimal(setting(/investment tax rate/i)),
      startMonth: start != null ? Math.max(0, start) : /^(immediate|liquid)$/i.test(access) ? 0 : null
    };
    for (const [key, value] of Object.entries(values)) {
      if (value == null || !blank(next[key]) || (key === 'taxRate' && value < 0)) continue;
      next[key] = value;
      out.basis['accounts.' + a.id + '.' + key] = basis;
      note(a.name + ' ' + key, '/inputs#investments', 'accounts.' + i + '.' + key);
    }
    const contribution = column(row, /monthly contribution/i);
    if (nonNegative(contribution) && accounts.rows.filter(r => nonNegative(column(r, /monthly contribution/i))).length === 1
        && (blank(out.contributionAccount) || out.contributionAccount === a.id) && blank(out.contribution)) {
      out.contribution = contribution;
      out.contributionAccount = a.id;
      note('Monthly contribution', '/inputs#investments', 'contribution', 'contributionAccount');
    }
    return next;
  });
  if (out.propertyCashPlans?.length) out.propertyCashPlans = out.propertyCashPlans.map((plan, i) => {
    const property = out.properties?.find(p => p.name === plan.name);
    const rental = out.financialProfile?.rentals?.find(r => r.checkingPlan === plan.name);
    const transfer = property?.plannedTransfer ?? rental?.plannedTransfer;
    if (!blank(plan.transfer) || !nonNegative(transfer)) return plan;
    note(plan.name + ' transfer', '/inputs#cash-plans', 'propertyCashPlans.' + i + '.transfer');
    return { ...plan, transfer };
  });
  // The checking floor is a stock, not a monthly reserve expense. Never
  // count surplus checking cash as an authorized transfer or a distribution.
  if (out.environment === 'live' && out.properties && out.financialProfile?.asOf) {
    const plans = out.propertyCashPlans ?? [];
    const containsName = (plan, name) => (' ' + plan.name?.toLowerCase() + ' ').includes(' ' + name.toLowerCase() + ' ');
    out.properties = out.properties.map(p => {
      if (!p.holdingId || !p.profileName) return p;
      const matches = plans.filter(plan => containsName(plan, p.profileName));
      if (matches.length !== 1) return p;
      const plan = matches[0];
      if (!out.financialProfile.propertyCashPlans?.some(original => ['name','balance','monthlyExpenses','reserveMonths'].every(k => original[k] === plan[k]))) return p;
      if (out.properties.filter(q => q.profileName && containsName(plan, q.profileName)).length !== 1) return p;
      if (![plan.monthlyExpenses, plan.reserveMonths, plan.balance].every(nonNegative) || !plan.reserveMonths) return p;
      const target = p.reserveTarget ?? Math.round(plan.monthlyExpenses * plan.reserveMonths * 100) / 100;
      if (!nonNegative(target) || target === 0) return p;
      const next = { ...p, basis: { ...p.basis } };
      const evidence = { kind: 'estimate', source: 'Property checking · balance capped at reserve floor', asOf: out.financialProfile.asOf };
      if (blank(p.reserveTarget)) {
        next.reserveTarget = target;
        next.basis.reserveTarget = { ...evidence, source: 'Property checking · monthly expenses × reserve months' };
      }
      if (blank(p.reserveBalance) && blank(plan.transfer)) {
        next.reserveBalance = Math.min(plan.balance, target);
        next.basis.reserveBalance = evidence;
      }
      return next;
    });
  }
  const events = [];
  for (const [, name, timing, impact, status] of table('events')?.rows ?? []) {
    if (status && !/^(scheduled|confirmed|temporary|known)$/i.test(status)) continue;
    const [from, through] = String(timing).split(/\s*[–—]\s*/);
    const month = offset(out.asOf, from);
    if (month == null || month < 0) continue;
    if (nonNegative(impact) && !/bonus|refund|income|rent|proceeds/i.test(name)) {
      events.push({ type: 'obligation', month, amount: impact });
    } else if (/^[−-]?\$?[\d,]+(?:\.\d+)?\/month$/i.test(impact) && !/income|rent|fee ends/i.test(name)) {
      const end = offset(out.asOf, through);
      const amount = parseValue(impact.replace('−', '-'));
      if (end >= month && end != null && /expense|spending|cost/i.test(name)) {
        events.push({ type: 'spending', month, amount }, { type: 'spending', month: end + 1, amount: -amount });
      }
    }
  }
  // Only add a temporary lease fee if the published rent can be reconciled
  // to the owner's recurring rent. A fee already in rent only needs its end.
  for (const rental of out.financialProfile?.rentals ?? []) {
    const fee = rental.temporaryFee;
    if (!nonNegative(fee?.monthlyAmount) || !nonNegative(rental.monthlyRent)) continue;
    const candidates = out.properties?.filter(p => (p.profileName ?? p.name) === rental.name ||
      (p.holdingId && p.profileName && rental.checkingPlan?.toLowerCase().includes(p.profileName.toLowerCase()))) ?? [];
    const property = candidates.length === 1 ? candidates[0] : null;
    const until = offset(out.asOf, String(fee.through).slice(0, 7));
    const start = property?.purchaseMonth ?? 0;
    if (!property || until == null || until < start) continue;
    const amount = fee.monthlyAmount;
    if (property.rent === rental.monthlyRent) events.push({ type: 'rent', propertyId: property.id, month: start, amount });
    else if (property.rent !== rental.monthlyRent + amount) continue;
    events.push({ type: 'rent', propertyId: property.id, month: until + 1, amount: -amount });
  }
  if (out.environment === 'live' && blank(out.events) && !events.length && table('events')) {
    // Preserve the register even when every row is contextual or unresolved.
    out.events = [];
  }
  if (blank(out.events) && events.length) {
    // Audit item 9: the same event from the register and a rental's temporary fee counts once.
    const seen = new Set();
    out.events = events.filter(e => { const id = [e.type, e.month, e.propertyId ?? '', e.amount].join('|'); return !seen.has(id) && seen.add(id); });
    note('Known events', '/inputs#events', 'events');
  }
}

// Build proposals from trusted mappings, never from a submitted path or value.
// Keep schedules and loans atomic so an approval cannot split a payment or date.
export function masterReview(saved, master, context = saved) {
  if (!master?.sections) return [];
  const proposed = fillFromMasterData({
    asOf: saved.asOf ?? context.asOf, contributionAccount: saved.contributionAccount,
    accounts: saved.accounts?.map(a => ({ id: a.id, name: a.name, mode:a.mode })),
    properties: context.properties, financialProfile: context.financialProfile
  }, master);
  const changes = [];
  const offer = (path, value, label, basisKey = path) => {
    const prior = read(saved, path);
    if (blank(value) || sameAsFilled(prior, value)) return;
    changes.push({ path, label, prior, value, basisKey });
  };
  for (const [key, name] of Object.entries({ w2: 'Monthly take-home', cash: 'Household cash',
    homeDebt: 'Primary loan · principal, rate, payment and payoff',
    maxAgeDays: 'Source age limit', irregularMonth: 'Annual expense month', asOf: 'Forecast start' })) {
    if (key === 'asOf') {
      if (!saved.asOf) offer(key, proposed.asOf, name);
    } else offer(key, proposed[key], name);
  }
  // A minimum is not a request to shorten the saved plan. Include loans
  // published after the plan was saved, without changing the forecast origin.
  const extension = parseValue(master.sections.find(s => s.id === 'forecast')?.rows
    .find(row => /extension beyond final event/i.test(textOf(row.slice(0, -1))))?.at(-1), 'months');
  const finalMonth = Math.max(-1, context.homeDebt?.payoffMonth ?? -1,
    ...[...(context.events ?? []), ...(proposed.events ?? [])].map(e => e.month ?? -1),
    ...(context.properties ?? []).flatMap(p => [p.purchaseMonth, p.sale?.month, p.mortgage?.payoffMonth,
      ...(p.mortgages ?? []).map(m => m.payoffMonth)].filter(Number.isInteger)));
  const target = Math.max(proposed.horizon ?? 0, finalMonth < 0 ? 0 : finalMonth + 1 +
    (Number.isInteger(extension) && extension >= 0 ? extension : 0));
  if (Number.isInteger(target) && target >= 12 && target <= 1200 && target > (saved.horizon ?? context.horizon ?? 0)) {
    offer('horizon', target, 'Forecast months · minimum and scheduled events');
  }
  if (blank(saved.accounts)) offer('accounts', proposed.accounts, 'Investment accounts');
  else for (const [i, a] of (proposed.accounts ?? []).entries()) {
    const match = master.sections.find(s => s.id === 'accounts')?.rows
      .filter(r => a.id === 'master-' + r[0] || a.id === r[0] || a.name === r[1]);
    const balance = match?.length === 1 && master.sections.find(s => s.id === 'position')?.rows.find(r => r[0] === match[0][0])?.[2];
    for (const key of ['annualReturn', 'startMonth', 'taxRate', 'balance', 'distribution']) {
      const value = key === 'balance' ? balance : a[key];
      if (Number.isFinite(value)) offer('accounts.' + i + '.' + key, value, a.name + ' · ' + key, 'accounts.' + a.id + '.' + key);
    }
  }
  for (const [scenario, rates] of Object.entries(proposed.assumptions ?? {})) {
    for (const [key, rate] of Object.entries(rates)) offer('assumptions.' + scenario + '.' + key, rate, scenario + ' · ' + key);
  }
  const loan = master.sections.find(s => s.id === 'mortgage')?.rows.find(r => r[0] === 'L01');
  if (loan && nonNegative(loan[6]) && nonNegative(loan[7])) {
    const escrow = (loan[6] + loan[7]) / 12;
    saved.spending?.forEach((r, i) => {
      if (r.includesPrimaryMortgage && r.amount >= escrow) offer('spending.' + i + '.escrow', escrow, 'Monthly mortgage escrow');
    });
  }
  if (blank(saved.reserves)) offer('reserves', proposed.reserves, 'Reserve balances');
  else if (nonNegative(proposed.reserves?.[0]?.balance)) {
    const emergency = saved.reserves.filter(r => r.kind === 'emergency' || /^emergency$/i.test(r.name));
    if (emergency.length === 1) offer('reserves.' + saved.reserves.indexOf(emergency[0]) + '.balance',
      proposed.reserves[0].balance, 'Emergency balance', 'reserves');
  }
  const existing = saved.events ?? [];
  // Do not split a temporary step from its reversal if one side conflicts.
  const pending = (proposed.events ?? []).filter(event => !existing.some(old =>
    event.type === old.type && event.month === old.month && event.amount === old.amount && (event.propertyId || '') === (old.propertyId || '')));
  const conflicts = pending.filter(event => existing.some(old =>
    event.type === old.type && event.month === old.month && (event.propertyId || '') === (old.propertyId || '')));
  const additions = pending.filter(event => !conflicts.includes(event) &&
    (event.type === 'obligation' || !conflicts.some(c => c.type === event.type && c.propertyId === event.propertyId)));
  if (additions.length) offer('events', [...existing, ...additions], 'Scheduled events · retain manual rows');
  offer('mortgageSavings.balance', proposed.mortgageSavings?.balance, 'Dedicated payoff savings');
  offer('mortgageSavings.monthlyTransfer', proposed.mortgageSavings?.monthlyTransfer, 'Mortgage savings transfer');
  if (proposed.contribution != null && saved.accounts?.some(a => a.id === proposed.contributionAccount)) {
    offer('contribution', proposed.contribution, 'Contribution to ' + proposed.contributionAccount);
    offer('contributionAccount', proposed.contributionAccount, 'Contribution destination');
  }
  return changes;
}

export function applyReview(saved, master, selection, context = saved) {
  const changes = masterReview(saved, master, context);
  const selected = changes.filter(c => selection.includes(c.path));
  if (!selected.length || selected.length !== selection.length) throw Error('Review the latest changes.');
  const result = structuredClone(saved);
  result.basis ??= {};
  for (const { path, value, basisKey } of selected) {
    const keys = path.split('.');
    let parent = result;
    for (const key of keys.slice(0, -1)) parent = parent[key] ??= {};
    parent[keys.at(-1)] = structuredClone(value);
    if (path === 'accounts') for (const account of value) {
      for (const field of ['balance','annualReturn','taxRate','distribution']) if (Number.isFinite(account[field])) {
        result.basis['accounts.' + account.id + '.' + field] = { kind: 'estimate', source: 'Master Data', asOf: master.effectiveDate };
      }
    }
    result.basis[basisKey] = { kind: 'estimate', source: 'Master Data · revision ' + master.revision, asOf: master.effectiveDate };
  }
  if (selected.some(c => c.path === 'contribution') && result.contribution > 0 &&
    changes.some(c => c.path === 'contributionAccount') && !selection.includes('contributionAccount')) {
    throw Error('Select the matching contribution destination.');
  }
  if (selected.some(c => c.path.startsWith('contribution')) && result.contribution > 0 &&
    !result.accounts?.some(a => a.id === result.contributionAccount)) throw Error('Select a contribution destination.');
  result.masterRevision = master.revision;
  return result;
}

// Audit item 29: the read-only record lines on Settings show money as money, not raw floats (#228).
export function recordLine(section, row) {
  const cents = ['mortgage', 'rental-performance'].includes(section.id);
  return row.map((value, i) => {
    if (value == null) return '';
    const column = section.columns[i];
    const money = column?.type === 'currency' && value !== '' && Number.isFinite(Number(value));
    return column?.label + ': ' + (money ? formatMoney(Number(value), { statement: cents }) : value);
  }).filter(Boolean).join(' · ');
}
