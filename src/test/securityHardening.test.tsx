import fs from 'node:fs';
import path from 'node:path';
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { CreatorPage } from '@/pages/CreatorPage';

const { profileSelectSpy, mockFrom } = vi.hoisted(() => ({
  profileSelectSpy: vi.fn(),
  mockFrom: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ user: null, profile: null }),
}));

vi.mock('@/lib/router', () => ({
  navigate: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: mockFrom,
  },
}));

describe('Security Hardening Regression Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('CreatorPage does not query role or wildcard columns from public.profiles', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: (cols: string) => {
            profileSelectSpy(cols);
            return {
              eq: () => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: 'creator-1',
                    display_name: 'Creator',
                    bio: '',
                    avatar_url: '',
                    created_at: '2026-01-01T00:00:00Z',
                  },
                  error: null,
                }),
              }),
            };
          },
        };
      }
      if (table === 'videos') {
        return {
          select: () => ({
            eq: () => ({
              order: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
        }),
      };
    });

    render(<CreatorPage id="creator-1" />);
    await waitFor(() => expect(profileSelectSpy).toHaveBeenCalledTimes(1));

    const selectedCols = profileSelectSpy.mock.calls[0][0] as string;
    expect(selectedCols).not.toContain('*');
    expect(selectedCols).not.toMatch(/\brole\b/i);
    expect(selectedCols).toContain('display_name');
  });

  it('public/_headers configures strict Cloudflare security headers and CSP', () => {
    const headersPath = path.resolve(process.cwd(), 'public/_headers');
    const content = fs.readFileSync(headersPath, 'utf8');

    expect(content).toContain('X-Frame-Options: DENY');
    expect(content).toContain('X-Content-Type-Options: nosniff');
    expect(content).toContain('Referrer-Policy: strict-origin-when-cross-origin');
    expect(content).toContain('Strict-Transport-Security: max-age=31536000; includeSubDomains');
    expect(content).toContain('Content-Security-Policy:');
    expect(content).toContain("script-src 'self'");
    expect(content).toContain("object-src 'none'");
    expect(content).toContain("frame-ancestors 'none'");
  });
});
