import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AuthPage } from '@/pages/AuthPage';

const { signUp, navigate } = vi.hoisted(() => ({ signUp: vi.fn(), navigate: vi.fn() }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ signUp, signIn: vi.fn() }) }));
vi.mock('@/lib/router', () => ({ navigate }));

describe('signup confirmation', () => {
  it('shows instructions instead of navigating when confirmation is required', async () => {
    signUp.mockResolvedValue({ error: null, needsConfirmation: true });
    render(<AuthPage mode="signup" />);
    fireEvent.change(screen.getByPlaceholderText('Your creator name'), { target: { value: 'Local User' } });
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'user@example.test' } });
    fireEvent.change(screen.getByPlaceholderText('At least 6 characters'), { target: { value: 'test-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Check your email');
    expect(navigate).not.toHaveBeenCalled();
  });
});
