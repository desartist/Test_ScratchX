/**
 * Small-file storage (P2 step 0): the real type is read from the bytes, size is capped, and a
 * file is served only to someone allowed to read it (404 for everyone else), byte for byte.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/auth', () => ({ requireAuth: jest.fn() }));

import { requireAuth } from '@/lib/auth';
import Account from '@/models/accountModel';
import FileAsset from '@/models/fileAssetModel';
import { sniffMime, saveFile, cleanFileName, readUpload } from '@/lib/services/network/fileService';
import { GET as fileGET } from '@/app/api/files/[id]/route';

let seq = 0;
const make = (role) => Account.create({ email: `fs${++seq}@x.test`, name: `${role} ${seq}`, role, status: 'active' });
const signInAs = (a) => requireAuth.mockResolvedValue({ account: a.toObject(), error: null });
const get = (id, qs = '') => fileGET(new Request(`http://localhost/api/files/${id}${qs}`), { params: Promise.resolve({ id: String(id) }) });

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 0x41)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(32, 3)]);

it('reads the real type from the bytes, and names the file to match', () => {
  expect([PDF, PNG, JPG, WEBP].map(sniffMime)).toEqual(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
  expect(sniffMime(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
  expect(cleanFileName('../../etc/GST cert.exe', 'application/pdf')).toBe('GST cert.pdf');
  expect(cleanFileName('a"b<c>.png', 'image/png')).toBe('abc.png');
});

it('refuses disguised, empty and oversized files', async () => {
  await expect(saveFile({ buffer: Buffer.from('<html>evil</html>'.padEnd(40)), name: 'x.pdf', purpose: 'brand_resource' })).rejects.toMatchObject({ statusCode: 400 });
  await expect(saveFile({ buffer: Buffer.alloc(0), name: 'x.pdf', purpose: 'brand_resource' })).rejects.toMatchObject({ statusCode: 400 });
  const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(5 * 1024 * 1024, 0x41)]);
  await expect(saveFile({ buffer: big, name: 'big.pdf', purpose: 'brand_resource' })).rejects.toMatchObject({ statusCode: 400 });
  await expect(saveFile({ buffer: PDF, name: 'x.pdf', purpose: 'nonsense' })).rejects.toMatchObject({ statusCode: 400 });
});

it('reads a multipart upload', async () => {
  const form = new FormData();
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'logo.png');
  form.append('kind', 'logo');
  const { buffer, name, fields } = await readUpload(new Request('http://localhost/x', { method: 'POST', body: form }));
  expect(buffer.equals(PNG)).toBe(true);
  expect(name).toBe('logo.png');
  expect(fields).toEqual({ kind: 'logo' });
});

it('serves a file only to those who may read it, byte for byte', async () => {
  const sd = await make('Super_Distributor');
  const otherSd = await make('Super_Distributor');
  const brand = await saveFile({ buffer: PNG, name: 'Logo.png', purpose: 'brand_resource' });
  const doc = await saveFile({ buffer: PDF, name: 'GST.pdf', purpose: 'distributor_application', superDistributorId: sd._id });
  expect(brand).not.toHaveProperty('data');
  expect(await FileAsset.findById(doc._id).lean()).not.toHaveProperty('data'); // never selected by default

  // Brand resources: any network role; never a retailer.
  for (const role of ['Distributor', 'Sales_Executive', 'Super_Distributor', 'Super_Admin']) {
    signInAs(await make(role));
    expect((await get(brand._id)).status).toBe(200);
  }
  signInAs(await make('Merchant'));
  expect((await get(brand._id)).status).toBe(404);

  // Application documents: the inviting Super Distributor and ScratchX only.
  signInAs(sd);
  const res = await get(doc._id, '?download=1');
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/pdf');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(res.headers.get('content-disposition')).toContain('attachment; filename="GST.pdf"');
  expect(Buffer.from(await res.arrayBuffer()).equals(PDF)).toBe(true);
  signInAs(otherSd);
  expect((await get(doc._id)).status).toBe(404);
  signInAs(await make('Distributor'));
  expect((await get(doc._id)).status).toBe(404);
  signInAs(await make('Super_Admin'));
  expect((await get(doc._id)).status).toBe(200);
  expect((await get('not-an-id')).status).toBe(404);
});
