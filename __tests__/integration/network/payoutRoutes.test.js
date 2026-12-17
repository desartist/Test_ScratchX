/**
 * Payout routes (P1 step 8) that don't need a transaction: payout details in Settings (who may
 * save them, and that a change clears ScratchX's verification), what a retailer sees of their
 * distributor's details, and who may use the admin and earner routes.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn(), getLoginToken: jest.fn() }));
jest.mock('@/lib/services/auditLogService', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));

import { requireAuth, getLoginToken } from '@/lib/auth';
import Account from '@/models/accountModel';
import { PUT as detailsPUT } from '@/app/api/settings/payment-details/route';
import { GET as retailerViewGET } from '@/app/api/merchant/distributor-payment-details/route';
import { POST as payoutPOST, GET as payoutsGET } from '@/app/api/admin/payouts/route';
import { POST as approvePOST } from '@/app/api/admin/commissions/approve/route';
import { GET as myPayoutsGET } from '@/app/api/earnings/payouts/route';

let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `z${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const as = (a) => {
  const plain = a.toObject ? a.toObject() : a;
  requireAuth.mockResolvedValue({ account: plain, error: null });
  getLoginToken.mockResolvedValue(plain);
};
const req = (method, body) => new Request('http://localhost/x', { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const details = { accountHolderName: 'Ravi', accountNumber: '998877665544', ifscCode: 'ICIC0004321', bankName: 'ICICI Bank', upiId: null };

beforeEach(() => {
  requireAuth.mockReset();
  getLoginToken.mockReset();
});

it('a Super Distributor saves payout details without a QR; a Distributor still needs one', async () => {
  const sd = await make('Super_Distributor');
  as(sd);
  const res = await detailsPUT(req('PUT', details));
  expect(res.status).toBe(200);
  expect((await res.json()).paymentDetails).toMatchObject({ accountNumber: '998877665544', bankName: 'ICICI Bank', verified: false });
  as(await make('Distributor'));
  expect((await detailsPUT(req('PUT', details))).status).toBe(400);
  as(await make('Merchant'));
  expect((await detailsPUT(req('PUT', details))).status).toBe(403);
});

it('changing where money goes clears verification; saving the same details keeps it', async () => {
  const sd = await make('Super_Distributor', { paymentDetails: { ...details, verified: true, verifiedAt: new Date() } });
  // The signed-in copy can be stale (cached): the route reads the flag fresh.
  as({ ...sd.toObject(), paymentDetails: { ...details, verified: false } });
  await detailsPUT(req('PUT', details));
  expect((await Account.findById(sd._id).lean()).paymentDetails.verified).toBe(true);
  await detailsPUT(req('PUT', { ...details, accountNumber: '111122223333' }));
  expect((await Account.findById(sd._id).lean()).paymentDetails).toMatchObject({ verified: false, verifiedAt: null });
});

it('a retailer sees how to pay their distributor, not ScratchX’s verification', async () => {
  const admin = await make('Super_Admin');
  const dist = await make('Distributor', { paymentDetails: { ...details, qrCodeImage: 'data:image/png;base64,AA', verified: true, verifiedBy: admin._id } });
  as(await make('Merchant', { parentId: dist._id }));
  const body = await (await retailerViewGET(req('GET'))).json();
  expect(body.paymentDetails).toEqual({ ...details, qrCodeImage: 'data:image/png;base64,AA' });
});

it('admin routes: Super_Admin only, with a reason; earners see only their own payouts', async () => {
  const dist = await make('Distributor');
  as(dist);
  expect((await payoutsGET(new Request('http://localhost/x'))).status).toBe(403);
  expect((await approvePOST(req('POST', { earnerId: String(dist._id), reason: 'x' }))).status).toBe(403);
  const mine = await (await myPayoutsGET()).json();
  expect(mine.data).toEqual({ payouts: [], details: { onFile: false, verified: false } });

  as(await make('Super_Admin'));
  expect((await payoutPOST(req('POST', { earnerId: String(dist._id) }))).status).toBe(400); // no reason
  expect((await myPayoutsGET()).status).toBe(403);
});
