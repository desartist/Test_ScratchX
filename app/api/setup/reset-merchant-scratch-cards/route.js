import { connectDB } from '@/lib/connectDB';
import { requireAuth } from '@/lib/auth';
import account from '@/models/accountModel';

/**
 * This is a setup endpoint to initialize scratches for merchant accounts.
 * It rewrites the scratch counters of EVERY Merchant, so only a signed-in Super_Admin may call it
 * (it used to have no check at all: anyone could reset every merchant's counters).
 *
 * Usage: POST /api/setup/reset-merchant-scratch-cards
 * Body: {
 *   totalScratchCards: 10000 (optional, defaults to 10000)
 * }
 */
export async function POST(request) {
  try {
    await connectDB();
    const { account: caller, error } = await requireAuth();
    if (error) return error;
    if (caller.role !== 'Super_Admin') {
      return Response.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const totalScratchCards = body.totalScratchCards ?? 10000;
    if (!Number.isInteger(totalScratchCards) || totalScratchCards < 0 || totalScratchCards > 10_000_000) {
      return Response.json(
        { success: false, error: 'totalScratchCards must be a whole number from 0 to 10,000,000' },
        { status: 400 },
      );
    }

    // Update all Merchant accounts to have scratch tracking
    const result = await account.updateMany(
      { role: 'Merchant' },
      {
        $set: {
          scratchCards: {
            total_scratch_cards: totalScratchCards,
            used_scratch_cards: 0,
            allocated_scratch_cards: 0,
            redeemed_scratch_cards: 0,
          },
        },
      }
    );

    return Response.json({
      success: true,
      message: `Updated ${result.modifiedCount} merchant accounts with scratch initialization`,
      data: {
        modifiedCount: result.modifiedCount,
        totalScratchCards: totalScratchCards,
      },
    });
  } catch (error) {
    console.error('Error resetting merchant scratches:', error);
    return Response.json(
      { success: false, message: 'Failed to reset merchant scratches' },
      { status: 500 }
    );
  }
}

/**
 * GET endpoint to view current scratch status of all merchants
 */
export async function GET(request) {
  try {
    await connectDB();

    const merchants = await account
      .find({ role: 'Merchant' })
      .select('name email scratchCards');

    return Response.json({
      success: true,
      data: merchants,
    });
  } catch (error) {
    console.error('Error fetching merchant scratches:', error);
    return Response.json(
      { success: false, message: 'Failed to fetch merchant scratches' },
      { status: 500 }
    );
  }
}
