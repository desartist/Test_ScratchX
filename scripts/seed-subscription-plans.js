import dotenv from 'dotenv';
import mongoose from 'mongoose';
import SubscriptionPlan from '../models/subscriptionPlanModel.js';
import { connectDB } from '../lib/connectDB.js';
import { upsertSubscriptionPlans } from '../lib/seeds/subscriptionPlanDefinitions.js';

dotenv.config();

/**
 * Seed subscription plans for ScratchX (definitions: lib/seeds/subscriptionPlanDefinitions.js)
 * Plans:
 * - Core (Single Store): ₹2,099/month (single store, 5 campaigns, basic features)
 * - Smart (Multi-Store): ₹2,999/month (10 stores, 50 campaigns, advanced features)
 */
async function seedPlans() {
  try {
    await connectDB();

    console.log('[SEED] Starting plan seeding...');

    await upsertSubscriptionPlans(SubscriptionPlan, (line) => console.log(`  ✓ ${line}`));

    console.log('[SEED] Plan seeding completed!');
    process.exit(0);
  } catch (error) {
    console.error('[SEED] Error:', error.message);
    process.exit(1);
  }
}

seedPlans();
