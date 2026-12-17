/**
 * Small-file storage (docs/super-distributor.md, P2 step 0). Files live in MongoDB
 * (models/fileAssetModel.js), up to 5 MB, and must really be a PDF, JPEG, PNG or WebP — the
 * type is read from the file's first bytes; the name and the browser's stated type are not
 * trusted. Who may read a file:
 *   brand_resource           any signed-in Super_Admin, Super Distributor, Distributor or Sales Executive
 *   distributor_application  Super_Admin, and the Super Distributor who sent the invite
 *                            (the applicant reads their own through their invite's token route)
 */
import mongoose from 'mongoose';
import FileAsset, { FILE_PURPOSES, MAX_FILE_BYTES } from '@/models/fileAssetModel';
import { ValidationError, NotFoundError } from '@/lib/errors';

const NETWORK_ROLES = ['Super_Admin', 'Super_Distributor', 'Distributor', 'Sales_Executive'];

/** The file's real type from its magic bytes, or null. */
export function sniffMime(buffer) {
  if (!buffer || buffer.length < 12) return null;
  const b = buffer;
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return 'application/pdf'; // %PDF-
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const EXT = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** A display name with no path or control characters, ending in the real type's extension. */
export function cleanFileName(name, mimeType) {
  const base = String(name || 'file')
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f"<>|*?:]/g, '')
    .trim()
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .slice(0, 120) || 'file';
  return `${base}.${EXT[mimeType]}`;
}

/** Reads the single file in a multipart/form-data request (field "file"). */
export async function readUpload(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_FILE_BYTES + 64 * 1024) throw new ValidationError('Files can be at most 5 MB.');
  let form;
  try {
    form = await request.formData();
  } catch {
    throw new ValidationError('Send the file as a form upload.');
  }
  const file = form.get('file');
  if (!file || typeof file.arrayBuffer !== 'function') throw new ValidationError('Choose a file.');
  const buffer = Buffer.from(await file.arrayBuffer());
  return { buffer, name: file.name || 'file', fields: Object.fromEntries([...form.entries()].filter(([k, v]) => k !== 'file' && typeof v === 'string')) };
}

/** Checks and stores one file; returns its metadata (never the bytes). */
export async function saveFile({ buffer, name, purpose, subjectId = null, superDistributorId = null, uploadedBy = null }) {
  if (!FILE_PURPOSES.includes(purpose)) throw new ValidationError('Unknown file purpose');
  if (!buffer?.length) throw new ValidationError('The file is empty.');
  if (buffer.length > MAX_FILE_BYTES) throw new ValidationError('Files can be at most 5 MB.');
  const mimeType = sniffMime(buffer);
  if (!mimeType) throw new ValidationError('Only PDF, JPG, PNG or WebP files can be uploaded.');
  const doc = await FileAsset.create({ purpose, name: cleanFileName(name, mimeType), mimeType, size: buffer.length, data: buffer, subjectId, superDistributorId, uploadedBy });
  const { data, ...meta } = doc.toObject();
  void data;
  return meta;
}

/** May this signed-in account read this file (metadata, no bytes)? */
export function canRead(account, file) {
  if (!account || !file) return false;
  if (file.purpose === 'brand_resource') return NETWORK_ROLES.includes(account.role);
  if (file.purpose === 'distributor_application') {
    if (account.role === 'Super_Admin') return true;
    return account.role === 'Super_Distributor' && String(file.superDistributorId) === String(account._id);
  }
  return false;
}

/** The file with its bytes, if `account` may read it (404 otherwise, so ids reveal nothing). */
export async function fileFor(account, id) {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('File not found');
  const meta = await FileAsset.findById(id).lean();
  if (!meta || !canRead(account, meta)) throw new NotFoundError('File not found');
  return FileAsset.findById(id).select('+data').lean();
}

/** Removes the files belonging to a subject (e.g. a cancelled invite or a deleted resource). */
export function deleteFilesFor(purpose, subjectId) {
  return FileAsset.deleteMany({ purpose, subjectId });
}

/** Response for a stored file: its real type, a safe name, never sniffed or cached publicly. */
export function fileResponse(file, { download = false } = {}) {
  const ascii = file.name.replace(/[^\x20-\x7e]/g, '_');
  // A lean read gives a BSON Binary whose buffer can be larger than the file: trim to the stored size.
  const raw = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data.buffer);
  return new Response(raw.subarray(0, file.size), {
    status: 200,
    headers: {
      'Content-Type': file.mimeType,
      'Content-Length': String(file.size),
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=300',
    },
  });
}
