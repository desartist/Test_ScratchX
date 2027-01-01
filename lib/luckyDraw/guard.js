import { LUCKY_DRAW_ADDON_ENABLED, LUCKY_DRAW_ENABLED } from '@/lib/featureFlags';

/**
 * Returns a 404 Response while the Lucky Draw feature flag is off, otherwise
 * null. Every Lucky Draw route handler calls this first.
 */
export function luckyDrawDisabledResponse() {
  if (LUCKY_DRAW_ENABLED) return null;
  return Response.json(
    { success: false, error: 'Not found', data: null },
    { status: 404 },
  );
}

/** The same for the add-on's own routes (LUCKY_DRAW_ADDON_ENABLED). */
export function addonDisabledResponse() {
  if (LUCKY_DRAW_ENABLED && LUCKY_DRAW_ADDON_ENABLED === true) return null;
  return Response.json({ success: false, error: 'Not found', data: null }, { status: 404 });
}
