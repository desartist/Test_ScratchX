import { connectDB } from '@/lib/connectDB';
import { requireAuth } from '@/lib/auth';
import { ValidationError } from '@/lib/errors';
import { tenDigitPhone } from '@/lib/accountPhone';
import { addonDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson } from '@/lib/luckyDraw/response';
import { attachCodeSession, codeSession, newCodeSession, sendAccountCode } from '@/lib/services/accountCodeService';

/**
 * Sends a code on WhatsApp to a NEW mobile number, before Settings saves it (PUT /api/settings/profile
 * with phoneCode). Body: { phone }.
 */
export async function POST(request) {
  const disabled = addonDisabledResponse();
  if (disabled) return disabled;
  try {
    await connectDB();
    const { account, error } = await requireAuth();
    if (error) return error;
    const phone = tenDigitPhone((await readJson(request)).phone);
    if (!phone) throw new ValidationError('Enter a 10-digit mobile number');
    if (phone === tenDigitPhone(account.phone)) throw new ValidationError('That is already your mobile number');
    const sessionId = codeSession(request) || newCodeSession();
    const sent = await sendAccountCode({ accountId: account._id, phone, purpose: 'phone_change', reference: phone, sessionId });
    return attachCodeSession(ok(sent), sessionId);
  } catch (err) {
    return errorResponse(err);
  }
}
