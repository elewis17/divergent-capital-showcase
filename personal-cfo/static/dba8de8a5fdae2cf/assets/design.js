if (document.querySelector('.input-disclosure')) {
  const openLinkedInput = () => {
    const target = document.getElementById(location.hash.slice(1));
    if (target?.matches('.input-disclosure, .spending-row')) target.open = true;
  };
  // Repeated links to a closed section do not fire hashchange.
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href]');
    if (!link || link.origin !== location.origin || link.pathname !== location.pathname || !link.hash) return;
    const target = document.getElementById(link.hash.slice(1));
    if (!target) return;
    for (let group = target.closest('details'); group; group = group.parentElement?.closest('details')) group.open = true;
    target.scrollIntoView({ block: 'start' });
  });
  window.addEventListener('hashchange', openLinkedInput);
  openLinkedInput();
}

const cashflowWhatIf = document.querySelector('[data-cashflow-what-if]');
if (cashflowWhatIf) {
  // Same rule as src/format.mjs (DS-F1): whole dollars, true minus sign. Display only.
  const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const currency = { format: value => (value < 0 && dollars.format(-value) !== '$0' ? '\u2212' : '') + dollars.format(Math.abs(value)) };
  const monthly = cashflowWhatIf.querySelector('[data-monthly-change]');
  const annual = cashflowWhatIf.querySelector('[data-annual-change]');
  cashflowWhatIf.addEventListener('input', () => {
    const amount = name => cashflowWhatIf.querySelector('input[name="' + name + '"]').valueAsNumber || 0;
    const net = amount('employment') + amount('investment') + amount('rental') + amount('business')
      - amount('retirement') - amount('expenses');
    monthly.value = currency.format(net);
    annual.value = currency.format(net * 12);
  });
}

for (const row of document.querySelectorAll('.waterfall-row')) {
  row.addEventListener('click', event => {
    if (!event.target.closest('button, a')) row.querySelector('[data-dialog]')?.click();
  });
}
for (const button of document.querySelectorAll('[data-dialog]')) {
  button.addEventListener('click', () => {
    const sheet = document.getElementById(button.dataset.dialog);
    if (!sheet || sheet.open) return;
    sheet.showModal();
    sheet?.addEventListener('close', () => button.focus(), { once: true });
  });
}
const alternativeToggle = document.querySelector('[data-alternative-toggle]');
if (alternativeToggle) {
  const baselineTimeline = document.getElementById('baseline-timeline');
  const alternativeTimeline = document.getElementById('alternative-timeline');
  alternativeToggle.addEventListener('click', () => {
    const previewing = alternativeToggle.getAttribute('aria-pressed') !== 'true';
    alternativeToggle.setAttribute('aria-pressed', String(previewing));
    baselineTimeline.hidden = previewing;
    alternativeTimeline.hidden = !previewing;
  });
}
for (const banner of document.querySelectorAll('[data-change]')) {
  const key = 'cfo-dismissed-change';
  try { if (sessionStorage.getItem(key) === banner.dataset.change) banner.hidden = true; } catch {}
  banner.querySelector('[data-dismiss-change]').addEventListener('click', () => {
    banner.hidden = true;
    try { sessionStorage.setItem(key, banner.dataset.change); } catch {}
  });
}

const steps = [
  ['Vision', 'When will my investments sustainably cover my family’s living expenses?', '/', '#main'],
  ['Where am I now?', 'The coverage ring and gap show how much of your spending investments cover today.', '/cockpit', '#coverage'],
  ['When?', 'The durable date holds to the end of the conservative forecast. First crossing is a milestone.', '/cockpit', '#durable-date'],
  ['What moves it?', 'Compare all five decisions. Only fully costed alternatives can be ranked.', '/decisions', '#baseline'],
  ['Make it credible', 'Review source dates and mortgage escrow. Count principal and interest only once.', '/inputs', '#spending'],
  ['Your decisions', 'Review these choices. Nothing is saved or sent.', '/', '#main']
];
const params = new URLSearchParams(location.search);
const step = Number(params.get('guide'));
const review = params.get('review');
if (review) {
  for (const link of document.querySelectorAll('a[href^="/"]')) {
    const target = new URL(link.href);
    if (['/', '/forecast', '/money-flow', '/confidence', '/decisions', '/inputs'].includes(target.pathname)) {
      target.searchParams.set('review', review);
      link.href = target.href;
    }
  }
  for (const form of document.querySelectorAll('form[data-json]')) {
    form.querySelectorAll('input, select, button').forEach(element => { element.disabled = true; });
    const notice = document.createElement('p');
    notice.className = 'callout';
    notice.textContent = 'This state review is read only. Return to Cockpit to edit the fictional inputs.';
    form.prepend(notice);
  }
}
const guideKey = 'cfo-walkthrough-step';
const urlFor = number => steps[number - 1][2] + '?guide=' + number;
const launcher = document.querySelector('.guide-links') ?? (document.querySelector('main') && !review ? document.querySelector('main') : null);
try {
  const resume = Number(sessionStorage.getItem(guideKey));
  if (launcher && !step && resume >= 1 && resume <= steps.length) {
    const link = document.createElement('a');
    link.href = urlFor(resume);
    link.textContent = 'Resume walkthrough';
    link.className='btn';
    launcher.prepend(link);
  }
} catch {}

if (Number.isInteger(step) && step >= 1 && step <= steps.length) {
  try { sessionStorage.setItem(guideKey, String(step)); } catch {}
  const [title, copy, , target] = steps[step - 1];
  const box = document.createElement('aside');
  box.className = 'walk';
  box.setAttribute('aria-label', 'Guided walkthrough');
  const heading = document.createElement('h2');
  heading.textContent = 'Step ' + step + ' of ' + steps.length + ' · ' + title;
  const description = document.createElement('p');
  description.textContent = copy;
  box.append(heading, description);
  if (step === 6) {
    for (const [label, text] of [
      ['Alfred visibility', 'The approved direction is an owner-only directory with no financial data in Alfred.'],
      ['Emergency reserve', 'At least six months of household spending. Property reserve targets stay separate.'],
      ['Forecast horizon', 'Review a horizon that runs past the last scheduled event. A short horizon can miss an obligation.'],
      ['Source age', 'Review which source records need to be refreshed. Older evidence may make the date unavailable.'],
      ['Scenarios and account models', 'Choose conservative assumptions and one cash-flow model for each account. These choices control the projections.'],
      ['Tax treatment and imports', 'Confirm what sale tax is included and how spending enters review. Unverified tax or spending stays flagged.'],
      ['DealStack freshness', 'Choose the snapshot age limit and decide whether you need a separate sync control.'],
      ['Misc review', 'Agree on category rules and when Misc needs more review. A spending total is only as reliable as the review behind it.']
    ]) {
      const card = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = label;
      const detail = document.createElement('p');
      detail.textContent = text;
      card.append(summary, detail);
      box.appendChild(card);
    }
  }
  const actions = document.createElement('div');
  actions.className = 'actions';
  function addLink(label, href, cls) {
    const link = document.createElement('a');
    link.className = 'btn ' + cls;
    link.textContent = label;
    link.href = href;
    actions.appendChild(link);
    return link;
  }
  if (step > 1) addLink('Back', urlFor(step - 1), 'ghost');
  addLink('Pause', location.pathname, 'ghost');
  if (step < steps.length) addLink('Next', urlFor(step + 1), 'primary');
  else addLink('Finish', '/', 'primary').addEventListener('click', () => {
    try { sessionStorage.removeItem(guideKey); } catch {}
  });
  box.appendChild(actions);
  (document.querySelector('main') ?? document.body).prepend(box);
  const highlighted = document.querySelector(target);
  highlighted?.classList.add('spotlight');
  if(highlighted instanceof HTMLDetailsElement) highlighted.open=true;
  box.scrollIntoView({block:'start'});
}
