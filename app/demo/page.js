import React from 'react';
import { notFound } from 'next/navigation';
import { connectDB } from '@/lib/connectDB';
import Account from '@/models/accountModel';
import Campaign from '@/models/campaignModel';
import LuckyDrawCampaign from '@/models/luckyDrawCampaignModel';
import { IS_DEMO, DEMO_PERSONAS, DEMO_JOURNEY_CAMPAIGN_NAME } from '@/lib/demoMode';
import DemoLanding from './DemoLanding';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'ScratchX — Product demo',
  robots: { index: false, follow: false },
};

/**
 * The campaigns the two customer cards open: the newest live Instant Win campaign and the newest
 * Lucky Draw open for entries, across both demo Merchants — so a campaign created during a demo
 * shows up here straight away. (The full sample data's "Customer journey" campaign wins for
 * Instant Win when it exists.) null when there is none yet.
 */
async function customerCampaigns() {
  try {
    await connectDB();
    const merchants = await Account.find({
      email: { $in: [DEMO_PERSONAS.retailer.email, DEMO_PERSONAS.wholesaler.email] },
      role: 'Merchant',
    }).select('_id').lean();
    if (!merchants.length) return { instantWinId: null, luckyDrawId: null };
    const merchantId = { $in: merchants.map((m) => m._id) };
    const now = new Date();
    const live = { merchantId, status: 'active', startDate: { $lte: now }, endDate: { $gte: now } };

    const [journey, newestInstantWin, newestLuckyDraw] = await Promise.all([
      Campaign.findOne({ ...live, campaignName: DEMO_JOURNEY_CAMPAIGN_NAME }).select('_id').lean(),
      Campaign.findOne(live).sort({ createdAt: -1 }).select('_id').lean(),
      LuckyDrawCampaign.findOne(live).sort({ createdAt: -1 }).select('_id').lean(),
    ]);
    const instantWin = journey || newestInstantWin;
    return {
      instantWinId: instantWin ? String(instantWin._id) : null,
      luckyDrawId: newestLuckyDraw ? String(newestLuckyDraw._id) : null,
    };
  } catch (error) {
    console.error('[demo] could not load the customer demo campaigns:', error.message);
    return { instantWinId: null, luckyDrawId: null };
  }
}

/** demo.thescratchx.com landing page. Does not exist anywhere else (404 when the demo flag is off). */
export default async function DemoPage({ searchParams }) {
  if (!IS_DEMO) notFound();
  const params = (await searchParams) || {};
  const { instantWinId, luckyDrawId } = await customerCampaigns();
  return (
    <DemoLanding
      locked={params.locked === '1'}
      needsAccessCode={Boolean(process.env.DEMO_ACCESS_CODE)}
      instantWinCampaignId={instantWinId}
      luckyDrawCampaignId={luckyDrawId}
    />
  );
}
