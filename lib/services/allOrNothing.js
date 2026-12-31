import mongoose from "mongoose";

// ── All-or-nothing execution ─────────────────────────────────────────────

function isTransactionUnsupported(err) {
  return (
    err?.code === 20 ||
    err?.codeName === "IllegalOperation" ||
    /Transaction numbers are only allowed|replica set/i.test(err?.message || "")
  );
}

/**
 * Run `work` all-or-nothing.
 *
 * On a replica set (MongoDB Atlas — production) it runs inside a real
 * transaction: any error rolls every write back.
 *
 * A standalone MongoDB (some local setups, the in-memory test server) has
 * no transactions; MongoDB rejects the very first operation, before
 * anything is written, so `work` is re-run without a session. Each step is
 * still individually atomic, and each one registers an undo via
 * `onRollback`; if a later step fails, the completed steps are undone in
 * reverse order.
 *
 * @param {(ctx: { session: ClientSession|null, onRollback: (fn) => void }) => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function runAllOrNothing(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work({ session, onRollback: () => {} });
    });
    return result;
  } catch (err) {
    if (!isTransactionUnsupported(err)) throw err;
  } finally {
    await session.endSession();
  }

  const undo = [];
  try {
    return await work({ session: null, onRollback: (fn) => undo.push(fn) });
  } catch (err) {
    for (const fn of undo.reverse()) {
      try {
        await fn();
      } catch (undoErr) {
        console.error("[runAllOrNothing] rollback step failed:", undoErr);
      }
    }
    throw err;
  }
}
