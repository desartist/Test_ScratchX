import { addonDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok, errorResponse, readJson, requireMerchant } from '@/lib/luckyDraw/http';
import { codeSession } from '@/lib/services/accountCodeService';
import { activateAddon } from '@/lib/services/luckyDraw/addonService';

/** Checks the code and activates the add-on with its free entries. Body: { code, acceptTerms: true }. */
export async function POST(request) {
  const disabled = addonDisabledResponse();
  if (disabled) return disabled;
  try {
    const { error, account, merchantId } = await requireMerchant();
    if (error) return error;
    const body = await readJson(request);
    return ok(await activateAddon({ merchantId, accountId: account._id, sessionId: codeSession(request), code: body.code, acceptTerms: body.acceptTerms }));
  } catch (err) {
    return errorResponse(err);
  }
}
