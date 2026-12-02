export const actual = { kind: 'actual', asOf: '2026-11-01', source: 'Independent test fixture' };
export function rental(overrides = {}) {
  return {
    id: 'rental', name: 'Example Rental', rent: 1300, expenses: 0, escrow: 0, capex: 0, reserve: 0, tax: 0,
    reserveBalance: 0, reserveTarget: 0, rentGrowth: 0, expenseGrowth: 0, mortgage: null, ...overrides,
    basis: Object.fromEntries(['rent', 'expenses', 'escrow', 'capex', 'reserve', 'tax', 'mortgage', 'reserveBalance',
      'reserveTarget', 'saleTax'].map(k => [k, actual]))
  };
}
export function fixture(overrides = {}) {
  return {
    w2: 1500, cash: 5000, spending: [{ name: 'Living', amount: 1000 }], irregular: 0, irregularMonth: 11,
    reserves: [{ name: 'Emergency', target: 1000, balance: 1000 }], accounts: [], homeDebt: null, contribution: 0,
    asOf: '2026-11', maxAgeDays: 45, horizon: 12, events: [], rentalStatus: 'connected', properties: [rental()],
    assumptions: Object.fromEntries(['conservative', 'base', 'optimistic'].map(k => [k, {
      rentGrowth: 0, expenseGrowth: 0, returnChange: 0, incomeGrowth: 0, spendingGrowth: 0
    }])),
    basis: Object.fromEntries(['cash', 'spending', 'irregular', 'reserves', 'homeDebt'].map(k => [k, actual])),
    ...overrides
  };
}
export function investment(data) {
  data.accounts.push({ id: 'invest', name: 'Brokerage', mode: 'distribution', balance: 1000, distribution: 0, annualReturn: 0, taxRate: 0 });
  for (const key of ['balance', 'distribution', 'taxRate']) data.basis['accounts.invest.' + key] = actual;
  return data;
}
