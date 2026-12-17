/**
 * Runs `work(session)` in one MongoDB transaction: either every write in it lands or none
 * does. Approval execution must never half-apply, so there is no fallback for servers
 * without transactions (a standalone mongod); the approval then stays "approved" with the
 * error below, and can be retried once the database supports it (Atlas always does).
 */
import mongoose from 'mongoose';

const UNSUPPORTED = 'This database does not support transactions (it needs a replica set, as on MongoDB Atlas), so the change was not applied.';

function isUnsupported(error) {
  return error?.code === 20 || error?.codeName === 'IllegalOperation' || /replica set|Transaction numbers/i.test(error?.message || '');
}

export async function runInTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (error) {
    if (isUnsupported(error)) {
      const wrapped = new Error(UNSUPPORTED);
      wrapped.cause = error;
      throw wrapped;
    }
    throw error;
  } finally {
    await session.endSession();
  }
}
