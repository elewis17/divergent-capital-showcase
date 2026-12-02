export function masterDataTotals(records) {
  const table = id => records.sections.find(section => section.id === id)?.rows ?? [];
  const balance = id => table('position').find(row => row[0] === id)?.[2];
  const total = values => values.length && values.every(Number.isFinite) ? values.reduce((sum, value) => sum + value, 0) : null;
  const cash = total(['A01', 'A02'].map(balance));
  const financialAssets = total([cash, balance('A03'), balance('A04')]);
  const monthlyGrossRent = total(table('properties').map(row => row[3]));
  const grossCompensation = total(table('employment').filter(row => ['I01', 'I02'].includes(row[0])).map(row => row[3]));
  const annualRentalNetEstimate = table('rental-performance').find(row => row[0] === 'Estimated net rental cash flow')?.[1];
  const annualGrossRent = monthlyGrossRent == null ? null : monthlyGrossRent * 12;
  const impliedAnnualRentalCosts = annualGrossRent != null && Number.isFinite(annualRentalNetEstimate) ? annualGrossRent - annualRentalNetEstimate : null;
  const mortgage = table('mortgage').find(row => row[0] === 'L01');
  const annualEscrow = total([mortgage?.[6], mortgage?.[7]]);
  const annualPiti = Number.isFinite(mortgage?.[4]) ? mortgage[4] * 12 : null;
  const annualPrincipalInterest = annualEscrow != null && annualPiti != null && annualPiti >= annualEscrow ? annualPiti - annualEscrow : null;
  return {
    cash, financialAssets, estimatedNetWorth: total([financialAssets, balance('A05')]),
    grossCompensation, monthlyGrossRent, annualGrossRent, annualRentalNetEstimate,
    impliedAnnualRentalCosts, impliedMonthlyRentalCosts: impliedAnnualRentalCosts == null ? null : impliedAnnualRentalCosts / 12,
    monthlyRentalNetEstimate: Number.isFinite(annualRentalNetEstimate) ? annualRentalNetEstimate / 12 : null,
    annualRentByProperty: Object.fromEntries(table('properties').map(row => [row[0], Number.isFinite(row[3]) ? row[3] * 12 : null])),
    balancesByAsset: Object.fromEntries(table('position').map(row => [row[0], row[2]])),
    annualPiti, monthlyEscrow: annualEscrow == null ? null : annualEscrow / 12,
    monthlyPrincipalInterest: annualPrincipalInterest == null ? null : annualPrincipalInterest / 12, annualPrincipalInterest
  };
}

// Applies one Master Data section edit. Returns the next records, or 'bad-form' / 'stale'.
// Shared by the Sites Worker and the Pages build (#20).
export function applyMasterDataEdit(saved, form) {
  const section = saved.sections.find(section => section.id === form.section);
  if (!section || !form.cell || typeof form.cell !== 'object') return 'bad-form';
  if (saved.revision !== Number(form.revision)) return 'stale';
  const rows = section.rows.map((row, rowIndex) => row.map((value, colIndex) => {
    if (colIndex === 0 && section.rowIds) return value;
    const cell = form.cell[rowIndex]?.[colIndex];
    if (cell === null) return null;
    if (section.columns[colIndex].type === 'currency' || section.columns[colIndex].type === 'number') {
      if (!Number.isFinite(cell) || Math.abs(cell) > Number.MAX_SAFE_INTEGER) throw new Error('Invalid amount');
      return cell;
    }
    if (typeof cell !== 'string' || cell.length > 500) throw new Error('Invalid text');
    return cell.trim();
  }));
  return { effectiveDate: saved.effectiveDate, sections: saved.sections.map(item => item === section ? { ...item, rows } : item) };
}
