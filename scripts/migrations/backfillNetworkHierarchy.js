/**
 * Migration: Super Distributor network hierarchy (docs/super-distributor.md, "Deploying").
 *
 *   npm run migrate:network-hierarchy
 *
 * Safe to run more than once. Run `npm run db:sync-indexes` as well so the new
 * indexes (Account.superDistributorId / assignedSalesExecutiveId, Region, Territory,
 * AreaClaim) exist before the feature is used.
 */
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });
dotenv.config();

// Dynamic imports: connectDB.js reads MONGODB_URI at module load, and static ESM
// imports would run before dotenv above.
async function migrate() {
  try {
    console.log('[Migration] Starting: network hierarchy backfill...');
    const { connectDB } = await import('../../lib/connectDB.js');
    const { backfillNetworkHierarchy } = await import('../../lib/services/network/backfillHierarchy.js');
    await connectDB();
    const counts = await backfillNetworkHierarchy();
    for (const [key, value] of Object.entries(counts)) console.log(`[Migration] ${key}: ${value}`);
    console.log('[Migration] ✓ Done');
    process.exit(0);
  } catch (error) {
    console.error('[Migration] ✗ Failed:', error);
    process.exit(1);
  }
}

migrate();
