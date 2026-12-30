// Forecast inputs and change summaries for the Pages build (#20). Originally from the
// ChatGPT Sites Worker, retired in #25.
import { assumptions, loans, money, monthLabel, scenarios } from './engine.mjs';

export function inputData(inputs, snapshot, live, draft = null, sample = {}) {
  const data = { ...(live ? {} : sample), ...inputs, ...snapshot, emergencyReserveMonths: 6, ...(live ? { environment: 'live' } : {}) };
  if (draft?.rentalHistory) data.rentalHistory = draft.rentalHistory;
  if (draft?.financialProfile) {
    const profile = draft.financialProfile;
    data.financialProfile = profile;
    if (data.homeDebt !== null && profile.mortgage) data.homeDebt = {
      ...data.homeDebt,
      balance: data.homeDebt?.balance ?? profile.mortgage.balance,
      annualRate: data.homeDebt?.annualRate ?? profile.mortgage.annualRate
    };
    if (data.homeDebt && !data.basis?.homeDebt?.source && profile.mortgage) data.basis = {
      ...data.basis, homeDebt: { kind: 'estimate', source: 'Owner estimate; principal, interest and escrow split needs a statement.', asOf: profile.asOf, reviewRequired: true }
    };
    if (profile.income?.takeHomeMonthly != null && (data.w2 == null || data.w2 === profile.income.takeHomeMonthly)) {
      data.w2 = profile.income.takeHomeMonthly;
      data.basis = { ...data.basis, w2: {
        kind: 'estimate', source: 'Rocket Money payroll estimate confirmed by owner.', asOf: profile.asOf, confirmed: true
      } };
    }
    if (!data.mortgageSavings && profile.mortgageSavings) data.mortgageSavings = profile.mortgageSavings;
    if (!data.propertyCashPlans?.length && profile.propertyCashPlans) data.propertyCashPlans = profile.propertyCashPlans;
    if (data.mortgageSavings && profile.cash?.financialFreedom != null
      && (data.mortgageSavings.balance == null || data.mortgageSavings.balance === profile.cash.priorFinancialFreedomBalance)) data.mortgageSavings = {
      ...data.mortgageSavings, balance: profile.cash.financialFreedom, estimatedBalance: true
    };
    if (profile.ledger?.rentalCreditsReclassified && Array.isArray(data.spending)) data.spending = data.spending.map(row =>
      row.name === 'Possible rental credits' && row.review === 'pending'
        ? { ...row, review: 'excluded', note: 'Owner confirmed these credits are rental income.' } : row);
    const shared = profile.rentals?.filter(r => r.sharedWithHousehold && !r.sharedAllocationVerified);
    if (shared?.length && ['connected', 'stale'].includes(data.rentalStatus)) {
      const household = new Set(data.householdPropertyIds ?? []);
      const key = value => value?.trim().toLowerCase();
      const before = data.properties.length;
      // A uniquely identified household loan protects the shared home even
      // when every display name differs. Never allocate shared costs by guess.
      const identified = shared.length === 1 && household.size === 1 &&
        data.properties.some(p => household.has(p.id));
      data.properties = data.properties.filter(p => {
        if (household.has(p.id) || p.householdUse) return false;
        const matches = profile.rentals.filter(r => r.id === p.id || (r.name &&
          [key(p.profileName), key(p.name)].includes(key(r.name))));
        if (matches.some(r => shared.includes(r))) return false;
        return Boolean(p.holdingId) || identified || matches.length === 1;
      });
      if (before === data.properties.length) data.rentalNotice = [data.rentalNotice, 'Shared home allocation remains under review'].filter(Boolean).join(' ');
      if (before > data.properties.length) {
        data.rentalNotice = [data.rentalNotice, 'Shared or unmatched rentals excluded pending mortgage and expense allocation'].filter(Boolean).join(' ');
        data.allRentalsExcluded = data.properties.length === 0;
      }
    }
  }
  if (!draft?.settings) return data;
  const settings = draft.settings;
  const lastEvent = Math.max(-1, data.homeDebt?.payoffMonth ?? -1, ...(data.events ?? []).map(event => event.month ?? -1),
    ...(data.properties ?? []).flatMap(property => [property.purchaseMonth ?? -1, property.sale?.month ?? -1,
      ...loans(property).map(loan => loan?.payoffMonth ?? -1)]));
  const scenarioSettings = Object.fromEntries(scenarios.map(name => [name, Object.fromEntries(assumptions.map(key =>
    [key, data.assumptions?.[name]?.[key] ?? settings.assumptions?.[name]?.[key]]))]));
  return {
    ...data, maxAgeDays: data.maxAgeDays ?? settings.maxAgeDays,
    irregularMonth: data.irregularMonth ?? settings.irregularMonth,
    horizon: data.horizon ?? Math.min(1200, Math.max(settings.minimumHorizon, lastEvent + settings.monthsAfterEvent + 1)),
    assumptions: scenarioSettings, forecastDraftSettings: true
  };
}

const coverage = value => (value * 100).toFixed(1) + '%';

export function compareChanges(before, after, asOf, priorMonth = asOf) {
  const parts = [];
  function changed(label, previous, next, format) {
    if (previous != null && next != null && previous !== next) {
      parts.push(label + ' ' + format(previous) + ' → ' + format(next));
    }
  }
  changed('Spending', before.current?.normalizedSpending, after.current?.normalizedSpending, money);
  changed('Coverage', before.current?.coverage, after.current?.coverage, coverage);
  if (before.durable != null && after.durable != null) {
    changed('Durable date', monthLabel(priorMonth, before.durable), monthLabel(asOf, after.durable), value => value);
  }
  if (parts.length && after.durable == null && after.confidence.status !== 'Ready') parts.push('Date still needs verification.');
  return parts.length ? JSON.stringify({ id: crypto.randomUUID(), parts }) : null;
}
