export const routes = {
  '/': 'Personal CFO',
  '/cockpit': 'Original Cockpit',
  '/alfred': 'Alfred review',
  '/forecast': 'Forecast',
  '/money-flow': 'Money Flow',
  '/decisions': 'Decision Lab',
  '/decisions/payoff': 'Payoff plan',
  '/decisions/preview': 'Decision preview',
  '/inputs': 'Settings',
  '/settings': 'Settings',
  '/transactions': 'Transactions',
  '/budget': 'Budget',
  '/spending': 'Spending',
  '/safe': 'Safe to spend',
  '/statements': 'Statements',
  '/calendar': 'Calendar',
  '/confidence': 'Data Confidence',
  '/master-data': 'Master Data',
  '/sign-in': 'Sign in',
  '/sign-out': 'Sign out',
  '/auth/callback': 'Sign-in callback',
  '/owner-directory': 'UAT owner directory',
  '/review-states': 'Review UAT states'
};

// Inputs was renamed Settings (builder package §4). Old links keep working: the
// app still calls the screen '/inputs' inside, but every link points at /settings/.
const aliases = { '/inputs': '/settings' };

// Money and Plan sub-navigation, in the exact order from the builder package.
export const subnav = {
  money: [['calendar', 'Calendar', '/calendar'], ['budget', 'Budget', '/budget'], ['transactions', 'Transactions', '/transactions'], ['accounts', 'Accounts', '/?tab=money&section=accounts']]
};

// Which footer tab and sub-tab each detail route belongs to.
export const placement = {
  '/cockpit': ['today'], '/transactions': ['money', 'transactions'], '/budget': ['money', 'budget'], '/spending': ['money', 'budget'],
  '/safe': ['plan'], '/statements': ['plan', 'statements'], '/money-flow': ['today'],
  '/calendar': ['money', 'calendar'], '/forecast': ['plan', 'calendar'], '/decisions': ['plan', 'decisions'],
  '/decisions/preview': ['plan', 'decisions'], '/decisions/payoff': ['plan', 'plan'], '/inputs': ['settings', 'settings'],
  '/settings': ['settings', 'settings'], '/master-data': ['settings', 'settings'], '/confidence': ['settings', 'settings']
};

export function pageUrl(base, path) {
  const { pathname, search, hash } = new URL(path, 'https://cfo.invalid');
  const plain = pathname.replace(/\/$/, '') || '/';
  const route = aliases[plain] ?? plain;
  const suffix = Object.hasOwn(routes, route) && route !== '/' ? '/' : '';
  return base + route.slice(1) + suffix + search + hash;
}

// Keep the versioned page cache key when Google returns to the validated app path.
// Only pass destinations already validated by finishSignIn, never callback parameters.
export function signedInPage(path, buildId) {
  const target = new URL(path, 'https://cfo.invalid');
  if (!/^[a-f0-9]{16}$/.test(target.searchParams.get('build') ?? '')) {
    target.searchParams.set('build', buildId);
  }
  return target.pathname + target.search;
}
