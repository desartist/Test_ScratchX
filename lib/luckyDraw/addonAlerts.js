import { dayLabel, daysText } from './addonText';

/**
 * The words of every alert about the Lucky Draw add-on: { title, lines, path, label }. The app shows the
 * title and lines as a notification; the email adds a greeting and the button.
 */
const ADDON = { path: '/lucky-draws/addon', label: 'Explore Lucky Draw' };
const USAGE = { path: '/lucky-draws/usage', label: 'View Plan & Usage' };
const entries = (n, kind = 'free') => `${n} ${kind} ${n === 1 ? 'entry' : 'entries'}`;
const paidStill = (n) => `You still have ${entries(n, 'paid')}, so customers can keep entering.`;

export const ADDON_ALERTS = {
  offer_open: ({ offer }) => ({
    title: `Lucky Draw is here: ${entries(offer.freeEntries)}`,
    lines: [
      'Give customers another reason to shop with you: they scan a QR, enter in seconds, and you pick the winners.',
      `Activate Lucky Draw by ${dayLabel(offer.lastDay)} and get ${entries(offer.freeEntries)}, valid for ${daysText(offer.freeDays)} after activation. There is no activation charge.`,
    ],
    ...ADDON,
  }),
  offer_ending: ({ offer }) => ({
    title: `Last days to get ${offer.freeEntries} free Lucky Draw entries`,
    lines: [`The free offer ends on ${dayLabel(offer.lastDay)}. Activate before then to get ${entries(offer.freeEntries)}, valid for ${daysText(offer.freeDays)}. There is no activation charge.`],
    ...ADDON,
  }),
  activated: ({ free }) => ({
    title: 'Lucky Draw is activated',
    lines: [`${entries(free.granted)} were added to your account. You can use them until ${dayLabel(free.lastDay)}.`],
    path: '/lucky-draws/new',
    label: 'Create Your First Lucky Draw',
  }),
  no_draw: ({ free }) => ({
    title: 'Start your first Lucky Draw',
    lines: [`Your ${entries(free.left)} are ready to use until ${dayLabel(free.lastDay)}. Choose the prizes and dates, and customers can enter with a QR.`],
    path: '/lucky-draws/new',
    label: 'Create Lucky Draw',
  }),
  used: ({ free, paidLeft }) =>
    free.left > 0
      ? {
          title: `${free.used} of your ${free.granted} free Lucky Draw entries are used`,
          lines: [
            `${entries(free.left)} left, until ${dayLabel(free.lastDay)}.`,
            paidLeft > 0 ? `After that, your ${entries(paidLeft, 'paid')} are used.` : 'When they are used, new customers can’t enter. Contact us if you need more entries.',
          ],
          ...USAGE,
        }
      : {
          title: `You’ve used all ${free.granted} free Lucky Draw entries`,
          lines: [
            paidLeft > 0 ? paidStill(paidLeft) : 'New customers can’t enter until you add entries. Contact us if you need more.',
            'Everyone who has already entered stays in the draw, and you can still draw the winners.',
          ],
          ...USAGE,
        },
  free_ending: ({ free, paidLeft }) => ({
    title: `Your free Lucky Draw entries end on ${dayLabel(free.lastDay)}`,
    lines: [
      `You have ${entries(free.left)} left. The ones not used by then will end.`,
      ...(paidLeft > 0 ? [paidStill(paidLeft)] : []),
      'Customers who have already entered are not affected.',
    ],
    ...USAGE,
  }),
  free_expired: ({ free, paidLeft }) => ({
    title: 'Your free Lucky Draw entries have ended',
    lines: [
      `${free.granted - free.used} of your ${free.granted} free entries were not used and ended on ${dayLabel(free.lastDay)}.`,
      paidLeft > 0 ? paidStill(paidLeft) : 'New customers can’t enter until you add entries. Contact us if you need more.',
      'Everyone who has already entered stays in the draw, and you can still draw the winners.',
    ],
    ...USAGE,
  }),
  // Retailers on a Smart plan from before the offer. `canActivate`: the free offer is still open after that
  // day. `openDraw`: { name, lastDay } of a draw that takes entries past it.
  unlimited_ending: ({ untilDay, offer, canActivate, openDraw }) => ({
    title: `Your unlimited Lucky Draw entries end on ${dayLabel(untilDay)}`,
    lines: [
      `Your Smart plan includes Lucky Draw without an entry limit until ${dayLabel(untilDay)}. After that day, new customers can enter only with the Lucky Draw add-on.`,
      ...(openDraw ? [`This affects “${openDraw.name}”, which takes entries until ${dayLabel(openDraw.lastDay)}.`] : []),
      canActivate
        ? `You can activate the add-on once your unlimited entries end, until ${dayLabel(offer.lastDay)}: ${entries(offer.freeEntries)} for ${daysText(offer.freeDays)}, with no activation charge.`
        : 'Please contact us before that day, so your Lucky Draw can keep taking entries.',
      'Everyone who has already entered stays in the draw, and you can still draw the winners.',
    ],
    ...(canActivate ? { path: '/lucky-draws', label: 'View Lucky Draws' } : { path: '/support', label: 'Contact Support' }),
  }),
};
