// Fictional bank preview used by the reconciliation tests and the UAT sample (#174).
// Erick's pass/fail case: checking $1,000, card $0 owed; two $40 groceries the same day, one
// also in Rocket Money under a slightly different name and date, the other $39 pending then
// $40 posted; an $80 card payment on both accounts and in history.
import { EXCLUDE } from '../../src/bank-reconcile.mjs';

const id = c => c.repeat(43);
export function bankScenario() {
  const ids = {
    checking: id('c'), card: id('d'), mortgage: id('e'), savings: id('f'),
    grocery1: id('g'), grocery2Pending: id('h'), grocery2: id('i'), cardPayment: id('j'),
    checkingPayment: id('k'), mortgagePayment: id('m'), savingsRow: id('n'),
  };
  const at = '2026-12-14T15:00:00Z';
  const feed = {
    environment: 'production', fixture: false, revision: 7,
    accounts: [
      { id: ids.checking, name: 'Everyday Checking', type: 'depository', subtype: 'checking', current: 920, asOf: at, retrievedAt: at, source: 'Cached' },
      { id: ids.card, name: 'Rewards Card', type: 'credit', subtype: 'credit card', current: 0, asOf: at, retrievedAt: at, source: 'Cached' },
      { id: ids.mortgage, name: 'Home Mortgage', type: 'loan', subtype: 'mortgage', current: 298750, asOf: at, retrievedAt: at, source: 'Cached' },
      { id: ids.savings, name: 'Old Joint Savings', type: 'depository', subtype: 'savings', current: 12, asOf: at, retrievedAt: at, source: 'Cached' },
    ],
    rows: [
      { id: ids.grocery1, account: ids.card, date: '2026-12-10', value: 40, kind: 'review', description: 'WHOLE FOODS MARKET 10234', category: 'FOOD_AND_DRINK_GROCERIES' },
      { id: ids.grocery2Pending, account: ids.card, date: '2026-12-10', value: 39, kind: 'review', pending: true, description: 'TRADER JOES 552', category: 'FOOD_AND_DRINK_GROCERIES' },
      { id: ids.grocery2, account: ids.card, date: '2026-12-10', value: 40, kind: 'review', pendingId: ids.grocery2Pending, description: 'TRADER JOES 552', category: 'FOOD_AND_DRINK_GROCERIES' },
      { id: ids.cardPayment, account: ids.card, date: '2026-12-12', value: -80, kind: 'move', description: 'AUTOPAY PAYMENT THANK YOU', category: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' },
      { id: ids.checkingPayment, account: ids.checking, date: '2026-12-12', value: 80, kind: 'move', description: 'REWARDS CARD AUTOPAY', category: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' },
      { id: ids.mortgagePayment, account: ids.mortgage, date: '2026-12-05', value: -1250, kind: 'move', description: 'PAYMENT RECEIVED', category: 'LOAN_PAYMENTS_MORTGAGE_PAYMENT' },
      { id: ids.savingsRow, account: ids.savings, date: '2026-12-08', value: 5, kind: 'review', description: 'MONTHLY FEE', category: 'BANK_FEES' },
    ],
  };
  const data = {
    asOf: '2026-12-01',
    homeDebt: { balance: 300000, annualRate: 0.05, payment: 1250, payoffMonth: 300 },
    properties: [{ id: 'maple', name: 'Maple Duplex', mortgage: { balance: 180000 } }],
    ledger: {
      balances: { Personal: { value: 1000, date: '2026-12-01', source: 'Statement' }, 'Credit card': { value: 0, date: '2026-12-01', source: 'Statement' } },
      rows: [
        { date: '2026-12-11', name: 'Credit card', kind: 'expense', value: 40, card: true, source: 'Rocket Money', description: 'Whole Foods' },
        { date: '2026-12-12', name: 'Personal', kind: 'move', value: 80, card: false, source: 'Rocket Money', description: 'Credit Card Payment' },
        { date: '2026-12-12', name: 'Credit card', kind: 'move', value: -80, card: true, source: 'Rocket Money', description: 'Payment' },
      ],
    },
  };
  const choices = { [ids.checking]: 'purpose:Personal', [ids.savings]: EXCLUDE };
  // Fictional rule: Trader Joe's is filed under Groceries; Whole Foods has no rule yet.
  const rules = { 'trader joe': 'Groceries' };
  return { data, feed, ids, choices, rules };
}
