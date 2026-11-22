import { storeHasLocation, storeProblem } from '@/lib/luckyDraw/storeRules';

const located = { store_name: 'Andheri', latitude: 19.13, longitude: 72.83 };
const unlocated = { store_name: 'Thane', latitude: null, longitude: null };

describe('storeHasLocation', () => {
  it('needs both coordinates as numbers, and treats 0,0 as not set', () => {
    expect(storeHasLocation(located)).toBe(true);
    expect(storeHasLocation(unlocated)).toBe(false);
    expect(storeHasLocation({ latitude: 0, longitude: 0 })).toBe(false);
    expect(storeHasLocation({ latitude: '19.1', longitude: 72.8 })).toBe(false);
    expect(storeHasLocation(undefined)).toBe(false);
  });
});

describe('storeProblem', () => {
  it('needs at least one active store for every draw type', () => {
    for (const type of ['physical', 'live_online', 'digital']) {
      expect(storeProblem(type, [])).toBe('You have no active stores. Add a store first.');
    }
  });

  it('needs a store with a location only for the optional GPS check on QR draws', () => {
    // The store QR (staff code or live QR) proves presence, so no location is needed by default.
    expect(storeProblem('digital', [unlocated])).toBeNull();
    const gps = { requireLocation: true };
    expect(storeProblem('digital', [unlocated], gps)).toBe('The GPS check needs a store with a map location. Add a location to one of these stores, or turn the GPS check off.');
    expect(storeProblem('live_online', [unlocated], gps)).toBe('The GPS check needs a store with a map location. Add a location to one of these stores, or turn the GPS check off.');
    expect(storeProblem('digital', [unlocated, located], gps)).toBeNull();
    expect(storeProblem('physical', [unlocated], gps)).toBeNull();
  });
});
