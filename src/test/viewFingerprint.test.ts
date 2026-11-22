import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('view fingerprint', () => {
  beforeEach(() => { sessionStorage.clear(); vi.resetModules(); });

  it('reuses a random, non-identifying token for a tab session', async () => {
    const { viewFingerprint } = await import('@/lib/viewFingerprint');
    const token = viewFingerprint();
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    expect(viewFingerprint()).toBe(token);
    expect(sessionStorage.getItem('aupv-view-session')).toBe(token);
  });

  it('keeps an in-memory token when session storage is unavailable', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    const { viewFingerprint } = await import('@/lib/viewFingerprint');
    const token = viewFingerprint();
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    expect(viewFingerprint()).toBe(token);
    get.mockRestore(); set.mockRestore();
  });
});
