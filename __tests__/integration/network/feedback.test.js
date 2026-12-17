/**
 * Feedback and feature requests (P1 step 13): Super Distributors and Distributors submit and see
 * their own (tagged with their region); ScratchX triages them and replies; the submitter is told.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import Region from '@/models/regionModel';
import Notification from '@/models/notificationModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { GET as mineGET, POST as submitPOST } from '@/app/api/feedback/route';
import { GET as inboxGET } from '@/app/api/admin/feedback/route';
import { PATCH as updatePATCH } from '@/app/api/admin/feedback/[id]/route';

let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `fb${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const req = (method, url, body) => new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });

it('submit, see your own, triage, reply', async () => {
  const sd = await make('Super_Distributor');
  const region = await Region.create({ name: 'Kerala South', code: `KS${seq}`, states: ['Kerala'], superDistributorId: sd._id });
  const dist = await make('Distributor');
  await setDistributorSuperDistributor(dist._id, sd._id);
  const other = await make('Distributor');

  signInAs(dist);
  expect((await submitPOST(req('POST', '/x', { type: 'feature_request', category: 'nonsense', title: 't', body: 'b' }))).status).toBe(400);
  expect((await submitPOST(req('POST', '/x', { type: 'feature_request', category: 'lucky_draw', title: '', body: 'b' }))).status).toBe(400);
  const sent = await json(await submitPOST(req('POST', '/x', { type: 'feature_request', category: 'lucky_draw', title: 'Bulk QR print', body: 'Print all store QRs at once' })));
  expect(sent.status).toBe(201);
  expect(sent.data).toMatchObject({ status: 'new', regionName: 'Kerala South', submitterRole: 'Distributor' });
  expect(String(sent.data.regionId)).toBe(String(region._id));

  signInAs(other);
  await submitPOST(req('POST', '/x', { type: 'feedback', category: 'payments', title: 'Payout slow', body: 'Took 10 days' }));
  expect((await json(await mineGET())).data.items.map((i) => i.title)).toEqual(['Payout slow']); // only their own

  signInAs(await make('Merchant'));
  expect((await submitPOST(req('POST', '/x', { type: 'feedback', category: 'other', title: 't', body: 'b' }))).status).toBe(403);
  expect((await inboxGET(req('GET', '/x'))).status).toBe(403);

  signInAs(await make('Super_Admin'));
  const inbox = (await json(await inboxGET(req('GET', '/x?status=new')))).data;
  expect(inbox.counts.new).toBe(2);
  expect(inbox.items.find((i) => i.title === 'Bulk QR print')).toMatchObject({ submitter: expect.any(String) });
  expect((await json(await inboxGET(req('GET', `/x?regionId=${region._id}`)))).data.total).toBe(1);
  expect((await json(await inboxGET(req('GET', '/x?category=payments')))).data.total).toBe(1);

  const id = sent.data._id;
  expect((await updatePATCH(req('PATCH', '/x', {}), { params: Promise.resolve({ id }) })).status).toBe(409); // nothing changed
  const planned = await json(await updatePATCH(req('PATCH', '/x', { status: 'planned', reply: 'Coming in January' }), { params: Promise.resolve({ id }) }));
  expect(planned.data).toMatchObject({ status: 'planned', reply: 'Coming in January' });
  expect(await Notification.countDocuments({ ownerId: dist._id, title: 'Your feature request is planned' })).toBe(1);

  signInAs(dist);
  expect((await json(await mineGET())).data.items[0]).toMatchObject({ status: 'planned', reply: 'Coming in January' });
});
