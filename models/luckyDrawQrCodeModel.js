import mongoose from 'mongoose';

/**
 * One live QR code on a store's screen. Each code lets ONE customer in and makes ONE entry
 * (lib/services/luckyDraw/qrCodeService.js has the rules):
 *
 *   showing   on the store's screen now, waiting for a scan
 *   replaced  nobody scanned it for LIVE_QR_IDLE_MS, so the screen moved on (still scannable until expiresAt)
 *   scanned   a customer scanned it: only their browser (sessionHash) can use it
 *   used      it made its entry
 */
const luckyDrawQrCodeSchema = new mongoose.Schema(
  {
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'LuckyDrawCampaign', required: true },
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
    status: { type: String, enum: ['showing', 'replaced', 'scanned', 'used'], default: 'showing' },
    // 'demo': made for one visitor of the demo landing page, never shown on a store screen.
    source: { type: String, enum: ['screen', 'demo'], default: 'screen' },
    // When the screen swaps it for a new one if nobody has scanned it.
    renewAt: { type: Date, required: true },
    // The last moment it can be scanned.
    expiresAt: { type: Date, required: true },
    // Keyed hash of the browser session that scanned it (never the session id itself).
    sessionHash: { type: String, default: null },
    scannedAt: { type: Date, default: null },
    usedAt: { type: Date, default: null },
    // MongoDB deletes the record after this. An unknown code is refused, so deleting one never re-opens it.
    deleteAt: { type: Date, required: true },
  },
  { timestamps: true },
);

// One code at a time per store: two screens opening together get the same one.
luckyDrawQrCodeSchema.index(
  { campaignId: 1, storeId: 1 },
  { unique: true, name: 'one_showing_qr_per_store', partialFilterExpression: { status: 'showing', source: 'screen' } },
);
luckyDrawQrCodeSchema.index({ deleteAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.models.LuckyDrawQrCode || mongoose.model('LuckyDrawQrCode', luckyDrawQrCodeSchema);
