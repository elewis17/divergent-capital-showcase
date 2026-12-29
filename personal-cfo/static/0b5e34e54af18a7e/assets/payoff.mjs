const cents = amount => Math.round(Math.max(0, Number.isFinite(amount) ? amount : 0) * 100);

function calendarMonth(value) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  return match ? Number(match[1]) * 12 + Number(match[2]) - 1 : null;
}

const monthKey = index => Math.floor(index / 12) + '-' + String(index % 12 + 1).padStart(2, '0');

export function payoffProjection(plan) {
  const start = calendarMonth(plan.start);
  const target = calendarMonth(plan.target);
  const refundMonth = calendarMonth(plan.refundMonth);
  const gap = cents(plan.remaining);
  const salary = cents(plan.salary);
  const rentals = cents(plan.rentalAnnual);
  const bonus = cents(plan.bonusAnnual);
  const rentalDelay = Math.max(0, Math.floor(plan.rentalDelay || 0));
  const refund = cents(plan.refund);
  if (start == null) return { monthly: 0, date: null, targetGap: null };

  const contributionsBy = month => {
    const elapsed = month - start;
    const rentalMonths = Math.max(0, elapsed - rentalDelay);
    const creditedRefund = refundMonth > start && refundMonth <= month ? refund : 0;
    return salary * elapsed + Math.round((rentals * rentalMonths + bonus * elapsed) / 12) + creditedRefund;
  };
  let date = gap === 0 ? plan.start : null;
  for (let month = start + 1; !date && month <= start + 1200; month++) {
    if (contributionsBy(month) >= gap) date = monthKey(month);
  }
  return {
    monthly: (salary + (rentals + bonus) / 12) / 100,
    date,
    targetGap: target >= start ? Math.max(0, gap - contributionsBy(target)) / 100 : null
  };
}

export function payoffMonthLabel(month) {
  return month ? new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(month + '-01T00:00:00Z')) : 'Funding gap remains';
}

export function payoffTimeline(plan, date) {
  const start = calendarMonth(plan.start);
  const target = calendarMonth(plan.target);
  const finish = calendarMonth(date);
  const end = Math.max(start + 1, target ?? start, finish ?? start) + 3;
  const x = month => (3 + 94 * Math.max(0, month - start) / (end - start)).toFixed(2) + '%';
  return { start: x(start), target: target == null ? null : x(target), finish: finish == null ? null : x(finish) };
}

// Savings are held against principal, never applied as a loan payment.
export function payoffCoverage(principal, saved, extra = 0, targetPercent = null) {
  if (![principal, saved, extra].every(v => Number.isFinite(v) && v >= 0 && Number.isSafeInteger(cents(v))) ||
      !cents(principal) || (targetPercent != null && !(Number.isFinite(targetPercent) && targetPercent >= 0 && targetPercent <= 100))) return null;
  const debt = cents(principal);
  const dedicated = cents(saved);
  const combined = dedicated + cents(extra);
  return { current: Math.min(1, dedicated / debt), possible: Math.min(1, combined / debt),
    shortfall: Math.max(0, debt - combined) / 100,
    surplus: Math.max(0, combined - debt) / 100,
    extraNeeded: targetPercent == null ? null : Math.max(0, Math.ceil(debt * targetPercent / 100 - 1e-7) - dedicated) / 100 };
}

export function bindPayoffControls(root) {
  const panel = root.querySelector('[data-payoff-plan]');
  if (!panel) return;
  const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const control = name => panel.querySelector('[name="' + name + '"]');
  const display = name => panel.querySelector('[data-payoff-' + name + ']');
  const update = () => {
    const data = panel.dataset;
    const extra = control('extraSavings');
    if (extra) {
      const target = control('coverageTarget');
      const result = payoffCoverage(Number(data.principal), Number(data.dedicated),
        extra.value === '' && !extra.validity.badInput ? 0 : extra.valueAsNumber,
        target.value === '' && !target.validity.badInput ? null : target.valueAsNumber);
      const exact = n => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
      display('scenario').textContent = result ?
        (100 * result.possible).toFixed(1) + '% of remaining principal covered. ' +
        exact(result.shortfall) + ' still to fund.' +
        (result.surplus ? ' ' + exact(result.surplus) + ' exceeds principal.' : '') +
        (result.extraNeeded == null ? '' : ' Additional savings needed from today’s dedicated balance to reach ' +
          target.valueAsNumber + '% · ' + exact(result.extraNeeded)) :
        'Enter nonnegative savings and a target between 0% and 100%.';
    }
    const plan = payoffProjection({
      start: data.payoffStart, target: data.payoffTarget, remaining: Number(data.payoffRemaining),
      salary: control('transfer').checked ? Number(data.payoffTransfer) : 0,
      rentalAnnual: control('rentals').checked ? Number(data.payoffRentals) : 0,
      bonusAnnual: control('bonus').checked ? Number(data.payoffBonus) : 0,
      rentalDelay: control('rentalDelay').valueAsNumber,
      refund: control('refund').valueAsNumber, refundMonth: control('refundMonth').value
    });
    display('date').textContent = payoffMonthLabel(plan.date);
    display('monthly').textContent = currency.format(plan.monthly);
    display('gap').textContent = plan.targetGap == null ? 'Target date needed' : currency.format(plan.targetGap);
    const timeline = payoffTimeline({ start: data.payoffStart, target: data.payoffTarget }, plan.date);
    if (display('finish')) {
      display('finish').setAttribute('cx', timeline.finish ?? timeline.start);
      display('glow').setAttribute('cx', timeline.finish ?? timeline.start);
      display('line').setAttribute('x2', timeline.finish ?? timeline.start);
      display('marker')?.setAttribute('x', timeline.target ?? timeline.start);
      display('point').setAttribute('visibility', plan.date ? 'visible' : 'hidden');
      display('finish-label').textContent = plan.date ? 'Estimated funding · ' + payoffMonthLabel(plan.date) : 'Funding gap remains';
    }
  };
  panel.addEventListener('input', update);
  update();
}

if (typeof document !== 'undefined') bindPayoffControls(document);
