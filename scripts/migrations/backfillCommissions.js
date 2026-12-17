/**
 * Backfill: commission lines for past retailer plan payments and licence-assigned plans
 * (docs/super-distributor.md, P1 step 7). Until now commission was almost never recorded.
 *
 *   npm run backfill:commissions -- --dry-run                 # counts only, changes nothing
 *   npm run backfill:commissions
 *   npm run backfill:commissions -- --since=2026-04-01        # only payments/plans from this date
 *
 * Same rules as the live ledger (lib/services/network/commissionLedger.js): direct commission to
 * the retailer's distributor and override to its Super Distributor, on the amount before GST,
 * at each account's CURRENT rates. Every line is written once; re-running adds nothing.
 * New lines are "pending" until ScratchX approves them.
 */
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });
dotenv.config();

async function run() {
  const dryRun = process.argv.includes('--dry-run');
  const sinceArg = process.argv.find((a) => a.startsWith('--since='));
  const since = sinceArg ? new Date(sinceArg.slice('--since='.length)) : null;
  if (since && Number.isNaN(since.getTime())) {
    console.error('[Backfill] --since must be a date like 2026-04-01');
    process.exit(1);
  }
  try {
    console.log(`[Backfill] Commissions${dryRun ? ' (dry run: nothing will change)' : ''}${since ? ` since ${since.toISOString().slice(0, 10)}` : ''}...`);
    const { connectDB } = await import('../../lib/connectDB.js');
    const { backfillCommissions } = await import('../../lib/services/network/commissionLedger.js');
    await connectDB();
    const report = await backfillCommissions({ dryRun, since });
    console.log(`[Backfill] checked ${report.payments} successful plan payment(s) and ${report.licencePlans} licence-assigned plan(s)`);
    console.log(dryRun ? `[Backfill] would write ${report.wouldCreate} commission line(s)` : `[Backfill] wrote ${report.created} commission line(s)`);
    for (const [why, n] of Object.entries(report.skipped)) console.log(`[Backfill] skipped ${n}: ${why}`);
    console.log('[Backfill] ✓ Done');
    process.exit(0);
  } catch (error) {
    console.error('[Backfill] ✗ Failed:', error);
    process.exit(1);
  }
}

run();
