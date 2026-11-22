import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Header } from '@/components/Header';

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ user: { id: 'user' }, profile: null, signOut: vi.fn() }),
}));
vi.mock('@/lib/router', () => ({ navigate: vi.fn() }));

describe('header navigation menus', () => {
  it('keeps the account menu separate from mobile navigation', () => {
    const { container } = render(<Header current={{ name: 'feed' }} />);
    const account = screen.getByRole('button', { name: 'Account menu' });
    const menu = screen.getByRole('button', { name: 'Menu' });

    fireEvent.click(account);
    expect(account).toHaveAttribute('aria-expanded', 'true');
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Your channel')).toBeInTheDocument();
    expect(container.querySelectorAll('nav')).toHaveLength(1);

    fireEvent.click(menu);
    expect(account).toHaveAttribute('aria-expanded', 'false');
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByText('Your channel')).not.toBeInTheDocument();
    const mobileNavigation = container.querySelectorAll('nav')[1];
    expect(within(mobileNavigation).getByRole('button', { name: 'Collections' })).toBeInTheDocument();

    fireEvent.click(account);
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(account).toHaveAttribute('aria-expanded', 'true');
  });
});
