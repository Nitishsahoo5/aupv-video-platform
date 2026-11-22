import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminPage } from '@/pages/AdminPage';

const mocks = vi.hoisted(() => ({ user: { current: { id: 'admin' } as { id: string } | null }, rpc: vi.fn(), update: vi.fn() }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ user: mocks.user.current }) }));
vi.mock('@/lib/router', () => ({ navigate: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: {
  rpc: mocks.rpc,
  from: () => ({ update: (payload: unknown) => ({ eq: (column: string, id: string) => mocks.update(payload, column, id) }) }),
} }));
const dashboard = { reports: [{ id: 'r1', video_id: 'v1', reporter_id: 'u2', reason: 'Test report', status: 'pending', title: 'Reported video', details: '', on_hold: false }], users: [{ id: 'u2', display_name: 'Viewer', role: 'user' }], audit: [] };

describe('Admin dashboard', () => {
  afterEach(() => { vi.clearAllMocks(); mocks.user.current = { id: 'admin' }; });
  it('asks unauthenticated visitors to sign in without loading data', () => {
    mocks.user.current = null;
    render(<AdminPage />);
    expect(screen.getByText(/sign in with a staff account/i)).toBeInTheDocument();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('shows an access error when the backend denies dashboard access', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'denied' } });
    render(<AdminPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Access denied');
    expect(screen.queryByText('Video reports')).not.toBeInTheDocument();
  });
  it('submits a moderation hold and changes role through server RPCs', async () => {
    mocks.rpc.mockImplementation((name: string) => Promise.resolve(name === 'aupv_admin_dashboard' ? { data: dashboard, error: null } : name === 'aupv_is_admin' ? { data: true, error: null } : { data: null, error: null }));
    render(<AdminPage />);
    await screen.findByText('Reported video');
    fireEvent.change(screen.getByLabelText('Hold reason for Reported video'), { target: { value: 'Needs review' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hold video' }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('aupv_moderate_video', { p_video_id: 'v1', p_hold: true, p_reason: 'Needs review' }));
    await waitFor(() => expect(screen.getByLabelText('Role for Viewer')).not.toBeDisabled());
    fireEvent.change(screen.getByLabelText('Role for Viewer'), { target: { value: 'moderator' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save role' }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('aupv_admin_set_role', { p_user_id: 'u2', p_role: 'moderator' }));
  });
});
