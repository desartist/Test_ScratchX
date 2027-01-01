/** After publishing a new draw the dashboard opens and says so above its QR, once. */
jest.mock('@/components/dashboard/smart/LuckyDrawQrCard.module.css', () => ({ __esModule: true, default: new Proxy({}, { get: (_t, k) => String(k) }) }));
jest.mock('@/components/luckyDraw/SelectMenu', () => ({ __esModule: true, default: () => null }));
import fs from 'fs';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { JustPublished } from '@/components/dashboard/smart/LuckyDrawQrCardView';
import { forgetJustPublished, noteJustPublished, readJustPublished } from '@/lib/luckyDraw/justPublished';

const memory = () => {
  const kept = new Map();
  return { setItem: (k, v) => kept.set(k, v), getItem: (k) => kept.get(k) ?? null, removeItem: (k) => kept.delete(k) };
};
const text = (props) => renderToString(<JustPublished {...props} />).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, '');

it('is kept for the next page, then forgotten', () => {
  const storage = memory();
  expect(readJustPublished(storage)).toBeNull();
  noteJustPublished({ id: 'd1', name: 'Diwali Draw', noEntries: false }, storage);
  expect(readJustPublished(storage)).toEqual({ id: 'd1', name: 'Diwali Draw', noEntries: false });
  forgetJustPublished(storage);
  expect(readJustPublished(storage)).toBeNull();
});

it('never breaks the page where nothing can be stored', () => {
  const broken = { setItem: () => { throw new Error('no'); }, getItem: () => 'not json', removeItem: () => { throw new Error('no'); } };
  noteJustPublished({ id: 'd1' }, broken);
  forgetJustPublished(broken);
  for (const storage of [broken, undefined]) expect(readJustPublished(storage)).toBeNull();
});

it('offers the QR only when customers can use it', () => {
  const published = { id: 'd1', name: 'Diwali Draw', noEntries: false };
  expect(text({ published, state: 'open' })).toBe('“Diwali Draw” is published. Customers can scan this QR to enter.');
  expect(text({ published, state: 'scheduled' })).toBe('“Diwali Draw” is published.');
  expect(text({ published: { ...published, noEntries: true }, state: 'open' })).toBe('“Diwali Draw” is published.');
});

it('the wizard opens the dashboard after publishing, and the draw’s page only when it stayed a draft', () => {
  const wizard = fs.readFileSync('components/luckyDraw/DrawWizard.js', 'utf8');
  const publish = wizard.slice(wizard.indexOf('async function publishSaved'), wizard.indexOf('async function save(publish)'));
  expect(publish).toMatch(/noteJustPublished\([\s\S]*router\.push\("\/merchant-overview"\);\s*return;/);
  expect(publish).toContain('?notPublished=');
  expect(publish).not.toContain('published=1');
});
