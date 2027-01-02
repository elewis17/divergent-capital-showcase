import { countedSpending, decisionTypes } from './engine.mjs';

const number = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
const nonnegative = v => number(v) == null || v < 0 ? null : v;
const str = v => typeof v === 'string' ? v.slice(0, 300).trim() : '';
const records = v => Array.isArray(v) ? v.slice(0, 100).filter(r => r && typeof r === 'object') : [];
const numbers = (record, keys) => Object.fromEntries(keys.map(k => [k, number(record?.[k])]));
const evidence = v => {
  const source = str(v?.source);
  const asOf = str(v?.asOf);
  const kind = ['actual', 'estimate', 'assumption'].includes(v?.kind) ? v.kind : '';
  if (kind === 'actual' && (!source || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !Number.isFinite(Date.parse(asOf)))) {
    return { kind: 'assumption', source, asOf };
  }
  return { kind, source, asOf };
};
const debt = (mode, record) => mode === 'none' ? null : mode === 'active' ? numbers(record, ['balance', 'annualRate', 'payment', 'payoffMonth']) : undefined;

export function normalizeInputs(data, previous) {
  const basis = {};
  // Database JSON objects may return with keys in a different order.
  const equal = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    return Object.keys(a).length === Object.keys(b).length &&
      Object.keys(a).every(k => Object.hasOwn(b, k) && equal(a[k], b[k]));
  };
  function setBasis(key, value, next, prior) {
    const recorded = evidence(value);
    const old = previous.basis?.[key];
    const sourceCopied = old && equal(evidence(old), recorded);
    const unchanged = sourceCopied && equal(next, prior);
    const reconfirmed = value?.reconfirm === 'yes';
    basis[key] = sourceCopied && !unchanged && !reconfirmed
      ? { ...recorded, kind: 'assumption' } : recorded;
    if (old?.reviewRequired && !reconfirmed) basis[key].reviewRequired = true;
    if (basis[key].kind === 'estimate' && (reconfirmed || (unchanged && old.confirmed))) basis[key].confirmed = true;
  }
  const seen = new Set();
  const previousIds = new Set(previous.accounts?.map(account => account.id));
  const accounts = records(data.accounts).map(r => {
    const id = previousIds.has(r.id) && !seen.has(r.id) ? r.id : crypto.randomUUID();
    seen.add(id);
    const account = { id, name: str(r.name) || 'Unnamed investment account', mode: str(r.mode),
      ...numbers(r, ['balance', 'distribution', 'drawRate', 'annualReturn', 'taxRate']) };
    if (Number.isInteger(r.startMonth) && r.startMonth >= 0) account.startMonth = r.startMonth;
    const old = previous.accounts?.find(item => item.id === id);
    for (const key of ['balance', 'distribution', 'taxRate', 'annualReturn', 'drawRate']) {
      setBasis('accounts.' + id + '.' + key, r.evidence?.[key], account[key], old?.[key]);
    }
    return account;
  });
  const assumptions = Object.fromEntries(['conservative', 'base', 'optimistic'].map(k =>
    [k, numbers(data.assumptions?.[k], ['rentGrowth', 'expenseGrowth', 'returnChange', 'incomeGrowth', 'spendingGrowth'])]));
  const spending = records(data.spending).map(row => {
    const r = {
      name: str(row.name), amount: number(row.amount), classification: str(row.classification), review: str(row.review),
      note: str(row.note), evidence: evidence(row.evidence), escrow: number(row.escrow),
      ...(row.includesPrimaryMortgage === 'yes' ? { includesPrimaryMortgage: true } : {})
    };
    const prior = previous.spending?.find(old => old.name === r.name);
    const confirmed = row.evidence?.reconfirm === 'yes';
    const wasActual = prior?.evidence?.kind === 'actual' && equal(evidence(prior.evidence), r.evidence) && r.amount === prior.amount;
    if (r.evidence.kind === 'actual' && !confirmed && !wasActual) r.evidence.kind = 'assumption';
    if (r.classification === 'card-payment') r.review = 'excluded';
    if (r.classification === 'escrow-duplicate' && r.review === 'keep' && r.note) r.evidence.kind = 'estimate';
    return r;
  });
  const normalized = {
    asOf: str(data.asOf), contributionAccount: str(data.contributionAccount), basis, accounts, assumptions,
    homeDebt: debt(data.homeDebtState, data.homeDebt),
    spending,
    reserves: records(data.reserves).map(r => ({ name: str(r.name), kind: str(r.kind), ...numbers(r, ['balance', 'target']), evidence: evidence(r.evidence) })),
    events: records(data.events).map(r => ({ type: str(r.type), propertyId: str(r.propertyId), ...numbers(r, ['month', 'amount']) })),
    ...numbers(data, ['w2', 'cash', 'irregular', 'irregularMonth', 'maxAgeDays', 'horizon', 'contribution'])
  };
  if (previous.masterRevision != null) normalized.masterRevision = previous.masterRevision;
  if (previous.ledgerPayrollImported === true) normalized.ledgerPayrollImported = true;
  if (data.mortgageSavings) {
    const plan = data.mortgageSavings;
    normalized.mortgageSavings = {
      balance: nonnegative(plan.balance), target: nonnegative(plan.target),
      monthlyTransfer: nonnegative(plan.monthlyTransfer), bonusDeposit: nonnegative(plan.bonusDeposit),
      taxRefundDeposit: nonnegative(plan.taxRefundDeposit)
    };
  }
  if (Array.isArray(data.propertyCashPlans)) {
    normalized.propertyCashPlans = records(data.propertyCashPlans).map(row => ({
      name: str(row.name), balance: nonnegative(row.balance),
      monthlyExpenses: nonnegative(row.monthlyExpenses), reserveMonths: nonnegative(row.reserveMonths),
      transfer: nonnegative(row.transfer), expensesSource: str(row.expensesSource)
    })).filter(row => row.name);
  }
  for (const key of ['w2', 'cash', 'irregular', 'spending', 'reserves', 'homeDebt']) {
    const spendingValues = rows => countedSpending(rows).map(r => [r.name, r.amount, Boolean(r.includesPrimaryMortgage)]).sort();
    setBasis(key, data.basis?.[key], key === 'spending' ? spendingValues(normalized[key]) : normalized[key],
      key === 'spending' ? spendingValues(previous[key]) : previous[key]);
  }
  const included = countedSpending(spending);
  if (included.length && included.every(r => r.evidence.kind === 'actual')) {
    basis.spending = { kind: 'actual', source: 'Reviewed household spending categories',
      asOf: included.map(r => r.evidence.asOf).sort()[0] };
  }
  if(previous?.householdProfile) normalized.householdProfile=previous.householdProfile;
  if(previous?.ledger) normalized.ledger=previous.ledger;
  if(previous?.savingsInputs) normalized.savingsInputs=previous.savingsInputs;
  return normalized;
}

export function normalizeDecision(data) {
  return {
    type: str(data.type), funding: str(data.funding), accountId: str(data.accountId), propertyId: str(data.propertyId), loanId: str(data.loanId),
    recapture: data.recapture === 'yes' ? 'yes' : data.recapture === 'no' ? 'no' : '',
    ...numbers(data, ['month', 'amount', 'tax', 'cost', 'forgoneReturn']),
    property: {
      name: str(data.property?.name), mortgage: debt(data.mortgageState, data.property?.mortgage),
      ...numbers(data.property, ['rent', 'expenses', 'escrow', 'capex', 'reserve', 'tax', 'rentGrowth', 'expenseGrowth', 'reserveBalance', 'reserveTarget', 'purchasePrice', 'downPayment'])
    }
  };
}

export function decisionSet(stored) {
  if (stored?.entries) return stored;
  if (decisionTypes.includes(stored?.type)) return { selected: stored.type, entries: { [stored.type]: stored } };
  return { selected: '', entries: {} };
}
