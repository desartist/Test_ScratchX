import mongoose from 'mongoose';

/**
 * Work items for the network (lib/services/network/taskService.js is the only writer):
 *  - follow_up: created from a lead's next follow-up date; logging the next activity on the
 *    lead completes it ("on time" = completed by dueAt);
 *  - activity: assigned by a Super Distributor to a distributor (or by a distributor to one
 *    of its Sales Executives, or to themselves);
 *  - renewal: a renewal follow-up (P1 step 4);
 *  - check_in: an improvement-plan check-in (P1 step 9).
 */
export const TASK_TYPES = ['follow_up', 'activity', 'renewal', 'check_in'];
export const TASK_STATUSES = ['open', 'done', 'cancelled'];

const historySchema = new mongoose.Schema(
  {
    event: { type: String, required: true }, // created, delegated, completed, cancelled, rescheduled
    byId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    byName: { type: String, default: null },
    detail: { type: String, default: null },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const taskSchema = new mongoose.Schema(
  {
    type: { type: String, enum: TASK_TYPES, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    notes: { type: String, trim: true, maxlength: 2000, default: null },

    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    assignedToRole: { type: String, required: true },
    assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null }, // null = the system
    assignedByRole: { type: String, default: null },

    // The distributor whose network the task sits in, and its Super Distributor (for the network view).
    distributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    superDistributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },

    relatedType: { type: String, enum: ['Lead', 'Account', 'ImprovementPlan', null], default: null },
    relatedId: { type: mongoose.Schema.Types.ObjectId, default: null },
    relatedLabel: { type: String, default: null },

    dueAt: { type: Date, required: true },
    status: { type: String, enum: TASK_STATUSES, default: 'open' },
    completedAt: { type: Date, default: null },
    completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    outcome: { type: String, trim: true, maxlength: 2000, default: null },
    onTime: { type: Boolean, default: null }, // set on completion: completedAt <= dueAt
    remindedAt: { type: Date, default: null }, // last daily reminder that included this task
    // What a system-made task came from, so it is made only once (e.g. "renewal:<subscriptionId>").
    sourceKey: { type: String, default: null },

    history: { type: [historySchema], default: [] },
  },
  { timestamps: true }
);

taskSchema.index({ assignedTo: 1, status: 1, dueAt: 1 });
taskSchema.index({ distributorId: 1, status: 1, dueAt: 1 });
taskSchema.index({ superDistributorId: 1, status: 1, dueAt: 1 });
taskSchema.index({ relatedType: 1, relatedId: 1, type: 1, status: 1 });
taskSchema.index({ sourceKey: 1 }, { unique: true, partialFilterExpression: { sourceKey: { $type: 'string' } } });

export default mongoose.models.Task || mongoose.model('Task', taskSchema);
