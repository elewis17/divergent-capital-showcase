import { formatDate } from './format.mjs';
export const scenarios = ['conservative', 'base', 'optimistic'];
export const assumptions = ['rentGrowth', 'expenseGrowth', 'returnChange', 'incomeGrowth', 'spendingGrowth'];
export const rentalFields = ['rent', 'expenses', 'escrow', 'capex', 'reserve', 'tax', 'rentGrowth', 'expenseGrowth'];
const finite = Number.isFinite;
const amount = v => finite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER;
const rate = v => finite(v) && v > -1 && v <= 10;
const monthIndex = v => Number.isInteger(v) && v >= 0;
const monthFactor = annual => (1 + annual) ** (1 / 12);
export const money = v => v == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(v);

export function mortgageSavingsProgress(plan = {}) {
  if (!amount(plan.balance) || !amount(plan.target) || !plan.target) return null;
  const remaining = Math.max(0, Math.round((plan.target - plan.balance) * 100) / 100);
  const expectedDeposits = (plan.bonusDeposit ?? 0) + (plan.taxRefundDeposit ?? 0);
  const transferCount = extra => {
    const gapCents = Math.max(0, Math.round((remaining - extra) * 100));
    const transferCents = Math.round((plan.monthlyTransfer ?? 0) * 100);
    return gapCents === 0 ? 0 : transferCents > 0 ? Math.ceil(gapCents / transferCents) : null;
  };
  return { remaining, transfers: transferCount(0), withDeposits: expectedDeposits > 0 ? transferCount(expectedDeposits) : null };
}

export function propertyCashAvailability(plan) {
  if (!amount(plan.balance) || !amount(plan.monthlyExpenses) || !amount(plan.reserveMonths)) return null;
  const floor = Math.round(plan.monthlyExpenses * plan.reserveMonths * 100) / 100;
  const available = Math.max(0, Math.round((plan.balance - floor) * 100) / 100);
  const afterTransfer = amount(plan.transfer) ? Math.round((plan.balance - plan.transfer) * 100) / 100 : null;
  return { floor, available, afterTransfer, preservesFloor: afterTransfer == null ? null : afterTransfer >= floor };
}

export function waterfall({ rent, vacancy = 0, expenses, escrow, principal = 0, interest = 0, capex, reserve, tax }) {
  const noi = rent - vacancy - expenses - escrow;
  return { rent, ...(vacancy ? { vacancy } : {}), expenses, escrow, noi, principal, interest, capex, reserve, tax,
    cash: noi - principal - interest - capex - reserve - tax };
}

export function distribution(account, balance, change = 0) {
  const draw = account.mode === 'draw';
  const gross = Math.min(balance, draw ? balance * account.drawRate / 12 : account.distribution);
  const tax = gross * account.taxRate;
  return {
    gross,
    tax,
    income: draw ? 0 : gross - tax,
    draw: draw ? gross - tax : 0,
    balance: (balance - gross) * monthFactor(account.annualReturn + change)
  };
}

function debtPayment(debt, balance, month) {
  if (balance <= 0) return { principal: 0, interest: 0 };
  const interest = balance * debt.annualRate / 12;
  const payment = month >= debt.payoffMonth ? balance + interest : Math.min(debt.payment, balance + interest);
  return { principal: payment - interest, interest };
}

const assumedZero = 'Assumed $0 until the ledger fills it';
const assumedRate = 'Assumed 0% until the ledger fills it';

// Gaps never hide the report (#93). Anything the forecast can run without is filled in (money as $0,
// growth as 0%) and listed for review instead of blocking. Only the start month, horizon, take-home
// income and spending total, plus values that contradict each other, still stop the forecast.
export function fillGaps(raw) {
  const gaps = [];
  const flag = (label, reason = assumedZero, href = '/inputs') => gaps.push({ label, href, reason, assumed: true });
  const data = { ...raw };
  const fill = (key, label, valid, value, reason, href) => {
    if (!valid(raw[key])) { data[key] = value; flag(label, reason, href); }
  };
  fill('maxAgeDays', 'Verification age limit', v => Number.isInteger(v) && v > 0, 45, 'Assumed 45 days until set', '/inputs#assumptions');
  fill('irregular', 'Annual irregular expenses', amount, 0);
  fill('irregularMonth', 'Irregular expense schedule', v => Number.isInteger(v) && v >= 0 && v <= 12, 0, 'Assumed spread evenly until set');
  fill('cash', 'Cash and liquidity', amount, 0);
  // Fill only the missing amount, so a known target still holds back cash when its balance is blank.
  const separate = item => {
    if (!/^(?:financial freedom(?: savings)?|mortgage (?:payoff )?savings)$/i.test(item?.name?.trim())) return true;
    flag('Dedicated payoff account', 'Excluded duplicate payoff bucket · review the account classification', '/inputs#cash-plans');
    return false;
  };
  let reserveGap = !Array.isArray(raw.reserves);
  data.reserves = (Array.isArray(raw.reserves) ? raw.reserves : []).filter(r => r && typeof r === 'object' && separate(r)).map(r => {
    const reserve = { ...r };
    if (!(typeof r.name === 'string' && r.name.trim())) { reserve.name = 'Unnamed reserve'; reserveGap = true; }
    for (const key of ['balance', 'target']) if (!amount(r[key])) { reserve[key] = 0; reserveGap = true; }
    return reserve;
  });
  if (reserveGap || data.reserves.length !== raw.reserves.length) flag('Required reserve balances and targets');
  if (raw.emergencyReserveMonths && !data.reserves.some(isEmergency)) {
    data.reserves = [...data.reserves, { name: 'Emergency', kind: 'emergency', balance: 0, target: 0 }];
    flag('Emergency reserve balance');
  }
  if (!(raw.homeDebt === null || validDebt(raw.homeDebt))) {
    data.homeDebt = null;
    flag('Primary residence mortgage balance, rate and payoff or confirmed none', 'Left out until the balance, rate and payment are filled', '/inputs#mortgage');
  }
  const bundled = countedSpending(raw.spending).filter(row => row.includesPrimaryMortgage);
  const payment = bundled[0];
  if (bundled.length === 1 && data.homeDebt && amount(payment.escrow) &&
      Math.abs(payment.amount - payment.escrow - data.homeDebt.payment) < 0.01) {
    // Keep the displayed PITI intact. Forecast only escrow as recurring spending
    // when P&I reconciles exactly to the amortization schedule.
    data.spending = raw.spending.map(row => row === payment ?
      { ...row, amount: row.escrow, includesPrimaryMortgage: false } : row);
  } else if (bundled.length) {
    data.homeDebt = null;
    flag('Split the full primary mortgage payment before using the loan schedule',
      'The full payment in spending is used and the loan schedule is left out, so it isn’t counted twice', '/inputs#spending');
  }
  data.accounts = Array.isArray(raw.accounts) ? raw.accounts.filter(separate).map(a => {
    const account = { ...a };
    const set = (key, label, valid, reason = assumedZero) => {
      if (!valid(a[key])) { account[key] = 0; flag(`${a.name} ${label}`, reason); }
    };
    set('balance', 'balance', amount);
    set('taxRate', 'tax treatment', percent, assumedRate);
    if (a.mode === 'distribution') set('distribution', 'distributions', amount);
    else if (!(a.mode === 'draw' && percent(a.drawRate))) {
      Object.assign(account, a.mode === 'draw' ? { drawRate: 0 } : { mode: 'distribution', distribution: 0 });
      flag(`${a.name} planned draw rate`, assumedRate);
    }
    set('annualReturn', 'expected return', rate, assumedRate);
    return account;
  }) : [];
  if (!Array.isArray(raw.accounts)) flag('Investment accounts');
  if (!(amount(raw.contribution) && (!raw.contribution || data.accounts.some(a => a.id === raw.contributionAccount)))) {
    data.contribution = 0;
    flag('Monthly contribution');
  }
  if (!(['connected', 'stale'].includes(raw.rentalStatus) && Array.isArray(raw.properties))) {
    data.properties = [];
    flag('DealStack rental snapshot', (raw.rentalIssue ? raw.rentalIssue.replace(/\.?$/, '. ') : '') + 'Rentals are left out until a snapshot arrives.', '/inputs#dealstack');
  }
  data.properties = data.properties.flatMap(p => {
    const href = p.href || '/inputs';
    const property = { ...p };
    const set = (key, label, valid = amount, reason = assumedZero) => {
      if (!valid(p[key])) { property[key] = 0; flag(`${p.name} ${label}`, reason, href); }
    };
    if (p.purchaseMonth != null && !monthIndex(p.purchaseMonth)) {
      flag(`${p.name} acquisition month`, 'Left out until the acquisition month is set', href);
      return [];
    }
    for (const key of ['rent', 'expenses', 'escrow', 'capex', 'reserve', 'tax']) set(key, key);
    set('reserveBalance', 'reserve balance');
    set('reserveTarget', 'reserve target');
    if (!rate(p.rentGrowth) || !rate(p.expenseGrowth)) {
      Object.assign(property, { rentGrowth: rate(p.rentGrowth) ? p.rentGrowth : 0, expenseGrowth: rate(p.expenseGrowth) ? p.expenseGrowth : 0 });
      flag(`${p.name} rental and expense growth`, assumedRate, href);
    }
    const mortgageLabel = `${p.name} mortgage balance, rate and payoff or confirmed none`;
    const loanReason = 'Left out until DealStack sends the loan balance, rate and payoff';
    if (Array.isArray(p.mortgages)) {
      const ids = new Set();
      property.mortgages = p.mortgages.filter(loan => validDebt(loan) && typeof loan.id === 'string' && !ids.has(loan.id) && ids.add(loan.id));
      if (property.mortgages.length !== p.mortgages.length) flag(mortgageLabel, loanReason, href);
    } else if (!(p.mortgage === null || validDebt(p.mortgage))) {
      property.mortgage = null;
      flag(mortgageLabel, loanReason, href);
    }
    if (p.sale != null) {
      if (!amount(p.sale.price) || !monthIndex(p.sale.month)) {
        property.sale = null;
        flag(`${p.name} scheduled sale amount and month`, 'Sale left out until the amount and month are set', href);
      } else {
        property.sale = { ...p.sale };
        for (const [key, label] of [['tax', 'scheduled sale tax'], ['cost', 'scheduled sale transaction costs']]) {
          if (!amount(p.sale[key])) { property.sale[key] = 0; flag(`${p.name} ${label}`, assumedZero, href); }
        }
      }
    }
    return [property];
  });
  let missingRates = 0;
  data.assumptions = Object.fromEntries(scenarios.map(name => [name, Object.fromEntries(assumptions.map(key => {
    const value = raw.assumptions?.[name]?.[key];
    if (rate(value)) return [key, value];
    missingRates++;
    return [key, 0];
  }))]));
  if (missingRates) flag('Forecast scenario rates', `${missingRates} of ${scenarios.length * assumptions.length} assumed 0% until set`, '/inputs#assumptions');
  const validEvents = Array.isArray(raw.events) ? raw.events.filter(e => validEvent(e) &&
    (['obligation', 'spending'].includes(e.type) || data.properties.some(p => p.id === e.propertyId))) : [];
  if (!Array.isArray(raw.events) || validEvents.length !== raw.events.length) {
    flag('Known events', 'Incomplete events are left out until they’re fixed', '/inputs#events');
  }
  data.events = validEvents;
  return { data, gaps };
}

export function confidence(raw) {
  const { data, gaps } = fillGaps(raw);
  // Values filled from another record (Master Data, #95) are listed as estimates instead of re-checked.
  const estimates = (Array.isArray(raw.estimated) ? raw.estimated : []).filter(note => !gaps.some(gap => gap.label === note.label));
  const assumed = new Set([...gaps, ...estimates].map(item => item.label));
  const issues = [...gaps, ...estimates];
  const critical = (path, label, valid, source = data, href = '/inputs') => {
    const record = source.basis?.[path];
    const referenceMonth = source !== data && data.rentalStart ? data.snapshotMonth : data.asOf;
    const evidenceAge = (Date.parse(referenceMonth + '-01') - Date.parse(record?.asOf)) / 86400000;
    if (assumed.has(label)) return;
    if (!valid) issues.push({ label, href, reason: 'Missing or invalid', missing: true });
    else if (!record || !['actual', 'estimate'].includes(record.kind) || typeof record.source !== 'string' || !record.source.trim()) {
      issues.push({ label, href, reason: 'Needs source verification' });
    } else if (record.reviewRequired) {
      issues.push({ label, href, reason: 'Review imported categories and confirm the source' });
    } else if (record.kind === 'estimate' && finite(evidenceAge) && Date.parse(record.asOf) < Date.parse(nextMonth(referenceMonth))
      && (/^Master Data/.test(record.source) || evidenceAge > data.maxAgeDays ||
        (source !== data && data.rentalStatus === 'connected' && data.snapshotAsOf))) {
      issues.push({ label, href, estimated: true, reason: 'Carried estimate · ' + record.source + ' · as of ' + record.asOf });
    } else if (data.emergencyReserveMonths && record.kind === 'estimate' && !record.confirmed) {
      issues.push({ label, href, reason: finite(evidenceAge) && evidenceAge >= 0
        ? 'Carried estimate · ' + record.source + ' · as of ' + record.asOf + ' · confirm source'
        : 'Needs source verification' });
    } else if (!finite(evidenceAge) || evidenceAge > data.maxAgeDays || Date.parse(record.asOf) >= Date.parse(nextMonth(referenceMonth))) {
      issues.push({ label, href, reason: 'Source date is stale or invalid' });
    }
  };
  const needed = (label, valid, reason = 'Missing or invalid') => {
    if (!valid && !assumed.has(label)) issues.push({ label, href: '/inputs', reason, missing: true });
  };
  needed('Forecast start month', validMonth(data.asOf));
  needed('Verification age limit', Number.isInteger(data.maxAgeDays) && data.maxAgeDays > 0);
  needed('Forecast horizon', Number.isInteger(data.horizon) && data.horizon >= 12 && data.horizon <= 1200);
  needed('After-tax employment income', amount(data.w2));
  needed('Monthly contribution', amount(data.contribution) && (!data.contribution || data.accounts?.some(a => a.id === data.contributionAccount)));
  critical('spending', 'Household monthly spending categories', validSpending(data.spending));
  for (const [key, label] of Object.entries({ irregular: 'Annual irregular expenses', cash: 'Cash and liquidity', reserves: 'Required reserve balances and targets' })) {
    const value = data[key];
    const valid = key === 'reserves' ? Array.isArray(value) && value.every(r => amount(r.balance) && amount(r.target) && typeof r.name === 'string' && r.name.trim()) : amount(value);
    critical(key, label, valid);
  }
  needed('Irregular expense schedule', Number.isInteger(data.irregularMonth) && data.irregularMonth >= 0 && data.irregularMonth <= 12);
  if (!assumed.has('Split the full primary mortgage payment before using the loan schedule')) critical('homeDebt', 'Primary residence mortgage balance, rate and payoff or confirmed none',
    data.homeDebt === null || validDebt(data.homeDebt));
  if (data.emergencyReserveMonths) {
    needed('Emergency reserve balance', data.reserves?.some(isEmergency));
    if (countedSpending(data.spending).some(row => row.classification === 'escrow-duplicate')) {
      issues.push({ label: 'Escrow treatment', href: '/inputs#spending', reason: 'Verify the estimate for the retained escrow item.' });
    }
  }
  needed('Investment accounts', Array.isArray(data.accounts));
  if (assumed.has('DealStack rental snapshot')) {
    // No snapshot: rentals are left out and the gap is already listed.
  } else if (data.rentalStatus === 'stale' && Array.isArray(data.properties)) {
    issues.push({ label: 'DealStack rental snapshot', href: '/inputs#dealstack', reason: data.rentalIssue || 'Stale snapshot needs verification.' });
  } else {
    needed('DealStack rental snapshot', data.rentalStatus === 'connected' && Array.isArray(data.properties), data.rentalIssue);
  }
  if (data.rentalNotice && Array.isArray(data.properties) && ['connected', 'stale'].includes(data.rentalStatus)) {
    issues.push({ label: 'DealStack rental snapshot', href: '/inputs#dealstack', reason: data.rentalNotice });
  }
  for (const a of data.accounts ?? []) {
    const prefix = `accounts.${a.id}.`;
    critical(prefix + 'balance', `${a.name} balance`, amount(a.balance));
    critical(prefix + 'taxRate', `${a.name} tax treatment`, percent(a.taxRate));
    if (a.mode === 'distribution') critical(prefix + 'distribution', `${a.name} distributions`, amount(a.distribution));
    else needed(`${a.name} planned draw rate`, a.mode === 'draw' && percent(a.drawRate));
    needed(`${a.name} expected return`, rate(a.annualReturn));
  }
  for (const p of data.properties ?? []) {
    for (const key of ['rent', 'expenses', 'escrow', 'capex', 'reserve', 'tax']) {
      critical(key, `${p.name} ${key}`, amount(p[key]), p, p.href || '/inputs');
    }
    critical('mortgage', `${p.name} mortgage balance, rate and payoff or confirmed none`,
      Array.isArray(p.mortgages) ? p.mortgages.every(loan => validDebt(loan) && typeof loan.id === 'string')
        && new Set(p.mortgages.map(loan => loan.id)).size === p.mortgages.length
        : p.mortgage === null || validDebt(p.mortgage), p, p.href || '/inputs');
    critical('reserveBalance', `${p.name} reserve balance`, amount(p.reserveBalance), p, p.href || '/inputs');
    critical('reserveTarget', `${p.name} reserve target`, amount(p.reserveTarget), p, p.href || '/inputs');
    needed(`${p.name} rental and expense growth`, rate(p.rentGrowth) && rate(p.expenseGrowth));
    if (p.sale != null) {
      needed(`${p.name} scheduled sale amount and month`, amount(p.sale.price) && monthIndex(p.sale.month));
      critical('saleTax', `${p.name} scheduled sale tax`, amount(p.sale.tax), p, p.href || '/inputs');
      needed(`${p.name} scheduled sale transaction costs`, amount(p.sale.cost));
    }
    if (p.purchaseMonth != null) needed(`${p.name} acquisition month`, monthIndex(p.purchaseMonth));
  }
  for (const name of scenarios) for (const key of assumptions) {
    const value = data.assumptions?.[name]?.[key];
    needed(`${name} ${key}`, rate(value));
    if (key === 'returnChange' && finite(value)) {
      needed(`${name} combined account returns`, (data.accounts ?? []).every(a => rate(a.annualReturn + value)));
    }
    if (key === 'rentGrowth' && finite(value)) needed(`${name} combined rent growth`, (data.properties ?? []).every(p => rate(p.rentGrowth + value)));
    if (key === 'expenseGrowth' && finite(value)) needed(`${name} combined expense growth`, (data.properties ?? []).every(p => rate(p.expenseGrowth + value)));
  }
  needed('Known events', Array.isArray(data.events) && data.events.every(e => validEvent(e) &&
    (['obligation', 'spending'].includes(e.type) || data.properties?.some(p => p.id === e.propertyId))));
  const lastEvent = Math.max(-1, data.homeDebt?.payoffMonth ?? -1, ...(data.events ?? []).map(e => e.month ?? -1),
    ...(data.properties ?? []).flatMap(p => [...loans(p).map(l => l?.payoffMonth ?? -1), p.sale?.month ?? -1, p.purchaseMonth ?? -1]));
  if (finite(data.horizon) && data.horizon <= lastEvent) {
    issues.push({ label: 'Horizon through the last scheduled event', href: '/inputs#assumptions', reason: 'Events after the horizon are left out of the forecast' });
  }
  return { status: issues.some(i => i.missing) ? 'Not yet credible' : issues.length ? 'Needs verification' : 'Ready', issues };
}
function validMonth(v) { return typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v); }

// The owner's payoff target, from the owner's own plan first. A date saved by an earlier ledger
// close or a Master Data row never overrides it; those come back in `others` so a screen can show
// them as different dates to reconcile, never as the target (audit item 1).
export function payoffTarget(data) {
  const owner = [['Your payoff plan', data?.financialProfile?.payoff?.target], ['Your mortgage plan', data?.financialProfile?.mortgage?.targetMonth],
    ['Master Data', data?.planningContext?.mortgageTarget]];
  const found = owner.find(([, month]) => validMonth(month));
  const others = [['Master Data target month', data?.planningContext?.mortgageTarget], ['First recorded estimate', data?.ledger?.originalTarget]]
    .filter(([, month], i, all) => validMonth(month) && month !== found?.[1] && all.findIndex(([, m]) => m === month) === i);
  return { month: found?.[1] ?? null, source: found?.[0] ?? null, others };
}
function nextMonth(v) {
  if (!validMonth(v)) return '';
  return new Date(Date.parse(v + '-01') + 32 * 86400000).toISOString().slice(0, 7) + '-01';
}
export function countedSpending(value) {
  return Array.isArray(value) ? value.filter(row => row && row.review !== 'pending' && row.review !== 'excluded'
    && row.classification !== 'card-payment'
    && (row.classification !== 'escrow-duplicate' || (row.review === 'keep' && row.note?.trim()))) : [];
}

function validSpending(value) {
  const included = countedSpending(value);
  return included.length > 0 && included.every(r => typeof r.name === 'string' && r.name.trim() && amount(r.amount)) && included.some(r => r.amount > 0);
}
export function loans(p) { return Array.isArray(p.mortgages) ? p.mortgages : p.mortgage ? [{ id: 'mortgage', ...p.mortgage }] : []; }
function validDebt(d) { return d && amount(d.balance) && amount(d.annualRate) && amount(d.payment) && monthIndex(d.payoffMonth); }
function validEvent(e) { return monthIndex(e?.month) && (['obligation', 'capex'].includes(e.type) ? amount(e.amount) : finite(e.amount)) && ['obligation', 'spending', 'rent', 'expense', 'tax', 'capex'].includes(e.type)
  && (['obligation', 'spending'].includes(e.type) || Boolean(e.propertyId)); }
function percent(value) { return amount(value) && value <= 1; }
const sum = values => values.reduce((total, v) => total + v, 0);
const reserveShortfall = reserves => sum(reserves.map(r => Math.max(0, r.target - r.balance)));
const isEmergency = item => item.kind === 'emergency' || (!item.kind && /^emergency\b/i.test(item.name));
function monthlyReserves(data, normalizedSpending) {
  const floor = data.emergencyReserveMonths * Math.max(0, normalizedSpending);
  return data.reserves.map(item => data.emergencyReserveMonths && isEmergency(item)
    ? { ...item, target: Math.max(item.target, floor) } : item);
}

const meets = (available, needed) => available + 1e-7 >= needed;

// Cash in Inputs can include the dedicated account in a Master Data subtotal.
export function cashSplit(data) {
  if(data.flow) return {gross:data.flow.gross,held:data.flow.entries[2].value,liquid:data.flow.liquid};
  const gross = data.cash;
  const dedicated = data.mortgageSavings?.balance ?? data.financialProfile?.cash?.financialFreedom;
  const evidence = data.basis?.cash;
  const separateChecking = evidence?.kind === 'actual' && /checking/i.test(evidence.source) &&
    !/freedom|payoff|combined|total/i.test(evidence.source);
  const overlap = separateChecking ? 0 : data.payoffIncludedInCash ?? (gross === dedicated ||
    gross === data.financialProfile?.cash?.total ? dedicated : 0);
  const held = amount(overlap) && amount(gross) ? Math.min(gross, overlap) : 0;
  return { gross, held, liquid: amount(gross) ? gross - held : null };
}

function initial(data) {
  return {
    cash: data.flow ? null : cashSplit(data).liquid,
    homeDebt: data.homeDebt?.balance ?? 0,
    properties: data.properties.map(p => ({ balances: loans(p).map(loan => loan.balance), reserves: p.reserveBalance, sold: false })),
    accounts: data.accounts.map(a => a.balance)
  };
}

function timeline(data, name, start, initialState, employed, compare) {
  const state = structuredClone(initialState);
  const a = data.assumptions[name];
  const ordinarySpending = sum(countedSpending(data.spending).map(r => r.amount));
  const reserveBalance = sum(data.reserves.map(r => r.balance));
  const rows = [];
  const calendarStart = Number(data.asOf.slice(-2));
  for (let month = start; month < data.horizon; month++) {
    const flow=data.flow;
    const key=monthLabel(data.asOf,month);
    if(flow && month===flow.anchor) state.cash=flow.opening??flow.liquid;
    // Task #444: a forecast opened on a close never holds more than today's balances can still support.
    const capped=flow?.fromClose && finite(flow.liquid);
    if(capped && month===flow.start && finite(state.cash)) state.cash=Math.min(state.cash,flow.liquid-(state.outflows??0));
    const opening = employed ? structuredClone(state) : null;
    const monthEvents = data.events.filter(e => e.month === month);
    const home = data.homeDebt ? debtPayment(data.homeDebt, state.homeDebt, month) : { principal: 0, interest: 0 };
    const regular = ordinarySpending * monthFactor(a.spendingGrowth) ** month
      + sum(data.events.filter(e => e.type === 'spending' && e.month <= month).map(e => e.amount));
    const annualIrregular = data.irregular * monthFactor(a.spendingGrowth) ** month;
    const normalizedSpending = regular + annualIrregular / 12 + home.principal + home.interest;
    const reserveRows = monthlyReserves(data, normalizedSpending);
    const reserveFloor = sum(reserveRows.map(r => r.target));
    const reservedCash = reserveShortfall(reserveRows);
    const actionOK = compare?.(month, state, reservedCash) !== false;
    let saleProceeds = 0;
    const rentals = [];
    let sweeps=0;
    let propertyReservesOK = true;
    for (const [i, p] of data.properties.entries()) {
      const property = state.properties[i];
      if (property.sold || month < (p.purchaseMonth ?? 0)) continue;
      if (p.sale?.month === month) {
        saleProceeds += p.sale.price - sum(property.balances) - p.sale.cost - p.sale.tax;
        property.sold = true;
        property.balances.fill(0);
        property.reserves = 0;
        continue;
      }
      // Loans already paid off, by id. The rest, recorded or not, are still owed.
      const repaid = new Set(loans(p).filter((loan, i) => !(property.balances[i] > 0.005)).map(loan => loan.id));
      const loanFlows = loans(p).map((loan, i) => {
        const flow = debtPayment(loan, property.balances[i], month);
        property.balances[i] -= flow.principal;
        return { ...flow, id: loan.id };
      });
      const debt = { principal: sum(loanFlows.map(l => l.principal)), interest: sum(loanFlows.map(l => l.interest)) };
      const age = month - (p.purchaseMonth ?? 0);
      const events = data.events.filter(e => e.propertyId === p.id && e.month <= month);
      const step = type => sum(events.filter(e => e.type === type && (type !== 'capex' || e.month === month)).map(e => e.amount));
      const rental = waterfall({
        vacancy: amount(p.vacancy) ? p.vacancy : 0,
        rent: p.rent * monthFactor(p.rentGrowth + a.rentGrowth) ** age + step('rent'),
        expenses: p.expenses * monthFactor(p.expenseGrowth + a.expenseGrowth) ** age + step('expense'),
        escrow: p.escrow * monthFactor(p.expenseGrowth + a.expenseGrowth) ** age,
        capex: p.capex + step('capex'), reserve: p.reserve, tax: p.tax + step('tax'), ...debt
      });
      property.reserves += p.reserve;
      const checking=flow?.properties[p.id];
      let required=propertyFloor(data,p,rental);
      if(checking) {
        if(month===Math.max(checking.month,p.purchaseMonth??0)){
          property.checking=checking.balance;
          // Never more than the recorded balance, so money that has left isn't counted.
          property.held=finite(checking.close)?Math.min(checking.close,checking.balance):null;
          property.costs=checking.history;
          property.loanCosts=checking.history?.map((_,i)=>checking.mortgageHistory?.[i]??{});
          property.projected=0;
        }
        // Task #247: the mortgage is kept apart so a paid-off loan leaves the floor at once.
        const costs=rental.expenses+rental.escrow, loanCost=debt.principal+debt.interest;
        const loanParts=Object.fromEntries(loanFlows.map(l=>[l.id,l.principal+l.interest]));
        // Task #247: six months of the average over the last 12 months of records. Under 12 months,
        // the earlier six-month basis stays and the floor is provisional.
        const months=checking.history?.length===12?12:6;
        const recorded=property.costs?.length===months;
        const stillOwed=entry=>sum(Object.entries(entry).filter(([id])=>!repaid.has(id)).map(([,v])=>v));
        let average=recorded?(sum(property.costs)+sum(property.loanCosts.map(stillOwed)))/months:checking.average;
        let estimateNote=recorded&&property.projected<months&&checking.mortgageEstimated?'mortgage or escrow estimated':null;
        // A recorded monthly estimate may leave the mortgage out: never go below the modeled payment.
        if(!recorded&&loanCost>0&&finite(average)&&average<costs+loanCost){
          average=costs+loanCost;
          estimateNote='modeled costs, above the Settings estimate';
        }
        const floorBasis=months===12&&recorded?'year':'provisional';
        const floorEstimated=property.projected>0;
        property.costs=[...(property.costs??[]),costs].slice(-months);
        property.loanCosts=[...(property.loanCosts??[]),loanParts].slice(-months);
        property.projected=(property.projected??0)+1;
        required=finite(average)?average*6:(costs+loanCost)*6;
        const before=property.checking;
        const partial=checking.month===month && checking.asOf?.length===10 && !checking.asOf.endsWith('-01');
        // rental.cash already holds back the monthly reserve. That money stays in property checking,
        // so add it back. The six-month floor then decides what sweeps to Financial Freedom each quarter.
        const reserve=finite(p.reserve)?p.reserve:0;
        const closing=finite(before)&&!partial?before+rental.cash+reserve:null;
        const quarter=Number(key.slice(-2))%3===0;
        const sweep=closing==null?null:quarter?Math.max(0,closing-required):0;
        property.checking=closing==null?null:closing-sweep;
        property.reserves=property.checking;
        if(finite(property.held)) {
          // The part-month already in the recorded balance adds nothing a second time.
          property.held+=partial?Math.min(0,rental.cash+reserve):rental.cash+reserve;
          if(quarter) property.held=Math.min(property.held,required);
        }
        if(sweep!=null) sweeps+=sweep;
        Object.assign(rental,{before,closing:property.checking,sweep,quarter,retained:reserve,floorBasis,floorEstimated,estimateNote,excess:finite(before)?Math.max(0,before-required):null});
      }
      const covered=finite(property.reserves)?property.reserves:property.held;
      propertyReservesOK &&= finite(covered)&&meets(covered, required);
      rentals.push({ id: p.id, name: p.name, href: p.href, loanFlows, vacancy: 0, ...rental, required, reserveBalance: property.reserves });
    }
    state.homeDebt -= home.principal;
    const irregular = data.irregularMonth === 0 ? annualIrregular / 12
      : (calendarStart - 1 + month) % 12 + 1 === data.irregularMonth ? annualIrregular : 0;
    const spending = regular + irregular + home.principal + home.interest;
    const w2 = employed ? data.w2 * monthFactor(a.incomeGrowth) ** month : 0;
    const portfolio = data.accounts.map((account, i) => {
      if (month < (account.startMonth ?? 0)) return { income: 0, draw: 0,
        balance: state.accounts[i] * monthFactor(account.annualReturn + a.returnChange) };
      return distribution(account, state.accounts[i], a.returnChange);
    });
    state.accounts = portfolio.map(account => account.balance);
    const rentalCash = sum(rentals.map(r => r.cash));
    const investmentCash = sum(portfolio.map(p => p.income));
    const basement=flow?.basement;
    const sustainable = rentalCash + investmentCash + (finite(basement)?basement:0);
    const draw = sum(portfolio.map(p => p.draw));
    const obligations = sum(monthEvents.filter(e => e.type === 'obligation').map(e => e.amount));
    const extraContribution = state.extraContribution ?? 0;
    const contribution = data.contribution + extraContribution;
    const contributionIndex = data.accounts.findIndex(account => account.id === data.contributionAccount);
    // Savings move out of available cash only during employment. No assumed early loan payoff.
    const payoffTransfer = employed && opening.homeDebt > 0 && amount(data.mortgageSavings?.monthlyTransfer)
      ? data.mortgageSavings.monthlyTransfer : 0;
    // Property net stays in property checking. Direct deposits bypass spending cash.
    const net = w2 - payoffTransfer + (flow?investmentCash:sustainable) + draw - spending - obligations - contribution - (flow?.travel??0);
    if(flow?.partial && month===flow.anchor) state.cash=null;
    if(finite(state.cash)) state.cash += net + saleProceeds;
    // Which of the month's bills have cleared isn't known, so every one since the balance date is held.
    if(capped && month>=flow.since && month<=flow.start) state.outflows=(state.outflows??0)+payoffTransfer+spending+obligations+contribution+(flow.travel??0);
    let supported=null;
    if(capped && month===flow.start && finite(state.cash)) {
      supported=flow.liquid-state.outflows;
      if(state.cash>supported) {
        if(!meets(supported,reservedCash)) state.withheld=true;
        state.cash=supported;
      }
    }
    const unknown=flow && (flow.asset==null || flow.unknownReserves || state.cash==null || flow.partial || state.withheld);
    const sweepUnknown=flow && rentals.some(r=>r.sweep==null);
    const payments=flow?.payments.filter(event=>event.date.startsWith(key))??[];
    if (contributionIndex >= 0) state.accounts[contributionIndex] += data.contribution;
    if (extraContribution) state.accounts[state.extraContributionIndex] += extraContribution;
    const fundingOK = finite(state.cash) && meets(state.cash, 0);
    const reservesOK = !unknown && propertyReservesOK && meets(state.cash, reservedCash);
    rows.push({ month, opening, checkingChange:net+saleProceeds, payoffTransfer, basement,sweeps:sweepUnknown?null:sweeps,payments,
      reserveAsset:flow?.asset,reserveGap:flow?.asset==null?null:Math.max(0,sum(reserveRows.filter(isEmergency).map(r=>r.target))-flow.asset),
      afterReserves:unknown?null:state.cash-reservedCash, rentals, w2, sustainable, rentalCash, investmentCash, draw, spending, regular, irregular, home, obligations, contribution, saleProceeds,
      normalizedSpending, availableCash: opening && !unknown ? Math.max(0, Math.min(opening.cash, supported??Infinity) - reservedCash) : null,
      supported, withheld: Boolean(state.withheld),
      emergencyTarget: sum(reserveRows.filter(isEmergency).map(r => r.target)),
      propertyReserveFloor: sum(rentals.map(r => r.required)),
      cash: state.cash, reserveFloor, reserveBalance, reservedCash, propertyReservesOK, coverage: flow && month<(data.rentalStart??0)?null:normalizedSpending > 0 ? sustainable / normalizedSpending : null,
      available: Math.max(0, net), checks: {
        obligations: fundingOK || obligations + contribution + sum(rentals.map(r => r.principal + r.interest)) === 0,
        reserves: reservesOK,
        liquidity: actionOK && meets(state.cash, reservedCash),
        spending: meets(sustainable + draw, spending)
      }
    });
    if (!employed && Object.values(rows.at(-1).checks).includes(false)) break;
  }
  return rows;
}

function positionOf(data) {
  const position = {
    recordedSpending: validSpending(data.spending) ? sum(countedSpending(data.spending).map(row => row.amount)) : null,
    recordedCash: amount(data.cash) ? data.cash : null,
    employmentIncome: amount(data.w2) ? data.w2 : null,
    monthlyIrregular: amount(data.irregular) ? data.irregular / 12 : null,
    savingsTransfer: amount(data.mortgageSavings?.monthlyTransfer) ? data.mortgageSavings.monthlyTransfer : null
  };
  if (position.recordedSpending != null && position.monthlyIrregular != null) {
    position.monthlyBudget = position.recordedSpending + position.monthlyIrregular;
    if (amount(data.emergencyReserveMonths)) position.householdEmergencyTarget = position.monthlyBudget * data.emergencyReserveMonths;
    if (position.employmentIncome != null && position.savingsTransfer != null) {
      position.remainingAfterTransfer = position.employmentIncome - position.monthlyBudget - position.savingsTransfer;
    }
  }
  return position;
}

function calculate(data, check, compare, recorded = data) {
  const position = positionOf(recorded);
  if (check.status === 'Not yet credible') {
    return { confidence: check, position, current: null, forecasts: {}, first: null, durable: null };
  }
  const forecasts = Object.fromEntries(scenarios.map(name => [name, timeline(data, name, 0, initial(data), true, compare)]));
  const base = forecasts.base;
  const scenarioDates = Object.fromEntries(scenarios.map(name => {
    const rows = forecasts[name];
    const first = rows.find(r => r.coverage != null && meets(r.coverage, 1))?.month ?? null;
    let durable = null;
    let constraint = null;
    let constraintMonth = null;
    let priorFailure = null;
    for (const row of rows) {
      const path = timeline(data, name, row.month, row.opening, false, compare);
      const failed = path.find(r => Object.values(r.checks).some(passed => !passed));
      if (!failed) {
        durable = row.month;
        constraint = null;
        constraintMonth = null;
        break;
      }
      priorFailure = { start: row.month, month: failed.month, checks: Object.keys(failed.checks).filter(key => !failed.checks[key]) };
      if (constraint == null) {
        constraint = priorFailure.checks.join(', ');
        constraintMonth = failed.month;
      }
    }
    return [name, { first, durable, constraint, constraintMonth, priorFailure: durable == null ? null : priorFailure,
      ...(name === 'conservative' ? { provisional: durable } : {}) }];
  }));
  const { durable, constraint } = scenarioDates.conservative;
  const first = scenarioDates.base.first;
  const current = base[0];
  const normalizedSpending = current.regular + data.irregular / 12 + current.home.principal + current.home.interest;
  // 'Needs verification' still gets a date (#94). It's provisional: some inputs are assumed or unconfirmed.
  return { confidence: check, position, forecasts, scenarioDates, first, durable, provisional: check.status !== 'Ready', constraint,
    current: { ...current, normalizedSpending, coverage: normalizedSpending > 0 ? current.sustainable / normalizedSpending : null,
      gap: Math.max(0, normalizedSpending - current.sustainable),
      annualGap: Math.max(0, normalizedSpending - current.sustainable) * 12,
      totalReserveTarget: current.reserveFloor + current.propertyReserveFloor,
      reinvestment: data.flow?current.available:Math.max(0, current.w2 + current.sustainable - normalizedSpending - current.obligations - current.contribution - current.payoffTransfer) } };
}

export const SHORT_TODAY = 'Today’s checking doesn’t cover the month’s bills and reserves';

export function evaluate(raw, decision, saved = []) {
  const check = confidence(raw);
  if(raw.flow){
    const f=raw.flow;
    const missing=[...(raw.properties??[]).filter(p=>!Object.hasOwn(f.properties,p.id)).map(p=>p.name+' · checking match'),f.asset==null&&'Emergency asset',...(f.missingClose?.length?f.missingClose:[(f.anchor==null||f.partial)&&'Aligned opening Personal and Expense statements']),...(f.missingPropertyClose??[]),f.gross==null&&'Household balances',f.basement==null&&'Basement rent',f.missingDistribution&&'Investment distributions',f.travel==null&&'Travel transfer',f.expense==null&&'Expense transfer',
      ...Object.values(f.properties).flatMap(p=>p.missing.map(key=>p.name+' · '+key))].filter(Boolean);
    for(const label of new Set(missing)) check.issues.push({label,reason:'Unavailable · reconcile dated evidence',href:'/inputs#ledger',assumed:true});
    if(missing.length&&check.status==='Ready') check.status='Needs verification';
  }
  const data = fillGaps(raw).data;
  if(data.flow && Number.isInteger(data.horizon)) data.horizon=Math.max(data.horizon,data.flow.start+60);
  const baseline = calculate(data, check, undefined, raw);
  const withheld=Boolean(baseline.forecasts.base?.some(r=>r.withheld));
  if(withheld){
    check.issues.push({label:SHORT_TODAY,reason:'Cash after reserves and the date are withheld',href:'/inputs#ledger'});
    if(check.status==='Ready') check.status='Needs verification';
  }
  if(data.flow && baseline.current && (withheld || data.flow.partial || (data.flow.anchor==null && data.flow.missingClose?.length) || data.flow.unknownReserves || data.flow.asset==null || data.flow.liquid==null || data.flow.basement==null || data.flow.missingDistribution)){
    baseline.provisional=true;
    baseline.durable=null;
    baseline.blocked=true;
    // Screens read the per-scenario dates directly, so they go pending too.
    for(const dates of Object.values(baseline.scenarioDates??{})){
      dates.durable=null;
      dates.priorFailure=null;
      if('provisional' in dates) dates.provisional=null;
    }
  }
  const alternatives = saved.map(input => ({ type: input.type, accountId:input.accountId, result: compareDecision(data, baseline, input) }));
  alternatives.sort((a, b) => {
    const left = a.result.alternative?.durable ?? Infinity;
    const right = b.result.alternative?.durable ?? Infinity;
    if (left !== right) return left < right ? -1 : 1;
    return (b.result.annualDelta ?? -Infinity) - (a.result.annualDelta ?? -Infinity) || 0;
  });
  const selected = decision ? alternatives.find(item => item.type === decision.type)?.result ?? compareDecision(data, baseline, decision) : null;
  return { baseline, decision: selected, alternatives };
}

export const decisionTypes = ['payoff', 'acquire', 'lump', 'contribution', 'sell'];

function compareDecision(data, baseline, decision) {
  const incomplete = reason => ({ status: 'Incomplete', reason });
  if(data.flow && (baseline.blocked||baseline.confidence.status!=='Ready')) return incomplete('Ranking pending · '+baseline.confidence.issues.slice(-5).map(i=>i.label).join(', '));
  const { type, month, tax, cost, funding, forgoneReturn, accountId } = decision;
  if (!baseline.current || !decisionTypes.includes(type) || !monthIndex(month) || month + 12 > data.horizon) {
    return incomplete('Provide baseline inputs and an action month with 12 forecast months remaining.');
  }
  if (!amount(tax) || !amount(cost) || !rate(forgoneReturn)) {
    return incomplete('Enter estimated tax, transaction costs and the annual return given up. Confirm zero amounts explicitly.');
  }
  const fund = type === 'sell' ? 'sale' : type === 'contribution' ? 'surplus' : 'cash';
  if (funding !== fund) return incomplete(`Identify the funding source as ${fund}.`);
  const changed = structuredClone(data);
  const propertyIndex = data.properties.findIndex(p => p.id === decision.propertyId);
  const property = data.properties[propertyIndex];
  const accountIndex = data.accounts.findIndex(a => a.id === accountId);
  if (['lump', 'contribution', 'sell'].includes(type) && accountIndex < 0) return incomplete('Choose an investment account.');
  if (['payoff', 'sell'].includes(type) && (!property || month < (property.purchaseMonth ?? 0) || property.sale?.month <= month)) {
    return incomplete('Choose a property held at the action month.');
  }
  const propertyLoans = property ? loans(property) : [];
  const selectedLoan = propertyLoans.length === 1 ? 0 : propertyLoans.findIndex(l => l.id === decision.loanId);
  if (type === 'payoff' && selectedLoan < 0) return incomplete('Choose the mortgage to pay off.');
  if (['acquire', 'lump', 'contribution', 'sell'].includes(type) && (!amount(decision.amount) || !decision.amount)) {
    return incomplete('Enter the acquisition cash, investment, contribution increase or gross sale price.');
  }
  if (type === 'acquire') {
    const purchase = decision.property;
    const hasPurchaseTerms = purchase?.purchasePrice != null || purchase?.downPayment != null;
    if (hasPurchaseTerms && (!amount(purchase.purchasePrice) || !amount(purchase.downPayment)
      || purchase.downPayment > purchase.purchasePrice || decision.amount < purchase.downPayment + (purchase.reserveBalance ?? 0)
      || Math.abs((purchase.mortgage?.balance ?? 0) - (purchase.purchasePrice - purchase.downPayment)) > 0.01)) {
      return incomplete('Enter a valid purchase price and down payment. Cash at closing must include down payment and initial reserves.');
    }
    if (!purchase?.name || !rentalFields.every(k => finite(purchase[k])) || !amount(purchase.reserveBalance) ||
      !amount(purchase.reserveTarget) || purchase.reserveBalance < purchase.reserveTarget ||
      !(purchase.mortgage === null || validDebt(purchase.mortgage)) || purchase.mortgage?.payoffMonth >= data.horizon ||
      purchase.mortgage?.payoffMonth < month ||
      !rentalFields.slice(0, 6).every(k => amount(purchase[k])) ||
      decision.amount < purchase.reserveBalance ||
      !scenarios.every(name => rate(purchase.rentGrowth + data.assumptions[name].rentGrowth) &&
        rate(purchase.expenseGrowth + data.assumptions[name].expenseGrowth))) {
      return incomplete('Enter the acquisition operations, funded opening reserves, growth and financing or confirm no mortgage.');
    }
    changed.properties.push({ ...purchase, id: 'decision-acquisition', purchaseMonth: month });
  }
  function terms(row) {
    const balances = row.opening.properties[propertyIndex]?.balances ?? [];
    const debt = type === 'payoff' ? balances[selectedLoan] : sum(balances);
    const largestCashUse = type === 'payoff' ? debt : ['acquire', 'lump'].includes(type) ? decision.amount : 0;
    const capital = largestCashUse + cost + tax;
    const proceeds = type === 'sell' ? decision.amount - debt - cost - tax : 0;
    return { debt, capital, proceeds };
  }
  let availableFunding = Infinity;
  for (const name of scenarios) {
    const row = baseline.forecasts[name][month];
    const { debt, capital, proceeds } = terms(row);
    if (type === 'payoff' && debt <= 0) return incomplete('The mortgage is already paid at the action month.');
    if (type === 'sell' && proceeds < 0) return incomplete(`Sale proceeds fall short by ${money(-proceeds)} in the ${name} forecast.`);
    if (type === 'sell') {
      availableFunding = Math.min(availableFunding, proceeds);
      continue;
    }
    const floor = row.reservedCash;
    const cashAvailable = type === 'contribution' ? Math.min(row.available, Math.max(0, row.cash - floor)) : Math.max(0, row.opening.cash - floor);
    const usable = finite(row.supported) ? Math.min(cashAvailable, Math.max(0, row.supported - floor)) : cashAvailable;
    availableFunding = Math.min(availableFunding, usable);
    const required = capital + (type === 'contribution' ? decision.amount : 0);
    if (!meets(usable, required)) return incomplete(`Funding shortfall of ${money(required - usable)} in the ${name} forecast after reserves.`);
    if (type === 'contribution' && baseline.forecasts[name].slice(month).some((r, index) => !meets(r.available, decision.amount + (index === 0 ? capital : 0)))) {
      return incomplete(`Monthly surplus does not fund the added contribution throughout the ${name} forecast.`);
    }
  }

  const alternative = calculate(changed, baseline.confidence, (currentMonth, state, floor) => {
    if (currentMonth !== month) return;
    const { capital, proceeds } = terms({ opening: state });
    if (type === 'sell') {
      const sold = state.properties[propertyIndex];
      sold.sold = true;
      sold.balances.fill(0);
      sold.reserves = 0;
      state.accounts[accountIndex] += proceeds;
      return;
    }
    const actionFunded = meets(state.cash, capital + floor);
    state.cash -= capital;
    if (type === 'payoff') state.properties[propertyIndex].balances[selectedLoan] = 0;
    if (type === 'lump') state.accounts[accountIndex] += decision.amount;
    if (type === 'contribution') {
      state.extraContribution = decision.amount;
      state.extraContributionIndex = accountIndex;
    }
    return actionFunded;
  });

  const before = baseline.forecasts.base.slice(month, month + 12);
  const after = alternative.forecasts.base.slice(month, month + 12);
  const { capital, proceeds, debt } = terms(before[0]);
  const moved = type === 'sell' ? proceeds : type === 'contribution' ? decision.amount * 12 + capital : capital;
  return {
    status: 'Costed', funding, availableFunding,
    relativeMonths: baseline.scenarioDates?.conservative?.provisional != null && alternative.scenarioDates?.conservative?.provisional != null
      ? baseline.scenarioDates.conservative.provisional - alternative.scenarioDates.conservative.provisional : null, capital: type === 'sell' ? debt + tax + cost : capital,
    recurringCapital: type === 'contribution' ? decision.amount : 0,
    fundingImpact: type === 'contribution' ? 'Reduces monthly free cash by the added contribution.'
      : type === 'sell' ? 'Removes rental cash flow, property reserves and future loan events.'
      : 'Uses unreserved cash and gives up its entered annual return.',
    tax, cost, proceeds, opportunityCost: moved * forgoneReturn,
    interestSaved: type === 'payoff'
      ? sum(baseline.forecasts.base.slice(month).flatMap(r => r.rentals.filter(p => p.id === property.id).flatMap(p => p.loanFlows.filter(l => l.id === propertyLoans[selectedLoan].id).map(l => l.interest)))) : null,
    annualDelta: sum(after.map(r => r.sustainable)) - sum(before.map(r => r.sustainable)),
    liquidityDelta: after[0].cash - before[0].cash,
    reserveFloor: after[0].reserveFloor,
    propertyReservesOK: after[0].propertyReservesOK,
    relevantPropertyReserveChange: type === 'sell' ? -before[0].opening.properties[propertyIndex].reserves
      : type === 'acquire' ? decision.property.reserveBalance : 0,
    saleTaxWarning: type === 'sell' && decision.recapture !== 'yes',
    alternative
  };
}

export function monthLabel(asOf, month) {
  if (month == null || !validMonth(asOf)) return '—';
  const date = new Date(asOf + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + month);
  return date.toISOString().slice(0, 7);
}

export function datedPosition(data, baseline) {
  const i = Math.max(data.rentalStart??0,data.flow?.start??0);
  const row = i ? baseline.forecasts?.base?.[i] : baseline.current;
  if (!row) return null;
  const gap = Math.max(0, row.normalizedSpending - row.sustainable);
  const coverage = data.allRentalsExcluded || data.rentalStatus === 'unavailable' ? null
    : row.normalizedSpending > 0 ? row.sustainable / row.normalizedSpending : null;
  return i ? { ...row, coverage, gap, annualGap: gap * 12,
    totalReserveTarget: row.reserveFloor + row.propertyReserveFloor,
    reinvestment: data.flow?row.available:Math.max(0, row.w2 + row.sustainable - row.normalizedSpending - row.obligations - row.contribution - (row.payoffTransfer ?? 0))
  } : { ...row, coverage };
}

function checking(data, p) {
  const name = data.financialProfile?.rentals?.find(r => r.name === (p.profileName ?? p.name))?.checkingPlan;
  const matches = data.propertyCashPlans?.filter(c => c.name === (name ?? p.name) ||
    (p.profileName && (' ' + c.name.toLowerCase() + ' ').includes(' ' + p.profileName.toLowerCase() + ' ')));
  return matches?.length === 1 ? matches[0] : null;
}

function propertyFloor(data, p, r) {
  const plan = checking(data, p);
  if (!plan) return p.reserveTarget;
  const costs = r.expenses + r.escrow + r.principal + r.interest;
  return Math.max(p.reserveTarget, 6 * costs, (plan.monthlyExpenses || 0) * Math.max(6, plan.reserveMonths || 0));
}

// The app never moves money. This tells the owner what to transfer by hand: in the month after a
// quarter closes, any property checking above its six-month floor is due to Financial Freedom
// until the matching transfer shows up in the ledger. Other months show the next projected sweep.
export function sweepTransfers(data, baseline) {
  if(!data.flow || !/^\d{4}-\d{2}/.test(data.asOf ?? '')) return [];
  const today = data.flow.today ?? data.asOf;
  const [year, month] = today.slice(0, 7).split('-').map(Number);
  const quarterEnd = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
  const closed = Math.floor((month - 1) / 3) * 3;
  const quarter = closed === 0 ? (year - 1) + '-12' : year + '-' + String(closed).padStart(2, '0');
  const afterClose = (month - 1) % 3 === 0;
  return sweepPlan(data, baseline).flatMap(p => {
    const swept = p.last?.date >= quarterEnd && p.last.date <= today;
    if(afterClose && finite(p.excess) && p.excess > 0 && !swept) return [{ name: p.name, amount: p.excess, status: 'due', quarter }];
    if(afterClose && swept) return [{ name: p.name, amount: p.last.value, status: 'done', quarter, date: p.last.date }];
    if(finite(p.safe) && p.safe > 0 && p.month != null) return [{ name: p.name, amount: p.safe, status: 'upcoming', month: p.month }];
    return [];
  });
}

export function sweepPlan(data, baseline) {
  if(data.flow) return Object.entries(data.flow.properties).map(([id,p])=>{
    const rows=(baseline.forecasts?.base??[]).slice(data.flow.start).map(row=>({...row.rentals.find(r=>r.id===id),month:row.month})).filter(r=>r.id===id);
    const first=rows[0],next=rows.find(r=>r.quarter);
    return {...p, balance:first?.before??p.balance,floor:first?.required,floorBasis:first?.floorBasis??'provisional',floorEstimated:first?.floorEstimated??false,estimateNote:first?.estimateNote??null,excess:first?.excess,safe:next?.sweep,month:next?.month};
  });
  const rows = baseline.forecasts?.conservative ?? [];
  return (data.propertyCashPlans ?? []).map(plan => {
    const matches = data.properties?.filter(p => checking(data,p) === plan) ?? [];
    const property = matches.length === 1 ? matches[0] : null;
    const path = property ? rows.flatMap(row => row.rentals.filter(r => r.id === property.id)
      .map(r => ({ ...r, month: row.month }))) : [];
    if (!path.length || !amount(plan.balance) || !amount(property.reserveBalance)) return { name: plan.name, balance: plan.balance };
    const floor = path[0].required;
    const excess = Math.max(0,plan.balance - floor);
    // Checking may already include the reserve balance. Never add the two balances.
    const capped = property.basis?.reserveBalance?.source === 'Property checking · balance capped at reserve floor';
    const opening = capped ? plan.balance : Math.min(plan.balance, property.reserveBalance);
    const margin = Math.min(opening - floor, ...path.map(r =>
      opening + r.reserveBalance - property.reserveBalance - r.required));
    const safe = Math.max(0, Math.floor((margin + 1e-8) * 100) / 100);
    return { name: plan.name, balance: plan.balance, floor, floorBasis: 'provisional', excess, safe,
      month: safe > 0 ? path[0].month : null };
  });
}

// Task #247: the part of a rental balance held at its floor. It is never available to spend.
export function floorHold(balance, floor) {
  if (!finite(balance) || !finite(floor)) return null;
  return { reserved: Math.max(0, Math.min(balance, floor)), short: Math.max(0, floor - balance) };
}

export function payoffBridge(data, baseline) {
  const row = datedPosition(data,baseline);
  if (!row || row.coverage == null) return null;
  const stressed = baseline.forecasts.conservative[row.month];
  const residual = row.normalizedSpending - row.home.principal - row.home.interest;
  const result = { month:row.month,basement:row.basement,current: row.coverage, spending: row.normalizedSpending, residual, rent: row.rentalCash,
    rentBefore: row.rentalCash / row.normalizedSpending, totalAfter: residual > 0 ? row.sustainable / residual : null,
    distributions: row.investmentCash, after: residual > 0 ? row.rentalCash / residual : null,
    conservative: stressed?.coverage, durable: baseline.scenarioDates.conservative.durable,
    schedule: [], crossing: null };
  const plan = data.mortgageSavings;
  const first = baseline.forecasts.base[0];
  if(data.flow && first?.opening.homeDebt>0 && amount(plan?.monthlyTransfer)) return funding(data,baseline,result);
  if (!(first?.opening.homeDebt > 0) || !amount(plan?.balance) || !amount(plan.monthlyTransfer)) return result;
  let saved = plan.balance;
  const principal = first.opening.homeDebt;
  const annualYield = amount(plan.annualYield) ? plan.annualYield : data.savingsYield;
  const factor = monthFactor(amount(annualYield) ? annualYield : 0);
  Object.assign(result, { principal, saved, annualYield, gap: Math.max(0,principal - saved) });
  // End-of-month deposits. First avoided instalment is the month after funding.
  if (saved >= principal) result.crossing = -1;
  const target = payoffTarget(data).month;
  const index = key => Number(key.slice(0,4)) * 12 + Number(key.slice(5));
  const targetMonth = validMonth(target) ? index(target) - index(data.asOf) : null;
  if (targetMonth != null) result.target = target;
  for (const r of baseline.forecasts.base) {
    const freed = result.crossing != null && r.month > result.crossing ? data.homeDebt.payment : 0;
    const debt = Math.max(0,r.opening.homeDebt - r.home.principal);
    if (!freed) saved = saved * factor + r.payoffTransfer;
    if (result.crossing == null && saved >= debt - 1e-7) result.crossing = r.month;
    result.schedule.push({ month: r.month, debt: freed ? 0 : debt,
      saved: freed ? Math.max(0, saved - (result.schedule.at(-1)?.debt ?? principal)) : saved,
      freed, gap: Math.max(0,debt - saved),
      rate: r.w2 > 0 ? (plan.monthlyTransfer + freed) / r.w2 : null });
    if (result.crossing != null && r.month > result.crossing) break;
  }
  if (targetMonth != null) {
    if (result.crossing != null) result.monthsOffPlan = result.crossing - targetMonth;
    if (targetMonth >= 0 && targetMonth < baseline.forecasts.base.length) {
      result.targetGap = result.crossing != null && result.crossing <= targetMonth ? 0 : result.schedule[targetMonth]?.gap;
    }
  }
  return result;
}

function funding(data,baseline,result){
  const {flow,mortgageSavings:plan}=data;
  const rows=baseline.forecasts.base;
  // Task #444: a mid-month fund balance gives way to the last close, unless money has left since.
  const close=flow.fundClose;
  const fund=close && !(flow.fund?.value<close.value) ? close : flow.fund;
  let start=fund?rows.findIndex(r=>monthLabel(data.asOf,r.month)===fund.date.slice(0,7)):0;
  const saved=fund?.value??plan.balance;
  if(fund) result.fundDate=fund.date;
  if(start<0 || !amount(saved)) return result;
  const partial=fund?.date?.length===10&&!fund.date.endsWith('-01');
  if(partial){
    if(flow.today && fund.date.slice(0,7)!==flow.today.slice(0,7)){
      result.pending='Payoff fund balance dated '+formatDate(flow.today.slice(0,7)+'-01')+' is missing.';
      return result;
    }
    // The snapshot may include any of this month's deposits. Never replay them.
    if(!rows[++start])return result;
    result.scheduleNote='Forecast from '+monthLabel(data.asOf,start)+' using the recorded fund balance. Remaining deposits this month and property sweeps excluded. Transfer affordability unverified.';
  }
  const principal=rows[start].opening.homeDebt;
  const annualYield=plan.annualYield??data.savingsYield;
  const growth=amount(annualYield)?monthFactor(annualYield)-1:0;
  const target=payoffTarget(data).month;
  // A sweep already in a later fund balance would count twice, so the closes must share a date.
  const monthStart=date=>date?.length===10&&date.endsWith('-01');
  const aligned=Object.values(flow.properties??{}).every(p=>{
    if(close && fund===close) return p.asOf===fund.date;
    return !(monthStart(fund?.date)&&p.asOf?.length===10&&p.asOf!==fund.date);
  });
  const sweeping=!partial&&aligned;
  if(!partial&&!aligned) result.sweepNote='Property sweeps left out: property and payoff fund balances are dated differently.';
  function path(extra=0,sweep=sweeping,bonus=true,scenario=rows){
    let balance=saved+extra;
    const schedule=[];
    let crossing=balance>=principal?start-1:null;
    for(const row of scenario.slice(start)){
      // An unrecorded deposit stream is unknown, not zero. Stop before it can date a crossing.
      if(crossing==null&&(!finite(row.basement)||(sweep&&!finite(row.sweeps)))) return {schedule,crossing:null,unknown:true};
      const opening=row.opening.homeDebt;
      const debt=Math.max(0,opening-row.home.principal);
      const freed=crossing!=null?data.homeDebt.payment:0;
      const interest=balance*growth;
      const payments=row.payments.filter(p=>(bonus||p.kind!=='bonus')&&(!fund||p.date>=fund.date));
      const events=sum(payments.map(p=>p.amount));
      const sweeps=sweep?row.sweeps:0;
      if(freed) balance-=schedule.at(-1)?.debt??principal;
      else balance+=interest+row.payoffTransfer+(row.basement??0)+(sweeps??0)+events;
      schedule.push({month:row.month,opening:freed?0:opening,interest:freed?0:row.home.interest,principal:freed?0:row.home.principal,
        debt:freed?0:debt,saved:balance,transfer:freed?0:row.payoffTransfer,basement:freed?null:row.basement,
        sweeps:freed?0:sweeps,events:freed?0:events,payments:freed?[]:payments,earned:freed?0:interest,freed,
        gap:freed?0:Math.max(0,debt-balance),coverage:!freed&&debt>0?balance/debt:null,
        rate:row.w2>0?(plan.monthlyTransfer+freed)/row.w2:null});
      if(freed) break;
      if(balance>=debt-1e-7) crossing=row.month;
    }
    return {schedule,crossing};
  }
  const base=path();
  Object.assign(result,{principal,saved,annualYield,target,gap:Math.max(0,principal-saved)});
  if(base.unknown){
    result.pending='Funding month pending · '+[!finite(flow.basement)&&'record the basement rent deposit',
      sweeping&&rows.slice(start).some(r=>!finite(r.sweeps))&&'reconcile property checking before counting quarterly transfers'].filter(Boolean).join(' and ')+'.';
    return result;
  }
  Object.assign(result,base);
  result.options=[.6,.7,.8].map(rate=>{
    const extra=Math.max(0,principal*rate-saved);
    const crossing=path(extra).crossing;
    const window=baseline.forecasts.conservative.slice(start,(crossing??(start+59))+1);
    const margin=window.length && window.every(r=>finite(r.afterReserves))?Math.min(...window.map(r=>r.afterReserves))-extra:null;
    return {rate,extra,crossing,margin};
  });
  result.downside=path(0,sweeping,true,baseline.forecasts.conservative).crossing;
  result.withoutSweeps=path(0,false).crossing;
  result.investments=(data.accounts??[]).map(a=>{
    const n=result.crossing==null?null:Math.max(0,result.crossing-start+1);
    if(!finite(a.annualReturn)||!finite(a.taxRate)||!finite(n)||!amount(annualYield)) return {name:a.name};
    // Same lump sum and comparison window. No withdrawals, no double-counted distributions.
    const gross=saved*((1+a.annualReturn)**(n/12)-1);
    const net=gross-Math.max(0,gross)*a.taxRate;
    return {name:a.name,net,delta:net-saved*((1+annualYield)**(n/12)-1),n,restricted:a.startMonth==null||a.startMonth>start};
  });
  result.withoutBonus=path(0,sweeping,false).crossing;
  const goal=rows.findIndex(r=>monthLabel(data.asOf,r.month)===target?.slice?.(0,7));
  if(goal>=start){
    const toGoal=result.schedule.filter(r=>r.month<=goal&&!r.freed);
    result.streams=Object.fromEntries(['transfer','basement','sweeps','events','earned','principal'].map(k=>
      [k,toGoal.every(r=>finite(r[k]))?sum(toGoal.map(r=>r[k])):null]));
    result.targetGap=result.crossing!=null&&result.crossing<=goal?0:toGoal.at(-1)?.gap;
    if(result.crossing!=null) result.monthsOffPlan=result.crossing-goal;
  }
  return result;
}

// Reserve repair is a feasibility condition, never a competing investment yield.
// Compare only priced alternatives, without converting liquidity or risk to points.
export function allocationReview(data,baseline,alternatives=[]){
  const current=datedPosition(data,baseline);
  const flow=data.flow;
  const result=type=>alternatives.find(a=>a.type===type)?.result;
  const entries=[];
  const missing=baseline.blocked||baseline.confidence.status!=='Ready'||!current;
  const gap=current?.reserveGap;
  const properties=current?.rentals??[];
  const propertyGap=properties.length && properties.every(r=>finite(r.before)&&finite(r.required))?
    sum(properties.map(r=>Math.max(0,r.required-r.before))):null;
  const locked=missing||gap==null||propertyGap==null||current?.availableCash==null||gap>0||propertyGap>0;
  const add=(name,exposure,block,metrics={})=>entries.push({name,exposure,block,...metrics});
  add('Emergency reserve','Liquid · protected household cash',gap==null?'Asset unrecorded':gap>0?'Fund before new allocations':'Floor met',{gap});
  add('Property reserves','Property cash only · operating risk',propertyGap==null?'Check each statement and floor':propertyGap>0?'Restore property floors before sweeps':'Floors met',{gap:propertyGap});
  // Takes the selected scenario's result, so two scenarios of the same type stay separate.
  const costed=(name,r,exposure,missing)=>{
    if(r?.status!=='Costed'){add(name,exposure,r?.reason??missing);return;}
    const capital=r.capital+12*r.recurringCapital;
    const cashFlow=r.annualDelta;
    const delta=cashFlow-r.opportunityCost-r.tax-r.cost;
    add(name,exposure,capital>0&&r.propertyReservesOK?null:'Verify capital and reserves',{
      tax:r.tax,cashFlow,interest:r.interestSaved,liquidity:r.liquidityDelta,months:r.relativeMonths,
      opportunity:r.opportunityCost,rate:capital>0?delta/capital:null});
  };
  const loan=data.homeDebt;
  add('Mortgage payoff','Home equity · illiquid',loan?.balance>0?'Verify deduction, payoff costs and free cash':'Loan balance unavailable',
    {contract:loan?.annualRate,interest:current?.home.interest});
  costed('Rental debt',result('payoff'),'Illiquid · property concentration','Select a loan and payoff costs');
  costed('Acquisition',result('acquire'),'Illiquid · vacancy and leverage','Verify purchase, operations and financing');
  for(const [label,pattern] of [['Brokerage',/brokerage|taxable/i],['Retirement',/retire|401|ira\b/i]]){
    const types=alternatives.filter(a=>['lump','contribution'].includes(a.type)&&pattern.test(
      data.accounts?.find(x=>x.id===a.accountId)?.name??''));
    if(types.length===1) costed(label,types[0].result,label==='Retirement'?'Restricted · market risk':'Liquid · market risk','Verify contributions, returns and taxes');
    else add(label,label==='Retirement'?'Restricted · tax and access risk':'Liquid · market risk','Select one costed account scenario');
  }
  if(!locked){
    const ranked=entries.filter(e=>!e.block&&finite(e.rate)).sort((a,b)=>b.rate-a.rate);
    ranked.forEach((e,i)=>{e.rank=i+1;});
  }
  return {entries,locked,unknown:flow?.unverified??[]};
}
