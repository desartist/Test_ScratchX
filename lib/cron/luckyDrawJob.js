import { notifyPendingWinners } from '@/lib/services/luckyDraw/winnerNotifications';
import { expireStaleWinners } from '@/lib/services/luckyDraw/redemptionService';
import { settleAllPicking } from '@/lib/services/luckyDraw/pickService';

/**
 * Called every few minutes by the external cron service. Draws never run by themselves (the owner
 * always starts them), so the job only:
 *  1. sends winner messages still waiting (SMS, or email while SMS is paused) and retries failed ones
 *  2. expires claim codes past their window
 *  3. finishes physical draws whose winners are all picked and can no longer be undone
 */
export async function runLuckyDrawJob(now = new Date()) {
  const { completed: pickedDrawsCompleted } = await settleAllPicking(now);
  const { sent } = await notifyPendingWinners({ now });
  const expired = await expireStaleWinners(now);
  return { notified: sent, expired, pickedDrawsCompleted };
}
