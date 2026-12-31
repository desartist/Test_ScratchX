import { addonDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, requireMerchant } from '@/lib/luckyDraw/http';
import { attachCodeSession, codeSession, newCodeSession } from '@/lib/services/accountCodeService';
import { requestActivationCode } from '@/lib/services/luckyDraw/addonService';

/**
 * Sends the activation code on WhatsApp to the account's registered mobile. There is no body: a number
 * sent by the browser is never used. Answers the masked number, or { activated: true } when it already is.
 */
export async function POST(request) {
  const disabled = addonDisabledResponse();
  if (disabled) return disabled;
  try {
    const { error, merchantId } = await requireMerchant();
    if (error) return error;
    const sessionId = codeSession(request) || newCodeSession();
    return attachCodeSession(ok(await requestActivationCode({ merchantId, sessionId })), sessionId);
  } catch (err) {
    return errorResponse(err);
  }
}
