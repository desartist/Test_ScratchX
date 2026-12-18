/**
 * Instant Win (scratch card) demo data for one demo Merchant: campaigns in every state, their
 * reward ranges, store assignments, and up to four weeks of customer plays — written exactly the
 * way the real app writes them, so every Merchant screen reads them like real usage.
 *
 * The real flow this mirrors:
 *  - create campaign (status draft, dates stored as 00:00 UTC) + "Campaign created" notification;
 *  - reward ranges (Range, rewards with string rewardId; optional stock per reward);
 *  - launch: campaign allocation, each store assigned with 1000 cards (assignedStores snapshot,
 *    Store.assignedCampaigns entry "inactive", an allocated_to_store transaction), QR generated →
 *    status active ("scheduled" when the start date is still ahead);
 *  - each play (POST /api/customer/participate): CustomerParticipation "verified" + ScratchCardRecord
 *    "generated" + allocated_to_campaign transaction, campaign used_scratch_cards and
 *    tracking.qrCodesScanned +1;
 *  - each reveal (…/reveal): both docs "revealed", reward stock taken (quantity rewards only), a
 *    "redeemed" transaction, campaign redeemed_scratch_cards +1. (Cashier redemption is off, so a
 *    revealed card counts as redeemed everywhere.)
 * Counters the real flow never moves (assignedStores[] counters, tracking.uniqueCustomers,
 * Account.scratchCards, subscription usage) are left at their real values too.
 *
 * Activity stays within the last 28 days: ScratchCardRecord has a 30-day TTL, and older cards
 * would vanish from the Customers page. The nightly reset re-dates everything anyway.
 *
 * Retail plays happen within the 250 m geofence of the store. Wholesale merchants have no
 * geofence (the app skips it for profile.businessModel 'Wholesale'), so their plays carry no
 * location — which is also why the public "Customer journey" campaign belongs to the Wholesaler:
 * a prospect can play it from anywhere.
 *
 * Customers are invented: phone numbers start with 55 (no Indian mobile does), and the IPs are
 * from 203.0.113.0/24, the range reserved for documentation.
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import QRCode from 'qrcode';
import Campaign from '../../models/campaignModel.js';
import Range from '../../models/rangeModel.js';
import Store from '../../models/storeModel.js';
import CustomerParticipation from '../../models/customerParticipationModel.js';
import ScratchCardRecord from '../../models/scratchCardRecordModel.js';
import ScratchCardTransaction from '../../models/scratchCardTransactionModel.js';
import { demoPicture } from './luckyDrawDemo.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const IST_MS = 330 * MINUTE;
const STORE_ASSIGN_QUANTITY = 1000; // what /api/campaigns/[id]/assign gives each store
const MAX_HISTORY_DAYS = 28; // ScratchCardRecord TTL is 30 days
// Of all plays: some get their cards and never scratch, some scratch and never claim (no name or
// mobile then), the rest claim with name + mobile — the customer flow is range → card → scratch → claim.
const NEVER_SCRATCHED_RATE = 0.03;
const NEVER_CLAIMED_RATE = 0.06;

// ── deterministic randomness ────────────────────────────────────────────────────────────────
function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A new ObjectId whose timestamp is `date`, so documents sort by _id in the order they happened. */
const idAt = (date) =>
  new mongoose.Types.ObjectId(Math.floor(date.getTime() / 1000).toString(16).padStart(8, '0') + crypto.randomBytes(8).toString('hex'));

/** 00:00 UTC of the IST calendar day `days` from today — how the campaign form stores dates. */
function campaignDate(now, days) {
  const ist = new Date(now.getTime() + IST_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + days));
}

/** `hh:mm` IST on the IST calendar day `days` from today. */
function istAt(now, days, minutesIntoDay) {
  const ist = new Date(now.getTime() + IST_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + days) + minutesIntoDay * MINUTE - IST_MS);
}

// ── campaigns ───────────────────────────────────────────────────────────────────────────────
// Days are relative to today (IST). `created` is when the merchant made it; launched campaigns
// are launched an hour later. `plays` = [min, max] plays per day while it runs.
const flat = (value, quantity) => ({ type: 'flat', value, quantity });
const percent = (value, quantity) => ({ type: 'percentage', value, description: '', quantity });
const gift = (description, picture, quantity) => ({ type: 'gift', picture, description, quantity });

const CAMPAIGNS = {
  retailer: [
    {
      key: 'diwali', name: 'Diwali Dhamaka Scratch & Win', status: 'ended', created: -30, start: -27, end: -5,
      description: 'Shop for ₹500 or more this Diwali and scratch to win instant discounts and gifts.',
      stores: ['andheri', 'bandra', 'thane'], allocated: 1200, plays: [9, 18],
      ranges: [
        [500, 1999, [flat(50), flat(100, 60), percent(5)]],
        [2000, 9999, [flat(200), percent(10, 40), gift('Dry fruits gift box', 'giftBox', 20)]],
      ],
    },
    {
      key: 'winter', name: 'Winter Savings Week', status: 'active', created: -21, start: -20, end: 25,
      description: 'Every bill gets a scratch card this winter — instant savings on your next visit.',
      stores: ['andheri', 'bandra', 'thane'], allocated: 2000, plays: [7, 16],
      ranges: [
        [300, 1499, [flat(30), flat(75), percent(5, 80)]],
        [1500, 4999, [flat(150), percent(10, 50), gift('Free 1 kg premium tea', 'giftBox', 25)]],
      ],
    },
    {
      key: 'weekend', name: 'Weekend Grocery Bonanza', status: 'active', created: -11, start: -10, end: 12,
      description: 'Weekend shoppers scratch to win — limited prizes, first come first served.',
      stores: ['andheri', 'bandra'], allocated: 600, plays: [3, 9],
      ranges: [[1000, 9999, [flat(100, 60), percent(15, 25), gift('Movie tickets for two', 'movieTicket', 8)]]],
    },
    {
      key: 'newYear', name: 'New Year Mega Scratch', status: 'active', created: -2, start: 14, end: 30,
      description: 'Ring in the new year with a scratch card on every bill of ₹1,000 or more.',
      stores: ['andheri', 'bandra', 'thane'], allocated: 1500, plays: null,
      ranges: [[1000, 9999, [flat(100), percent(10), gift('Smartwatch', 'giftBox', 5)]]],
    },
    {
      key: 'republic', name: 'Republic Day Offers', status: 'draft', created: -1, start: 36, end: 45,
      description: 'Draft: Republic Day scratch cards for bills of ₹2,000 and above.',
      stores: [], allocated: 0, plays: null,
      ranges: [[2000, 9999, [flat(200), percent(12)]]],
    },
  ],
  wholesaler: [
    {
      key: 'journey', journey: true, name: null /* DEMO_JOURNEY_CAMPAIGN_NAME */, status: 'active', created: -8, start: -7, end: 365,
      description: 'Scan the QR code to see what your customers see: pick your bill range and scratch to win.',
      stores: ['bhiwandi'], allocated: 100000, plays: [1, 4],
      ranges: [
        [1000, 9999, [flat(100), percent(5), gift('Free carton of tea', 'giftBox')]],
        [10000, 99999, [flat(500), percent(2), gift('Free 25 kg rice bag', 'giftBox')]],
      ],
    },
    {
      key: 'q4', name: 'Q4 Bulk Order Rewards', status: 'active', created: -25, start: -24, end: 20,
      description: 'Trade buyers scratch to win on every bulk order this quarter.',
      stores: ['bhiwandi', 'masjid', 'vashi'], allocated: 800, plays: [2, 6],
      ranges: [
        [10000, 49999, [flat(250), percent(1), gift('Free carton of tea', 'giftBox', 20)]],
        [50000, 200000, [flat(1000), percent(2, 15), gift('Free 25 kg rice bag', 'giftBox', 10)]],
      ],
    },
    {
      key: 'festive', name: 'Festive Trade Partner Scheme', status: 'ended', created: -29, start: -28, end: -4,
      description: 'Festive season scheme for our trade partners: a scratch card on every order.',
      stores: ['bhiwandi', 'masjid'], allocated: 500, plays: [2, 5],
      ranges: [[20000, 150000, [flat(500), percent(2), gift('Dinner set', 'giftBox', 12)]]],
    },
    {
      key: 'yearEnd', name: 'Year-End Dealer Bonanza', status: 'active', created: -3, start: 10, end: 40,
      description: 'Year-end scheme for dealers — starts soon.',
      stores: ['bhiwandi', 'vashi'], allocated: 600, plays: null,
      ranges: [[25000, 200000, [flat(750), percent(3)]]],
    },
    {
      key: 'monsoon', name: 'Monsoon Stock Clearance', status: 'draft', created: -1, start: 30, end: 60,
      description: 'Draft: clearance scheme for monsoon stock.',
      stores: [], allocated: 0, plays: null,
      ranges: [[5000, 49999, [flat(200)]]],
    },
  ],
};

// ── customers ───────────────────────────────────────────────────────────────────────────────
const FIRST = [
  'Aarav', 'Vivaan', 'Aditya', 'Rohan', 'Arjun', 'Kabir', 'Ishaan', 'Siddharth', 'Rahul', 'Amit', 'Vikram', 'Nikhil',
  'Pranav', 'Harsh', 'Manish', 'Suresh', 'Rajesh', 'Deepak', 'Sanjay', 'Tushar', 'Omkar', 'Yash', 'Priya', 'Ananya',
  'Diya', 'Sneha', 'Pooja', 'Kavya', 'Neha', 'Riya', 'Meera', 'Anjali', 'Shreya', 'Isha', 'Sakshi', 'Swati', 'Nidhi',
  'Komal', 'Rupali', 'Sunita', 'Lata', 'Farah', 'Zoya', 'Imran', 'Faisal', 'Joseph', 'Sharon', 'Gurpreet', 'Harleen',
];
const LAST = [
  'Sharma', 'Patel', 'Mehta', 'Shah', 'Desai', 'Joshi', 'Kulkarni', 'Patil', 'Pawar', 'Jadhav', 'Iyer', 'Nair', 'Menon',
  'Reddy', 'Rao', 'Gupta', 'Agarwal', 'Verma', 'Singh', 'Chauhan', 'Kapoor', 'Malhotra', 'Bhatt', 'Thakkar', 'Naik',
  'Sawant', 'Gaikwad', 'Shaikh', 'Khan', 'Fernandes', "D'Souza", 'Pillai', 'Bose', 'Banerjee',
];
const TRADE_SUFFIX = ['Kirana', 'Stores', 'Traders', 'Mart', 'General Store', 'Provisions', 'Super Market', 'Enterprises'];

function customerPool(rng, size, kind, prefix) {
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const names = new Set();
  const pool = [];
  while (pool.length < size) {
    const name = kind === 'wholesaler' ? `${pick(LAST)} ${pick(TRADE_SUFFIX)}` : `${pick(FIRST)} ${pick(LAST)}`;
    if (names.has(name)) continue;
    names.add(name);
    // 55 + 2-digit persona prefix + 6 digits: unique, and never a real Indian mobile.
    pool.push({ name, mobile: `55${prefix}${String(pool.length * 7919 % 1000000).padStart(6, '0')}` });
  }
  return pool;
}

// ── helpers ─────────────────────────────────────────────────────────────────────────────────
/** Validates with the Mongoose model, then inserts raw so createdAt/updatedAt stay as given. */
async function insertValidated(Model, docs) {
  if (!docs.length) return [];
  const built = [];
  for (const data of docs) {
    const doc = new Model(data);
    await doc.validate();
    built.push({ ...doc.toObject({ depopulate: true }), createdAt: data.createdAt, updatedAt: data.updatedAt ?? data.createdAt });
  }
  await Model.collection.insertMany(built, { ordered: false });
  return built;
}

/** A point `meters` from (lat, lng) in a random direction. */
function nearby(rng, lat, lng, meters) {
  const bearing = rng() * 2 * Math.PI;
  return {
    lat: lat + (meters * Math.cos(bearing)) / 111320,
    lng: lng + (meters * Math.sin(bearing)) / (111320 * Math.cos((lat * Math.PI) / 180)),
  };
}

const REWARD_TYPE = { flat: 'discount', percentage: 'cashback', gift: 'freeItem' };

/** The range reward as the app saves it (lib/services/rewardInventoryService.js). */
function savedReward(spec, createdAt) {
  const reward = { type: spec.type, value: spec.type === 'gift' ? demoPicture(spec.picture) : spec.value };
  if (spec.type !== 'flat') reward.description = spec.description ?? '';
  return {
    ...reward,
    rewardId: idAt(createdAt).toString(),
    isActive: true,
    quantityEnabled: Boolean(spec.quantity),
    totalQuantity: spec.quantity ?? null,
    remainingQuantity: spec.quantity ?? null,
    redeemedQuantity: 0,
  };
}

/** The scratch card's reward fields, as participate/route.js derives them. */
function cardReward(reward) {
  const isGift = reward.type === 'gift';
  return {
    reward_id: reward.rewardId,
    reward_type: REWARD_TYPE[reward.type] || 'discount',
    reward_value: isGift ? 0 : Number(reward.value) || 0,
    reward_image: isGift ? reward.value : null,
    reward_description: reward.description || (isGift ? 'Gift' : `${reward.type}: ${reward.value}`),
  };
}

function snapshot(store, merchantId, at) {
  return {
    storeId: store._id,
    storeName: store.store_name,
    storeCode: store.store_code || `SC-${String(store._id).slice(-6)}`,
    address: store.address,
    city: store.city,
    state: store.state,
    pincode: store.pincode,
    contactPerson: store.contact_person,
    contactNumber: store.contact_number,
    latitude: store.latitude,
    longitude: store.longitude,
    allocated_scratch_cards: STORE_ASSIGN_QUANTITY,
    used_scratch_cards: 0,
    redeemed_scratch_cards: 0,
    remaining_scratch_cards: STORE_ASSIGN_QUANTITY,
    assignedAt: at,
    assignedBy: merchantId,
    status: 'active',
    lastModified: at,
    lastModifiedBy: merchantId,
  };
}

function qrBaseUrl() {
  return (process.env.CLIENT_URL || process.env.NEXT_PUBLIC_CLIENT_URL || process.env.APP_URL || 'https://demo.thescratchx.com').replace(/\/$/, '');
}

// ── plays ───────────────────────────────────────────────────────────────────────────────────
/**
 * The plays of one running campaign, day by day in shop hours (10:00–21:30 IST), never in the
 * future. About a third come from customers who played this campaign before (at most once a day
 * each, so the 15-minute replay cooldown always holds).
 */
function planPlays({ rng, spec, now, startDate, endDate, stores, ranges, pool }) {
  const plays = [];
  const firstDay = Math.max(spec.start, -MAX_HISTORY_DAYS);
  const lastDay = Math.min(spec.end - 1, 0);
  const played = []; // customers who already played this campaign
  let fresh = 0;
  for (let day = firstDay; day <= lastDay; day += 1) {
    const weekday = new Date(istAt(now, day, 12 * 60).getTime() + IST_MS).getUTCDay();
    const boost = weekday === 0 || weekday === 6 ? 1.4 : 1;
    const count = Math.round((spec.plays[0] + rng() * (spec.plays[1] - spec.plays[0])) * boost);
    const playedToday = []; // who played today
    for (let i = 0; i < count; i += 1) {
      // 10:00–21:30, to the millisecond (real plays never line up on whole minutes).
      const at = new Date(istAt(now, day, 10 * 60 + Math.floor(rng() * 690)).getTime() + Math.floor(rng() * 60000));
      if (at > new Date(now.getTime() - 10 * MINUTE) || at < startDate || at >= endDate) continue;
      let who;
      const returning = played.filter((c) => !playedToday.includes(c));
      if (returning.length && (rng() < 0.33 || fresh >= pool.length)) {
        who = returning[Math.floor(rng() * returning.length)];
      } else if (fresh < pool.length) {
        who = pool[fresh];
        fresh += 1;
        played.push(who);
      } else {
        continue;
      }
      playedToday.push(who);
      plays.push({
        at,
        who,
        store: stores[Math.floor(rng() * stores.length)],
        range: ranges[Math.floor(rng() * ranges.length)],
        ...(() => {
          const r = rng();
          const outcome = r < NEVER_SCRATCHED_RATE ? 'unscratched' : r < NEVER_SCRATCHED_RATE + NEVER_CLAIMED_RATE ? 'unclaimed' : 'claimed';
          const scratchAfter = 20000 + Math.floor(rng() * 110000);
          return { outcome, abandoned: outcome !== 'claimed', scratchAfter, claimAfter: scratchAfter + 25000 + Math.floor(rng() * 95000) };
        })(),
        device: Array.from({ length: 4 }, () => Math.floor(rng() * 0xffffffff).toString(16).padStart(8, '0')).join('-'),
        meters: 15 + Math.floor(rng() * 225),
        pick: rng(),
        ip: `203.0.113.${1 + Math.floor(rng() * 254)}`,
      });
    }
  }
  return plays.sort((a, b) => a.at - b.at);
}

/**
 * Creates the Instant Win campaigns of one demo merchant. `kind` is 'retailer' or 'wholesaler';
 * `stores` maps store keys to plain store objects. Returns a summary, the id of the public
 * customer-journey campaign (if this merchant has it) and the notifications to show.
 */
export async function createInstantWinDemo({ merchant, stores, kind, now = new Date(), journeyCampaignName = null }) {
  const specs = CAMPAIGNS[kind];
  if (!specs) throw new Error(`createInstantWinDemo: unknown kind "${kind}"`);
  const rng = seededRng(kind === 'retailer' ? 20261217 : 20261218);
  const wholesale = merchant.profile?.businessModel === 'Wholesale';
  const pool = customerPool(rng, kind === 'retailer' ? 220 : 90, kind, kind === 'retailer' ? '10' : '20');
  const merchantId = merchant._id;

  const out = { summary: { campaigns: 0, plays: 0, wins: 0, customers: 0 }, journeyCampaignId: null, notifications: [] };
  const players = new Set();
  const campaignDocs = [];
  const rangeDocs = [];
  const participations = [];
  const cards = [];
  const transactions = [];
  const storeAssignments = new Map(); // storeId -> [assignedCampaigns entries]

  for (const spec of specs) {
    const name = spec.journey ? journeyCampaignName : spec.name;
    if (!name) continue; // this merchant doesn't carry the journey campaign
    const createdAt = istAt(now, spec.created, 11 * 60 + Math.floor(rng() * 300));
    const launchedAt = new Date(createdAt.getTime() + HOUR);
    const startDate = campaignDate(now, spec.start);
    const endDate = campaignDate(now, spec.end);
    const campaignId = idAt(createdAt);
    const launched = spec.status !== 'draft';
    const assigned = spec.stores.map((key) => {
      if (!stores[key]) throw new Error(`createInstantWinDemo: store "${key}" is missing`);
      return stores[key];
    });

    // Reward ranges, as the range wizard saves them.
    const ranges = spec.ranges.map(([min, max, rewards], i) => {
      const at = new Date(createdAt.getTime() + (10 + i) * MINUTE);
      return {
        _id: idAt(at),
        campaignId,
        minAmount: min,
        maxAmount: max,
        label: `₹${min} - ₹${max}`,
        rewards: rewards.map((r) => savedReward(r, at)),
        rewardsVersion: 0,
        createdAt: at,
      };
    });

    // Plays and reveals.
    const plays = launched && spec.plays
      ? planPlays({ rng, spec, now, startDate, endDate, stores: assigned, ranges, pool })
      : [];
    // Scans and reveals replayed as one timeline, so every balance is what it was at that moment.
    const events = [];
    for (const play of plays) {
      events.push({ at: play.at, scan: true, play });
      if (play.outcome === 'claimed') events.push({ at: new Date(play.at.getTime() + play.claimAfter), scan: false, play });
    }
    events.sort((a, b) => a.at - b.at || (a.scan === b.scan ? 0 : a.scan ? -1 : 1));
    let used = 0;
    let redeemed = 0;
    let awaitingReveal = 0;
    const held = new Map(); // reward -> cards that will be claimed but aren't yet (stock is taken at claim)
    const revealed = new Set(); // mobiles that claimed a reward on this campaign
    const codes = new Set(); // Reward IDs used on this campaign
    for (const { at, scan, play } of events) {
      if (scan) {
        const eligible = play.range.rewards.filter(
          (r) => r.isActive && (!r.quantityEnabled || r.remainingQuantity - (held.get(r) || 0) > 0),
        );
        // No reward left (NO_REWARDS_AVAILABLE) or no cards left: the real app refuses the play.
        if (!eligible.length || used + redeemed + awaitingReveal + (play.abandoned ? 1 : 2) > spec.allocated) {
          play.refused = true;
          continue;
        }
        const reward = eligible[Math.floor(play.pick * eligible.length)];
        play.reward = reward;
        if (!play.abandoned) {
          held.set(reward, (held.get(reward) || 0) + 1);
          awaitingReveal += 1;
        }
        const store = wholesale ? assigned[0] : play.store; // wholesale: first assigned store, no geofence
        const participationId = idAt(play.at);
        const cardId = idAt(play.at);
        const scratchedAt = play.outcome === 'unscratched' ? null : new Date(play.at.getTime() + play.scratchAfter);
        const claimedAt = play.outcome === 'claimed' ? new Date(play.at.getTime() + play.claimAfter) : null;
        let rewardCode = null;
        if (claimedAt) {
          do rewardCode = `SX-${100000 + Math.floor(rng() * 900000)}`; while (codes.has(rewardCode));
          codes.add(rewardCode);
        }
        const spot = wholesale ? null : nearby(rng, store.latitude, store.longitude, play.meters);

        // Scan: one card used.
        const remainingBefore = spec.allocated - used - redeemed;
        used += 1;
        transactions.push({
          merchant_id: merchantId, campaign_id: campaignId, store_id: null, action_type: 'allocated_to_campaign', quantity: 1,
          previous_balance: remainingBefore, new_balance: remainingBefore - 1, status: 'completed', created_by: merchantId,
          source_system: 'mobile_app', ip_address: play.ip, remarks: `QR code scanned in campaign ${name}`, createdAt: play.at,
        });
        participations.push({
          _id: participationId,
          campaign_id: campaignId, merchant_id: merchantId, store_id: store._id,
          matched_store_id: store._id, matched_store_name: store.store_name,
          distance_from_store: wholesale ? null : play.meters, distance_from_store_meters: 0,
          scratch_card_id: cardId, reward_id: claimedAt ? cardId : null, range_id: play.range._id,
          // Name, mobile and consent only once claimed (they're asked for after the scratch).
          customer_name: claimedAt ? play.who.name : null, customer_mobile: claimedAt ? play.who.mobile : null,
          customer_email: '', customer_consent: Boolean(claimedAt), bill_amount: 0,
          customer_latitude: spot?.lat ?? null, customer_longitude: spot?.lng ?? null,
          device_id: play.device,
          is_repeat_customer: Boolean(claimedAt) && revealed.has(play.who.mobile), handled_by_staff_id: null,
          status: { unscratched: 'verified', unclaimed: 'scratched', claimed: 'revealed' }[play.outcome],
          generated_at: play.at, revealed_at: scratchedAt, redeemed_at: null,
          claimed_at: claimedAt, reward_code: rewardCode,
          expires_at: new Date(play.at.getTime() + 5 * MINUTE),
          reward_claim_expires_at: claimedAt ? new Date(claimedAt.getTime() + 5 * MINUTE) : null,
          createdAt: play.at, updatedAt: claimedAt || scratchedAt || play.at,
        });
        cards.push({
          _id: cardId,
          campaign_id: campaignId, merchant_id: merchantId, store_id: store._id, range_id: play.range._id,
          customer_participation_id: participationId,
          ...cardReward(reward),
          stock_stage: claimedAt ? 'reveal' : null,
          status: scratchedAt ? 'revealed' : 'generated',
          generated_at: play.at, revealed_at: scratchedAt, redeemed_at: null,
          expires_at: new Date(play.at.getTime() + 5 * MINUTE), expiry_duration_minutes: 5, is_expired: false,
          createdAt: play.at, updatedAt: claimedAt || scratchedAt || play.at,
        });
        if (claimedAt) players.add(play.who.mobile);
        continue;
      }

      // Claim: stock taken (quantity rewards only), one more card counted.
      if (play.refused) continue;
      const { reward } = play;
      held.set(reward, held.get(reward) - 1);
      awaitingReveal -= 1;
      if (reward.quantityEnabled) {
        reward.remainingQuantity -= 1;
        reward.redeemedQuantity += 1;
        play.range.rewardsVersion += 1;
        if (reward.remainingQuantity === 0) {
          reward.isActive = false;
          play.range.rewardsVersion += 1;
        }
      }
      revealed.add(play.who.mobile);
      transactions.push({
        merchant_id: merchantId, campaign_id: campaignId, store_id: null, action_type: 'redeemed', quantity: 1,
        previous_balance: redeemed, new_balance: redeemed + 1, status: 'completed', created_by: merchantId,
        source_system: 'mobile_app', ip_address: play.ip, remarks: `Reward redeemed in campaign ${name}`, createdAt: at,
      });
      redeemed += 1;
    }

    // Store assignments at launch.
    if (launched) {
      for (const store of assigned) {
        transactions.push({
          merchant_id: merchantId, campaign_id: campaignId, store_id: store._id, action_type: 'allocated_to_store',
          quantity: STORE_ASSIGN_QUANTITY, previous_balance: 0, new_balance: STORE_ASSIGN_QUANTITY, status: 'completed',
          created_by: merchantId, source_system: 'web_dashboard', remarks: 'Campaign assigned to store via snapshot', createdAt: launchedAt,
        });
        const list = storeAssignments.get(String(store._id)) || [];
        list.push({
          _id: new mongoose.Types.ObjectId(),
          campaignId, campaignName: name, status: 'inactive', startDate, endDate,
          allocatedScratchCards: STORE_ASSIGN_QUANTITY, usedScratchCards: 0, assignedAt: launchedAt, assignedBy: merchantId,
        });
        storeAssignments.set(String(store._id), list);
      }
    }

    const lastPlay = events.length ? events[events.length - 1].at : null;
    campaignDocs.push({
      _id: campaignId,
      merchantId,
      storeId: null,
      campaignName: name,
      description: spec.description,
      startDate,
      endDate,
      displayCoupons: 6,
      status: spec.status,
      allocated_scratch_cards: spec.allocated,
      used_scratch_cards: used,
      redeemed_scratch_cards: redeemed,
      remaining_scratch_cards: spec.allocated - used - redeemed,
      tracking: { qrCodesScanned: used, uniqueCustomers: 0, conversionRate: 0 },
      assignedStores: launched ? assigned.map((s) => snapshot(s, merchantId, launchedAt)) : [],
      qrCodeUrl: launched ? await QRCode.toDataURL(`${qrBaseUrl()}/scan/${campaignId}`, { margin: 1, width: 320 }) : null,
      qrGeneratedAt: launched ? launchedAt : null,
      createdAt,
      updatedAt: lastPlay && lastPlay > launchedAt ? lastPlay : launched ? launchedAt : createdAt,
    });
    rangeDocs.push(...ranges.map((r) => ({ ...r, updatedAt: r.createdAt })));

    out.notifications.push({
      type: 'campaign_created',
      title: '🎯 Campaign created',
      message: `"${name}" has been created. Add reward ranges and assign stores to activate it.`,
      actionUrl: `/campaign/${campaignId}`,
      actionText: 'Set Up Campaign',
      severity: 'info',
      read: spec.created < -2,
      hoursAgo: (now.getTime() - createdAt.getTime()) / HOUR,
    });
    if (spec.journey) out.journeyCampaignId = campaignId;
    out.summary.campaigns += 1;
    out.summary.plays += used;
    out.summary.wins += redeemed;
  }

  await insertValidated(Campaign, campaignDocs);
  await insertValidated(Range, rangeDocs);
  await insertValidated(CustomerParticipation, participations);
  await insertValidated(ScratchCardRecord, cards);
  await insertValidated(ScratchCardTransaction, transactions.map((t) => ({ ...t, updatedAt: t.createdAt })));
  for (const [storeId, list] of storeAssignments) {
    await Store.collection.updateOne({ _id: new mongoose.Types.ObjectId(storeId) }, { $push: { assignedCampaigns: { $each: list } } });
  }

  out.summary.customers = players.size;
  return out;
}
