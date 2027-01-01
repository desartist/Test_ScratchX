/**
 * Seed the demo database for demo.thescratchx.com (lib/demo/seedDemo.js).
 *
 *   MONGODB_URI="mongodb+srv://<demo user>@<cluster>/scratchx_demo?…" npm run seed:demo
 *
 * Wipes the demo data and recreates it, with every date relative to now. Safe to rerun.
 * Refuses to run unless the database name ends in "_demo", and refuses a database that holds
 * real (non-demo) accounts — it can never touch scratchx_pro or scratchx_dev.
 * The deployed demo also reseeds itself nightly through /api/demo/reset.
 *
 * By default it seeds the minimal set (accounts, stores, plan — build campaigns live in the demo).
 *   … npm run seed:demo -- --full      # all the sample campaigns, Lucky Draws, customers and plays
 *   … npm run seed:demo -- --clear     # remove all demo data, seed nothing
 */
import mongoose from 'mongoose';
import { seedDemo, clearDemo } from '../lib/demo/seedDemo.js';
import { applyDemoEnv } from '../lib/demoMode.js';

applyDemoEnv(); // DEMO_MONGODB_URI wins when DEMO_MODE=true (as in .env.demo)
const uri = process.env.MONGODB_URI || process.env.DB_URL;
if (!uri) {
  console.error('✗ Set MONGODB_URI to the demo database (…/scratchx_demo).');
  process.exit(1);
}

try {
  await mongoose.connect(uri);
  if (process.argv.includes('--clear')) {
    console.log(`Removing all demo data from database "${mongoose.connection.name}"…`);
    const result = await clearDemo();
    console.log(`✓ Emptied ${result.emptiedCollections} collection(s). Run without --clear to seed again.`);
  } else {
    console.log(`Seeding demo data into database "${mongoose.connection.name}"…`);
    const dataset = process.argv.includes('--full') ? 'full' : process.argv.includes('--minimal') ? 'minimal' : undefined;
    const summary = await seedDemo({ dataset, log: (line) => console.log(`  ${line}`) });
    console.log('✓ Done:', JSON.stringify(summary, null, 2));
  }
  await mongoose.disconnect();
} catch (error) {
  console.error('✗', error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
}
