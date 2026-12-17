import mongoose from 'mongoose';

/**
 * Small files stored in MongoDB (docs/super-distributor.md, P2 step 0): distributor
 * application documents and brand resources. Up to 5 MB each; PDF, JPEG, PNG or WebP (checked
 * from the file's own bytes). lib/services/network/fileService.js is the only writer and decides
 * who may read a file; GET /api/files/[id] serves it. `data` is never selected by lists.
 */
export const FILE_PURPOSES = ['distributor_application', 'brand_resource'];
export const FILE_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

const fileAssetSchema = new mongoose.Schema(
  {
    purpose: { type: String, enum: FILE_PURPOSES, required: true },
    name: { type: String, required: true, trim: true, maxlength: 150 },
    mimeType: { type: String, enum: FILE_MIME_TYPES, required: true },
    size: { type: Number, required: true, min: 1, max: MAX_FILE_BYTES },
    data: { type: Buffer, required: true, select: false },
    // What it belongs to: an invite (application documents) or a brand resource.
    subjectId: { type: mongoose.Schema.Types.ObjectId, default: null },
    // For application documents: the inviting Super Distributor (who may read it).
    superDistributorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null }, // null = an applicant via their invite
  },
  { timestamps: true }
);

fileAssetSchema.index({ purpose: 1, subjectId: 1 });

export default mongoose.models.FileAsset || mongoose.model('FileAsset', fileAssetSchema);
