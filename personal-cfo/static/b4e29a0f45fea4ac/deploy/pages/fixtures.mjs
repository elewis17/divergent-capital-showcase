import { sample, demoDecisions, reviewData } from './uat-data.mjs';

const payoff = {
  start: sample.asOf, target: '2031-03', remaining: 113700,
  salary: 2150, rentalAnnual: 17600, bonusAnnual: 6250
};
const cash = { total: sample.cash + 37500, financialFreedom: 37500 };
const income = { salary: 147560, bonus: 9250, annualSavings: 50100 };
const mortgage = { balance: cash.financialFreedom + payoff.remaining, annualRate: 0.051, fullPayment: 2180, targetMonth: payoff.target };
const mortgageSavings = {
  balance: cash.financialFreedom, target: mortgage.balance, monthlyTransfer: payoff.salary,
  bonusDeposit: payoff.bonusAnnual, taxRefundDeposit: 0
};
const propertyCashPlans = sample.properties.map(property => ({
  name: property.name, balance: property.reserveBalance, monthlyExpenses: property.expenses,
  reserveMonths: 6, transfer: 0, expensesSource: 'Fictional monthly property costs'
}));

export const fictionalInputs = {
  ...sample, cash: cash.total,
  homePurchase: { purchasePrice: 320000, originalPrincipal: 245000 },
  homeDebt: { balance: mortgage.balance, annualRate: mortgage.annualRate, payment: 1720, payoffMonth: 114 },
  spending: sample.spending.map(row => row.name === 'Mortgage' ? { ...row, name: 'Property taxes, insurance and other housing costs', amount: row.amount - 1720 } : row),
  mortgageSavings,
  propertyCashPlans,
  financialProfile: {
    asOf: sample.asOf, mortgage, cash, income, payoff,
    savingsInputs: { grossPay: 196000, rothPercent: 8, matchPercent: 4 },
    investments: { ups: 12300, retirement: 78000, realEstateEquity: 265000, employerPlan: 'Fictional retirement plan' },
    goals: { independenceAge: 43, freeCashFlowAge: 49, annualFreeCashFlow: 167000, annualProductiveIncome: 102000, wealthProjectionAge: 68 },
    rentals: sample.properties.map(property => ({
      name: property.name, monthlyRent: property.rent, checkingPlan: property.name
    }))
  }
};
export { demoDecisions, reviewData };

const column = (label, type = 'text') => ({ label, type });
const section = (id, title, columns, rows) => ({ id, title, columns, rows, rowIds: true });
const id = column('ID');
const currency = label => column(label, 'currency');
export const fictionalMasterData = {
  revision: 1, effectiveDate: sample.asOf + '-01',
  sections: [
    section('position', 'Financial position', [id, column('Asset'), column('Balance', 'currency')], [
      ['A01', 'Example mortgage savings', cash.financialFreedom], ['A02', 'Example rental cash', 18300],
      ['A03', 'Example employer stock', 12300], ['A04', 'Example retirement account', 78000],
      ['A05', 'Example property equity', 265000]
    ]),
    section('employment', 'Employment income', [id, column('Description'), column('Monthly', 'currency'), column('Annual', 'currency')], [
      ['I01', 'Example salary', income.salary / 12, income.salary], ['I02', 'Example bonus', null, income.bonus]
    ]),
    section('properties', 'Real estate holdings', [id, column('Property'), column('Type'), column('Monthly rent', 'currency')],
      sample.properties.map((property, index) => ['P0' + (index + 1), property.name, 'Residential', property.rent])),
    section('rental-performance', 'Rental financial performance', [column('Metric'), currency('Annual')], [
      ['Estimated net rental cash flow', 53200]
    ]),
    section('mortgage', 'Mortgage and debt', [id, column('Property'), column('Balance', 'currency'),
      column('Annual rate', 'number'), column('Monthly payment', 'currency'), column('Target month'),
      column('Estimated annual tax', 'currency'), column('Estimated annual insurance', 'currency')],
    [['L01', 'Example residence', mortgage.balance, mortgage.annualRate, mortgage.fullPayment, mortgage.targetMonth, 3910, 1080]]),
    section('accounts', 'Investment accounts', [id, column('Account'), column('Access')], [
      ['A01', 'Example mortgage savings', 'Liquid'], ['A04', 'Example retirement account', 'Restricted']
    ]),
    section('events', 'Forecast events', [id, column('Event'), column('Month'), currency('Impact')], [
      ['E01', 'Example bonus', '2030-04', payoff.bonusAnnual]
    ]),
    section('ledger', 'Ledger corrections', [id, column('Description'), column('Review')], [
      ['T01', 'Example rental credit', 'Confirm category']
    ]),
    section('goals', 'Financial goals', [id, column('Objective'), column('Target')], [
      ['G01', 'Mortgage funded', payoff.target], ['G02', 'Durable independence', 'Household expense coverage']
    ]),
    section('forecast', 'Forecast configuration', [id, column('Setting'), column('Value')], [
      ['F01', 'Projection frequency', 'Monthly'], ['F02', 'Starting month', sample.asOf]
    ]),
    section('rules', 'Financial modeling rules', [id, column('Rule')], [
      ['R01', 'Count transfers once.'], ['R02', 'Keep rental reserves separate from household reserves.']
    ])
  ]
};
