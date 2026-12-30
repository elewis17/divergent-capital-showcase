// Live data layer for the Pages build (#20). Same shape as stub-data.mjs, backed by the
// household tables from #17 (cfo_ in production, uat_cfo_ in UAT). Every request sends the
// signed-in user's token, and row-level security limits it to their household.
//
// Rules carried over from the Sites Worker:
// - Saves are revision-checked. A save based on stale data changes nothing and says so.
// - A prepared import is claimed once, only into an empty record.
// - Master Data edits never touch the saved forecast inputs. Blank Inputs fields are filled from
//   Master Data when the data is read (#95), so saved Inputs always win.
// - Without a DealStack connection, rentals show as unavailable (or the last snapshot for the
//   same month, marked stale).
import { readDealStack } from '../../src/dealstack.mjs';
import { decisionTypes, evaluate } from '../../src/engine.mjs';
import { masterReview, applyReview, applyMasterDataEdit, fillFromMasterData, withoutMasterDataFills } from '../../src/master-data.mjs';
import { compareChanges, inputData } from '../../src/owner-data.mjs';
import { decisionSet, normalizeDecision, normalizeInputs } from '../../src/records.mjs';

export const staleMessage = 'This record changed somewhere else. Reload before saving.';
const unavailable = { properties: [], rentalStatus: 'unavailable', rentalIssue: 'The live DealStack connection requires setup.' };

export function createSupabaseData({ supabaseUrl, anonKey, prefix, accessToken, householdId, live, ownerId, propertyOwnerId, sample = {},
  fixtures = {}, draft = null, request = (...args) => fetch(...args) }) {
  if (!/^(uat_)?cfo_$/.test(prefix)) throw new Error('Unknown table prefix.');
  const table = name => new URL(`/rest/v1/${prefix}${name}`, supabaseUrl);
  const headers = extra => ({ apikey: anonKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...extra });
  const scoped = (name, query = {}) => {
    const url = table(name);
    url.search = new URLSearchParams({ household_id: `eq.${householdId}`, ...query });
    return url;
  };
  async function call(url, init = {}) {
    const response = await request(url, { cache: 'no-store', redirect: 'error', ...init, headers: headers(init.headers) });
    if (!response.ok) throw new Error(`Personal CFO storage returned ${response.status}.`);
    return response.status === 204 ? null : response.json();
  }
  const one = async name => (await call(scoped(name, { select: '*' })))[0] ?? null;

  // The household gate has already passed. DealStack also requires both rows to belong to auth.uid().
  async function loadHomePurchase() {
    if (!live) return sample.homePurchase;
    if (!propertyOwnerId) return;
    const url = new URL('/rest/v1/mortgages', supabaseUrl);
    url.search = new URLSearchParams({
      select: 'properties!inner(purchase_price,acquisition_financing)',
      user_id: `eq.${propertyOwnerId}`,
      'properties.user_id': `eq.${propertyOwnerId}`,
      is_household: 'eq.true',
      limit: '2',
    });
    const rows = await call(url, { signal: AbortSignal.timeout(3500) });
    if (rows.length !== 1 || !rows[0].properties) return;
    const { purchase_price, acquisition_financing } = rows[0].properties;
    if (!(purchase_price > 0)) return;
    return {
      purchasePrice: Number(purchase_price),
      originalPrincipal: acquisition_financing == null ? null : Number(acquisition_financing),
    };
  }

  // The snapshot may use an alias instead of the household's short property
  // name. Resolve only the signed-in owner's IDs. Keep addresses out of Inputs.
  async function resolvePortfolio(result, rentals) {
    if (!live || !ownerId || !result?.properties?.length || !rentals?.some(r => r.sharedWithHousehold && !r.sharedAllocationVerified)) return;
    const readOwned = (name, query) => {
      const url = new URL('/rest/v1/' + name, supabaseUrl);
      url.search = new URLSearchParams({ user_id: 'eq.' + ownerId, ...query });
      return call(url, { signal: AbortSignal.timeout(4000) }).catch(() => []);
    };
    const [loans, properties] = await Promise.all([
      readOwned('mortgages', { select: 'property_id', is_household: 'eq.true' }),
      readOwned('properties', { select: 'id,address,name' })
    ]);
    result.householdPropertyIds = [...new Set(loans.map(l => l.property_id).filter(Boolean))];
    const key = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const holdings = master?.records?.sections?.find(s => s.id === 'properties')?.rows ?? [];
    const matchesAddress = (source, label) => {
      const name = key(label);
      return /^\d+ .+/.test(name) && (key(source.address) + ' ').startsWith(name + ' ');
    };
    result.publishedCount = result.properties.length;
    result.properties = result.properties.map(property => {
      const source = properties.find(p => p.id === property.id);
      if (!source) return property;
      const rows = holdings.filter(row => matchesAddress(source, row[1]));
      if (rows.length === 1 && properties.filter(p => matchesAddress(p, rows[0][1])).length === 1) {
        const [holdingId, profileName, use] = rows[0];
        if (/primary residence|shared|household/i.test(use)) return { ...property, householdUse: true };
        if (/^residential rental$/i.test(use)) return { ...property, holdingId, profileName };
      }
      const matches = rentals.filter(r => {
        const name = key(r.name);
        return name && (name === key(source.name) || (/^\d+ /.test(name) &&
          (key(source.address) + ' ').startsWith(name + ' ')));
      });
      return matches.length === 1 ? { ...property, profileName: matches[0].name } : property;
    });
  }

  // Insert when there's no row yet; otherwise update only if the revision still matches.
  async function write(name, row, fields) {
    if (!row) {
      // If another tab created the row first, the insert conflicts (409): treat it as stale.
      const response = await request(table(name), { method: 'POST', cache: 'no-store', redirect: 'error',
        headers: headers({ Prefer: 'return=representation' }), body: JSON.stringify({ household_id: householdId, ...fields }) });
      if (response.status === 409) return null;
      if (!response.ok) throw new Error(`Personal CFO storage returned ${response.status}.`);
      return (await response.json())[0] ?? null;
    }
    const [updated] = await call(scoped(name, { revision: `eq.${row.revision}` }), { method: 'PATCH',
      headers: { Prefer: 'return=representation' }, body: JSON.stringify(fields) });
    return updated ?? null;
  }

  let record = null;
  let master = null;
  let homePurchase;
  let rentalSnapshot;
  // Private forecast overlay (#21), read-only. Older databases may not have the table yet.
  let activeDraft = draft;

  // Like the Worker: a saved start month wins; if none was saved, use the private settings' one.
  const savedInputs = () => {
    const inputs = record?.inputs ?? {};
    return !inputs.asOf && activeDraft?.settings?.asOf ? { ...inputs, asOf: activeDraft.settings.asOf } : inputs;
  };
  // The month to read DealStack for. Falls back to Master Data's start month (#95); data() fills the
  // same month from Master Data and lists it as an estimate.
  const startMonth = () => saved().inputs.asOf || fillFromMasterData({}, master?.records).asOf;
  const saved = () => ({ inputs: savedInputs(), decision: record?.decision ?? null,
    change: record?.change_summary ?? null, lastSnapshot: record?.dealstack_snapshot ?? null });
  const snapshot = () => {
    if (!live) return fixtures.rental ?? unavailable;
    const { lastSnapshot } = saved();
    const asOf = startMonth();
    const fetched = rentalSnapshot && rentalSnapshot.asOf === asOf ? rentalSnapshot.result : null;
    if (fetched && fetched.rentalStatus !== 'unavailable') return fetched;
    return lastSnapshot && lastSnapshot.asOf === asOf && lastSnapshot.snapshot?.properties
      ? { ...unavailable, rentalStatus: 'stale', lastRentalSnapshot: lastSnapshot.snapshot.snapshotAsOf, properties: lastSnapshot.snapshot.properties }
      : fetched ?? unavailable;
  };
  const data = review => review && fixtures.reviewData ? fixtures.reviewData(review)
    : { ...fillFromMasterData(inputData(saved().inputs, snapshot(), live, activeDraft, sample), master?.records), homePurchase,
      ...uatSavingsInputs() };
  // Task #363: the private overlay replaces the fictional profile in UAT. Keep its savings figures.
  function uatSavingsInputs() {
    const fictional = !live && sample.financialProfile?.savingsInputs;
    return fictional && !saved().inputs.savingsInputs && !activeDraft?.financialProfile?.savingsInputs ? { savingsInputs: fictional } : {};
  }

  return {
    async load({ readOnly = false } = {}) {
      const [records, masterRow, settings, purchase] = await Promise.all([
        one('owner_records'), one('master_data'), one('owner_settings').catch(() => null), loadHomePurchase().catch(() => undefined),
      ]);
      [record, master] = [records, masterRow];
      homePurchase = purchase;
      if (settings?.forecast_draft) activeDraft = settings.forecast_draft;
      const empty = !record || Object.keys(record.inputs ?? {}).length === 0;
      if (empty && !readOnly) {
        const pending = await one('pending_owner_import');
        if (pending && Array.isArray(pending.inputs?.spending)) {
          const claimed = await write('owner_records', record, { inputs: pending.inputs });
          if (claimed) {
            record = claimed;
            await call(scoped('pending_owner_import'), { method: 'DELETE' });
          }
        }
      }
      const inputs = saved().inputs;
      rentalSnapshot = live && ownerId ? {
        asOf: startMonth(),
        result: await readDealStack({
          publicationMonth: new Date().toISOString().slice(0, 7), horizon: inputs.horizon,
          dealStackUrl: supabaseUrl, dealStackKey: anonKey,
          dealStackWebOrigin: 'https://divergentcapitalllc.com', dealStackBasePath: '/dealstack/',
          dealStackMaxAgeDays: inputs.maxAgeDays ?? activeDraft?.settings?.maxAgeDays,
        }, { id: ownerId, accessToken }, startMonth(), request),
      } : undefined;
      await resolvePortfolio(rentalSnapshot?.result, activeDraft?.financialProfile?.rentals);
      return this;
    },

    data,
    change: () => saved().change,
    decisions: review => review && fixtures.demoDecisions ? fixtures.demoDecisions
      : saved().decision || live ? decisionSet(saved().decision) : (fixtures.demoDecisions ?? decisionSet(null)),
    masterData: () => master ? { revision: master.revision, ...master.records } : (live ? null : fixtures.masterData ?? null),

    reviewInputs() {
      return masterReview(record?.inputs ?? {}, this.masterData(), data());
    },
    async approveInputs(selection) {
      if (!master || !selection.length) return staleMessage;
      const latest = await one('master_data');
      if (latest?.revision !== master.revision) return staleMessage;
      const inputs = applyReview(record?.inputs ?? {}, this.masterData(), selection, data());
      const updated = await write('owner_records', record, { inputs });
      if (!updated) return staleMessage;
      record = updated;
    },

    async bank(action,connection){
      if(live)throw Error('Use the separate banking portal.');
      if(!['connect','repair','cancel','finish','status','sync','disconnect','inbox',...live?[]:['fixture','simulate','notify']].includes(action))throw Error('Unknown action');
      return call(new URL('/functions/v1/cfo-plaid',supabaseUrl),{
        method:'POST',body:JSON.stringify({action,connection,environment:'sandbox'}),
        signal:AbortSignal.timeout(60000)
      });
    },
    profile:()=>record?.inputs?.householdProfile,
    async saveProfile(householdProfile){
      if(!record)return 'A saved household record is required.';
      const updated=await write('owner_records',record,{inputs:{...record.inputs,householdProfile}});
      if(!updated)return staleMessage;
      record=updated;
    },
    async saveSavingsInputs(savingsInputs){
      if(!record)return 'A saved household record is required.';
      const updated=await write('owner_records',record,{inputs:{...record.inputs,savingsInputs}});
      if(!updated)return staleMessage;
      record=updated;
    },
    savingsInputs:()=>record?.inputs?.savingsInputs??activeDraft?.financialProfile?.savingsInputs??(live?undefined:sample.financialProfile?.savingsInputs),
    async saveLedger(ledger) {
      const updated=await write('owner_records',record,{inputs:{...record?.inputs,ledger}});
      if(!updated) return staleMessage;
      record=updated;
    },
    async saveInputs(form) {
      const before = data();
      const next = withoutMasterDataFills(normalizeInputs(form, before), before);
      const nextSnapshot = live && next.asOf !== saved().inputs.asOf ? unavailable : snapshot();
      const change = compareChanges(evaluate(before).baseline,
        evaluate(fillFromMasterData(inputData(next, nextSnapshot, live, activeDraft, sample), master?.records)).baseline,
        next.asOf || startMonth(), before.asOf);
      const updated = await write('owner_records', record, { inputs: next, change_summary: change && JSON.parse(change) });
      if (!updated) return staleMessage;
      record = updated;
    },

    async saveDecision(form) {
      const next = normalizeDecision(form);
      if (!decisionTypes.includes(next.type)) return 'Choose a decision to compare.';
      const current = data();
      const evaluated = evaluate(current, next);
      const old = this.decisions();
      const updatedSet = { selected: '', entries: { ...old.entries, [next.type]: next } };
      const before = evaluate(current, old.entries[next.type]).decision?.alternative ?? evaluated.baseline;
      const change = compareChanges(before, evaluated.decision?.alternative ?? evaluated.baseline, current.asOf);
      const updated = await write('owner_records', record, { decision: updatedSet, change_summary: change && JSON.parse(change) });
      if (!updated) return staleMessage;
      record = updated;
    },

    async saveMasterData(form) {
      const current = this.masterData();
      if (!current) return 'No master records loaded.';
      let next;
      try { next = applyMasterDataEdit(current, form); } catch { return 'Check the highlighted values.'; }
      if (next === 'bad-form') return 'Choose a valid section.';
      if (next === 'stale') return staleMessage;
      // The first save starts from the fixture (UAT), so continue its revision count instead of
      // restarting at 1, or a form loaded before this save would still pass the check.
      const updated = await write('master_data', master, master ? { records: next } : { records: next, revision: current.revision + 1 });
      if (!updated) return staleMessage;
      master = updated;
    },
  };
}
