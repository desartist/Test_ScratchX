/**
 * Targets, scorecard, scorecard settings and the snapshot cron: 401 / 403 / 200, the
 * read-only admin view, reasons, weight validation and per-row limit errors.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import BusinessTarget from '@/models/businessTargetModel';
import PlatformAuditLog from '@/models/platformAuditLogModel';
import ScorecardSnapshot from '@/models/scorecardSnapshotModel';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import { invalidateNetworkMetrics, monthKeyOf } from '@/lib/services/network/metrics';
import * as sdTargets from '@/app/api/super-distributor/targets/route';
import { GET as scorecardGET } from '@/app/api/super-distributor/scorecard/route';
import * as adminTargets from '@/app/api/admin/targets/route';
import * as settingsRoute from '@/app/api/admin/scorecard-settings/route';
import { GET as cronGET } from '@/app/api/cron/network-scorecards/route';
import { DEFAULT_SD_WEIGHTS } from '@/lib/network/scorecardConfig';

beforeAll(async () => {
  await BusinessTarget.init();
});

let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `s${++seq}@example.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const req = (method, url, body, headers = {}) =>
  new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (res) => ({ status: res.status, ...(await res.json()) });
const month = monthKeyOf();

let admin;
let sd;
let distributor;
beforeEach(async () => {
  requireAuth.mockReset();
  invalidateNetworkMetrics();
  admin = await make('Super_Admin');
  sd = await make('Super_Distributor');
  distributor = await make('Distributor');
  await setDistributorSuperDistributor(distributor._id, sd._id);
});

describe('Super Distributor targets', () => {
  it('401 / 403 / 200, and Super_Admin’s view is read-only', async () => {
    requireAuth.mockResolvedValue({ account: null, error: Response.json({}, { status: 401 }) });
    expect((await sdTargets.GET(req('GET', '/x'))).status).toBe(401);
    signInAs(distributor);
    expect((await sdTargets.GET(req('GET', '/x'))).status).toBe(403);

    signInAs(sd);
    const view = await json(await sdTargets.GET(req('GET', `/x?month=${month}`)));
    expect(view.status).toBe(200);
    expect(view.data.distributors).toHaveLength(1);
    const saved = await json(
      await sdTargets.PUT(req('PUT', '/x', { month, metric: 'revenue', targets: [{ distributorId: String(distributor._id), value: 5000 }] }))
    );
    expect(saved.status).toBe(200);
    expect(saved.data.distributors[0].targets).toEqual({ revenue: 5000 });
    expect(await PlatformAuditLog.countDocuments({ module: 'Targets' })).toBe(1);

    signInAs(admin);
    const readOnly = await sdTargets.PUT(
      req('PUT', `/x?superDistributorId=${sd._id}`, { month, metric: 'revenue', targets: [{ distributorId: String(distributor._id), value: 1 }] })
    );
    expect(readOnly.status).toBe(403);
  });

  it('returns each problem when a target is over its limits', async () => {
    signInAs(admin);
    await adminTargets.PUT(req('PUT', '/x', { superDistributorId: String(sd._id), month, values: { revenue: 9000 }, reason: 'Q4 plan' }));
    signInAs(sd);
    const res = await json(
      await sdTargets.PUT(req('PUT', '/x', { month, metric: 'revenue', targets: [{ distributorId: String(distributor._id), value: 4000 }] }))
    );
    expect(res.status).toBe(400);
    expect(res.code).toBe('TARGET_LIMITS');
    expect(res.details[0].message).toMatch(/below your own target of ₹9,000/);
  });
});

describe('Super_Admin targets and settings', () => {
  it('sets a Super Distributor’s targets with a reason; others get 403', async () => {
    signInAs(sd);
    expect((await adminTargets.PUT(req('PUT', '/x', { superDistributorId: String(sd._id), month, values: { revenue: 1 }, reason: 'x' }))).status).toBe(403);
    signInAs(admin);
    expect((await adminTargets.PUT(req('PUT', '/x', { superDistributorId: String(sd._id), month, values: { revenue: 1 } }))).status).toBe(400);
    const ok = await json(await adminTargets.PUT(req('PUT', '/x', { superDistributorId: String(sd._id), month, values: { revenue: 12000 }, reason: 'Plan' })));
    expect(ok.data.targets).toEqual({ revenue: 12000 });
    const read = await json(await adminTargets.GET(req('GET', `/x?superDistributorId=${sd._id}&month=${month}`)));
    expect(read.data.targets).toEqual({ revenue: 12000 });
  });

  it('changes scorecard weights only when they add up to 100', async () => {
    signInAs(admin);
    const bad = await json(await settingsRoute.PATCH(req('PATCH', '/x', { sdScorecardWeights: { ...DEFAULT_SD_WEIGHTS, revenueGrowth: 30 }, reason: 'x' })));
    expect(bad.status).toBe(400);
    expect(bad.error).toMatch(/add up to 110/);
    const good = await json(
      await settingsRoute.PATCH(
        req('PATCH', '/x', { sdScorecardWeights: { ...DEFAULT_SD_WEIGHTS, revenueGrowth: 25, reporting: 0 }, defaultRenewalTarget: 80, reason: 'Revenue focus' })
      )
    );
    expect(good.status).toBe(200);
    expect(good.data.settings).toMatchObject({ defaultRenewalTarget: 80, sdScorecardWeights: { revenueGrowth: 25, reporting: 0 } });
    const read = await json(await settingsRoute.GET());
    expect(read.data.settings.defaultRenewalTarget).toBe(80);
    signInAs(sd);
    expect((await settingsRoute.GET()).status).toBe(403);
  });
});

describe('scorecard and cron', () => {
  it('serves the scorecard with a 6-month trend', async () => {
    signInAs(sd);
    const res = await json(await scorecardGET(req('GET', `/x?month=${month}`)));
    expect(res.status).toBe(200);
    expect(res.data.components).toHaveLength(9);
    expect(res.data.trend).toHaveLength(6);
  });

  it('the cron needs its secret, then stores last month', async () => {
    const before = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 'test-secret';
    try {
      expect((await cronGET(req('GET', '/x'))).status).toBe(401);
      const res = await json(await cronGET(req('GET', '/x', undefined, { 'X-Cron-Secret': 'test-secret' })));
      expect(res.status).toBe(200);
      expect(res.data).toMatchObject({ month: monthKeyOf(new Date(), -1), written: 2 });
      expect(await ScorecardSnapshot.countDocuments()).toBe(2);
    } finally {
      if (before === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = before;
    }
  });
});
