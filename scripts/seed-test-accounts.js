import dotenv from 'dotenv';
import mongoose from 'mongoose';
import Account from '../models/accountModel.js';
import Subscription from '../models/subscriptionModel.js';
import SubscriptionPlan from '../models/subscriptionPlanModel.js';
import Region from '../models/regionModel.js';
import AreaClaim from '../models/areaClaimModel.js';
import { connectDB } from '../lib/connectDB.js';
import bcrypt from 'bcrypt';

dotenv.config();

/**
 * Seed test accounts with active subscriptions
 */
async function seedTestAccounts() {
  try {
    await connectDB();

    console.log('[SEED] Starting test account seeding...');

    // Get plan IDs
    const corePlan = await SubscriptionPlan.findOne({ name: 'Core' });
    const smartPlan = await SubscriptionPlan.findOne({ name: 'Smart' });

    if (!corePlan || !smartPlan) {
      throw new Error('Plans not found. Run seed:plans first.');
    }

    // Test Merchant with Core plan
    const merchantPassword = await bcrypt.hash('TestMerchant@123', 10);
    let merchant = await Account.findOne({ email: 'test-merchant@scratchx.local' });
    if (!merchant) {
      merchant = await Account.create({
        email: 'test-merchant@scratchx.local',
        firstName: 'Test',
        lastName: 'Merchant',
        name: 'Test Merchant',
        phone: '9876543210',
        password: merchantPassword,
        role: 'Merchant',
        status: 'active',
        isEmailVerified: true,
        emailVerifiedAt: new Date(),
        source: 'Internal',
        profile: {
          storeName: 'Test Store',
          storeAddress: '123 Main St, Mumbai',
          businessType: 'Retail',
          countryCode: 'IN',
          storeLocation: 'Mumbai',
        },
      });
      console.log('  ✓ Created test merchant:', merchant.email);
    }

    // Create active subscription for merchant
    let merchantSub = await Subscription.findOne({
      ownerId: merchant._id,
      ownerType: 'merchant',
    });
    if (!merchantSub) {
      const now = new Date();
      const validUntil = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);

      merchantSub = await Subscription.create({
        ownerId: merchant._id,
        ownerType: 'merchant',
        merchantId: merchant._id,
        planId: corePlan._id,
        planType: 'CORE',
        status: 'active',
        billingCycle: 'one-time',
        purchaseDate: now,
        unlimitedScratches: {
          isActive: true,
          grantedAt: now,
          validUntil: validUntil,
          scratchValidityType: 'quarterly',
          daysRemaining: 90,
        },
      });
      console.log('  ✓ Created subscription for merchant:', corePlan.name);
    }

    // Test Distributor with Smart plan
    const distributorPassword = await bcrypt.hash('TestDistributor@123', 10);
    let distributor = await Account.findOne({ email: 'test-distributor@scratchx.local' });
    if (!distributor) {
      distributor = await Account.create({
        email: 'test-distributor@scratchx.local',
        firstName: 'Test',
        lastName: 'Distributor',
        name: 'Test Distributor',
        phone: '9876543211',
        password: distributorPassword,
        role: 'Distributor',
        status: 'active',
        isEmailVerified: true,
        emailVerifiedAt: new Date(),
        source: 'Internal',
        profile: {
          companyName: 'Test Distribution Co.',
          territory: 'Mumbai',
          region: 'Western India',
        },
      });
      console.log('  ✓ Created test distributor:', distributor.email);
    }

    // Create active subscription for distributor
    let distributorSub = await Subscription.findOne({
      ownerId: distributor._id,
      ownerType: 'distributor',
    });
    if (!distributorSub) {
      const now = new Date();
      const validUntil = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);

      distributorSub = await Subscription.create({
        ownerId: distributor._id,
        ownerType: 'distributor',
        planId: smartPlan._id,
        planType: 'SMART',
        status: 'active',
        billingCycle: 'one-time',
        purchaseDate: now,
        unlimitedScratches: {
          isActive: true,
          grantedAt: now,
          validUntil: validUntil,
          scratchValidityType: 'quarterly',
          daysRemaining: 90,
        },
      });
      console.log('  ✓ Created subscription for distributor:', smartPlan.name);
    }

    // Test Super Distributor, at the top of the test network:
    // Super Distributor -> test Distributor -> test Merchant.
    const superDistributorPassword = await bcrypt.hash('TestSuperDistributor@123', 10);
    let superDistributor = await Account.findOne({ email: 'test-super-distributor@scratchx.local' });
    if (!superDistributor) {
      superDistributor = await Account.create({
        email: 'test-super-distributor@scratchx.local',
        firstName: 'Test',
        lastName: 'Super Distributor',
        name: 'Test Super Distributor',
        phone: '9876543212',
        password: superDistributorPassword,
        role: 'Super_Distributor',
        status: 'active',
        isEmailVerified: true,
        emailVerifiedAt: new Date(),
        source: 'Internal',
        profile: {
          companyName: 'Test Regional Partners',
          appointmentStart: new Date(),
        },
      });
      console.log('  ✓ Created test super distributor:', superDistributor.email);
    }

    // Link the network only where nothing is linked yet, so re-running never
    // moves accounts that were reassigned by hand.
    if (!distributor.parentId) {
      await Account.updateOne(
        { _id: distributor._id },
        { $set: { parentId: superDistributor._id, superDistributorId: superDistributor._id } }
      );
      console.log('  ✓ Placed test distributor under the test super distributor');
    }
    if (!merchant.parentId) {
      await Account.updateOne(
        { _id: merchant._id },
        { $set: { parentId: distributor._id, superDistributorId: superDistributor._id } }
      );
      console.log('  ✓ Placed test merchant under the test distributor');
    }

    // A test region for the test Super Distributor. Written the same way
    // lib/services/network/territoryService.js does (Region + its AreaClaim);
    // skipped if another region already holds Karnataka.
    const hasRegion = await Region.exists({ superDistributorId: superDistributor._id });
    if (!hasRegion) {
      const taken = await AreaClaim.exists({ kind: 'region_state', value: 'karnataka' });
      if (taken || (await Region.exists({ code: 'TEST-SOUTH' }))) {
        console.log('  - Skipped test region: Karnataka or TEST-SOUTH is already used');
      } else {
        const region = await Region.create({
          name: 'Test South',
          code: 'TEST-SOUTH',
          states: ['Karnataka'],
          superDistributorId: superDistributor._id,
        });
        await AreaClaim.create({
          kind: 'region_state',
          value: 'karnataka',
          ownerType: 'Region',
          ownerId: region._id,
          regionId: region._id,
        });
        await Account.updateOne({ _id: superDistributor._id }, { $set: { 'profile.regionId': region._id } });
        console.log('  ✓ Created test region TEST-SOUTH (Karnataka) for the test super distributor');
      }
    }

    console.log('\n[SEED] Test account seeding completed!');
    console.log('\nTest Credentials:');
    console.log('  Merchant:');
    console.log('    Email: test-merchant@scratchx.local');
    console.log('    Password: TestMerchant@123');
    console.log('    Plan: Core (₹2,099/month)');
    console.log('\n  Distributor:');
    console.log('    Email: test-distributor@scratchx.local');
    console.log('    Password: TestDistributor@123');
    console.log('    Plan: Smart (₹2,999/month)');
    console.log('\n  Super Distributor:');
    console.log('    Email: test-super-distributor@scratchx.local');
    console.log('    Password: TestSuperDistributor@123');

    process.exit(0);
  } catch (error) {
    console.error('[SEED] Error:', error.message);
    process.exit(1);
  }
}

seedTestAccounts();
