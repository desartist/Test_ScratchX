/**
 * Runs once when the server starts, before any request is handled.
 *
 * Demo Mode: when DEMO_MODE=true, the demo's own DEMO_MONGODB_URI, DEMO_JWT_SECRET… replace the
 * shared MONGODB_URI, JWT_SECRET… (lib/demoMode.js → applyDemoEnv). Everywhere else this does
 * nothing. The Edge middleware handles its one secret itself (middleware.js → isValidAuthToken).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { applyDemoEnv } = await import('./lib/demoMode');
  const applied = applyDemoEnv();
  if (applied.length) console.log(`[demo] using DEMO_ values for: ${applied.join(', ')}`);
}
