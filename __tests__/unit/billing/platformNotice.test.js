/** The notice retailers and distributors accept says what the plans really give: 365 days, then renew. */
import fs from 'fs';
import { DISTRIBUTOR_POLICY, MERCHANT_POLICY } from '@/lib/platformNoticeContent';

it.each([['retailers', MERCHANT_POLICY], ['distributors', DISTRIBUTOR_POLICY]])('%s', (_, policy) => {
  const text = policy.sections.flatMap((s) => s.blocks.map((b) => b.text || b.items.join(' '))).join('\n');
  expect(policy.sections.map((s) => s.heading)).toEqual(['1. Important Platform Usage Notice', '2. Subscription Notice', '3. Confirmation']);
  expect(text).toContain('Each plan includes 365 days of unlimited scratches');
  expect(text).toContain('After these 365 days, retailers must renew their plan');
  expect(text).toContain('the requirement to renew the plan after those 365 days');
  expect(text).not.toMatch(/month|recharge/i);
});

it.each(['app/(dashboard)/billing/checkout/page.js', 'app/(dashboard)/billing/page.js'])('%s says the same', (file) => {
  const page = fs.readFileSync(file, 'utf8');
  expect(page).not.toMatch(/no renewal|forever|active for lifetime/i);
  expect(page).toContain('365 days of unlimited scratch cards');
});

it('"Back to Plans" on the checkout opens the page with the Renew button', () => {
  const page = fs.readFileSync('app/(dashboard)/billing/checkout/page.js', 'utf8');
  expect(page).toMatch(/router\.push\("\/subscription"\)\}[^>]*>\s*Back to Plans/);
  expect(page).not.toContain('push("/billing")');
});
