import { formatRupees } from './clientApi';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A calendar day from the server, "2027-03-31" -> "31 Mar 2027". */
export function dayLabel(day) {
  const [year, month, date] = String(day || '').split('-').map(Number);
  return MONTHS[month - 1] && date ? `${date} ${MONTHS[month - 1]} ${year}` : '—';
}

export const daysText = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** What more entries cost. Never "to be confirmed": without an approved price it says so in plain words. */
export function priceLine(pricing) {
  if (!pricing) return "Additional entries will be paid. We'll tell you the price before you buy.";
  const tax = pricing.taxPercent > 0 ? ` + ${pricing.taxPercent}% GST` : '';
  return `Additional entries cost ${formatRupees(pricing.ratePaise / 100)} each${tax}.`;
}

// "Only 20 left" starts at a fifth of the free entries.
const FEW_LEFT = 0.2;

/**
 * The one thing a retailer should know about their entries now, or null: { tone, text }.
 * Only for who activated the add-on; nobody else has a balance.
 */
export function entriesMessage(status) {
  const { state, free, paidLeft = 0, paidBought = 0 } = status || {};
  if (state === 'no_credits') {
    if (paidBought > 0 || !free) return { tone: 'none', text: 'No entries available. Add entries to continue.' };
    if (free.used >= free.granted) return { tone: 'none', text: `You've used all ${free.granted} free entries.` };
    return { tone: 'none', text: 'Your free entry allowance has expired.' };
  }
  if (state === 'active' && paidLeft === 0 && free && free.left <= Math.ceil(free.granted * FEW_LEFT)) {
    return { tone: 'few', text: `Only ${free.left} free ${free.left === 1 ? 'entry' : 'entries'} left.` };
  }
  return null;
}

/** Seconds -> "00:24". */
export const clock = (seconds) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
