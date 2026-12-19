// Owner-approved household categories and the map from Plaid's raw codes (task #289).
// A raw code is kept on the row as source metadata, but it's never shown as a category,
// offered in a dropdown or used as a rule target. Codes not on the map need a tag.
export const APPROVED = ['Auto & Transport', 'Bills & Utilities', 'Business', 'Dining & Drinks', 'Entertainment & Rec.', 'Fees', 'Gifts',
  'Groceries', 'Health & Wellness', 'Home & Garden', 'Medical', 'Misc', 'MSA Expense', 'Primary mortgage payment', 'Shopping', 'Travel & Vacation'];

// Income and non-spending homes (task #294). Income never counts as spending. A security
// deposit is money held for a tenant (a liability) and a reimbursement just pays you back, so
// neither is income or spending. Tax and Insurance are ordinary categories: money out counts,
// a refund nets against them.
export const INCOME = ['Salary/W2 Income', 'Interest Income', 'Rental income', 'Basement rent', 'Other income'];
export const NOT_SPENDING = ['Reimbursement', 'Security deposit'];
export const EXTRA = ['Tax', 'Insurance'];
export const HOUSEHOLD_CHOICES = [...APPROVED, ...EXTRA, ...INCOME.filter(c => c !== 'Rental income'), ...NOT_SPENDING].sort((a, b) => a.localeCompare(b));
export const excludedFromSpending = c => INCOME.includes(c) || NOT_SPENDING.includes(c);

export const PLAID_MAP = {
  INCOME_WAGES: 'Salary/W2 Income',
  INCOME_INTEREST_EARNED: 'Interest Income',
  INCOME_OTHER_INCOME: 'Other income',
  ENTERTAINMENT_OTHER_ENTERTAINMENT: 'Entertainment & Rec.',
  ENTERTAINMENT_SPORTING_EVENTS_AMUSEMENT_PARKS_AND_MUSEUMS: 'Entertainment & Rec.',
  FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR: 'Dining & Drinks',
  FOOD_AND_DRINK_COFFEE: 'Dining & Drinks',
  FOOD_AND_DRINK_FAST_FOOD: 'Dining & Drinks',
  FOOD_AND_DRINK_GROCERIES: 'Groceries',
  FOOD_AND_DRINK_OTHER_FOOD_AND_DRINK: 'Dining & Drinks',
  FOOD_AND_DRINK_RESTAURANT: 'Dining & Drinks',
  GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES: 'Shopping',
  GENERAL_MERCHANDISE_CONVENIENCE_STORES: 'Misc',
  GENERAL_MERCHANDISE_DEPARTMENT_STORES: 'Shopping',
  GENERAL_MERCHANDISE_DISCOUNT_STORES: 'Shopping',
  GENERAL_MERCHANDISE_ELECTRONICS: 'Shopping',
  GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES: 'Gifts',
  GENERAL_MERCHANDISE_OFFICE_SUPPLIES: 'Business',
  GENERAL_MERCHANDISE_ONLINE_MARKETPLACES: 'Shopping',
  GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE: 'Shopping',
  GENERAL_MERCHANDISE_SPORTING_GOODS: 'Shopping',
  GENERAL_MERCHANDISE_SUPERSTORES: 'Shopping',
  GENERAL_SERVICES_ACCOUNTING_AND_FINANCIAL_PLANNING: 'Business',
  GENERAL_SERVICES_AUTOMOTIVE: 'Auto & Transport',
  GENERAL_SERVICES_OTHER_GENERAL_SERVICES: 'Misc',
  GENERAL_SERVICES_POSTAGE_AND_SHIPPING: 'Misc',
  GOVERNMENT_AND_NON_PROFIT_GOVERNMENT_DEPARTMENTS_AND_AGENCIES: 'Fees',
  HOME_IMPROVEMENT_FURNITURE: 'Home & Garden',
  HOME_IMPROVEMENT_HARDWARE: 'Home & Garden',
  HOME_IMPROVEMENT_OTHER_HOME_IMPROVEMENT: 'Home & Garden',
  HOME_IMPROVEMENT_SECURITY: 'Home & Garden',
  MEDICAL_OTHER_MEDICAL: 'Medical',
  MEDICAL_PHARMACIES_AND_SUPPLEMENTS: 'Medical',
  PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS: 'Health & Wellness',
  PERSONAL_CARE_HAIR_AND_BEAUTY: 'Health & Wellness',
  PERSONAL_CARE_LAUNDRY_AND_DRY_CLEANING: 'Misc',
  RENT_AND_UTILITIES_GAS_AND_ELECTRICITY: 'Bills & Utilities',
  RENT_AND_UTILITIES_INTERNET_AND_CABLE: 'Business',
  RENT_AND_UTILITIES_TELEPHONE: 'Business',
  RENT_AND_UTILITIES_WATER: 'Bills & Utilities',
  TRANSPORTATION_GAS: 'Auto & Transport',
  TRANSPORTATION_PARKING: 'Auto & Transport',
  TRANSPORTATION_PUBLIC_TRANSIT: 'Auto & Transport',
  TRANSPORTATION_TAXIS_AND_RIDE_SHARES: 'Auto & Transport',
  TRAVEL_LODGING: 'Travel & Vacation',
  TRAVEL_OTHER_TRAVEL: 'Travel & Vacation',
};

// Plaid's raw codes are all caps joined by underscores, like FOOD_AND_DRINK_COFFEE.
export const isRawCode = c => typeof c === 'string' && /^[A-Z]+(?:_[A-Z]+)+$/.test(c.trim());

// The category to show. A mapped raw code becomes its approved category; any other raw code
// becomes null, which means it needs a tag. Friendly names pass through unchanged.
export function cleanCategory(c) {
  if (c == null || c === '') return null;
  return isRawCode(c) ? PLAID_MAP[c.trim()] ?? null : c;
}
