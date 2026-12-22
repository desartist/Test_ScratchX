// The retailer's social links (Settings → Social Media) on the public Lucky Draw
// pages: the entry page / ticket screen (getPublicCampaign) and the draw page
// (getPublicReveal). Only checked links on the platforms' own sites go out.
import mongoose from 'mongoose';
import LuckyDraw from '@/models/luckyDrawModel';
import { getPublicCampaign } from '@/lib/services/luckyDraw/publicService';
import { getPublicReveal } from '@/lib/services/luckyDraw/revealService';
import { createCampaign, createOpenDraw } from '../../helpers/luckyDrawFixtures';

beforeAll(() => LuckyDraw.init());

async function campaignWithLinks(socialLinks) {
  const campaign = await createCampaign();
  await mongoose.connection.collection('accounts').insertOne({
    _id: campaign.merchantId,
    role: 'Merchant',
    status: 'active',
    email: `ld${campaign.merchantId}@example.com`,
    socialLinks,
  });
  await createOpenDraw(campaign);
  return campaign;
}

const EXPECTED = [
  { id: 'instagram', label: 'Follow on Instagram', href: 'https://instagram.com/jinam' },
  { id: 'facebook', label: 'Follow on Facebook', href: 'https://facebook.com/jinam' },
];

it('the entry page data carries the checked links', async () => {
  const campaign = await campaignWithLinks({
    instagram: 'https://instagram.com/jinam',
    youtube: 'https://evil.example/x', // not YouTube: dropped
    facebook: 'https://facebook.com/jinam',
  });
  const view = await getPublicCampaign(String(campaign._id));
  expect(view.socialLinks).toEqual(EXPECTED);
});

it('the draw page data carries the same links', async () => {
  const campaign = await campaignWithLinks({ instagram: 'https://instagram.com/jinam', facebook: 'https://facebook.com/jinam' });
  const view = await getPublicReveal(String(campaign._id));
  expect(view.socialLinks).toEqual(EXPECTED);
});

it('no links set (or no account found) → an empty list', async () => {
  const campaign = await createCampaign();
  await createOpenDraw(campaign);
  expect((await getPublicCampaign(String(campaign._id))).socialLinks).toEqual([]);
  expect((await getPublicReveal(String(campaign._id))).socialLinks).toEqual([]);
});
