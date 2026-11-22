import { useState } from 'react';
import { Zap, Loader2 } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';

export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { signIn, signUp } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmationPending, setConfirmationPending] = useState(false);

  const isSignup = mode === 'signup';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    if (isSignup) {
      if (displayName.trim().length < 2) {
        setError('Display name must be at least 2 characters.');
        setBusy(false);
        return;
      }
      const { error: err, needsConfirmation } = await signUp(email.trim(), password, displayName.trim());
      if (err) {
        setError(err);
        setBusy(false);
        return;
      }
      if (needsConfirmation) {
        setBusy(false);
        setConfirmationPending(true);
        return;
      }
    } else {
      const { error: err } = await signIn(email.trim(), password);
      if (err) {
        setError(err);
        setBusy(false);
        return;
      }
    }
    navigate({ name: 'feed' });
  };

  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-pink-500 shadow-lg shadow-pink-500/20">
            <Zap className="h-7 w-7 text-black" fill="black" />
          </div>
          <h1 className="mt-4 text-2xl font-bold">
            {isSignup ? 'Create your account' : 'Welcome back'}
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            {isSignup ? 'Join AUPV and start sharing videos.' : 'Sign in to boost, talk, and spread.'}
          </p>
        </div>

        {confirmationPending ? (
          <div role="status" className="rounded-2xl border border-white/10 bg-[#14141c] p-6 text-slate-200">
            <p>Check your email for a confirmation link, then sign in.</p>
            <button type="button" onClick={() => navigate({ name: 'login' })} className="mt-4 text-amber-400 hover:underline">Go to sign in</button>
          </div>
        ) : <form onSubmit={submit} className="space-y-4 rounded-2xl border border-white/10 bg-[#14141c] p-6">
          {isSignup && (
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-300">Display name</label>
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                minLength={2}
                className="w-full rounded-lg border border-white/10 bg-[#0a0a0f] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400/50 focus:outline-none"
                placeholder="Your creator name"
              />
            </div>
          )}
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-300">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full rounded-lg border border-white/10 bg-[#0a0a0f] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400/50 focus:outline-none"
              placeholder="you@example.com"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-300">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
              className="w-full rounded-lg border border-white/10 bg-[#0a0a0f] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400/50 focus:outline-none"
              placeholder="At least 6 characters"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-amber-400 to-pink-500 px-4 py-2.5 text-sm font-semibold text-black transition hover:scale-[1.01] active:scale-95 disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 aupv-spin" />}
            {isSignup ? 'Create account' : 'Sign in'}
          </button>

        </form>}

        <p className="mt-4 text-center text-sm text-slate-400">
          {isSignup ? 'Already have an account?' : "Don't have one?"}{' '}
          <button
            onClick={() => navigate({ name: isSignup ? 'login' : 'signup' })}
            className="font-semibold text-amber-400 hover:underline"
          >
            {isSignup ? 'Sign in' : 'Sign up'}
          </button>
        </p>

      </div>
    </div>
  );
}
