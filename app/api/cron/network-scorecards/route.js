/**
 * Monthly: stores last month's scorecard for every Super Distributor and their distributors
 * (models/scorecardSnapshotModel.js). Run on the 1st of each month (IST); safe to re-run.
 * ?month=YYYY-MM snapshots a specific month instead.
 * Headers: { X-Cron-Secret: <CRON_SECRET> }
 */
import { connectDB } from '@/lib/connectDB';
import { systemScopeFor } from '@/lib/services/network/scope';
import { snapshotMonth } from '@/lib/services/network/scorecard';
import { monthKeyOf, istMonthFromKey } from '@/lib/services/network/metrics';

export async function GET(request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    console.error('[Cron Scorecards] CRON_SECRET is not set');
    return Response.json({ error: 'Server configuration error' }, { status: 500 });
  }
  if (request.headers.get('X-Cron-Secret') !== expected) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    await connectDB();
    const month = new URL(request.url).searchParams.get('month') || monthKeyOf(new Date(), -1);
    istMonthFromKey(month);
    const result = await snapshotMonth(month, { scopeFor: systemScopeFor });
    return Response.json({ success: true, data: result });
  } catch (error) {
    console.error('[Cron Scorecards] failed:', error);
    return Response.json({ success: false, error: error.message }, { status: error.statusCode || 500 });
  }
}
