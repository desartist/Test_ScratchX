import { sendAddonAlerts } from '@/lib/services/luckyDraw/addonAlertService';
import { notifyPendingWinners } from '@/lib/services/luckyDraw/winnerNotifications';
import { expireStaleWinners } from '@/lib/services/luckyDraw/redemptionService';
import { sendDrawReminders } from '@/lib/services/luckyDraw/drawReminderService';
import { sendResultEmails } from '@/lib/services/luckyDraw/resultEmailService';
import { retryTicketEmails } from '@/lib/services/luckyDraw/ticketEmailService';
import { settleAllPicking } from '@/lib/services/luckyDraw/pickService';

/**
 * Called every few minutes by the external cron service. Draws never run by themselves (the owner
 * always starts them), so the job only:
 *  1. sends winner messages still waiting (SMS, or email while SMS is paused) and retries failed ones
 *  2. expires claim codes past their window
 *  3. finishes physical draws whose winners are all picked and can no longer be undone
 *  4. tries failed ticket emails again (3 tries in all, until the draw runs)
 *  5. emails the reminders the day before a draw
 *  6. emails the customers who did not win, once all winners are public (winners always go first)
 *  7. tells retailers about their Lucky Draw add-on (last: customers always go first; nothing while it is off)
 */
export async function runLuckyDrawJob(now = new Date()) {
  const { completed: pickedDrawsCompleted } = await settleAllPicking(now);
  const { sent } = await notifyPendingWinners({ now });
  const expired = await expireStaleWinners(now);
  const { sent: ticketsEmailed } = await retryTicketEmails({ now });
  const { sent: reminded } = await sendDrawReminders({ now });
  const { sent: resultsEmailed } = await sendResultEmails({ now });
  const { sent: ownersAlerted } = await sendAddonAlerts({ now });
  return { notified: sent, expired, pickedDrawsCompleted, ticketsEmailed, reminded, resultsEmailed, ownersAlerted };
}
