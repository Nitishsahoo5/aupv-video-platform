import { describe, expect, it } from 'vitest';
import { allowLocalDemoSeeding } from '../../supabase/functions/seed-demo/local-policy';

describe('demo seeder local-only policy', () => {
  it('requires an explicit opt-in and a loopback HTTP(S) URL', () => {
    expect(allowLocalDemoSeeding('true', 'http://127.0.0.1:54321')).toBe(true);
    expect(allowLocalDemoSeeding('true', 'http://localhost:54321')).toBe(true);
    expect(allowLocalDemoSeeding('true', 'http://[::1]:54321')).toBe(true);
    expect(allowLocalDemoSeeding(undefined, 'http://127.0.0.1:54321')).toBe(false);
    expect(allowLocalDemoSeeding('true', 'https://production.example.test')).toBe(false);
    expect(allowLocalDemoSeeding('true', 'http://localhost.example.test')).toBe(false);
    expect(allowLocalDemoSeeding('true', 'file://localhost/etc')).toBe(false);
    expect(allowLocalDemoSeeding('true', 'not-a-url')).toBe(false);
  });
});
