import { connectDB } from '@/lib/connectDB';
import { bearerMatches } from '@/lib/cronAuth';
import { claimOnce } from '@/lib/rateLimit';
import { IS_DEMO } from '@/lib/demoMode';
import { seedDemo } from '@/lib/demo/seedDemo';

/**
 * GET|POST /api/demo/reset — demo.thescratchx.com only (404 everywhere else).
 *
 * Wipes the demo database and seeds it again (lib/demo/seedDemo.js), so every morning the demo
 * starts fresh. Seeds the minimal set (accounts, stores, plan) unless DEMO_SEED=full. Called nightly by the
 * Vercel cron in vercel.json (02:00 IST) with "Authorization: Bearer <CRON_SECRET>"; can also be
 * run by hand with the same header. Everyone signed in to the demo is signed out by the reset.
 *
 * vercel.json is shared by every deployment, so on app.thescratchx.com this route is a harmless 404.
 */
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const notFound = () => new Response(null, { status: 404 });

async function reset(request) {
  if (!IS_DEMO) return notFound();
  if (!bearerMatches(request, process.env.CRON_SECRET)) {
    return Response.json({ success: false, error: 'Unauthorized', data: null }, { status: 401 });
  }
  try {
    await connectDB();
    // One reset at a time: a retried cron call within 5 minutes is skipped, not run twice over itself.
    const window = Math.floor(Date.now() / (5 * 60 * 1000));
    if (!(await claimOnce(`demo-reset:${window}`, new Date((window + 2) * 5 * 60 * 1000)))) {
      return Response.json({ success: true, data: { skipped: 'A reset ran in the last few minutes.' } });
    }
    const summary = await seedDemo();
    return Response.json({ success: true, data: summary });
  } catch (err) {
    console.error('[demo reset] failed:', err);
    return Response.json({ success: false, error: err.message || 'Reset failed', data: null }, { status: 500 });
  }
}

export const GET = reset;
export const POST = reset;
