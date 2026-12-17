/**
 * Migration: lead pipeline v2 (docs/super-distributor.md, P1 step 1).
 *
 *   npm run migrate:lead-statuses -- --dry-run   # counts only, changes nothing
 *   npm run migrate:lead-statuses
 *
 * Old → new: Follow-up Pending → Contacted, Demo Scheduled → Meeting Scheduled,
 * Demo Done → Demo Completed, Interested → Proposal Shared, Plan Discussed → Negotiation,
 * Not Interested → Lost ("Not interested"). Converted leads whose retailer already runs a
 * campaign → Activated. Safe to run more than once.
 */
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });
dotenv.config();

async function migrate() {
  const dryRun = process.argv.includes('--dry-run');
  try {
    console.log(`[Migration] Lead statuses${dryRun ? ' (dry run: nothing will change)' : ''}...`);
    const { connectDB } = await import('../../lib/connectDB.js');
    const { migrateLeadStatuses } = await import('../../lib/services/network/leadStatusMigration.js');
    await connectDB();
    const report = await migrateLeadStatuses({ dryRun });
    const verb = dryRun ? 'would move' : 'moved';
    const moves = Object.entries(report.moved);
    if (!moves.length) console.log('[Migration] no leads on old statuses');
    for (const [move, n] of moves) console.log(`[Migration] ${verb} ${n}: ${move}`);
    console.log(`[Migration] ${dryRun ? 'would fill' : 'filled'} ${report.lostReasonsFilled} missing lost reason(s)`);
    console.log(`[Migration] ${dryRun ? 'would mark' : 'marked'} ${report.activated} converted lead(s) Activated`);
    console.log('[Migration] ✓ Done');
    process.exit(0);
  } catch (error) {
    console.error('[Migration] ✗ Failed:', error);
    process.exit(1);
  }
}

migrate();
