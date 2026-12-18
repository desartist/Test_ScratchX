import React from 'react';
import { notFound } from 'next/navigation';
import { connectDB } from '@/lib/connectDB';
import Account from '@/models/accountModel';
import Campaign from '@/models/campaignModel';
import { IS_DEMO, DEMO_PERSONAS, DEMO_JOURNEY_CAMPAIGN_NAME } from '@/lib/demoMode';
import DemoLanding from './DemoLanding';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'ScratchX — Product demo',
  robots: { index: false, follow: false },
};

/** The seeded public campaign whose QR the "Customer journey" card shows, or null before seeding. */
async function journeyCampaignId() {
  try {
    await connectDB();
    // On the Wholesaler: wholesale campaigns have no store geofence, so anyone can play it anywhere.
    const owner = await Account.findOne({ email: DEMO_PERSONAS.wholesaler.email, role: 'Merchant' }).select('_id').lean();
    if (!owner) return null;
    const campaign = await Campaign.findOne({
      merchantId: owner._id,
      campaignName: DEMO_JOURNEY_CAMPAIGN_NAME,
      status: 'active',
    }).select('_id').lean();
    return campaign ? String(campaign._id) : null;
  } catch (error) {
    console.error('[demo] could not load the customer journey campaign:', error.message);
    return null;
  }
}

/** demo.thescratchx.com landing page. Does not exist anywhere else (404 when the demo flag is off). */
export default async function DemoPage({ searchParams }) {
  if (!IS_DEMO) notFound();
  const params = (await searchParams) || {};
  return (
    <DemoLanding
      locked={params.locked === '1'}
      needsAccessCode={Boolean(process.env.DEMO_ACCESS_CODE)}
      journeyCampaignId={await journeyCampaignId()}
    />
  );
}
