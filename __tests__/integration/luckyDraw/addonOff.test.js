/** While LUCKY_DRAW_ADDON_ENABLED is off (as shipped) nothing of the add-on exists, and Settings works as before. */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn(), getLoginToken: jest.fn() }));
jest.mock('@/lib/services/auditLogService', () => ({ logAction: jest.fn() }));

import Account from '@/models/accountModel';
import { LUCKY_DRAW_ADDON_ENABLED } from '@/lib/featureFlags';
import { getLoginToken, requireAuth } from '@/lib/auth';
import { GET as readAddon } from '@/app/api/lucky-draws/addon/route';
import { GET as history } from '@/app/api/lucky-draws/addon/history/route';
import { POST as sendCode } from '@/app/api/lucky-draws/addon/code/route';
import { POST as activate } from '@/app/api/lucky-draws/addon/activate/route';
import { PUT as saveProfile } from '@/app/api/settings/profile/route';
import { POST as phoneCode } from '@/app/api/settings/profile/phone-code/route';
import { newId } from '../../helpers/luckyDrawFixtures';

it('is off', () => expect(LUCKY_DRAW_ADDON_ENABLED).toBe(false));

it('its routes answer 404, before anyone is looked up', async () => {
  const post = () => new Request('http://localhost/x', { method: 'POST', body: '{}' });
  for (const call of [() => readAddon(), () => history(post()), () => sendCode(post()), () => activate(post()), () => phoneCode(post())]) expect((await call()).status).toBe(404);
  expect(requireAuth).not.toHaveBeenCalled();
});

it('a mobile number is saved without a code, as before', async () => {
  const _id = newId();
  await Account.collection.insertOne({ _id, role: 'Merchant', email: `off${_id}@t.test`, phone: '9812345210' });
  getLoginToken.mockResolvedValue(await Account.findById(_id).lean());
  const res = await saveProfile(new Request('http://localhost/x', { method: 'PUT', body: JSON.stringify({ phone: ' 9700000002 ' }) }));
  expect(res.status).toBe(200);
  expect((await Account.findById(_id).lean()).phone).toBe('9700000002');
});
