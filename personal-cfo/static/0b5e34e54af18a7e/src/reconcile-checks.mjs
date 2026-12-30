import { NOT_SPENDING } from './categories.mjs';
// Reconciliation checks after a sync (#298). Pure and read-only: each check ties one total to
// another from the same tagged transactions and reports what doesn't tie. A finding has a
// severity, the evidence (counts and names only) and a proposed fix. Unknown is never zero.
import { HOUSEHOLD, actualStatements, filterRows, spendingSummary, periodActivity, salaryCategory } from './money.mjs';
import { excludedFromSpending } from './categories.mjs';

const cents = n => Math.round(Number(n) * 100);
const SEVERITY = { blocker: 0, major: 1, minor: 2, info: 3 };

export function reconcileChecks(data, rows = data?.ledger?.rows ?? [], range) {
  const findings = [], add = (id, severity, title, evidence, fix) => findings.push({ id, severity, title, evidence, fix });
  // Use Spending's posted population, then independently reconcile amounts and counts.
  const inPeriod = periodActivity({...data, ledger:{...data.ledger, rows}}, range);
  if (!inPeriod.length) {
    add('no-rows', 'info', 'No transactions in this period', 'Nothing is imported for ' + range.from + ' to ' + range.to + '.',
      'Treat every total for this period as unknown, not zero. Sync the bank or pick another period.');
    return { findings, checked: 0, ok: false };
  }
  const ids=new Set();
  let repeated=0,missing=0;
  for(const {row} of inPeriod){
    if(row.source!=='Plaid')continue;
    if(!row.name || !Number.isFinite(row.value))missing++;
    if(row.id){if(ids.has(row.id))repeated++;ids.add(row.id);}
  }
  if(repeated||missing)add('source','blocker','Check imported activity',repeated+' repeated identifiers and '+missing+' incomplete records.','Review the bank import before relying on totals.');
  const house = spendingSummary(data, rows, range);
  const actual = actualStatements(data, rows, range);
  // One bucket per row, so the counts must add up to the rows in the period.
  const spent = new Set(inPeriod.filter(({ row, tag }) => Number(row.value) > 0 && tag.budget===HOUSEHOLD && tag.category).map(({ tag }) => tag.category));
  const bucket = { transfer: 0, business: 0, notSpending: 0, moneyInNoSpend: 0, review:0, counted: 0 };
  let countedNet = 0, taggedHousehold = 0, businessNet = 0;
  const needsTag = [];
  let unmatchedLoans = 0;
  for (const { row, tag } of inPeriod) {
    const amount = Number(row.value);
    if (tag.nonCash || tag.source === 'move') { bucket.transfer++; continue; }
    if (tag.unmatchedLoan) { unmatchedLoans++; bucket.review++; continue; }
    if (tag.budget && tag.budget !== HOUSEHOLD) { bucket.business++; if(!NOT_SPENDING.includes(tag.category)) businessNet += amount; continue; }
    if (tag.category) taggedHousehold += amount; else {needsTag.push(row);bucket.review++;continue;}
    if (tag.category && (excludedFromSpending(tag.category) || salaryCategory(tag.category))) { bucket.notSpending++; continue; }
    if (amount < 0 && !spent.has(tag.category) && !/escrow/i.test([row.description,row.bankName].join(' '))) { bucket.moneyInNoSpend++; continue; }
    bucket.counted++; countedNet += amount;
  }
  const rowCount = Object.values(bucket).reduce((n, v) => n + v, 0);
  if (rowCount !== inPeriod.length) add('counts', 'blocker', 'Transaction counts do not add up', rowCount + ' sorted of ' + inPeriod.length + ' in the period.', 'Open the period in Transactions and find the rows with no tag, source or budget.');
  if (bucket.transfer !== house.transfers || bucket.business !== house.business || bucket.notSpending !== house.excluded)
    add('counts-vs-spending', 'major', 'Spending left out a different number of rows than the checks did',
      'Transfers ' + bucket.transfer + ' vs ' + house.transfers + ', business ' + bucket.business + ' vs ' + house.business + ', not spending ' + bucket.notSpending + ' vs ' + house.excluded + '.',
      'The Spending screen and these checks disagree on what counts. Review the tag rules before trusting either total.');
  // Category lines must add up to the Spending total. Lines at or below zero are hidden from the list.
  const listed = house.lines.reduce((n, l) => n + l.amount, 0);
  if (cents(listed) !== cents(house.total))
    add('categories', 'minor', 'Category lines do not add up to Spending', 'Listed lines differ from the total; categories where refunds cancel spending are not shown.',
      'Open Spending and check categories with refunds. Nothing to fix unless a category looks wrong.');
  if (cents(house.out - house.refunds) !== cents(house.total))
    add('spending-bridge', 'blocker', 'Spending is not money out less refunds', 'Money out less refunds does not equal the Spending total.', 'Report this. The Spending maths is wrong.');
  if (cents(countedNet) !== cents(house.total))
    add('spending-vs-counted', 'blocker', 'Spending differs from the rows these checks counted', rowCount + ' rows checked.', 'Report this. Two parts of the app disagree on which rows count.');
  // Loan mirrors and unresolved credits are outside the posted household budget.
  const budgetRows = inPeriod.filter(({tag})=>!tag.nonCash && !tag.unmatchedLoan && tag.source!=='move');
  const budgetActual = filterRows(budgetRows, { budget: HOUSEHOLD }).reduce((n, i) => n + Number(i.row.value), 0);
  const leftOut = budgetRows.filter(({ row, tag }) => tag.budget === HOUSEHOLD && tag.category && ((excludedFromSpending(tag.category) || salaryCategory(tag.category)) ||
    (Number(row.value) < 0 && !spent.has(tag.category) && !/escrow/i.test([row.description,row.bankName].join(' '))))).reduce((n, i) => n + Number(i.row.value), 0);
  if (cents(budgetActual) !== cents(taggedHousehold))
    add('budget-actual', 'blocker', 'Budget household actual differs from the household rows', 'Budget and these checks count different household rows.', 'Report this. Budget and Spending use different tag logic.');
  else if (cents(house.total + leftOut) !== cents(budgetActual))
    add('budget-bridge', 'major', 'Spending does not bridge to Budget household actual',
      'Spending plus rows left out of spending does not equal Budget household actual.', 'Look at money in that is not netted as a refund.');
  // Business P&L ties to business transactions.
  if (actual && cents(actual.rental.net) !== cents(-businessNet))
    add('business', 'blocker', 'Business P&L does not tie to business transactions', bucket.business + ' business rows.', 'Report this. Rental net should equal money in less money out on business rows.');
  if (unmatchedLoans) add('unmatched-loan', 'major', 'Review loan credits',
    unmatchedLoans + ' without a unique checking payment.', 'Match each credit to a posted payment before relying on totals.');
  if (needsTag.length) {
    const share = needsTag.length / inPeriod.length;
    add('needs-tag', share > 0.1 ? 'major' : 'minor', needsTag.length + ' transaction' + (needsTag.length === 1 ? '' : 's') + ' still need a tag',
      Math.round(share * 100) + '% of the period. They are shown as Needs tag, never guessed into a category.', 'Tag them in Transactions, or add a rule so the next sync does it.');
  }
  // Same merchant, same day, two categories or an identical repeat: possible split or duplicate.
  const seen = new Map();
  for (const { row, tag } of inPeriod) {
    if (tag.source === 'hidden' || !row.description) continue;
    const key = [row.date, String(row.description).toLowerCase()].join('|');
    if (!seen.has(key)) seen.set(key, []);
    seen.get(key).push({ row, tag });
  }
  const twice = [...seen.values()].filter(g => g.length > 1);
  const categories = twice.filter(g => new Set(g.map(x => x.tag.category)).size > 1);
  const repeats = twice.filter(g => new Set(g.map(x => [x.row.name ?? x.row.account, cents(x.row.value)].join('|'))).size < g.length);
  if (categories.length) add('two-categories', 'major', categories.length + ' merchant' + (categories.length === 1 ? '' : 's') + ' on one day under two categories',
    categories.slice(0, 5).map(g => g[0].row.description + ' ' + g[0].row.date).join('; '), 'Check each for a split or a duplicate. Hide the duplicate or retag.');
  if (repeats.length) add('repeats', 'minor', repeats.length + ' identical repeat' + (repeats.length === 1 ? '' : 's') + ' on one account and day',
    repeats.slice(0, 5).map(g => g[0].row.description + ' ' + g[0].row.date).join('; '), 'Confirm they are separate purchases. Hide any duplicate.');
  findings.sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity]);
  return { findings, checked: inPeriod.length, ok: !findings.some(f => f.severity === 'blocker' || f.severity === 'major') };
}
