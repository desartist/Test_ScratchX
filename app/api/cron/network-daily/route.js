/**
 * Daily network jobs (docs/super-distributor.md, P1 step 3). Run once a day, early morning IST;
 * safe to re-run the same day.
 *  1. Brings follow-up tasks in line with leads (creates missing ones, cancels ones whose lead closed).
 *  2. Renewals: closes renewal tasks whose retailer renewed or lapsed, makes a renewal task for
 *     plans entering the 30-day window, and sends retailers their 30/15/7-day plan reminders
 *     (lib/services/network/renewalService.js).
 *  3. Sends each person one reminder for their overdue and due-today tasks.
 *  4. Flags Super Distributors whose appointment has ended (complianceService, once per end date).
 * Headers: { X-Cron-Secret: <CRON_SECRET> }
 */
import { connectDB } from '@/lib/connectDB';
import { secretMatches } from '@/lib/cronAuth';
import { sweepFollowUpTasks, sendTaskReminders } from '@/lib/services/network/taskService';
import { sendDueRenewalReminders, createRenewalTasks, closeSettledRenewalTasks } from '@/lib/services/network/renewalService';
import { sweepExpiredAppointments } from '@/lib/services/network/complianceService';

export async function GET(request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    console.error('[Cron Network daily] CRON_SECRET is not set');
    return Response.json({ error: 'Server configuration error' }, { status: 500 });
  }
  if (!secretMatches(request.headers.get('X-Cron-Secret'), expected)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    await connectDB();
    const followUps = await sweepFollowUpTasks();
    const renewalTasksClosed = await closeSettledRenewalTasks();
    const renewalTasks = await createRenewalTasks();
    const renewalReminders = await sendDueRenewalReminders();
    const reminders = await sendTaskReminders();
    const expiredAppointments = await sweepExpiredAppointments();
    return Response.json({ success: true, data: { followUps, renewalTasksClosed, renewalTasks, renewalReminders, reminders, expiredAppointments } });
  } catch (error) {
    console.error('[Cron Network daily] failed:', error);
    return Response.json({ success: false, error: 'Daily network job failed' }, { status: 500 });
  }
}
