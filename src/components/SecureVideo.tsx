import { forwardRef, useCallback, useEffect, useRef, useState, type SyntheticEvent, type VideoHTMLAttributes } from 'react';
import { supabase } from '@/lib/supabase';
import { marker, storageVideoPath } from '@/lib/videoStorage';

const URL_LIFETIME_SECONDS = 300;
const RENEW_AFTER_MS = 240_000;
const RETRY_AFTER_MS = 5_000;
const MAX_TRANSIENT_RETRIES = 6;

type Playback = { time: number; playing: boolean };
type SecureVideoProps = VideoHTMLAttributes<HTMLVideoElement> & { showStatus?: boolean; statusClassName?: string };

export const SecureVideo = forwardRef<HTMLVideoElement, SecureVideoProps>(function SecureVideo({ src, onLoadedMetadata, onError, showStatus, statusClassName, ...props }, ref) {
  const [resolved, setResolved] = useState<string | undefined>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'retrying' | 'unavailable' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pendingPlayback = useRef<Playback | null>(null);
  const setVideoRef = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }, [ref]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let expiresAt = 0;
    let retries = 0;
    pendingPlayback.current = null;
    setResolved(undefined);
    setStatus('loading');
    if (!src) return () => { active = false; };
    const path = storageVideoPath(src);
    if (!path) {
      if (!src.startsWith(marker)) { setResolved(src); setStatus('ready'); }
      else setStatus('unavailable');
    } else {
      const retry = (renewing: boolean) => {
        if (!active) return;
        if (renewing && Date.now() >= expiresAt) setResolved(undefined);
        if (retries++ < MAX_TRANSIENT_RETRIES) {
          setStatus('retrying');
          timer = setTimeout(() => { void sign(renewing); }, RETRY_AFTER_MS);
        } else {
          pendingPlayback.current = null;
          setResolved(undefined);
          setStatus('failed');
        }
      };
      const sign = async (renewing: boolean) => {
        try {
          const requestedAt = Date.now();
          const { data, error } = await supabase.storage.from('videos').createSignedUrl(path, URL_LIFETIME_SECONDS);
          if (!active) return;
          if (error || !data?.signedUrl) {
            const status = error && 'status' in error && typeof error.status === 'number' ? error.status : undefined;
            if (error && (error.name === 'StorageUnknownError' || status === 429 || (status != null && status >= 500))) {
              retry(renewing);
              return;
            }
            pendingPlayback.current = null;
            setResolved(undefined);
            setStatus('unavailable');
            return;
          }
          retries = 0;
          expiresAt = requestedAt + URL_LIFETIME_SECONDS * 1_000;
          if (expiryTimer) clearTimeout(expiryTimer);
          expiryTimer = setTimeout(() => { if (active) { setResolved(undefined); setStatus('failed'); } }, Math.max(0, expiresAt - Date.now()));
          if (renewing && videoRef.current) {
            pendingPlayback.current = { time: videoRef.current.currentTime, playing: !videoRef.current.paused };
          }
          setResolved(data.signedUrl);
          setStatus('ready');
          timer = setTimeout(() => { void sign(true); }, RENEW_AFTER_MS);
        } catch { retry(renewing); }
      };
      void sign(false);
    }
    return () => { active = false; if (timer) clearTimeout(timer); if (expiryTimer) clearTimeout(expiryTimer); };
  }, [src, attempt]);

  const restorePlayback = (event: SyntheticEvent<HTMLVideoElement>) => {
    const playback = pendingPlayback.current;
    pendingPlayback.current = null;
    if (playback) {
      event.currentTarget.currentTime = playback.time;
      if (playback.playing) void event.currentTarget.play().catch(() => {});
    }
    onLoadedMetadata?.(event);
  };
  const visibleStatus = showStatus ?? !!props.controls;
  const message = status === 'loading' ? 'Loading video…'
    : status === 'retrying' ? 'Connection interrupted. Retrying…'
      : status === 'unavailable' ? 'This video is unavailable or you do not have permission to view it.'
        : status === 'failed' ? 'Unable to play this video. Check your connection and try again.' : null;
  return <>
    <video {...props} ref={setVideoRef} src={resolved} onLoadedMetadata={restorePlayback} onError={(event) => {
      if (resolved) setStatus('failed');
      onError?.(event);
    }} />
    {visibleStatus && message && <div role={status === 'failed' || status === 'unavailable' ? 'alert' : 'status'} className={statusClassName ?? 'bg-black px-4 py-3 text-center text-sm text-slate-200'}>
      <span>{message}</span>
      {(status === 'failed' || status === 'unavailable') && <button type="button" className="ml-3 min-h-11 rounded px-3 font-semibold text-amber-300 underline" onClick={() => setAttempt((value) => value + 1)}>Retry</button>}
    </div>}
  </>;
});
