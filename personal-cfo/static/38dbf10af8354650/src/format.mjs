// One formatter for every Personal CFO screen (CF-9). Follows the DS-F rules in the approved
// Product experience PRD (docs/design/2026-12-08-product-experience-v1.md); the test copies its vectors.
// Display only: pass unrounded values, and never feed these strings back into arithmetic.

// Words for a value that isn't there (DS-V). Never show a bare dash, NaN, null or undefined.
export const missingWords = { pending: 'Pending', statement: 'Needs statement' };

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const minus = '−';

// Whole dollars by default. { statement: true } shows cents, for figures that tie to a bank or
// loan statement; use it for every figure in that table or summary, never for just one.
export function formatMoney(value, { statement = false, missing = missingWords.pending } = {}) {
  if (!Number.isFinite(value)) return missing;
  const format = statement ? cents : dollars;
  const text = format.format(Math.abs(value));
  return value < 0 && text !== format.format(0) ? minus + text : text;
}

export const formatMonthly = (value, options) => Number.isFinite(value) ? formatMoney(value, options) + '/mo' : formatMoney(value, options);

export const formatPercent = (value, { missing = missingWords.pending } = {}) =>
  Number.isFinite(value) ? (value * 100).toFixed(1) + '%' : missing;

export const formatRatio = (value, { missing = missingWords.pending } = {}) =>
  Number.isFinite(value) ? value.toFixed(2) + '×' : missing;

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const shortMonth = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const longMonth = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function formatDate(value, { missing = missingWords.pending } = {}) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') ? day.format(new Date(value + 'T00:00:00Z')) : missing;
}

// 'Mar 2031'; { long: true } gives 'March 2031' for headlines.
export function formatMonth(value, { long = false, missing = missingWords.pending } = {}) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value ?? '') ? (long ? longMonth : shortMonth).format(new Date(value + '-01T00:00:00Z')) : missing;
}

// Display only: rewrites ISO days and months inside a line of copy (DS-F, task #73).
// Only 19xx and 20xx years and real calendar days count. Unit numbers and file names stay.
const isoInText = /(?<![\w/.=?&-])(?:19|20)\d{2}-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?(?![\w/]|-\d|\.\w)/g;
const realDay = value => new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;

// `names` are merchant names, bank descriptions and other typed text. A date inside one is left alone.
export function readableDates(text, names = []) {
  const kept = [];
  for (const name of names)
    for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) kept.push([at, at + name.length]);
  return text.replace(isoInText, (value, at) => {
    if (kept.some(([start, end]) => at < end && at + value.length > start)) return value;
    if (value.length === 7) return formatMonth(value);
    return realDay(value) ? formatDate(value) : value;
  });
}

// Record fields that hold typed or bank-supplied text. `source` and date fields are not here.
const nameKeys = new Set(['description', 'bankName', 'name', 'merchant', 'match', 'example', 'title', 'payee', 'note', 'notes',
  'category', 'customCategories', 'categoryMap', 'categoryOverrides', 'merchantRules']);

// Every such string in the records that has something date-shaped in it, and is more than a date.
export function typedNames(...records) {
  const names = new Set(), seen = new Set();
  const visit = (value, key) => {
    if (typeof value === 'string') {
      const name = value.trim();
      if (nameKeys.has(key) && name.search(isoInText) >= 0 && !/^[\d-]+$/.test(name)) names.add(name);
    } else if (value && typeof value === 'object' && !seen.has(value)) {
      seen.add(value);
      const map = key === 'categoryMap' || key === 'categoryOverrides' || key === 'merchantRules';
      for (const [field, child] of Object.entries(value))
        visit(child, Array.isArray(value) || map ? key : field === 'value' && 'field' in value ? 'match' : field);
    }
  };
  records.forEach(record => visit(record));
  return [...names];
}
