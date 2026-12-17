import { bearerMatches } from "@/lib/cronAuth";
import { scratchExpiryCronJob } from "@/lib/crons/scratchExpiryCron";

/**
 * GET /api/crons/scratch-expiry
 *
 * Cron endpoint for handling scratch expiry and warnings.
 * Can be called by:
 * - Vercel Crons
 * - External cron service (with CRON_SECRET)
 * - Manual testing
 */
export async function GET(request) {
  try {
    // ========== SECURITY: Verify Cron Token ==========
    // Fail closed: with no CRON_SECRET configured nobody can run it (it used to be open).
    if (!process.env.CRON_SECRET) {
      console.error("[CRON] CRON_SECRET is not set - refusing to run scratch expiry");
      return Response.json({ success: false, error: "Server configuration error" }, { status: 500 });
    }
    if (!bearerMatches(request, process.env.CRON_SECRET)) {
      return Response.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    // ========== EXECUTE CRON JOB ==========
    const result = await scratchExpiryCronJob();

    return Response.json(
      {
        success: true,
        message: "Scratch expiry cron executed successfully",
        data: result,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("[CRON] Scratch expiry endpoint error:", error);

    return Response.json(
      {
        success: false,
        error: error.message || "Cron job failed",
      },
      { status: 500 }
    );
  }
}
