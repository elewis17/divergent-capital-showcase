// Pure screen rendering for the Pages build: route + data in, HTML out. The router feeds it the
// browser's URL and data layer; tests feed it the fictional fixtures (task #50).
import { decisionTypes, evaluate, scenarios } from '../../src/engine.mjs';
import { masterDataTotals } from '../../src/master-data.mjs';
import {
  cockpit, confidenceScreen, decisionEffects, decisions, forecast, inputs, layout,
  masterDataPage, moneyFlow, ownerDirectory, payoffPlan, reviewStates
} from '../../src/views.mjs';

function requestedType(params) {
  const type = params.get('type');
  if (type === 'invest') return 'lump';
  if (type === 'contribute') return 'contribution';
  return type;
}

function forecastPage({ route, params, stub, data, notice, token }) {
  const list = stub.decisions(params.get('review'));
  const requested = requestedType(params);
  const active = decisionTypes.includes(requested) ? requested : list.selected;
  const savedDecision = list.entries[active] ?? { type: active };
  const edit = route === '/decisions' && (params.has('edit') || decisionTypes.includes(requested));
  const evaluated = evaluate(data, edit ? savedDecision : null, Object.values(list.entries));
  const scenario = params.get('scenario');
  const property = params.get('property');
  const result = {
    data, ...evaluated, edit, savedDecision,
    scenario: scenarios.includes(scenario) ? scenario : 'base',
    property: data.properties?.some(item => item.id === property) ? property : null
  };
  switch (route) {
    case '/': return cockpit({ ...result, masterData: stub.masterData() }, token);
    case '/forecast': return forecast(result, token);
    case '/money-flow': return moneyFlow(result, token);
    case '/decisions': return decisions(result, token, notice);
    case '/decisions/payoff': return payoffPlan({ ...result, masterData: stub.masterData() }, token);
    case '/inputs': return inputs(data, token, notice, null, evaluated.baseline);
    case '/confidence': return confidenceScreen(result, token);
  }
}

export function renderRoute(context) {
  const { route, params, stub, data, token } = context;
  switch (route) {
    case '/master-data': {
      const records = stub.masterData();
      return masterDataPage(records, masterDataTotals(records), token, params.has('saved'));
    }
    case '/decisions/preview': {
      const type = requestedType(params);
      const list = stub.decisions(params.get('review'));
      const comparison = evaluate(data, list.entries[type] ?? { type });
      return layout('Decision preview', '<section class="panel"><h2>Effects</h2>' +
        decisionEffects(data, comparison.baseline, comparison.decision) + '</section>', token, '/decisions/preview', '', true, '/decisions');
    }
    case '/owner-directory': return ownerDirectory(params.get('view') === 'public');
    case '/review-states': return reviewStates(token);
    case '/auth/callback':
    case '/sign-in':
    case '/sign-out':
      return layout('Personal CFO preview', '<section class="panel login"><p>This preview uses fictional data.</p>' +
        '<a class="btn primary" href="/">Open preview</a></section>');
    default:
      return forecastPage(context) ?? layout('Page not found', '<a class="btn" href="/">Return to Cockpit</a>');
  }
}
