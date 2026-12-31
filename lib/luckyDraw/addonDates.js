import { istDay } from './display';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The first moment free entries are gone: `days` calendar days in India, the activation day counted. */
export const freeEntriesExpiry = (activatedAt, days) => new Date(Date.parse(`${istDay(activatedAt)}T00:00:00+05:30`) + days * DAY_MS);

/** The last day something ending at `end` (not included) can be used: "2027-04-29". */
export const lastDayBefore = (end) => istDay(new Date(new Date(end).getTime() - 1));
