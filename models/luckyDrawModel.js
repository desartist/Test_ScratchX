import mongoose from 'mongoose';
import { DRAW_STATUSES } from '../lib/luckyDraw/constants.js';

// Append-only record of every change the store owner makes to the draw date.
const dateChangeSchema = new mongoose.Schema(
  {
    // Which date moved: the draw/reveal date, or the date entries close.
    kind: { type: String, enum: ['draw', 'reveal', 'entries_close'], default: 'draw' },
    previousDate: { type: Date, required: true },
    newDate: { type: Date, required: true },
    changedByAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    changedAt: { type: Date, required: true },
    reason: { type: String, trim: true, maxlength: 300, default: '' },
    entrantsNotified: { type: Boolean, default: false },
    entrantsNotifiedCount: { type: Number, default: 0 },
  },
  { _id: false },
);

const prizeSnapshotSchema = new mongoose.Schema(
  {
    rank: Number,
    prizeDescription: String,
    prizeValue: Number,
    quantity: { type: Number, default: 1 },
    imageUrl: { type: String, default: null },
  },
  { _id: false },
);

const luckyDrawSchema = new mongoose.Schema(
  {
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawCampaign', required: true },
    periodStart: { type: Date, required: true },
    drawDate: { type: Date, required: true, index: true },
    dateHistory: { type: [dateChangeSchema], default: [] },
    status: { type: String, enum: DRAW_STATUSES, default: 'scheduled', index: true },
    triggeredBy: {
      // manual: Run draw or live reveal; picked: the owner chose Physical draw winners by hand; cron: older draws.
      source: { type: String, enum: ['cron', 'manual', 'picked'] },
      accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    },
    executedAt: { type: Date },
    // Older draws only (seeded generator). Never returned by any API: select: false.
    randomSeed: { type: String, select: false },
    // How the winners were chosen, kept for audits. No secret or seed is stored.
    audit: {
      algorithmVersion: { type: String, default: null },
      eligibleEntryCount: { type: Number, default: 0 },
      selectedWinnerCount: { type: Number, default: 0 },
      // SHA-256 of the sorted ids of every entry that could win, so the input set can be checked later.
      entriesDigest: { type: String, default: null },
      prizeAllocation: {
        type: [new mongoose.Schema({ rank: Number, prizeDescription: String, quantity: Number, awarded: Number }, { _id: false })],
        default: [],
      },
      initiatedByAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
      completedAt: { type: Date, default: null },
    },
    // Physical draws: winners are recorded one at a time, smallest prize first. `plan` is the prize
    // (rank) of every slot to fill, in pick order, fixed when the first winner is picked.
    picking: {
      plan: { type: [Number], default: undefined },
      startedAt: { type: Date, default: null },
      startedByAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    },
    prizeTiersSnapshot: { type: [prizeSnapshotSchema], default: [] },
    entryCount: { type: Number, default: 0 },
    winnerCount: { type: Number, default: 0 },
    // Reveal progress: prizes are revealed 3rd, then 2nd, then grand; revealedCount of them are public.
    reveal: {
      revealedCount: { type: Number, default: 0, min: 0 },
      startedAt: { type: Date },
      completedAt: { type: Date },
    },
  },
  { timestamps: true },
);

luckyDrawSchema.index({ campaignId: 1, status: 1 });
// A campaign can have at most one open (scheduled) draw at a time.
luckyDrawSchema.index(
  { campaignId: 1 },
  { unique: true, partialFilterExpression: { status: 'scheduled' }, name: 'one_scheduled_draw_per_campaign' },
);

export default mongoose.models.LuckyDraw || mongoose.model('LuckyDraw', luckyDrawSchema);
