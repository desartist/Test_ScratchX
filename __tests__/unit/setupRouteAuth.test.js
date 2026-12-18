/**
 * POST /api/setup/reset-merchant-scratch-cards rewrites every Merchant's scratch counters. It had no
 * auth check at all; now only a signed-in Super_Admin may call it.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import { POST } from '@/app/api/setup/reset-merchant-scratch-cards/route';

const call = (body = {}) => POST(new Request('http://localhost/api/setup/reset-merchant-scratch-cards', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}));
const signedInAs = (role) => requireAuth.mockResolvedValue({ account: { _id: 'x', role }, error: null });

let merchant;
beforeEach(async () => {
  merchant = await Account.create({ email: 'shop@example.com', role: 'Merchant', status: 'active' });
});
const total = async () => (await Account.findById(merchant._id).lean()).scratchCards?.total_scratch_cards ?? 0;

it('refuses anyone who is not signed in, and changes nothing', async () => {
  requireAuth.mockResolvedValue({ account: null, error: Response.json({ success: false, error: 'Unauthorized' }, { status: 401 }) });
  expect((await call({ totalScratchCards: 5 })).status).toBe(401);
  expect(await total()).toBe(0);
});

it('refuses every role but Super_Admin', async () => {
  for (const role of ['Merchant', 'Distributor', 'Manager', 'Store_Manager', 'Sales_Executive']) {
    signedInAs(role);
    expect([role, (await call({ totalScratchCards: 5 })).status]).toEqual([role, 403]);
  }
  expect(await total()).toBe(0);
});

it('lets a Super_Admin run it, with a sane number only', async () => {
  signedInAs('Super_Admin');
  expect((await call({ totalScratchCards: -1 })).status).toBe(400);
  expect((await call({ totalScratchCards: '5000' })).status).toBe(400);
  const res = await call({ totalScratchCards: 2500 });
  expect(res.status).toBe(200);
  expect(await total()).toBe(2500);
});
