const safeArray = value => Array.isArray(value) && value.length <= 250 && value.every(r => r && typeof r === 'object' && !Array.isArray(r));

function safeLink(value, origin) {
  if (!origin || typeof value !== 'string') return null;
  try {
    const url = new URL(value, origin);
    if (url.protocol === 'https:' && !url.username && !url.password && url.origin === new URL(origin).origin) return url.toString();
  } catch {}
  return null;
}

function dealStackLink(path, config) {
  if (!config.dealStackBasePath || !config.dealStackWebOrigin) return null;
  const base = config.dealStackBasePath.replace(/\/?$/, '/');
  return safeLink(base + path, config.dealStackWebOrigin);
}

function withDealStackLinks(property, config) {
  const href = dealStackLink('holdings?property=' + encodeURIComponent(property.id), config)
    ?? safeLink(property.href, config.dealStackWebOrigin);
  const validDecisionId = typeof property.decisionId === 'string'
    && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(property.decisionId);
  const decisionHref = validDecisionId ? dealStackLink('decisions/' + property.decisionId + '/memo', config) : null;
  return { ...property, href, decisionHref };
}

function snapshotTime(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
// How far back to look when the start month's snapshot isn't complete yet.
export const carryForwardMonths = 12;

function shiftMonth(month, by) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + by);
  return date.toISOString().slice(0, 7);
}
const monthName = month => new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(month + '-01T00:00:00Z'));

// An older snapshot counts months from its own month. Move loan payoffs, sales and purchases so they
// count from the forecast start instead. A loan already paid off is dropped; a property already sold
// is no longer held.
function shiftProperty(property, by) {
  if (!by) return property;
  const shifted = { ...property };
  const month = value => Number.isInteger(value) ? value - by : value;
  const open = loan => !Number.isInteger(loan?.payoffMonth) || loan.payoffMonth - by >= 0;
  if (Array.isArray(property.mortgages)) {
    shifted.mortgages = property.mortgages.filter(open).map(loan => ({ ...loan, payoffMonth: month(loan.payoffMonth) }));
  }
  if (property.mortgage && typeof property.mortgage === 'object') {
    shifted.mortgage = open(property.mortgage) ? { ...property.mortgage, payoffMonth: month(property.mortgage.payoffMonth) } : null;
  }
  if (property.sale && typeof property.sale === 'object') {
    if (Number.isInteger(property.sale.month) && property.sale.month - by < 0) return null;
    shifted.sale = { ...property.sale, month: month(property.sale.month) };
  }
  if (Number.isInteger(property.purchaseMonth)) {
    if (property.purchaseMonth - by > 0) shifted.purchaseMonth = property.purchaseMonth - by;
    else delete shifted.purchaseMonth;
  }
  return shifted;
}

export async function readDealStack(config, owner, asOf, request = fetch) {
  const unavailable = rentalIssue => ({ rentalStatus: 'unavailable', rentalIssue, properties: [] });
  if (!config.dealStackUrl || !config.dealStackKey) return unavailable('The DealStack connection still needs to be configured.');
  if (!owner.accessToken) return unavailable('Sign in with your DealStack owner account to read the snapshot.');
  if (!monthPattern.test(asOf ?? '')) return unavailable('Save a forecast start month to select the snapshot.');
  try {
    // Newest first: the start month, then up to a year back. Any error other than an incomplete
    // month stops the search, so a foreign or broken snapshot is never skipped over.
    let snapshot;
    let back;
    const offsets = Array.from({ length: carryForwardMonths + 1 }, (_, i) => i);
    // A historical forecast may predate the first auto-publication. Never
    // backdate that portfolio or advance the owner's forecast start.
    const published = config.publicationMonth;
    if (monthPattern.test(published) && published > asOf) {
      const distance = (Number(published.slice(0, 4)) - Number(asOf.slice(0, 4))) * 12
        + Number(published.slice(5)) - Number(asOf.slice(5));
      if (distance < (config.horizon ?? 1200)) offsets.splice(1, 0, -distance);
    }
    for (back of offsets) {
      const month = shiftMonth(asOf, -back);
      const response = await request(new URL('/rest/v1/rpc/personal_cfo_rental_snapshot', config.dealStackUrl), {
        method: 'POST', headers: {
          apikey: config.dealStackKey, Authorization: 'Bearer ' + owner.accessToken, 'Content-Type': 'application/json'
        }, body: JSON.stringify({ p_forecast_month: month + '-01' }), signal: AbortSignal.timeout(5000), redirect: 'error', cache: 'no-store'
      });
      if (response.status === 401 || response.status === 403) return unavailable('Sign in again with your DealStack owner account.');
      if (!response.ok) return unavailable('The DealStack snapshot could not be loaded.');
      snapshot = await response.json();
      if (snapshot?.owner_id !== owner.id || snapshot.forecast_month !== month + '-01') {
        return unavailable('The snapshot could not be verified for this owner and forecast month.');
      }
      if (snapshot.complete !== false) break;
    }
    if (snapshot.complete === false) return unavailable('Review property classifications and rental inputs in DealStack for this forecast month.');
    if (snapshot.complete !== true || !safeArray(snapshot.properties) ||
      snapshot.properties.some(p => typeof p.id !== 'string' || typeof p.name !== 'string') ||
      new Set(snapshot.properties.map(p => p.id)).size !== snapshot.properties.length) {
      return unavailable('The DealStack snapshot returned incomplete or duplicate property records.');
    }
    const snapshotMonth = shiftMonth(asOf, -back);
    const snapshotAsOf = snapshotTime(snapshot.snapshot_at);
    if (back < 0 && !snapshotAsOf) return unavailable('The published snapshot has no valid date.');
    const freshness = config.dealStackMaxAgeDays;
    const stale = Number.isFinite(freshness) && freshness > 0
      && (!snapshotAsOf || Date.now() - Date.parse(snapshotAsOf) > freshness * 86400000);
    return {
      rentalStatus: stale ? 'stale' : 'connected',
      snapshotAsOf, snapshotMonth,
      ...(back < 0 ? { rentalStart: -back, rentalNotice: 'Rentals start in ' + monthName(snapshotMonth) + '. Earlier months have no rental data.' } : back ? { rentalNotice: 'Using DealStack data from ' + monthName(snapshotMonth) } : {}),
      ...(stale ? { lastRentalSnapshot: snapshotAsOf, rentalIssue: 'DealStack snapshot freshness needs verification.' } : {}),
      properties: snapshot.properties.map(property => shiftProperty(property, back)).filter(Boolean).map(property => withDealStackLinks({
        ...property, ...(back < 0 ? { purchaseMonth: Math.max(-back, property.purchaseMonth ?? 0) } : {}), snapshotAt: snapshotTime(property.snapshotAt) ?? snapshotAsOf
      }, config))
    };
  } catch {
    return unavailable('The DealStack snapshot could not be loaded.');
  }
}
