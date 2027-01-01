import otpProvider from '@/lib/otpProvider';
import { sendEmail as sendTemplateEmail } from '@/lib/emailService';
import { DATE_CHANGE_NOTICE } from '@/lib/luckyDraw/constants';
import { prizeLevelLabel } from '@/lib/luckyDraw/display';
import { IS_DEMO, demoSkippedSend } from '@/lib/demoMode';
import { CUSTOMER_SMS_PAUSED } from '@/lib/featureFlags';

/** True while customer SMS is paused (see CUSTOMER_SMS_PAUSED in lib/featureFlags.js). */
export const customerSmsPaused = () => CUSTOMER_SMS_PAUSED && process.env.CUSTOMER_SMS_ENABLED !== 'true';

/** Thrown by sendSms while customer SMS is paused, so callers count the text as not sent. */
export class SmsPausedError extends Error {
  constructor() {
    super('Customer SMS is paused');
    this.name = 'SmsPausedError';
    this.paused = true;
  }
}

/** "9876543210" / "919876543210" / "+91 98765 43210" -> "+919876543210" */
export function toE164(mobile) {
  const digits = String(mobile).replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
}

const formatter = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

export function formatDrawDate(date) {
  return formatter.format(new Date(date));
}

export const messages = {
  entryConfirmation: ({ campaignName, entries = 1, entryCode = null, drawDate }) =>
    `You're entered in ${campaignName}! ` +
    (entryCode ? `Your entry ID is ${entryCode}. ` : `${entries} ${entries === 1 ? 'entry' : 'entries'} added. `) +
    `The draw is currently planned for ${formatDrawDate(drawDate)}. ${DATE_CHANGE_NOTICE}`,

  dateChanged: ({ campaignName, previousDate, newDate }) =>
    `Update for ${campaignName}: the draw date changed from ${formatDrawDate(previousDate)} ` +
    `to ${formatDrawDate(newDate)}. ${DATE_CHANGE_NOTICE}`,

  entriesExtended: ({ campaignName, newCloseDate, revealDate }) =>
    `Good news from ${campaignName}: you can now enter until ${formatDrawDate(newCloseDate)}. ` +
    `Winners will be revealed on ${formatDrawDate(revealDate)}. ${DATE_CHANGE_NOTICE}`,

  // Physical draws picked from slips: the winner claims on their phone through the link first.
  winnerClaimLink: ({ customerName, campaignName, storeName, rank, prizeDescription, link, expiresAt }) =>
    `Congratulations ${String(customerName || '').split(' ')[0] || 'there'}! You won the ${prizeLevelLabel(rank)} (${prizeDescription}) in ${campaignName}` +
    `${storeName ? ` at ${storeName}` : ''}. Open your prize and tap Claim: ${link} ` +
    `Claim before ${formatDrawDate(expiresAt)}. Only open this link on your own phone.`,

  winner: ({ campaignName, rank, prizeDescription, claimCode, expiresAt }) =>
    `Congratulations! You won the ${prizeLevelLabel(rank)} (${prizeDescription}) in ${campaignName}. ` +
    `Show code ${claimCode} at the store before ${formatDrawDate(expiresAt)}.`,
};

/**
 * Sends an SMS through whichever provider OTP_PROVIDER selects (the same
 * setting lib/otpProvider.js uses). Anything other than twilio / aws-sns logs
 * to the console, which is what local development uses. Errors propagate:
 * callers decide whether a failed SMS is fatal (it never is for Lucky Draw).
 */
export async function sendSms(mobile, body, { sensitive = false } = {}) {
  const to = toE164(mobile);
  // Demo Mode: nothing is sent; reported as sent so the demo flows carry on.
  if (IS_DEMO) return demoSkippedSend('SMS', to, sensitive ? '(one-time code)' : body.slice(0, 60));
  if (customerSmsPaused()) throw new SmsPausedError();

  switch (process.env.OTP_PROVIDER || 'console') {
    case 'twilio':
      return otpProvider.sendTwilio(to, body);
    case 'aws-sns':
      return otpProvider.sendAWSSNS(to, body);
    default:
      // In production nothing is reported as sent unless a real provider is set up: the caller
      // sees the failure (a winner stays "contact pending" and the cron retries).
      if (process.env.NODE_ENV === 'production') {
        throw new Error('SMS provider is not configured (set OTP_PROVIDER to twilio or aws-sns)');
      }
      console.log(`[LuckyDraw SMS] to ${to}: ${sensitive ? '(one-time code hidden) ' : ''}${body}`);
      return { success: true, messageId: `console-${Date.now()}` };
  }
}

/** True when OTP_PROVIDER points at a real SMS provider (twilio or aws-sns), not the console. */
export function smsProviderConfigured() {
  return ['twilio', 'aws-sns'].includes(process.env.OTP_PROVIDER);
}

/**
 * Emails one of the Lucky Draw templates in lib/emailService.js (luckyDrawEntry, luckyDrawReminder, luckyDrawDateChange,
 * luckyDrawEntriesExtended, luckyDrawWinner, luckyDrawNonWinner). Without SMTP_HOST it logs to the console, as sendSms
 * does without OTP_PROVIDER. Never throws: email is a second channel and never blocks an entry or a draw.
 */
export async function sendEmail(to, template, data) {
  if (!to) return { success: false, skipped: true };
  if (IS_DEMO) return demoSkippedSend('email', to, template);
  if (!process.env.SMTP_HOST) {
    // Production without SMTP: not sent, and not reported as sent.
    if (process.env.NODE_ENV === 'production') return { success: false, skipped: true, error: 'Email is not configured' };
    console.log(`[LuckyDraw Email] to ${to}: ${template} ${JSON.stringify(data)}`);
    return { success: true, messageId: `console-${Date.now()}` };
  }
  try {
    return await sendTemplateEmail(to, template, data);
  } catch (error) {
    console.error('[LuckyDraw] email failed', template, error.message);
    return { success: false, error: error.message };
  }
}
