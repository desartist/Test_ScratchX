/** The dashboard's plan card: days left, the last days, and once the 365 days are over. */
jest.mock('@/components/dashboard/smart/SubscriptionHero.module.css', () => ({ __esModule: true, default: new Proxy({}, { get: (_t, k) => String(k) }) }));
jest.mock('@/components/ui/Skeleton', () => ({ __esModule: true, default: () => null }));

import React from 'react';
import { renderToString } from 'react-dom/server';
import SubscriptionHero from '@/components/dashboard/smart/SubscriptionHero';

const show = (props) =>
  renderToString(<SubscriptionHero planName="ScratchX Smart" totalDays={365} validUntil="Dec 30, 2026" used={212} {...props} />)
    .replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

it('counts the days while they run', () => {
  const card = show({ dayOf: 40, daysRemaining: 325 });
  expect(card).toMatch(/Day 40 of 365 .*Unlimited Scratches Valid until Dec 30, 2026 212 Used 325 Days Access left View Usage Choose Plans/);
  expect(card).not.toMatch(/end in|Renew/);
});

it('warns in the last week, in good English on the last day', () => {
  expect(show({ dayOf: 358, daysRemaining: 7 })).toContain('Your unlimited scratch cards end in 7 days.');
  expect(show({ dayOf: 364, daysRemaining: 1 })).toContain('Your unlimited scratch cards end in 1 day.');
});

it.each([-1, 0, null])('says they have ended and offers to renew (days left: %p)', (daysRemaining) => {
  const card = show({ dayOf: 366, daysRemaining, ended: true });
  expect(card).toMatch(/Unlimited Scratches Ended on Dec 30, 2026 212 Used 0 Days Access left Renew your plan to continue with unlimited scratch cards\. View Usage Renew Plan/);
  expect(card).not.toMatch(/-1|Day 366|end in/);
});

it('never says ended while it is still loading', () => {
  expect(show({ loading: true, ended: true })).not.toMatch(/ended|Renew/);
});
