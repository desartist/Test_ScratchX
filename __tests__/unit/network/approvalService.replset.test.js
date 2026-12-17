/**
 * The approval system on a REPLICA SET (production's setup), so execution runs in a real
 * transaction: every allowed transition passes, every other one is refused, execution runs
 * exactly once, rolls back on error and can be retried, and Distributor requests route
 * through their Super Distributor.
 */
jest.mock('@/lib/emailService', () => ({ sendDistributorAppointedEmail: jest.fn().mockResolvedValue({ success: true }) }));

const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const Account = require('@/models/accountModel').default;
const Session = require('@/models/sessionModel').default;
const Lead = require('@/models/leadModel').default;
const Region = require('@/models/regionModel').default;
const Territory = require('@/models/territoryModel').default;
const AreaClaim = require('@/models/areaClaimModel').default;
const Notification = require('@/models/notificationModel').default;
const PlatformAuditLog = require('@/models/platformAuditLogModel').default;
const ApprovalRequest = require('@/models/approvalRequestModel').default;
const { sendDistributorAppointedEmail } = require('@/lib/emailService');
const { EXECUTORS } = require('@/lib/services/approvals/executors');
const { makeRequestNumber, withUniqueRequestNumber } = require('@/lib/services/approvals/requestNumber');
const { createRequest, transition, getRequestFor, listRequests, pendingCounts, updateRequest } = require('@/lib/services/approvals/approvalService');
const { setDistributorSuperDistributor } = require('@/lib/services/network/hierarchyService');
const { createRegion, createTerritory, assignRegionToSuperDistributor } = require('@/lib/services/network/territoryService');

let replSet;
beforeAll(async () => {
  await mongoose.disconnect();
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(replSet.getUri());
  // Collections must exist before they're written inside a transaction.
  for (const M of [Account, Session, Lead, Region, Territory, AreaClaim, Notification, PlatformAuditLog, ApprovalRequest]) {
    await M.createCollection().catch(() => {});
  }
  // The unique indexes the tests rely on (Notification's own index list has a duplicate, so not all).
  for (const M of [Account, Region, AreaClaim, ApprovalRequest]) await M.init();
}, 60000);

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let seq = 0;
const make = (role, extra = {}) =>
  Account.create({ email: `a${++seq}@example.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });

let admin;
let sd;
let otherSd;
let distributor;
let spare;
let lonely;
let retailer;
let executive;
let region;
beforeEach(async () => {
  admin = await make('Super_Admin');
  sd = await make('Super_Distributor');
  otherSd = await make('Super_Distributor');
  distributor = await make('Distributor', { profile: { companyName: 'Blr Dist' } });
  spare = await make('Distributor', { profile: { companyName: 'Mysuru Dist' } });
  lonely = await make('Distributor'); // no Super Distributor
  await setDistributorSuperDistributor(distributor._id, sd._id);
  await setDistributorSuperDistributor(spare._id, sd._id);
  retailer = await make('Merchant', { parentId: distributor._id, superDistributorId: sd._id });
  executive = await make('Sales_Executive', { parentId: distributor._id, superDistributorId: sd._id });
  region = await createRegion({ name: 'South', code: 'S1', states: ['Karnataka'] });
  await assignRegionToSuperDistributor(region._id, sd._id);
  sendDistributorAppointedEmail.mockClear();
});

const fresh = (doc) => Account.findById(doc._id).lean();
const suspend = (subject) => ({ type: 'SUSPEND_DISTRIBUTOR', payload: { distributorId: String(subject._id) }, reason: 'Missed targets' });

describe('request numbers', () => {
  it('look like APR-2K26-123456 in the IST year', () => {
    expect(makeRequestNumber(new Date('2026-12-31T19:00:00Z'), () => 123456)).toBe('APR-2K27-123456');
    expect(makeRequestNumber(new Date('2026-06-01T00:00:00Z'))).toMatch(/^APR-2K26-\d{6}$/);
  });

  it('retry when a number is taken', async () => {
    const numbers = ['APR-2K26-111111', 'APR-2K26-111111', 'APR-2K26-222222'];
    const create = (n) => ApprovalRequest.create({ requestNumber: n, type: 'X', requesterId: sd._id, requesterRole: 'Super_Distributor' });
    await withUniqueRequestNumber(create, () => numbers.shift());
    const second = await withUniqueRequestNumber(create, () => numbers.shift());
    expect(second.requestNumber).toBe('APR-2K26-222222');
  });
});

describe('routing and transitions', () => {
  it('a Super Distributor request goes straight to Super_Admin, then executes on approval', async () => {
    const draft = await createRequest(sd, suspend(distributor));
    expect(draft.status).toBe('draft');
    expect(draft.requestNumber).toMatch(/^APR-2K\d{2}-\d{6}$/);
    const submitted = await transition(sd, draft._id, 'submit');
    expect(submitted.status).toBe('under_review');
    const done = await transition(admin, draft._id, 'approve', { note: 'Agreed' });
    expect(done.status).toBe('executed');
    expect((await fresh(distributor)).status).toBe('suspended');
    expect(done.history.map((h) => h.action)).toEqual(['create', 'submit', 'approve', 'execute']);
    expect(await PlatformAuditLog.countDocuments({ module: 'Approvals', targetId: draft._id })).toBe(4);
  });

  it('a Distributor request waits for its Super Distributor, who forwards it', async () => {
    const req = await createRequest(distributor, { type: 'SUSPEND_RETAILER', payload: { merchantId: String(retailer._id) }, submit: true });
    expect(req.status).toBe('submitted');
    expect(String(req.reviewerId)).toBe(String(sd._id));
    expect((await pendingCounts(sd)).review).toBe(1);
    expect(await Notification.countDocuments({ ownerId: sd._id, type: 'approval_update' })).toBe(1);

    await expect(transition(sd, req._id, 'forward', {})).rejects.toMatchObject({ statusCode: 400 }); // needs a recommendation
    const forwarded = await transition(sd, req._id, 'forward', { recommendation: 'approve', note: 'Unpaid for 3 months' });
    expect(forwarded).toMatchObject({ status: 'under_review', reviewerRecommendation: 'approve' });
    const rejected = await transition(admin, req._id, 'reject', { note: 'Give them a month' });
    expect(rejected.status).toBe('rejected');
    expect((await fresh(retailer)).status).toBe('active');
  });

  it('a Distributor with no Super Distributor goes straight to Super_Admin', async () => {
    const own = await make('Merchant', { parentId: lonely._id });
    const req = await createRequest(lonely, { type: 'SUSPEND_RETAILER', payload: { merchantId: String(own._id) }, submit: true });
    expect(req.status).toBe('under_review');
    expect(req.reviewerId).toBeNull();
  });

  it('returned and changes-required requests can be edited and resubmitted', async () => {
    const req = await createRequest(distributor, { type: 'SUSPEND_RETAILER', payload: { merchantId: String(retailer._id) }, submit: true });
    await expect(transition(sd, req._id, 'return', {})).rejects.toMatchObject({ statusCode: 400 }); // note required
    const back = await transition(sd, req._id, 'return', { note: 'Add the overdue invoices' });
    expect(back.status).toBe('changes_required');
    await updateRequest(distributor, req._id, { reason: 'Invoices attached', documents: [{ url: 'https://files.example/inv.pdf', name: 'inv.pdf' }] });
    const again = await transition(distributor, req._id, 'submit');
    expect(again.status).toBe('submitted');
    const changes = await transition(admin, req._id, 'request_changes', { note: 'Which invoices?' });
    expect(changes.status).toBe('changes_required');
    const cancelled = await transition(distributor, req._id, 'cancel');
    expect(cancelled.status).toBe('cancelled');
  });

  it('refuses everything not in the table', async () => {
    const req = await createRequest(sd, suspend(distributor));
    await expect(transition(admin, req._id, 'approve')).rejects.toMatchObject({ statusCode: 409 }); // still a draft
    await expect(transition(admin, req._id, 'submit')).rejects.toMatchObject({ statusCode: 403 }); // not the requester
    await transition(sd, req._id, 'submit');
    await expect(transition(sd, req._id, 'approve')).rejects.toMatchObject({ statusCode: 403 }); // never final for an SD
    await expect(transition(sd, req._id, 'forward', { recommendation: 'approve' })).rejects.toMatchObject({ statusCode: 403 }); // not a reviewer
    await expect(transition(admin, req._id, 'reject', {})).rejects.toMatchObject({ statusCode: 400 }); // note required
    await expect(transition(admin, req._id, 'retry')).rejects.toMatchObject({ statusCode: 409 }); // not approved
    await expect(transition(admin, req._id, 'fly')).rejects.toMatchObject({ statusCode: 400 });
    await transition(admin, req._id, 'approve');
    await expect(transition(sd, req._id, 'cancel')).rejects.toMatchObject({ statusCode: 409 }); // executed
    await expect(transition(admin, req._id, 'reject', { note: 'x' })).rejects.toMatchObject({ statusCode: 409 });
    await expect(updateRequest(sd, req._id, { reason: 'x' })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('hides requests from people outside them (404), and lets the network owner see', async () => {
    const req = await createRequest(distributor, { type: 'SUSPEND_RETAILER', payload: { merchantId: String(retailer._id) } });
    await expect(getRequestFor(otherSd, req._id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(getRequestFor(spare, req._id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(getRequestFor(sd, req._id)).resolves.toBeTruthy();
    await expect(transition(otherSd, req._id, 'cancel')).rejects.toMatchObject({ statusCode: 404 });
    expect((await listRequests(sd, { box: 'network' })).total).toBe(1);
    expect((await listRequests(otherSd, { box: 'network' })).total).toBe(0);
    await expect(listRequests(sd, { box: 'inbox' })).rejects.toMatchObject({ statusCode: 403 });
  });

  it('checks the payload against the requester’s network and role', async () => {
    const foreign = await make('Distributor');
    await expect(createRequest(sd, suspend(foreign))).rejects.toMatchObject({ statusCode: 404 });
    await expect(createRequest(distributor, suspend(spare))).rejects.toMatchObject({ statusCode: 403 }); // Distributors can't
    await expect(createRequest(sd, { type: 'NOPE', payload: {} })).rejects.toMatchObject({ statusCode: 400 });
    // A subject that left the network after the draft was written is caught on submit.
    const draft = await createRequest(sd, suspend(spare));
    await setDistributorSuperDistributor(spare._id, otherSd._id);
    await expect(transition(sd, draft._id, 'submit')).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('execution', () => {
  afterEach(() => {
    delete EXECUTORS.TEST_PARTIAL;
  });

  // Writes, then fails (while `failing` is on) — the write must roll back.
  let failing = true;
  function registerPartial() {
    EXECUTORS.TEST_PARTIAL = {
      label: 'Test',
      requesterRoles: ['Super_Distributor'],
      validate: async (payload) => ({ payload, subjectType: 'Account', subjectId: String(distributor._id), subjectLabel: 'x' }),
      execute: async (_payload, { session }) => {
        await Account.updateOne({ _id: distributor._id }, { $set: { name: 'Half applied' } }, { session });
        if (failing) throw new Error('Boom after the first write');
        return { ok: true };
      },
    };
  }

  it('rolls back on error, keeps the request approved with the error, and retries', async () => {
    registerPartial();
    failing = true;
    const req = await createRequest(sd, { type: 'TEST_PARTIAL', payload: {}, submit: true });
    const failed = await transition(admin, req._id, 'approve');
    expect(failed.status).toBe('approved');
    expect(failed.executionError).toBe('Boom after the first write');
    expect((await fresh(distributor)).name).not.toBe('Half applied'); // rolled back
    expect((await pendingCounts(admin)).failed).toBe(1);

    failing = false;
    const retried = await transition(admin, req._id, 'retry');
    expect(retried.status).toBe('executed');
    expect(retried.executionError).toBeNull();
    expect((await fresh(distributor)).name).toBe('Half applied');
  });

  it('executes exactly once, even when approved twice at the same moment', async () => {
    const req = await createRequest(sd, {
      type: 'APPOINT_DISTRIBUTOR',
      payload: { name: 'Neha', email: 'neha@newdist.in', companyName: 'Neha Traders', city: 'Hubli', state: 'Karnataka' },
      submit: true,
    });
    const results = await Promise.allSettled([transition(admin, req._id, 'approve'), transition(admin, req._id, 'approve')]);
    expect(results.filter((r) => r.status === 'fulfilled' && r.value.status === 'executed')).toHaveLength(1);
    expect(await Account.countDocuments({ email: 'neha@newdist.in' })).toBe(1);
    expect(sendDistributorAppointedEmail).toHaveBeenCalledTimes(1);
  });
});

describe('each P0 request type', () => {
  const run = async (requester, type, payload) => {
    const req = await createRequest(requester, { type, payload, submit: true });
    if (req.status === 'submitted') await transition(sd, req._id, 'forward', { recommendation: 'approve' });
    const done = await transition(admin, req._id, 'approve');
    expect(done.executionError).toBeNull();
    expect(done.status).toBe('executed');
    return done;
  };

  it('APPOINT_DISTRIBUTOR creates the distributor under the Super Distributor, with a free territory', async () => {
    const territory = await createTerritory({ regionId: region._id, name: 'Hubli', pincodes: ['580020'] });
    const done = await run(sd, 'APPOINT_DISTRIBUTOR', {
      name: 'Neha', email: 'Neha@NewDist.in', companyName: 'Neha Traders', state: 'karnataka', commissionRate: 8, territoryId: String(territory._id),
    });
    const created = await Account.findById(done.executionResult.distributorId).lean();
    expect(created).toMatchObject({ role: 'Distributor', email: 'neha@newdist.in', status: 'active' });
    expect(String(created.parentId)).toBe(String(sd._id));
    expect(String(created.superDistributorId)).toBe(String(sd._id));
    expect(created.password ?? null).toBeNull();
    expect(String((await Territory.findById(territory._id)).distributorId)).toBe(String(created._id));
    expect(sendDistributorAppointedEmail).toHaveBeenCalledWith('neha@newdist.in', 'Neha', 'Neha Traders');
  });

  it('ASSIGN_TERRITORY creates a new territory for a distributor', async () => {
    const done = await run(sd, 'ASSIGN_TERRITORY', { distributorId: String(distributor._id), name: 'Blr North', pincodes: ['560001'] });
    const territory = await Territory.findById(done.executionResult.territoryId).lean();
    expect(String(territory.distributorId)).toBe(String(distributor._id));
    expect(String(territory.regionId)).toBe(String(region._id));
  });

  it('EXPAND_REGION adds states', async () => {
    await run(sd, 'EXPAND_REGION', { states: ['Goa'] });
    expect((await Region.findById(region._id)).states).toEqual(['Karnataka', 'Goa']);
  });

  it('TRANSFER_DISTRIBUTOR releases a distributor and its subtree', async () => {
    await run(sd, 'TRANSFER_DISTRIBUTOR', { distributorId: String(distributor._id) });
    expect((await fresh(distributor)).parentId).toBeNull();
    expect((await fresh(retailer)).superDistributorId).toBeNull();
  });

  it('TRANSFER_RETAILER and TRANSFER_SALES_EXECUTIVE move within the network', async () => {
    await run(sd, 'TRANSFER_RETAILER', { merchantId: String(retailer._id), toDistributorId: String(spare._id) });
    expect(String((await fresh(retailer)).parentId)).toBe(String(spare._id));
    await run(sd, 'TRANSFER_SALES_EXECUTIVE', { salesExecutiveId: String(executive._id), toDistributorId: String(spare._id) });
    expect(String((await fresh(executive)).parentId)).toBe(String(spare._id));
  });

  it('SUSPEND_DISTRIBUTOR signs them out everywhere', async () => {
    await Session.create({ accountId: distributor._id, role: 'Distributor' });
    await run(sd, 'SUSPEND_DISTRIBUTOR', { distributorId: String(distributor._id) });
    expect(await Session.countDocuments({ accountId: distributor._id, isActive: true })).toBe(0);
  });

  it('TERMINATE_DISTRIBUTOR hands everything over and frees the territory', async () => {
    const lead = await Lead.create({ distributorId: distributor._id, createdBy: distributor._id, businessName: 'L', ownerName: 'O', phone: '9000000000' });
    const territory = await createTerritory({ regionId: region._id, name: 'T', pincodes: ['560050'], distributorId: distributor._id });
    const done = await run(sd, 'TERMINATE_DISTRIBUTOR', { distributorId: String(distributor._id), transferRetailersTo: String(spare._id) });
    expect(done.executionResult).toMatchObject({ retailersMoved: 1, salesExecutivesMoved: 1, leadsMoved: 1, territoriesReleased: 1 });
    expect((await fresh(distributor)).status).toBe('deactivated');
    expect(String((await fresh(retailer)).parentId)).toBe(String(spare._id));
    expect(String((await Lead.findById(lead._id)).distributorId)).toBe(String(spare._id));
    expect((await Territory.findById(territory._id)).distributorId).toBeNull();
  });

  it('SUSPEND_RETAILER, DEACTIVATE_ACCOUNT and REACTIVATE_ACCOUNT, from a Distributor via review', async () => {
    await run(distributor, 'SUSPEND_RETAILER', { merchantId: String(retailer._id) });
    expect((await fresh(retailer)).status).toBe('suspended');
    await run(distributor, 'REACTIVATE_ACCOUNT', { accountId: String(retailer._id) });
    expect((await fresh(retailer)).status).toBe('active');
    await run(distributor, 'DEACTIVATE_ACCOUNT', { accountId: String(executive._id) });
    expect((await fresh(executive)).status).toBe('deactivated');
  });
});
