import { renderHook, act, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '@/lib/auth';

const { auth } = vi.hoisted(() => ({
  auth: {
    getSession: vi.fn(), onAuthStateChange: vi.fn(), signUp: vi.fn(),
    signInWithPassword: vi.fn(), signOut: vi.fn(),
  },
}));
vi.mock('@/lib/supabase', () => ({ supabase: { auth } }));

describe('signup profile metadata', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.getSession.mockResolvedValue({ data: { session: null } });
    auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  });
  it('submits the display name with signup even when email confirmation is required', async () => {
    auth.signUp.mockResolvedValue({ data: { user: { id: 'new-user' }, session: null }, error: null });
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });
    await waitFor(() => expect(result.current.loading).toBe(false));
    let response: { error: string | null } | undefined;
    await act(async () => { response = await result.current.signUp('user@example.test', 'password', '  Alice  '); });
    expect(response).toEqual({ error: null, needsConfirmation: true });
    expect(auth.signUp).toHaveBeenCalledWith({ email: 'user@example.test', password: 'password', options: { data: { display_name: 'Alice' } } });
  });
  it('returns a signup error', async () => {
    auth.signUp.mockResolvedValue({ data: {}, error: { message: 'Registration failed' } });
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });
    await waitFor(() => expect(result.current.loading).toBe(false));
    let response: { error: string | null } | undefined;
    await act(async () => { response = await result.current.signUp('user@example.test', 'password', 'Alice'); });
    expect(response).toEqual({ error: 'Registration failed' });
  });
  it('reports sign-out failures instead of pretending they succeeded', async () => {
    auth.signOut.mockResolvedValue({ error: { message: 'Network unavailable' } });
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });
    await waitFor(() => expect(result.current.loading).toBe(false));
    let response: { error: string | null } | undefined;
    await act(async () => { response = await result.current.signOut(); });
    expect(response).toEqual({ error: 'Network unavailable' });
  });
  it('reports success only after the sign-out operation finishes', async () => {
    let finish!: (value: { error: null }) => void;
    auth.signOut.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });
    await waitFor(() => expect(result.current.loading).toBe(false));
    let finished = false;
    let response: { error: string | null } | undefined;
    await act(async () => {
      const request = result.current.signOut().then((value) => { response = value; finished = true; });
      await Promise.resolve();
      expect(finished).toBe(false);
      finish({ error: null });
      await request;
    });
    expect(response).toEqual({ error: null });
  });
});
