/**
 * Moves leads from the old pipeline to the new one (lib/leadStages.js), by meaning, and
 * marks converted leads Activated when their retailer already runs a campaign.
 * Safe to run any number of times; `dryRun` only counts.
 *
 * Relative imports (not @/...) because scripts/migrations/migrateLeadStatuses.js runs
 * under plain node.
 */
import mongoose from 'mongoose';
import Lead from '../../../models/leadModel.js';
import { LEGACY_LEAD_STATUS_MAP, LOST_NOT_INTERESTED } from '../../leadStages.js';

export async function migrateLeadStatuses({ dryRun = false, now = new Date() } = {}) {
  const report = { dryRun, moved: {}, lostReasonsFilled: 0, activated: 0 };
  const leads = Lead.collection; // raw: bypasses the model's own legacy mapping

  // Not Interested → Lost needs a reason first.
  const noReason = { status: 'Not Interested', $or: [{ lostReason: null }, { lostReason: '' }, { lostReason: { $exists: false } }] };
  report.lostReasonsFilled = dryRun
    ? await leads.countDocuments(noReason)
    : (await leads.updateMany(noReason, { $set: { lostReason: LOST_NOT_INTERESTED } })).modifiedCount;

  for (const [from, to] of Object.entries(LEGACY_LEAD_STATUS_MAP)) {
    const n = dryRun
      ? await leads.countDocuments({ status: from })
      : (await leads.updateMany({ status: from }, { $set: { status: to, stageChangedAt: now } })).modifiedCount;
    if (n) report.moved[`${from} → ${to}`] = n;
  }

  // Converted leads whose retailer already has an Instant Win campaign live or ended, or a
  // Lucky Draw past draft, are Activated.
  const converted = await leads.find({ status: 'Converted', convertedRetailerId: { $ne: null } }).project({ convertedRetailerId: 1 }).toArray();
  const retailerIds = [...new Set(converted.map((l) => String(l.convertedRetailerId)))].map((id) => new mongoose.Types.ObjectId(id));
  if (retailerIds.length) {
    const db = mongoose.connection.db;
    const [instant, lucky] = await Promise.all([
      db.collection('campaigns').distinct('merchantId', { merchantId: { $in: retailerIds }, status: { $in: ['active', 'ended'] } }),
      db.collection('luckydrawcampaigns').distinct('merchantId', { merchantId: { $in: retailerIds }, status: { $ne: 'draft' } }),
    ]);
    const live = [...instant, ...lucky];
    if (live.length) {
      const filter = { status: 'Converted', convertedRetailerId: { $in: live } };
      report.activated = dryRun
        ? await leads.countDocuments(filter)
        : (
            await leads.updateMany(filter, {
              $set: { status: 'Activated', activatedAt: now, stageChangedAt: now },
              $push: { timeline: { event: 'activated', detail: 'Retailer already running a campaign (migration)', createdAt: now, updatedAt: now } },
            })
          ).modifiedCount;
    }
  }
  return report;
}
