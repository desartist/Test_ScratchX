/**
 * Lead pipeline v2 (P1 step 1): the new stages, the model's rules, the migration from the old
 * pipeline, automatic Activated, and Super Distributor leads and funnel.
 */
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Lead from '@/models/leadModel';
import Campaign from '@/models/campaignModel';
import Subscription from '@/models/subscriptionModel';
import {
  LEAD_STATUSES,
  MANUAL_LEAD_STATUSES,
  OPEN_LEAD_STATUSES,
  currentLeadStatus,
  expandLeadStatusFilter,
} from '@/lib/leadStages';
import { migrateLeadStatuses } from '@/lib/services/network/leadStatusMigration';
import { markRetailerActivated, activateIfLive } from '@/lib/services/network/leadLifecycle';
import { createNetworkLead, moveNetworkLead, leadFunnel } from '@/lib/services/network/networkLeadService';
import { getNetworkScope } from '@/lib/services/network/scope';
import { setDistributorSuperDistributor } from '@/lib/services/network/hierarchyService';
import CampaignService from '@/lib/campaignService';

let seq = 0;
const make = (role, extra = {}) => Account.create({ email: `lp${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active', ...extra });
const rawLead = (fields) =>
  Lead.collection.insertOne({ businessName: 'Shop', ownerName: 'O', phone: '9000000000', createdBy: new mongoose.Types.ObjectId(), distributorId: new mongoose.Types.ObjectId(), notes: [], timeline: [], ...fields });

describe('stages', () => {
  it('has the spec’s pipeline, with Converted and Activated never picked by hand', () => {
    expect(LEAD_STATUSES).toEqual(['New Lead', 'Contacted', 'Meeting Scheduled', 'Demo Completed', 'Proposal Shared', 'Negotiation', 'Converted', 'Activated', 'Lost']);
    expect(MANUAL_LEAD_STATUSES).not.toContain('Converted');
    expect(MANUAL_LEAD_STATUSES).not.toContain('Activated');
    expect(OPEN_LEAD_STATUSES).toEqual(['New Lead', 'Contacted', 'Meeting Scheduled', 'Demo Completed', 'Proposal Shared', 'Negotiation']);
  });

  it('maps every old status by meaning', () => {
    expect(currentLeadStatus('Follow-up Pending')).toBe('Contacted');
    expect(currentLeadStatus('Demo Scheduled')).toBe('Meeting Scheduled');
    expect(currentLeadStatus('Demo Done')).toBe('Demo Completed');
    expect(currentLeadStatus('Interested')).toBe('Proposal Shared');
    expect(currentLeadStatus('Plan Discussed')).toBe('Negotiation');
    expect(currentLeadStatus('Not Interested')).toBe('Lost');
    expect(currentLeadStatus('Converted')).toBe('Converted');
  });

  it('filters by a stage also match leads not migrated yet', () => {
    expect(expandLeadStatusFilter(['Contacted']).sort()).toEqual(['Contacted', 'Follow-up Pending']);
    expect(expandLeadStatusFilter(['open'])).toEqual(expect.arrayContaining(['New Lead', 'Negotiation', 'Plan Discussed', 'Demo Scheduled']));
    expect(expandLeadStatusFilter(['open'])).not.toContain('Converted');
  });
});

describe('the model', () => {
  it('moves an old-status lead to its new stage when it is saved', async () => {
    const { insertedId } = await rawLead({ status: 'Not Interested', lostReason: null });
    const lead = await Lead.findById(insertedId);
    lead.city = 'Kochi';
    await lead.save();
    const saved = await Lead.findById(insertedId).lean();
    expect(saved).toMatchObject({ status: 'Lost', lostReason: 'Not interested' });
  });

  it('needs a reason for Lost, checks pincodes, and stamps stage changes', async () => {
    const base = { distributorId: new mongoose.Types.ObjectId(), createdBy: new mongoose.Types.ObjectId(), businessName: 'B', ownerName: 'O', phone: '1' };
    await expect(Lead.create({ ...base, status: 'Lost' })).rejects.toThrow(/reason the lead was lost/);
    await expect(Lead.create({ ...base, pincode: '12345' })).rejects.toThrow(/6 digits/);
    const lead = await Lead.create({ ...base, pincode: '560001' });
    expect(lead.stageChangedAt).toBeInstanceOf(Date);
    const first = lead.stageChangedAt;
    lead.status = 'Contacted';
    await new Promise((r) => setTimeout(r, 5));
    await lead.save();
    expect(lead.stageChangedAt.getTime()).toBeGreaterThan(first.getTime());
  });
});

describe('migrateLeadStatuses', () => {
  it('counts on a dry run, moves by meaning, activates live retailers, and is safe twice', async () => {
    const retailer = await make('Merchant');
    const idle = await make('Merchant');
    await Campaign.collection.insertOne({ merchantId: retailer._id, status: 'active', name: 'Live' });
    for (const status of ['Follow-up Pending', 'Demo Scheduled', 'Demo Done', 'Interested', 'Plan Discussed']) await rawLead({ status });
    await rawLead({ status: 'Not Interested' });
    await rawLead({ status: 'Converted', convertedRetailerId: retailer._id });
    await rawLead({ status: 'Converted', convertedRetailerId: idle._id });

    const dry = await migrateLeadStatuses({ dryRun: true });
    expect(dry.moved).toMatchObject({ 'Demo Scheduled → Meeting Scheduled': 1, 'Not Interested → Lost': 1 });
    expect(dry.activated).toBe(1);
    expect(await Lead.collection.countDocuments({ status: 'Demo Scheduled' })).toBe(1); // unchanged

    const real = await migrateLeadStatuses();
    expect(real.lostReasonsFilled).toBe(1);
    expect(real.activated).toBe(1);
    const statuses = (await Lead.collection.find().toArray()).map((l) => l.status).sort();
    expect(statuses).toEqual(['Activated', 'Contacted', 'Converted', 'Demo Completed', 'Lost', 'Meeting Scheduled', 'Negotiation', 'Proposal Shared']);
    expect(await Lead.collection.findOne({ status: 'Lost' })).toMatchObject({ lostReason: 'Not interested' });

    const again = await migrateLeadStatuses();
    expect(again).toMatchObject({ moved: {}, lostReasonsFilled: 0, activated: 0 });
  });
});

describe('automatic Activated', () => {
  it('moves only Converted leads, once', async () => {
    const retailer = await make('Merchant');
    const { insertedId } = await rawLead({ status: 'Converted', convertedRetailerId: retailer._id });
    await rawLead({ status: 'Lost', lostReason: 'x', convertedRetailerId: retailer._id });
    expect(await markRetailerActivated(retailer._id)).toBe(1);
    expect(await Lead.findById(insertedId).lean()).toMatchObject({ status: 'Activated' });
    expect(await markRetailerActivated(retailer._id)).toBe(0);
    expect(await activateIfLive((await make('Merchant'))._id)).toBe(0);
  });

  it('happens when the retailer creates a live campaign', async () => {
    const retailer = await make('Merchant');
    const { insertedId } = await rawLead({ status: 'Converted', convertedRetailerId: retailer._id });
    const start = new Date();
    const end = new Date(Date.now() + 7 * 864e5);
    await CampaignService.createCampaign(retailer._id, { campaignName: 'Launch', startDate: start, endDate: end, status: 'active' });
    expect((await Lead.findById(insertedId).lean()).status).toBe('Activated');
  });
});

describe('Super Distributor leads', () => {
  let sd;
  let a;
  let b;
  let scope;
  beforeEach(async () => {
    sd = await make('Super_Distributor');
    a = await make('Distributor');
    b = await make('Distributor');
    for (const d of [a, b]) await setDistributorSuperDistributor(d._id, sd._id);
    scope = await getNetworkScope(sd);
  });

  it('creates a lead for one of their distributors, and moves it', async () => {
    const lead = await createNetworkLead(sd, scope, { distributorId: a._id, businessName: 'Kochi Mart', ownerName: 'Ravi', phone: '9000000001', pincode: '682001', estimatedValue: '2099' });
    expect(lead).toMatchObject({ status: 'New Lead', estimatedValue: 2099, pincode: '682001' });
    expect(String(lead.createdBy)).toBe(String(sd._id));
    const moved = await moveNetworkLead(sd, scope, lead._id, b._id);
    expect(String(moved.after.distributorId)).toBe(String(b._id));
    await expect(moveNetworkLead(sd, scope, lead._id, b._id)).rejects.toThrow(/already with that distributor/);
  });

  it('refuses distributors and leads outside the network, and read-only views', async () => {
    const outsider = await make('Distributor');
    await expect(createNetworkLead(sd, scope, { distributorId: outsider._id, businessName: 'x', ownerName: 'y', phone: '1' })).rejects.toMatchObject({ statusCode: 404 });
    await expect(createNetworkLead(sd, scope, { distributorId: a._id, businessName: 'x' })).rejects.toThrow(/required/);
    await expect(createNetworkLead(sd, { ...scope, readOnly: true }, { distributorId: a._id, businessName: 'x', ownerName: 'y', phone: '1' })).rejects.toThrow(/Only a Super Distributor/);
    const { insertedId } = await rawLead({ status: 'New Lead', distributorId: outsider._id });
    await expect(moveNetworkLead(sd, scope, insertedId, a._id)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('counts the funnel: leads that reached each stage, and lost ones', async () => {
    for (const status of ['New Lead', 'Contacted', 'Contacted', 'Demo Scheduled', 'Converted']) await rawLead({ status, distributorId: a._id });
    await rawLead({ status: 'Not Interested', lostReason: 'x', distributorId: a._id });
    const m = await make('Merchant', { parentId: a._id, superDistributorId: sd._id });
    await Subscription.collection.insertOne({ merchantId: m._id, ownerType: 'merchant', ownerId: m._id, planType: 'CORE', status: 'active', purchaseDate: new Date(), createdAt: new Date(), unlimitedScratches: { validUntil: new Date(Date.now() + 864e5) } });

    const f = await leadFunnel(scope);
    const reached = Object.fromEntries(f.stages.map((s) => [s.stage, s.reached]));
    expect(f).toMatchObject({ total: 6, lost: 1 });
    expect(reached).toMatchObject({ 'New Lead': 5, Contacted: 4, 'Meeting Scheduled': 2, Converted: 1, Activated: 0 });
    expect(f.stages[0].ofAll).toBe(100);
    expect(f.newPayingByMonth).toHaveLength(6);
    expect(f.newPayingByMonth[5].count).toBe(1);
  });
});
