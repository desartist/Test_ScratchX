import { dayLabel, daysText, priceLine } from './addonText';

/**
 * The terms a retailer accepts when activating the Lucky Draw add-on.
 *
 * Approved by the owner on 2027-01-01 as version 2027-01. If the words change, get them approved again
 * and give the offer a new terms version; while ADDON_TERMS_APPROVED is false the page says it is a draft.
 */
export const ADDON_TERMS_APPROVED = true;

export function addonTerms(offer, pricing) {
  return [
    {
      title: 'Free entries',
      points: [
        `Activating Lucky Draw is free until ${dayLabel(offer.lastDay)} and gives your business ${offer.freeEntries} free entries.`,
        `Free entries can be used for ${daysText(offer.freeDays)}, counting the day you activate. Unused ones then end.`,
        'Each business gets the free entries once, shared by all its stores and Lucky Draws.',
      ],
    },
    {
      title: 'Using entries',
      points: [
        'Each confirmed customer entry uses one entry. Scanning the QR or asking for a code uses none.',
        'When no entries are left, new customers cannot enter until you add more.',
        'Entries already confirmed, tickets, winners and prize claims stay, also after your free entries end.',
      ],
    },
    { title: 'More entries', points: [priceLine(pricing), 'You are never charged automatically.'] },
    {
      title: 'Your account',
      points: [
        'Only the account owner can activate Lucky Draw, with a code sent to the registered mobile number.',
        'You are responsible for the prizes you offer and for giving them to the winners.',
      ],
    },
  ];
}
