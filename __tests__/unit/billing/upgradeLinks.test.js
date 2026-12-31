/** Every "Upgrade" link leads to the plans page with the working checkout, never to the old page. */
import fs from 'fs';
import path from 'path';

jest.mock('next/navigation', () => ({ redirect: jest.fn() }));

const root = process.cwd();
const files = (dir) =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : [],
  );

it('nothing links to the old Upgrade page', () => {
  const linking = ['app', 'components', 'lib', 'hooks'].flatMap(files).filter((f) => fs.readFileSync(path.join(root, f), 'utf8').includes('/billing/upgrade'));
  expect(linking).toEqual([]);
});

it('the old address, still in emails already sent, opens the plans page', () => {
  const { redirect } = require('next/navigation');
  require('@/app/(dashboard)/billing/upgrade/page').default();
  expect(redirect).toHaveBeenCalledWith('/subscription');
});
