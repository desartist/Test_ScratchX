// Who the caller can give a task to: a Super Distributor's active distributors; a
// Distributor itself and its active Sales Executives; a Sales Executive only themselves.
import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import { ok, errorResponse, requireRoles } from '@/lib/network/http';

const label = (a) => a.profile?.companyName || a.name || a.email;

export async function GET() {
  try {
    const { account, error } = await requireRoles(['Distributor', 'Sales_Executive', 'Super_Distributor'], 'Your role has no tasks');
    if (error) return error;
    const me = new mongoose.Types.ObjectId(String(account._id));
    const self = [{ _id: me, name: 'Me', role: account.role }];
    let others = [];
    if (account.role === 'Super_Distributor') {
      others = await Account.find({ role: 'Distributor', parentId: me, status: 'active' }).select('name email role profile.companyName').sort({ name: 1 }).lean();
      return ok({ assignees: others.map((a) => ({ _id: a._id, name: label(a), role: a.role })) });
    }
    if (account.role === 'Distributor') {
      others = await Account.find({ role: 'Sales_Executive', parentId: me, status: 'active' }).select('name email role').sort({ name: 1 }).lean();
    }
    return ok({ assignees: [...self, ...others.map((a) => ({ _id: a._id, name: label(a), role: a.role }))] });
  } catch (err) {
    return errorResponse(err);
  }
}
