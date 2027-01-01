import { luckyDrawDisabledResponse } from '@/lib/luckyDraw/guard';
import { ok } from '@/lib/luckyDraw/response';
import { clearRememberedCustomer } from '@/lib/luckyDraw/rememberedCustomer';

/** Public. "Not you? Use a different number": this phone forgets the remembered customer. */
export async function POST() {
  const disabled = luckyDrawDisabledResponse();
  if (disabled) return disabled;
  return clearRememberedCustomer(ok({ forgotten: true }));
}
