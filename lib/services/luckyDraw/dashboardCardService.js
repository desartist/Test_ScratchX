import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';

const FIELDS = 'name startDate endDate revealDate assignedStores.storeId assignedStores.storeName assignedStores.city assignedStores.status';

const shape = (draw) => ({
  id: String(draw._id),
  name: draw.name,
  startDate: draw.startDate,
  endDate: draw.endDate,
  // When the winners are drawn; when entries close unless the owner picked a later day.
  drawDate: draw.revealDate || draw.endDate,
  stores: (draw.assignedStores || []).filter((s) => s.status === 'active').map((s) => ({ storeId: String(s.storeId), storeName: s.storeName, city: s.city || null })),
});

/**
 * What the retailer's dashboard shows about Lucky Draw: their one active draw, with the stores whose
 * QR can be shown. Only the draw itself: no entries, customers or codes.
 *
 *   state  open       entries are open: show the live QR
 *          scheduled  started, entries open later
 *          none       no active draw (a paused one isn't active): the dashboard shows no card
 *   more   how many other draws are active too (only retailers from before the one-at-a-time rule)
 */
export async function dashboardDraw(merchantId, now = new Date()) {
  const active = await LuckyDrawCampaign.find({ merchantId, status: 'active', endDate: { $gt: now } }).select(FIELDS).sort({ startDate: -1, _id: -1 }).lean();
  if (!active.length) return { state: 'none', draw: null, more: 0 };
  const open = active.find((d) => new Date(d.startDate) <= now);
  return { state: open ? 'open' : 'scheduled', draw: shape(open || active[0]), more: active.length - 1 };
}
