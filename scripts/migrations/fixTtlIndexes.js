/**
 * Migration: make the `expiresAt` indexes on notifications and OTPs the TTL indexes their models
 * declare. An older plain { expiresAt: 1 } index with the same name made `db:sync-indexes` fail
 * ("An existing index has the same name … / different options").
 *
 *   npm run migrate:ttl-indexes -- --dry-run   # reports only, changes nothing
 *   npm run migrate:ttl-indexes
 *
 * For each collection whose expiresAt_1 index is not a TTL index: drop it and create the TTL
 * index. Once it exists, MongoDB deletes documents whose expiresAt has passed (within about a
 * minute) — the dry run says how many that is now. Documents with no expiresAt are never deleted.
 * Safe to re-run: a collection that already has the TTL index is left alone.
 */
import dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env.local' });
dotenv.config();

const TARGETS = [
  { collection: 'notifications', options: { expireAfterSeconds: 0, sparse: true } }, // models/notificationModel.js
  { collection: 'otps', options: { expireAfterSeconds: 0 } }, // models/otpModel.js
];

async function run() {
  const dryRun = process.argv.includes('--dry-run');
  const uri = process.env.MONGODB_URI || process.env.DB_URL;
  if (!uri) {
    console.error('[Migration] MONGODB_URI (or DB_URL) is not set');
    process.exit(1);
  }
  try {
    console.log(`[Migration] TTL indexes${dryRun ? ' (dry run: nothing will change)' : ''}...`);
    await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
    const db = mongoose.connection.db;
    const now = new Date();
    for (const { collection, options } of TARGETS) {
      const exists = (await db.listCollections({ name: collection }).toArray()).length > 0;
      if (!exists) {
        console.log(`[Migration] ${collection}: no collection yet; db:sync-indexes will create the TTL index`);
        continue;
      }
      const coll = db.collection(collection);
      const current = (await coll.indexes()).find((i) => i.name === 'expiresAt_1');
      const expired = await coll.countDocuments({ expiresAt: { $ne: null, $lt: now } });
      if (current && current.expireAfterSeconds === options.expireAfterSeconds && !!current.sparse === !!options.sparse) {
        console.log(`[Migration] ${collection}: already a TTL index; nothing to do (${expired} expired document(s) are being removed by it)`);
        continue;
      }
      console.log(
        `[Migration] ${collection}: ${current ? 'plain' : 'no'} expiresAt_1 index → ${dryRun ? 'would replace' : 'replacing'} it with the TTL index; ${expired} document(s) already past expiresAt ${dryRun ? 'would be' : 'will be'} deleted by MongoDB`
      );
      if (dryRun) continue;
      if (current) await coll.dropIndex('expiresAt_1');
      await coll.createIndex({ expiresAt: 1 }, { name: 'expiresAt_1', ...options });
      console.log(`[Migration] ${collection}: ✓ TTL index in place`);
    }
    console.log('[Migration] ✓ Done');
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error('[Migration] ✗ Failed:', error);
    process.exit(1);
  }
}

run();
