import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { navigate } from '@/lib/router';

type Report = { id: string; video_id: string; reporter_id: string; reason: string; details: string | null; status: string; title: string | null; on_hold: boolean };
type Person = { id: string; display_name: string; role: 'user' | 'moderator' | 'admin' };
type Audit = { id: number; actor_id: string; action: string; target_type: string; target_id: string; details: Record<string, unknown>; created_at: string };
type Dashboard = { reports: Report[]; users: Person[]; audit: Audit[] };
const control = 'min-h-11 rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm text-white';

export function AdminPage() {
  const { user } = useAuth();
  const [data, setData] = useState<Dashboard | null>(null);
  const [admin, setAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [roles, setRoles] = useState<Record<string, Person['role']>>({});
  const load = useCallback(async () => {
    if (!user) { setData(null); setLoading(false); return; }
    setLoading(true); setError('');
    try {
      const [dashboard, isAdmin] = await Promise.all([supabase.rpc('aupv_admin_dashboard'), supabase.rpc('aupv_is_admin')]);
      if (dashboard.error || isAdmin.error || !dashboard.data) throw new Error('Access denied or dashboard unavailable.');
      setData(dashboard.data as Dashboard); setAdmin(isAdmin.data === true);
    } catch { setData(null); setError('Access denied or dashboard unavailable.'); }
    finally { setLoading(false); }
  }, [user]);
  useEffect(() => { void load(); }, [load]);
  const run = async (operation: () => PromiseLike<{ error: unknown }>) => {
    setBusy(true); setError('');
    try { const result = await operation(); if (result.error) throw result.error; await load(); }
    catch { setError('Action failed. Please check your access and try again.'); }
    finally { setBusy(false); }
  };
  if (!user) return <div className="mx-auto max-w-6xl px-4 py-12"><h1 className="text-2xl font-bold">Admin dashboard</h1><p className="mt-4 text-slate-400">Sign in with a staff account to continue.</p><button className={`${control} mt-4`} onClick={() => navigate({ name: 'login' })}>Sign in</button></div>;
  return <div className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6">
    <h1 className="text-2xl font-bold">Admin dashboard</h1>
    {loading && <p role="status">Loading dashboard…</p>}
    {error && <p role="alert" className="rounded-lg bg-rose-950 p-3 text-rose-200">{error}</p>}
    {data && <>
      <section aria-labelledby="reports-heading" className="space-y-4"><h2 id="reports-heading" className="text-xl font-semibold">Video reports</h2>
        <p className="text-sm text-slate-400">A hold hides this video and blocks new links to its stored file, including other videos sharing that file. Existing signed links can remain usable until they expire; external files cannot be revoked here.</p>
        {data.reports.length === 0 && <p className="text-slate-400">No reports.</p>}
        {data.reports.map(report => <article key={report.id} className="space-y-3 rounded-xl border border-white/10 p-4">
          <h3 className="break-words font-semibold">{report.title || 'Unavailable video'}</h3>
          <p className="break-words text-sm text-slate-300">{report.reason}{report.details ? ` — ${report.details}` : ''}</p>
          <p className="break-all text-xs text-slate-400">Video: {report.video_id} · Reporter: {report.reporter_id}</p>
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-sm">Status <select aria-label={`Status for ${report.title || report.video_id}`} value={report.status} disabled={busy} className={control} onChange={e => void run(async () => {
              const result = await supabase.from('video_reports').update({ status: e.target.value }).eq('id', report.id).select('id').maybeSingle();
              return { error: result.error || (!result.data ? 'Update denied' : null) };
            })}>
              {['pending','reviewed','actioned','dismissed'].map(status => <option key={status} value={status}>{status}</option>)}
            </select></label>
            {report.on_hold ? <button disabled={busy} className={control} onClick={() => void run(() => supabase.rpc('aupv_moderate_video', { p_video_id: report.video_id, p_hold: false, p_reason: '' }))}>Release hold</button> : <>
              <input aria-label={`Hold reason for ${report.title || report.video_id}`} maxLength={500} placeholder="Reason for hold" value={reasons[report.id] || ''} onChange={e => setReasons(v => ({...v,[report.id]: e.target.value}))} className={`${control} min-w-0 flex-1`} />
              <button disabled={busy || !reasons[report.id]?.trim()} className={`${control} disabled:opacity-50`} onClick={() => void run(() => supabase.rpc('aupv_moderate_video', { p_video_id: report.video_id, p_hold: true, p_reason: reasons[report.id].trim() }))}>Hold video</button>
            </>}
          </div>
        </article>)}
      </section>
      <section aria-labelledby="users-heading" className="space-y-4"><h2 id="users-heading" className="text-xl font-semibold">Users</h2>
        <p className="text-sm text-slate-400">Showing the 100 most recently created profiles. Only administrators may change roles.</p>
        {data.users.map(person => <div key={person.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 p-4"><div className="min-w-0 flex-1"><p className="break-words font-medium">{person.display_name}</p><p className="break-all text-xs text-slate-400">{person.id}</p></div>
          <label className="text-sm">Role <select aria-label={`Role for ${person.display_name}`} disabled={!admin || busy || person.id === user.id} value={roles[person.id] || person.role} className={control} onChange={e => setRoles(v => ({...v,[person.id]: e.target.value as Person['role']}))}>{['user','moderator','admin'].map(role => <option key={role}>{role}</option>)}</select></label>
          {admin && person.id !== user.id && <button disabled={busy || !roles[person.id] || roles[person.id] === person.role} className={`${control} disabled:opacity-50`} onClick={() => void run(() => supabase.rpc('aupv_admin_set_role', { p_user_id: person.id, p_role: roles[person.id] }))}>Save role</button>}
        </div>)}
      </section>
      <section aria-labelledby="audit-heading" className="space-y-4"><h2 id="audit-heading" className="text-xl font-semibold">Audit log</h2><p className="text-sm text-slate-400">Most recent 100 actions.</p>
        {data.audit.length === 0 && <p className="text-slate-400">No actions recorded.</p>}
        {data.audit.map(entry => <div key={entry.id} className="break-words rounded-xl border border-white/10 p-4 text-sm"><p className="font-medium">{entry.action.replace(/_/g,' ')} · {entry.target_type}</p><p className="break-all text-xs text-slate-400">Actor: {entry.actor_id} · Target: {entry.target_id}</p><p className="break-words text-xs text-slate-400">{Object.entries(entry.details).map(([key, value]) => `${key}: ${String(value)}`).join(' · ')}</p><p className="text-xs text-slate-400">{new Date(entry.created_at).toLocaleString()}</p></div>)}
      </section>
    </>}
  </div>;
}
