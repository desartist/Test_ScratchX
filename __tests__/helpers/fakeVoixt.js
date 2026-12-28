/**
 * A tiny Voixt (WhatsApp codes) behind global fetch. Every code is 123456; `failSend` makes the next
 * sends fail; `sent` holds the send requests. Call useFakeVoixt() once at the top of a test file.
 */
export const CODE = '123456';
export const voixt = { codes: new Map(), sent: [], failSend: 0, seq: 0 };

function fakeVoixt(url, init) {
  const body = JSON.parse(init.body);
  const reply = (status, json) => Promise.resolve({ ok: status < 400, status, json: async () => json });
  if (init.headers.Authorization !== 'Bearer test-voixt-key') return reply(401, { status: false, message: 'Unauthorized' });
  if (url.endsWith('/whatsapp/otp/send')) {
    voixt.sent.push(body);
    if (voixt.failSend > 0) {
      voixt.failSend -= 1;
      return reply(404, { status: false, status_code: 404, message: "Template 'login_code' was not found on this WhatsApp account, or it was deleted from WhatsApp.", error_code: 'TEMPLATE_NOT_FOUND' });
    }
    voixt.seq += 1;
    const otpId = `otp-${voixt.seq}`;
    voixt.codes.set(otpId, { code: CODE, left: body.generate?.max_attempts || 5, used: false });
    return reply(200, { status: true, status_code: 200, message: 'Code sent', data: { otp_id: otpId, to: body.to, expires_at: new Date(Date.now() + (body.generate?.expiry_seconds || 600) * 1000).toISOString(), status: 'sent' } });
  }
  if (url.endsWith('/whatsapp/otp/verify')) {
    const otp = voixt.codes.get(body.otp_id);
    if (!otp) return reply(200, { status: true, data: { valid: false, reason: 'NOT_FOUND', otp_id: body.otp_id } });
    if (otp.used) return reply(200, { status: true, data: { valid: false, reason: 'ALREADY_USED', otp_id: body.otp_id } });
    if (otp.left <= 0) return reply(200, { status: true, data: { valid: false, reason: 'TOO_MANY_ATTEMPTS', otp_id: body.otp_id } });
    if (body.code !== otp.code) {
      otp.left -= 1;
      return reply(200, { status: true, message: 'Code did not match', data: { valid: false, reason: 'MISMATCH', otp_id: body.otp_id, attempts_remaining: otp.left } });
    }
    otp.used = true;
    return reply(200, { status: true, message: 'Verified', data: { valid: true, otp_id: body.otp_id, verified_at: new Date().toISOString() } });
  }
  return reply(404, { status: false, message: 'Not found' });
}

export function useFakeVoixt() {
  const realFetch = global.fetch;
  beforeEach(() => {
    process.env.WHATSAPP_API_KEY = 'test-voixt-key';
    process.env.VOIXT_CONNECTION_ID = '3f2b9c1e-7a4d-4e1b-9c2f-111111111111';
    global.fetch = jest.fn(fakeVoixt);
    Object.assign(voixt, { sent: [], failSend: 0 });
  });
  afterEach(() => {
    delete process.env.WHATSAPP_API_KEY;
    delete process.env.VOIXT_CONNECTION_ID;
    global.fetch = realFetch;
  });
}
