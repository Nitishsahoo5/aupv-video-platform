import { useState } from 'react';
import { UploadCloud, Loader2, Zap, X, CheckCircle2 } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { navigate } from '@/lib/router';

const MAX_BYTES = 50 * 1024 * 1024; // 50MB free-tier-friendly limit

export function UploadPage() {
  const { user } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isQuickclip, setIsQuickclip] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-24 text-center">
        <p className="text-slate-300">You need to sign in to upload videos.</p>
        <button
          onClick={() => navigate({ name: 'login' })}
          className="mt-4 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black"
        >
          Sign in
        </button>
      </div>
    );
  }

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (!f.type.startsWith('video/')) {
      setError('Please choose a video file.');
      return;
    }
    if (f.size > MAX_BYTES) {
      setError(`File is too large. Max ${Math.round(MAX_BYTES / 1024 / 1024)}MB on the free tier.`);
      return;
    }
    setError(null);
    setFile(f);
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !title.trim()) return;
    setBusy(true);
    setError(null);

    const ext = file.name.split('.').pop() || 'mp4';
    const path = `${user.id}/${Date.now()}.${ext}`;
    const { error: upErr } = await supabase.storage.from('videos').upload(path, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || 'video/mp4',
    });
    if (upErr) {
      setError(`Upload failed: ${upErr.message}`);
      setBusy(false);
      return;
    }

    const videoUrl = `storage:videos/${path}`;

    const { data: inserted, error: insErr } = await supabase
      .from('videos')
      .insert({
        user_id: user.id,
        title: title.trim(),
        description: description.trim(),
        video_url: videoUrl,
        thumbnail_url: '',
        duration_sec: 0,
        is_quickclip: isQuickclip,
      })
      .select('id')
      .maybeSingle();

    if (insErr) {
      setError(`Failed to save video: ${insErr.message}`);
      setBusy(false);
      return;
    }
    setSuccess(true);
    setBusy(false);
    setTimeout(() => {
      if (inserted) navigate({ name: 'watch', id: inserted.id });
    }, 900);
  };

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-pink-500">
          <UploadCloud className="h-5 w-5 text-black" />
        </div>
        <div>
          <h1 className="text-xl font-bold">Upload a video</h1>
          <p className="text-sm text-slate-400">MP4, WebM up to {Math.round(MAX_BYTES / 1024 / 1024)}MB.</p>
        </div>
      </div>

      {success ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-10 text-center aupv-fade-up">
          <CheckCircle2 className="h-12 w-12 text-emerald-400" />
          <p className="mt-3 font-semibold">Upload complete! Redirecting to your video...</p>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5 rounded-2xl border border-white/10 bg-[#14141c] p-6">
          {!file ? (
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-white/15 bg-[#0a0a0f] px-6 py-12 text-center transition hover:border-amber-400/40 hover:bg-amber-400/5">
              <UploadCloud className="h-10 w-10 text-slate-500" />
              <p className="mt-3 text-sm font-medium text-slate-200">Click to choose a video</p>
              <p className="mt-1 text-xs text-slate-500">MP4, WebM · up to {Math.round(MAX_BYTES / 1024 / 1024)}MB</p>
              <input type="file" accept="video/*" className="hidden" onChange={onPick} />
            </label>
          ) : (
            <div className="rounded-xl border border-white/10 bg-[#0a0a0f] p-3">
              <div className="flex items-center gap-3">
                <video src={URL.createObjectURL(file)} className="h-16 w-28 rounded object-cover" muted />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{file.name}</p>
                  <p className="text-xs text-slate-500">{(file.size / 1024 / 1024).toFixed(1)} MB</p>
                </div>
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  className="rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-300">Title</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={120}
              className="min-h-11 w-full rounded-lg border border-white/10 bg-[#0a0a0f] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400/50 focus:outline-none"
              placeholder="Give your video a title"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-300">Description</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
              maxLength={2000}
              className="w-full resize-none rounded-lg border border-white/10 bg-[#0a0a0f] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400/50 focus:outline-none"
              placeholder="What's this video about?"
            />
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Mark as QuickClip"
              aria-pressed={isQuickclip}
              onClick={() => setIsQuickclip((q) => !q)}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center"
            >
              <span className={`flex h-6 w-11 items-center rounded-full p-0.5 transition ${
                isQuickclip ? 'bg-amber-400' : 'bg-white/10'
              }`}><span
                className={`h-5 w-5 rounded-full bg-white transition-transform ${
                  isQuickclip ? 'translate-x-5' : 'translate-x-0'
                }`}
              /></span>
            </button>
            <span className="flex items-center gap-1.5 text-sm text-slate-200">
              <Zap className="h-4 w-4 text-amber-400" fill="currentColor" /> Mark as QuickClip (short-form)
            </span>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || !file || !title.trim()}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-amber-400 to-pink-500 px-4 py-3 text-sm font-semibold text-black transition hover:scale-[1.01] active:scale-95 disabled:opacity-50"
          >
            {busy ? (
              <>
                <Loader2 className="h-4 w-4 aupv-spin" /> Uploading...
              </>
            ) : (
              'Publish video'
            )}
          </button>
        </form>
      )}
    </div>
  );
}
