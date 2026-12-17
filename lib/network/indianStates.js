// States and union territories a region can cover. Region states are checked
// against this list so a typo ("Maharastra") can't slip past the overlap check.
export const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat',
  'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh',
  'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan',
  'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  // Union territories
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry',
];

const key = (value) => String(value ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
const BY_KEY = new Map(INDIAN_STATES.map((name) => [key(name), name]));
BY_KEY.set(key('NCT of Delhi'), 'Delhi');
BY_KEY.set(key('Orissa'), 'Odisha');
BY_KEY.set(key('Pondicherry'), 'Puducherry');

/** The canonical state name, or null if it isn't an Indian state or UT. */
export function canonicalState(value) {
  return BY_KEY.get(key(value)) || null;
}
