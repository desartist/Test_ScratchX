/**
 * POST /api/cron/email-reminders
 *
 * Cron job endpoint for sending automated email reminders
 * Can be triggered by: Vercel Cron, Zapier, or external scheduler
 *
 * Headers required:
 * - Authorization: Bearer CRON_SECRET_TOKEN (from env variable)
 *
 * There is no GET: the old "?token=" test route put the secret in URLs (and logs).
 */

import { NextResponse } from 'next/server';
import { runEmailRemindersCron } from '@/lib/crons/emailReminders';
import { bearerMatches } from '@/lib/cronAuth';

export async function POST(request) {
  try {
    // Verify cron token for security
    // Exact "Bearer <CRON_SECRET_TOKEN>", compared in constant time. (It used to accept
    // any header that merely contained the secret.)
    if (!bearerMatches(request, process.env.CRON_SECRET_TOKEN)) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // Run the cron job
    const result = await runEmailRemindersCron();

    return NextResponse.json(
      {
        success: result.success,
        message: result.success
          ? `Email reminders sent: ${result.totalSent} total (${result.trialReminders} trial, ${result.quotaWarnings} quota)`
          : 'Failed to run email reminders',
        data: result,
      },
      { status: result.success ? 200 : 500 }
    );
  } catch (error) {
    console.error('Cron endpoint error:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Cron job failed',
        details: error.message,
      },
      { status: 500 }
    );
  }
}
