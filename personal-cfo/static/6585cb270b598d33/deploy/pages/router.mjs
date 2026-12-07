import { bindJsonForms } from '../../assets/forms.js';
import { bindPayoffControls } from '../../assets/payoff.mjs';
import { decisionTypes, evaluate, scenarios } from '../../src/engine.mjs';
import { masterDataTotals } from '../../src/master-data.mjs';
import { normalizeDecision } from '../../src/records.mjs';
import {
  cockpit, confidenceScreen, decisionEffects, decisions, forecast, inputs, layout,
  masterDataPage, moneyFlow, ownerDirectory, reviewStates
} from '../../src/views.mjs';
import { createAuth } from '../../src/client/auth.mjs';
import config from './config.mjs';
import { demoDecisions, fictionalInputs, fictionalMasterData, reviewData } from './fixtures.mjs';
import { pageUrl } from './routes.mjs';
import { createDataStub } from './stub-data.mjs';
import { createSupabaseData } from './supabase-data.mjs';

const base = document.documentElement.dataset.basePath;
const url = new URL(location.href);
const local = path => pageUrl(base, path);
const routeFor = pathname => pathname.startsWith(base) ? '/' + pathname.slice(base.length).replace(/\/$/, '') : null;
const route = routeFor(url.pathname);
const params = url.searchParams;
const demoToken = 'fictional-preview';
const halt = () => new Promise(() => {});
const panel = (title, body) => layout(title, '<section class="panel login">' + body + '</section>');

// Live mode (#20): Supabase sign-in, then the household's own records. Without a config the
// build stays the fictional in-browser preview from #19.
const auth = config && createAuth({ supabaseUrl: config.supabaseUrl, anonKey: config.anonKey, prefix: config.prefix, base });
let gate = null;
let stub;
if (!auth) {
  stub = createDataStub(base, sessionStorage);
} else if (route === '/auth/callback') {
  const next = await auth.finishSignIn(location.href);
  location.replace(next ?? local('/sign-in') + '?failed');
  await halt();
} else if (route === '/sign-in') {
  gate = panel('Sign in', '<p>Private. Owner sign-in required.</p>' +
    (params.has('failed') ? '<p role="alert">Sign-in didn\'t complete. Try again.</p>' : '') +
    '<button class="btn primary" type="button" data-google-sign-in>Continue with Google</button>');
} else {
  const access = await auth.access();
  if (access.status === 'signed-out') {
    location.replace(local('/sign-in') + '?next=' + encodeURIComponent(location.pathname + location.search));
    await halt();
  } else if (access.status === 'not-authorized') {
    gate = panel('Not authorized', '<p>This account isn\'t allowed into Personal CFO.</p><button class="btn" type="button" data-sign-out>Sign out</button>');
  } else if (access.status !== 'ok') {
    gate = panel('Unavailable', '<p>Personal CFO storage isn\'t reachable right now. Try again in a minute.</p>');
  } else {
    try {
      stub = await createSupabaseData({ supabaseUrl: config.supabaseUrl, anonKey: config.anonKey, prefix: config.prefix,
        accessToken: access.session.accessToken, householdId: access.householdId, live: config.live,
        propertyOwnerId: route === '/' ? access.session.userId : undefined,
        sample: config.live ? {} : fictionalInputs,
        fixtures: config.live ? {} : { rental: { properties: fictionalInputs.properties, rentalStatus: fictionalInputs.rentalStatus }, demoDecisions, reviewData, masterData: fictionalMasterData }
      }).load();
    } catch {
      gate = panel('Unavailable', '<p>Personal CFO couldn\'t load your records. Reload to try again.</p>');
    }
  }
}
const data = stub?.data(params.get('review'));
const notice = params.has('saved') ? 'Saved.' : '';

function forecastPage() {
  const list = stub.decisions(params.get('review'));
  const requested = params.get('type');
  const active = decisionTypes.includes(requested) ? requested : list.selected;
  const savedDecision = list.entries[active] ?? { type: active };
  const edit = route === '/decisions' && params.has('edit');
  const evaluated = evaluate(data, edit ? savedDecision : null, Object.values(list.entries));
  const scenario = params.get('scenario');
  const property = params.get('property');
  const result = {
    data, ...evaluated, edit, savedDecision,
    scenario: scenarios.includes(scenario) ? scenario : 'base',
    property: data.properties?.some(item => item.id === property) ? property : null
  };
  switch (route) {
    case '/': return cockpit({ ...result, masterData: stub.masterData() }, demoToken);
    case '/forecast': return forecast(result, demoToken);
    case '/money-flow': return moneyFlow(result, demoToken);
    case '/decisions': return decisions(result, demoToken, notice);
    case '/inputs': return inputs(data, demoToken, notice, null, evaluated.baseline);
    case '/confidence': return confidenceScreen(result, demoToken);
  }
}

function renderPage() {
  if (gate) return gate;
  switch (route) {
    case '/master-data': {
      const records = stub.masterData();
      return masterDataPage(records, masterDataTotals(records), demoToken, params.has('saved'));
    }
    case '/decisions/preview': {
      const type = params.get('type');
      const list = stub.decisions(params.get('review'));
      const comparison = evaluate(data, list.entries[type] ?? { type });
      return layout('Decision preview', '<section class="panel"><h2>Effects</h2>' +
        decisionEffects(data, comparison.baseline, comparison.decision) + '</section>', demoToken, '/decisions');
    }
    case '/owner-directory': return ownerDirectory(params.get('view') === 'public');
    case '/review-states': return reviewStates(demoToken);
    case '/auth/callback':
    case '/sign-in':
    case '/sign-out':
      return layout('Personal CFO preview', '<section class="panel login"><p>This preview uses fictional data.</p>' +
        '<a class="btn primary" href="/">Open preview</a></section>');
    default:
      return forecastPage() ?? layout('Page not found', '<a class="btn" href="/">Return to Cockpit</a>');
  }
}

async function sendJson(destination, form, signal) {
  signal?.throwIfAborted();
  const path = routeFor(new URL(destination, location.href).pathname);
  const fail = (message, status = 400) => Response.json({ message }, { status });
  const saved = path => ({ redirected: true, url: new URL(local(path), location.origin).href });
  if (params.has('review')) return fail('State reviews are read only.');
  switch (path) {
    case '/decisions/preview': {
      const decision = normalizeDecision(form);
      const result = evaluate(data, decision);
      return new Response(decisionEffects(data, result.baseline, result.decision));
    }
    case '/decisions': {
      const error = await stub.saveDecision(form);
      return error ? fail(error) : saved('/decisions?saved');
    }
    case '/inputs': {
      const error = await stub.saveInputs(form);
      return error ? fail(error, 409) : saved('/inputs?saved#spending');
    }
    case '/master-data': {
      const error = await stub.saveMasterData(form);
      return error ? fail(error) : saved('/master-data?saved#' + encodeURIComponent(form.section));
    }
    default:
      return fail('Page not found.', 404);
  }
}

function rebaseLinks(root) {
  for (const attribute of ['href', 'action', 'data-preview']) {
    for (const element of root.querySelectorAll('[' + attribute + '^="/"]')) {
      const path = element.getAttribute(attribute);
      if (!path.startsWith('//') && !path.startsWith(base)) element.setAttribute(attribute, local(path));
    }
  }
}

const rendered = new DOMParser().parseFromString(renderPage(), 'text/html');
rendered.body.querySelectorAll('script').forEach(script => script.remove());
document.title = rendered.title;
document.body.className = rendered.body.className;
document.body.replaceChildren(...rendered.body.childNodes);
const badge = document.querySelector('.app-header .preview-label');
if (badge) {
  if (config?.live) badge.remove();
  else badge.textContent = config ? 'UAT · Fictional household' : 'Preview · Fictional data';
}
document.querySelector('[data-google-sign-in]')?.addEventListener('click', () => auth.startSignIn(params.get('next') ?? base));
document.querySelector('[data-sign-out]')?.addEventListener('click', () => auth.signOut());

const signOut = document.querySelector('form[action="/sign-out"]');
signOut?.addEventListener('submit', event => {
  event.preventDefault();
  if (auth) return auth.signOut();
  stub.reset();
  location.assign(local('/sign-in'));
});
const exportLink = document.querySelector('a[href="/master-data.json"]');
exportLink?.addEventListener('click', event => {
  event.preventDefault();
  const records = stub.masterData();
  const blob = new Blob([JSON.stringify({ ...records, totals: masterDataTotals(records) }, null, 2)], {
    type: 'application/json'
  });
  const link = document.createElement('a');
  link.download = 'personal-cfo-fictional-master-data.json';
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
await import('../../assets/design.js');
rebaseLinks(document.body);
bindJsonForms(document, { sendJson, home: base });
bindPayoffControls(document);
if (url.hash) {
  const target = document.getElementById(url.hash.slice(1));
  if (target instanceof HTMLDetailsElement) target.open = true;
  target?.scrollIntoView();
}
document.body.dataset.ready = 'true';
