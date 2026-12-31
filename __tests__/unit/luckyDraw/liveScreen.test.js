import { screenProblem } from '@/lib/luckyDraw/liveScreen';

const error = (status, code = null, message = 'why') => Object.assign(new Error(message), { status, code });

describe('the live QR screen, when the server refuses or cannot be reached', () => {
  it('keeps trying soon while offline, busy or failing', () => {
    for (const e of [error(0), error(500), error(503), error(429), error(408), undefined]) {
      expect(screenProblem(e)).toMatchObject({ kind: 'offline', retryMs: 3000 });
    }
  });

  it('hides the code while entries are closed, and looks again in case they reopen', () => {
    for (const code of ['NOT_OPEN', 'NOT_STARTED', 'ENDED', 'STORE_INACTIVE']) {
      const problem = screenProblem(error(409, code, 'Closed for now'));
      expect(problem).toMatchObject({ kind: 'closed', text: 'Closed for now' });
      expect(problem.title).toBeTruthy();
      expect(problem.retryMs).toBeGreaterThan(3000);
    }
  });

  it('stops when signed out, or when the draw, store or role is wrong', () => {
    expect(screenProblem(error(401))).toMatchObject({ kind: 'signed_out', retryMs: null });
    for (const status of [400, 403, 404]) expect(screenProblem(error(status))).toMatchObject({ kind: 'blocked', retryMs: null });
  });

  it('with no entries left it says so, tells the owner where to go, and looks again', () => {
    const none = (action) => screenProblem(Object.assign(error(409, 'NO_ENTRIES', 'Add entries to continue.'), action ? { details: { action } } : {}));
    expect(none('add')).toMatchObject({ kind: 'closed', title: 'No entries available', text: 'Add entries to continue.', action: { href: '/support' }, retryMs: 15000 });
    expect(none('activate').action.href).toBe('/lucky-draws/addon');
    expect(none(null).action).toBeUndefined();
  });
});
