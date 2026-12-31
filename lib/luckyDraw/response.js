import { ValidationError } from '@/lib/errors';

export function ok(data, status = 200) {
  return Response.json({ success: true, data, error: null }, { status });
}

/** `code` (optional) is a stable machine-readable reason the page can branch on, e.g. ALREADY_REGISTERED; `details` (optional) goes with it. */
export function fail(message, status, code = null, headers = undefined, details = null) {
  return Response.json({ success: false, data: null, error: message, ...(code ? { code } : {}), ...(details ? { details } : {}) }, { status, headers });
}

/** Maps service errors to HTTP. Anything unexpected becomes a generic 500. */
export function errorResponse(error) {
  // Mongoose's own ValidationError has no statusCode but is a client error.
  const status = error?.statusCode || (error?.name === 'ValidationError' ? 400 : 500);
  if (status >= 500) console.error('[LuckyDraw]', error);
  const headers = status === 429 && error.retryAfterSeconds ? { 'Retry-After': String(error.retryAfterSeconds) } : undefined;
  return fail(status >= 500 ? 'Something went wrong. Please try again.' : error.message, status, error?.code || null, headers, status < 500 ? error?.details : null);
}

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new ValidationError('Send a JSON body');
  }
}

/** Reads one cookie from a plain Request (route handlers get a Request in tests, a NextRequest in Next). */
export function readCookie(request, name) {
  const header = request?.headers?.get?.('cookie') || '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}
