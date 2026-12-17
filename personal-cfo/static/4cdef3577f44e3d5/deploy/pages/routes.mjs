export const routes = {
  '/': 'Personal CFO',
  '/cockpit': 'Original Cockpit',
  '/alfred': 'Alfred review',
  '/forecast': 'Forecast',
  '/money-flow': 'Money Flow',
  '/decisions': 'Decision Lab',
  '/decisions/payoff': 'Payoff plan',
  '/decisions/preview': 'Decision preview',
  '/inputs': 'Inputs',
  '/confidence': 'Data Confidence',
  '/master-data': 'Master Data',
  '/sign-in': 'Sign in',
  '/sign-out': 'Sign out',
  '/auth/callback': 'Sign-in callback',
  '/owner-directory': 'UAT owner directory',
  '/review-states': 'Review UAT states'
};

export function pageUrl(base, path) {
  const { pathname, search, hash } = new URL(path, 'https://cfo.invalid');
  const route = pathname.replace(/\/$/, '') || '/';
  const suffix = Object.hasOwn(routes, route) && route !== '/' ? '/' : '';
  return base + route.slice(1) + suffix + search + hash;
}
