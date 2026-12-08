import { actual, fixture, rental } from '../../tests/fixtures.mjs';

const evidence = { ...actual, source: 'Fictional UAT statement' };
const housing = rental({
  id: 'example-home', name: 'Example Rental A', rent: 5100, expenses: 650, escrow: 220,
  capex: 100, reserve: 180, tax: 350, reserveBalance: 7000, reserveTarget: 7000,
  rentGrowth: 0.045, expenseGrowth: 0.02
});
const second = rental({
  id: 'example-townhome', name: 'Example Rental B', rent: 2600, expenses: 360, escrow: 180,
  capex: 100, reserve: 140, tax: 220, reserveBalance: 5000, reserveTarget: 5000,
  rentGrowth: 0.055, expenseGrowth: 0.02
});
const spend = (name, amount) => ({ name, amount, evidence, review: 'included' });
const account = {
  id: 'example-brokerage', name: 'Example brokerage', mode: 'distribution', balance: 400000,
  distribution: 2500, drawRate: 0, annualReturn: 0.075, taxRate: 0.1
};
const scenario = (rentGrowth, expenseGrowth, returnChange, incomeGrowth, spendingGrowth) =>
  ({ rentGrowth, expenseGrowth, returnChange, incomeGrowth, spendingGrowth });

export const sample = fixture({
  horizon: 144, emergencyReserveMonths: 6, w2: 14000, cash: 98000,
  properties: [housing, second], snapshotAsOf: '2026-11-01',
  accounts: [account], reserves: [{ name: 'Emergency', kind: 'emergency', target: 0, balance: 0, evidence }],
  spending: [spend('Mortgage', 3100), spend('Food and groceries', 1530), spend('Bills and utilities', 1080),
    spend('Health and insurance', 900), spend('Transport', 910), spend('Family and education', 1520),
    spend('Travel and leisure', 1280), spend('Home and services', 920), spend('Misc', 760),
    { ...spend('Credit card payment', 4210), classification: 'card-payment', review: 'excluded' },
    { ...spend('Property taxes', 600), classification: 'escrow-duplicate', review: 'pending' }],
  assumptions: {
    conservative: scenario(0.013, 0.008, -0.02, 0.02, 0.012),
    base: scenario(0.024, 0, 0, 0.025, 0.01),
    optimistic: scenario(0.036, -0.005, 0.01, 0.03, 0.008)
  }
});
sample.basis.w2 = evidence;
for (const key of ['balance', 'distribution', 'taxRate', 'annualReturn']) sample.basis['accounts.' + account.id + '.' + key] = evidence;

export const demoDecisions = {
  selected: '',
  entries: {
    lump: { type: 'lump', accountId: account.id, month: 0, amount: 3500, funding: 'cash', cost: 0, tax: 0, forgoneReturn: 0.035 },
    acquire: {
      type: 'acquire', month: 0, amount: 22000, funding: 'cash', cost: 2500, tax: 0, forgoneReturn: 0.035,
      property: { ...rental({ name: 'Fictional rental acquisition', rent: 1450, expenses: 350, escrow: 100, capex: 65,
        reserve: 60, tax: 90, rentGrowth: 0.04, expenseGrowth: 0.015, reserveBalance: 2400, reserveTarget: 2400 }),
        purchasePrice: 19600, downPayment: 19600 }
    }
  }
};

export function reviewData(state) {
  const data = structuredClone(sample);
  if (state === 'verification') data.basis.cash = { kind: 'estimate', source: 'Fictional estimate', asOf: data.asOf + '-01', reviewRequired: true };
  if (state === 'missing') {
    delete data.cash;
    delete data.basis.cash;
  }
  if (state === 'disconnected') {
    data.rentalStatus = 'stale';
    data.lastRentalSnapshot = data.snapshotAsOf;
    data.rentalIssue = 'DealStack disconnected. Reconnect and confirm the snapshot.';
  }
  if (state === 'no-date') for (const property of data.properties) property.reserveTarget = 500000;
  return data;
}
