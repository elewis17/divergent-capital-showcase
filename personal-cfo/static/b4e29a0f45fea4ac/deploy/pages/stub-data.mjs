import { masterReview, applyReview } from '../../src/master-data.mjs';
import { decisionTypes } from '../../src/engine.mjs';
import { normalizeDecision, normalizeInputs } from '../../src/records.mjs';
import { demoDecisions, fictionalInputs, fictionalMasterData, reviewData } from './fixtures.mjs';

export function createDataStub(base, storage, scenario = null) {
  const key = (scenario ? 'cfo-streamer-v1:' : 'cfo-fictional-preview:') + base;
  const initial = () => structuredClone({ inputs: {}, decisions: scenario?.decisions ?? demoDecisions, masterData: scenario?.masterData ?? fictionalMasterData });
  let state = initial();
  try {
    const stored = storage.getItem(key);
    if (stored) state = JSON.parse(stored);
  } catch {}
  function persist(next) {
    storage.setItem(key, JSON.stringify(next));
    state = next;
  }
  function data(review) {
    if (review && !scenario) return reviewData(review);
    const source = state.masterData;
    return { ...(scenario?.inputs ?? fictionalInputs), ...state.inputs, planningContext: {
      asOf: source.effectiveDate, events: source.sections.find(s => s.id === 'events')?.rows ?? [],
      goals: source.sections.find(s => s.id === 'goals')?.rows ?? [], rules: [], income: []
    } };
  }
  return {
    data,
    masterData: () => state.masterData,
    decisions: review => review && !scenario ? demoDecisions : state.decisions,
    reviewInputs: () => masterReview(data(), state.masterData),
    approveInputs(selection) {
      if (storage.getItem(key) && storage.getItem(key) !== JSON.stringify(state)) return 'Reload before saving.';
      persist({ ...state, inputs: applyReview(data(), state.masterData, selection) });
    },
    profile:()=>state.inputs.householdProfile ?? scenario?.inputs.householdProfile,
    saveProfile(householdProfile){
      if(storage.getItem(key)&&storage.getItem(key)!==JSON.stringify(state))return 'Reload before saving.';
      persist({...state,inputs:{...state.inputs,householdProfile}});
    },
    savingsInputs:()=>state.inputs.savingsInputs ?? (scenario?.inputs ?? fictionalInputs).financialProfile.savingsInputs,
    saveSavingsInputs(savingsInputs){
      if(storage.getItem(key)&&storage.getItem(key)!==JSON.stringify(state))return 'Reload before saving.';
      persist({...state,inputs:{...state.inputs,savingsInputs}});
    },
    saveLedger(ledger) {
      if(storage.getItem(key) && storage.getItem(key)!==JSON.stringify(state)) return 'Reload before saving.';
      persist({...state, inputs:{...state.inputs,ledger}});
    },
    saveInputs(form) {
      persist({ ...state, inputs: normalizeInputs(form, data()) });
    },
    saveDecision(form) {
      const next = normalizeDecision(form);
      if (!decisionTypes.includes(next.type)) return 'Choose a decision to compare.';
      persist({ ...state, decisions: { ...state.decisions, entries: { ...state.decisions.entries, [next.type]: next } } });
    },
    saveMasterData(form) {
      const { masterData } = state;
      const group = masterData.sections.find(section => section.id === form.section);
      if (!group || !form.cell) return 'Choose a valid section.';
      if (Number(form.revision) !== masterData.revision) return 'This record changed. Reload before saving.';
      const rows = group.rows.map((row, rowIndex) => row.map((value, columnIndex) => {
        if (group.rowIds && columnIndex === 0) return value;
        const cell = form.cell[rowIndex]?.[columnIndex];
        if (cell === null) return null;
        const type = group.columns[columnIndex].type;
        if (type === 'text' && typeof cell === 'string') return cell.slice(0, 500).trim();
        if (type !== 'text' && Number.isFinite(cell)) return cell;
        throw new Error('Invalid fixture value');
      }));
      const sections = masterData.sections.map(section => section === group ? { ...section, rows } : section);
      persist({ ...state, masterData: { ...masterData, revision: masterData.revision + 1, sections } });
    },
    reset() {
      storage.removeItem(key);
      state = initial();
    }
  };
}
