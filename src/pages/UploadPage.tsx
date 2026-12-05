import { useState, useRef, useEffect } from 'react';
import { UploadCloud, Loader2, Zap, X, CheckCircle2, Image as ImageIcon, RotateCcw } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { navigate } from '@/lib/router';
import { formatDuration } from '@/lib/ui';
import {
  extractVideoMetadata,
  sanitizeDuration,
  getThumbnailStoragePath,
  type ExtractedVideoMetadata,
} from '@/lib/videoMetadata';
import {
  MAX_UPLOAD_BYTES,
  validateVideoFile,
  getFileFingerprint,
  hasRecentUploadFingerprint,
  recordRecentUploadFingerprint,
  uploadVideoObject,
  type SupportedVideoExtension,
} from '@/lib/videoUpload';

export function UploadPage() {
  const { user } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [validatedMeta, setValidatedMeta] = useState<{
    extension: SupportedVideoExtension;
    contentType: string;
    fingerprint: string;
  } | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isQuickclip, setIsQuickclip] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadStage, setUploadStage] = useState<string>('');
  const [canRetry, setCanRetry] = useState(false);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Automatic metadata & thumbnail state
  const [detectedDuration, setDetectedDuration] = useState<number | null>(null);
  const [thumbnailBlob, setThumbnailBlob] = useState<Blob | null>(null);
  const [thumbnailPreview, setThumbnailPreview] = useState<string | null>(null);
  const [isExtractingMeta, setIsExtractingMeta] = useState(false);
  const metadataPromiseRef = useRef<Promise<ExtractedVideoMetadata> | null>(null);
  const pickIdRef = useRef(0);
  const submittingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      if (thumbnailPreview && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(thumbnailPreview);
      }
    };
  }, [thumbnailPreview]);

  // Abort any in-flight upload on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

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

  const clearFile = () => {
    if (busy) return;
    pickIdRef.current += 1;
    if (thumbnailPreview && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(thumbnailPreview);
    }
    setFile(null);
    setValidatedMeta(null);
    setDetectedDuration(null);
    setThumbnailBlob(null);
    setThumbnailPreview(null);
    metadataPromiseRef.current = null;
    setIsExtractingMeta(false);
    setUploadProgress(null);
    setUploadStage('');
    setCanRetry(false);
    setDuplicateWarning(false);
    setAllowDuplicate(false);
    setError(null);
  };

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    // Reset input value so picking the same file again after fixing/cancelling still triggers onChange
    e.target.value = '';
    if (!f || busy) return;

    const validation = validateVideoFile(f);
    if (!validation.valid) {
      setError(validation.error);
      return;
    }

    const fingerprint = getFileFingerprint(f);
    const isDuplicate = hasRecentUploadFingerprint(fingerprint);

    setError(null);
    setCanRetry(false);
    setDuplicateWarning(isDuplicate);
    setAllowDuplicate(false);
    setUploadProgress(null);
    setUploadStage('');

    if (thumbnailPreview && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(thumbnailPreview);
    }
    setFile(f);
    setValidatedMeta({
      extension: validation.extension,
      contentType: validation.contentType,
      fingerprint,
    });
    setDetectedDuration(null);
    setThumbnailBlob(null);
    setThumbnailPreview(null);
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''));

    // Asynchronously extract duration and generate representative thumbnail
    const currentPickId = ++pickIdRef.current;
    setIsExtractingMeta(true);
    const metaPromise = extractVideoMetadata(f);
    metadataPromiseRef.current = metaPromise;
    metaPromise
      .then((meta) => {
        if (pickIdRef.current !== currentPickId) return;
        setDetectedDuration(meta.durationSec);
        setThumbnailBlob(meta.thumbnailBlob);
        if (meta.thumbnailBlob && typeof URL.createObjectURL === 'function') {
          const previewUrl = URL.createObjectURL(meta.thumbnailBlob);
          setThumbnailPreview(previewUrl);
        }
      })
      .catch((err) => {
        if (pickIdRef.current !== currentPickId) return;
        console.warn('Metadata extraction failed:', err);
      })
      .finally(() => {
        if (pickIdRef.current === currentPickId) {
          setIsExtractingMeta(false);
        }
      });
  };

  const cleanupOrphans = async (paths: string[]) => {
    for (const objectName of paths) {
      try {
        await supabase.rpc('aupv_cancel_upload', { p_object_name: objectName });
      } catch {
        // Best-effort client orphan queueing; scheduled reconciliation cleans up remaining
      }
    }
  };

  const cancelUpload = () => {
    if (!busy) return;
    abortControllerRef.current?.abort();
  };

  const runUpload = async () => {
    if (!file || !title.trim() || !user || submittingRef.current) return;

    const validation = validatedMeta
      ? { valid: true as const, ...validatedMeta }
      : validateVideoFile(file);
    if (!validation.valid) {
      setError(validation.error);
      return;
    }

    const fingerprint = validatedMeta?.fingerprint ?? getFileFingerprint(file);
    if (hasRecentUploadFingerprint(fingerprint) && !allowDuplicate) {
      setDuplicateWarning(true);
      setError('This video file was already uploaded in this session. Check "Allow duplicate upload" to upload it again.');
      return;
    }

    submittingRef.current = true;
    setBusy(true);
    setError(null);
    setCanRetry(false);
    setUploadProgress(0);
    setUploadStage('Preparing upload...');

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const uploadedPaths: string[] = [];

    try {
      // If metadata extraction is still running, await it
      let activeMetaBlob = thumbnailBlob;
      let finalDuration = detectedDuration ?? 0;
      if (metadataPromiseRef.current && isExtractingMeta) {
        setUploadStage('Extracting video metadata...');
        try {
          const meta = await metadataPromiseRef.current;
          activeMetaBlob = meta.thumbnailBlob;
          finalDuration = meta.durationSec;
        } catch {
          // Extraction failure must not prevent submission
        }
      }

      if (controller.signal.aborted) {
        setError('Upload cancelled.');
        return;
      }

      const timestamp = Date.now();
      const videoPath = `${user.id}/${timestamp}.${validation.extension}`;
      setUploadStage('Uploading video...');

      const videoUploadRes = await uploadVideoObject(videoPath, file, {
        contentType: validation.contentType,
        signal: controller.signal,
        onProgress: (p) => setUploadProgress(p.percent),
      });

      if (videoUploadRes.cancelled || controller.signal.aborted) {
        setError('Upload cancelled.');
        return;
      }
      if (videoUploadRes.error) {
        setError(`Upload failed: ${videoUploadRes.error}`);
        setCanRetry(true);
        return;
      }

      uploadedPaths.push(videoPath);
      const videoUrl = `storage:videos/${videoPath}`;

      // Upload thumbnail if available, with graceful fallback that never blocks video upload
      let thumbnailUrl = '';
      if (activeMetaBlob) {
        setUploadStage('Uploading thumbnail...');
        try {
          const thumbPath = getThumbnailStoragePath(user.id, timestamp);
          const thumbUploadRes = await uploadVideoObject(thumbPath, activeMetaBlob, {
            contentType: 'image/jpeg',
            signal: controller.signal,
          });
          if (thumbUploadRes.cancelled || controller.signal.aborted) {
            await cleanupOrphans(uploadedPaths);
            setError('Upload cancelled.');
            return;
          }
          if (!thumbUploadRes.error) {
            uploadedPaths.push(thumbPath);
            thumbnailUrl = `storage:videos/${thumbPath}`;
          } else {
            console.warn('Thumbnail upload skipped:', thumbUploadRes.error);
          }
        } catch (thumbEx) {
          console.warn('Thumbnail upload exception:', thumbEx);
        }
      }

      if (controller.signal.aborted) {
        await cleanupOrphans(uploadedPaths);
        setError('Upload cancelled.');
        return;
      }

      setUploadStage('Publishing video...');
      const { data: inserted, error: insErr } = await supabase
        .from('videos')
        .insert({
          user_id: user.id,
          title: title.trim(),
          description: description.trim(),
          video_url: videoUrl,
          thumbnail_url: thumbnailUrl,
          duration_sec: sanitizeDuration(finalDuration),
          is_quickclip: isQuickclip,
        })
        .select('id')
        .maybeSingle();

      if (insErr) {
        setError(`Failed to save video: ${insErr.message}`);
        setCanRetry(true);
        await cleanupOrphans(uploadedPaths);
        return;
      }

      recordRecentUploadFingerprint(fingerprint);
      setSuccess(true);
      setTimeout(() => {
        if (inserted) navigate({ name: 'watch', id: inserted.id });
      }, 900);
    } finally {
      submittingRef.current = false;
      abortControllerRef.current = null;
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runUpload();
  };

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-pink-500">
          <UploadCloud className="h-5 w-5 text-black" />
        </div>
        <div>
          <h1 className="text-xl font-bold">Upload a video</h1>
          <p className="text-sm text-slate-400">MP4, WebM, MOV up to {Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)}MB.</p>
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
              <p className="mt-1 text-xs text-slate-500">MP4, WebM, MOV · up to {Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)}MB</p>
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                className="hidden"
                onChange={onPick}
              />
            </label>
          ) : (
            <div className="rounded-xl border border-white/10 bg-[#0a0a0f] p-3">
              <div className="flex items-center gap-3">
                <div className="relative h-16 w-28 shrink-0 overflow-hidden rounded bg-black flex items-center justify-center">
                  {thumbnailPreview ? (
                    <img
                      src={thumbnailPreview}
                      alt="Thumbnail preview"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-slate-900 text-slate-500">
                      {isExtractingMeta ? (
                        <Loader2 className="h-5 w-5 aupv-spin text-amber-400" />
                      ) : (
                        <ImageIcon className="h-5 w-5" />
                      )}
                    </div>
                  )}
                  {detectedDuration !== null && detectedDuration > 0 && (
                    <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 py-0.5 text-[10px] font-semibold text-amber-400">
                      {formatDuration(detectedDuration)}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{file.name}</p>
                  <p className="text-xs text-slate-500">
                    {(file.size / 1024 / 1024).toFixed(1)} MB
                    {detectedDuration !== null && detectedDuration > 0 && ` · ${formatDuration(detectedDuration)}`}
                    {isExtractingMeta && ' · Extracting thumbnail...'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={clearFile}
                  disabled={busy}
                  className="rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-white disabled:opacity-30"
                  aria-label="Remove selected file"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {busy && uploadProgress !== null && (
                <div className="mt-3 space-y-1.5" role="status" aria-live="polite">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>{uploadStage}</span>
                    <span>{uploadProgress}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full bg-gradient-to-r from-amber-400 to-pink-500 transition-all duration-150"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {duplicateWarning && (
            <label className="flex items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
              <input
                type="checkbox"
                checked={allowDuplicate}
                onChange={(e) => {
                  setAllowDuplicate(e.target.checked);
                  if (e.target.checked) setError(null);
                }}
                className="h-4 w-4 accent-amber-400"
              />
              <span>This file was already uploaded in this session. Allow duplicate upload</span>
            </label>
          )}

          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-300">Title</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={120}
              disabled={busy}
              className="min-h-11 w-full rounded-lg border border-white/10 bg-[#0a0a0f] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400/50 focus:outline-none disabled:opacity-60"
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
              disabled={busy}
              className="w-full resize-none rounded-lg border border-white/10 bg-[#0a0a0f] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400/50 focus:outline-none disabled:opacity-60"
              placeholder="What's this video about?"
            />
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Mark as QuickClip"
              aria-pressed={isQuickclip}
              disabled={busy}
              onClick={() => setIsQuickclip((q) => !q)}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center disabled:opacity-60"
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
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
              <span>{error}</span>
              {canRetry && !busy && file && (
                <button
                  type="button"
                  onClick={() => void runUpload()}
                  className="inline-flex items-center gap-1 rounded-md bg-rose-500/20 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-500/30"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Retry upload
                </button>
              )}
            </div>
          )}

          <div className="flex gap-3">
            <button
              type="submit"
              disabled={busy || !file || !title.trim()}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-amber-400 to-pink-500 px-4 py-3 text-sm font-semibold text-black transition hover:scale-[1.01] active:scale-95 disabled:opacity-50"
            >
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 aupv-spin" /> {uploadProgress !== null ? `Uploading (${uploadProgress}%)...` : 'Uploading...'}
                </>
              ) : (
                'Publish video'
              )}
            </button>
            {busy && (
              <button
                type="button"
                onClick={cancelUpload}
                className="min-h-11 rounded-lg border border-white/15 bg-white/5 px-4 py-3 text-sm font-semibold text-slate-200 transition hover:bg-rose-500/20 hover:text-rose-200"
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
