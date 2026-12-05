import { useEffect, useState } from 'react';
import { Bell, Check, CheckCheck, Loader2 } from 'lucide-react';
import { supabase, type Notification } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { navigate } from '@/lib/router';
import { timeAgo } from '@/lib/ui';

export function AlertsPage() {
  const { user } = useAuth();
  const [alerts, setAlerts] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    setUnavailable(false);
    setLoadError(false);
    (async () => {
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50);
      if (!active) return;
      if (error) {
        const isMissing = error.code === '42P01' || error.code === 'PGRST116' ||
          error.message?.toLowerCase().includes('does not exist');
        if (isMissing) setUnavailable(true);
        else setLoadError(true);
      } else {
        setAlerts((data as Notification[]) ?? []);
      }
      setLoading(false);
    })();
    return () => { active = false; };
  }, [user]);

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-24 text-center">
        <p className="text-slate-300">Sign in to view your Alerts.</p>
        <button onClick={() => navigate({ name: 'login' })} className="mt-4 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black">
          Sign in
        </button>
      </div>
    );
  }

  const markAllRead = async () => {
    const { error } = await supabase.from('notifications').update({ is_read: true }).eq('user_id', user.id).eq('is_read', false);
    if (!error) setAlerts((a) => a.map((n) => ({ ...n, is_read: true })));
  };

  const markRead = async (id: string) => {
    const { error } = await supabase.from('notifications').update({ is_read: true }).eq('id', id).eq('user_id', user.id);
    if (!error) setAlerts((a) => a.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
  };

  const unreadCount = alerts.filter((a) => !a.is_read).length;

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6">
      <div className="mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-pink-500">
            <Bell className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold">Alerts</h1>
            {unreadCount > 0 && (
              <p className="text-sm text-slate-400">{unreadCount} unread</p>
            )}
          </div>
        </div>
        {unreadCount > 0 && (
          <button
            onClick={markAllRead}
            className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-2 text-sm text-slate-300 hover:bg-white/10 transition"
          >
            <CheckCheck className="h-4 w-4" /> Mark all read
          </button>
        )}
      </div>

      {loading ? (
        <div className="py-16 text-center text-slate-400">
          <Loader2 className="mx-auto h-6 w-6 aupv-spin" />
        </div>
      ) : loadError ? (
        <p role="alert" className="py-16 text-center text-sm text-rose-300">Unable to load alerts. Please try again.</p>
      ) : unavailable ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <Bell className="h-10 w-10 text-slate-600" />
          <p className="mt-3 text-slate-400">Alerts are not available yet.</p>
          <p className="mt-1 text-sm text-slate-500">This feature requires a database update (Migration 002).</p>
        </div>
      ) : alerts.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <Bell className="h-10 w-10 text-slate-600" />
          <p className="mt-3 text-slate-400">No alerts yet.</p>
          <p className="mt-1 text-sm text-slate-500">You'll be notified when someone follows you or interacts with your content.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {alerts.map((alert) => (
            <div
              key={alert.id}
              className={`flex items-start gap-3 rounded-xl border p-4 transition ${
                alert.is_read ? 'border-white/5 bg-[#14141c]' : 'border-amber-400/20 bg-amber-400/5'
              }`}
            >
              <div className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${alert.is_read ? 'bg-transparent' : 'bg-amber-400'}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm text-white">{alert.title}</p>
                {alert.body && <p className="mt-0.5 text-xs text-slate-400">{alert.body}</p>}
                <p className="mt-1 text-xs text-slate-500">{timeAgo(alert.created_at)}</p>
              </div>
              {!alert.is_read && (
                <button
                  onClick={() => markRead(alert.id)}
                  className="flex min-h-11 min-w-11 shrink-0 items-center justify-center text-slate-400 hover:text-white transition"
                  title="Mark as read"
                >
                  <Check className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
