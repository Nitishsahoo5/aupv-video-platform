import { forwardRef, useCallback, useEffect, useRef, useState, type SyntheticEvent, type VideoHTMLAttributes } from 'react';
import { supabase } from '@/lib/supabase';
import { isSafeMediaUrl, marker, storageVideoPath } from '@/lib/videoStorage';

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
  const [resolvedPoster, setResolvedPoster] = useState<string | undefined>(
    props.poster && !props.poster.startsWith(marker) && isSafeMediaUrl(props.poster) ? props.poster : undefined
  );
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pendingPlayback = useRef<Playback | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  const expiresAtRef = useRef(0);
  const renewFnRef = useRef<((renewing: boolean) => Promise<void>) | null>(null);
  const setVideoRef = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }, [ref]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rawPoster = props.poster;
    if (!rawPoster || !isSafeMediaUrl(rawPoster)) {
      setResolvedPoster(undefined);
      return;
    }
    const posterPath = storageVideoPath(rawPoster);
    if (!posterPath) {
      setResolvedPoster(rawPoster);
      return;
    }

    const signPoster = async () => {
      try {
        const { data, error } = await supabase.storage
          .from('videos')
          .createSignedUrl(posterPath, URL_LIFETIME_SECONDS);
        if (!active) return;
        if (!error && data?.signedUrl) {
          setResolvedPoster(data.signedUrl);
          timer = setTimeout(() => {
            void signPoster();
          }, RENEW_AFTER_MS);
        } else {
          setResolvedPoster(undefined);
        }
      } catch {
        if (active) setResolvedPoster(undefined);
      }
    };

    void signPoster();

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [props.poster, attempt]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let expiresAt = 0;
    let renewAt = 0;
    let retries = 0;
    let signing = false;
    pendingPlayback.current = null;
    expiresAtRef.current = 0;
    renewFnRef.current = null;
    setResolved(undefined);
    setStatus('loading');
    if (!src) return () => { active = false; };
    if (!isSafeMediaUrl(src)) {
      setStatus('unavailable');
      return () => { active = false; };
    }
    const path = storageVideoPath(src);
    if (!path) {
      if (!src.startsWith(marker)) { setResolved(src); setStatus('ready'); }
      else setStatus('unavailable');
      return () => { active = false; };
    }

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
      if (!active || signing) return;
      signing = true;
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      try {
        const requestedAt = Date.now();
        const { data, error } = await supabase.storage.from('videos').createSignedUrl(path, URL_LIFETIME_SECONDS);
        if (!active) return;
        if (error || !data?.signedUrl) {
          const errStatus = error && 'status' in error && typeof error.status === 'number' ? error.status : undefined;
          if (error && (error.name === 'StorageUnknownError' || errStatus === 429 || (errStatus != null && errStatus >= 500))) {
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
        renewAt = requestedAt + RENEW_AFTER_MS;
        expiresAtRef.current = expiresAt;
        if (expiryTimer) clearTimeout(expiryTimer);
        expiryTimer = setTimeout(() => { if (active) { setResolved(undefined); setStatus('failed'); } }, Math.max(0, expiresAt - Date.now()));
        if (renewing && videoRef.current) {
          pendingPlayback.current = { time: videoRef.current.currentTime, playing: !videoRef.current.paused };
        }
        setResolved(data.signedUrl);
        setStatus('ready');
        timer = setTimeout(() => { void sign(true); }, RENEW_AFTER_MS);
      } catch {
        retry(renewing);
      } finally {
        signing = false;
      }
    };

    renewFnRef.current = sign;

    const handleVisibilityChange = () => {
      if (!active || document.visibilityState !== 'visible') return;
      if (renewAt > 0 && Date.now() >= renewAt) {
        const expired = Date.now() >= expiresAt;
        if (expired) setResolved(undefined);
        void sign(!expired);
      }
    };

    const handleOnline = () => {
      if (!active) return;
      if (statusRef.current === 'failed' || statusRef.current === 'retrying') {
        retries = 0;
        void sign(false);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    void sign(false);

    return () => {
      active = false;
      renewFnRef.current = null;
      if (timer) clearTimeout(timer);
      if (expiryTimer) clearTimeout(expiryTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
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
    <video {...props} ref={setVideoRef} src={resolved} poster={resolvedPoster} onLoadedMetadata={restorePlayback} onError={(event) => {
      const mediaErr = event.currentTarget.error;
      const isExpiredStorage =
        !!src &&
        !!storageVideoPath(src) &&
        expiresAtRef.current > 0 &&
        Date.now() >= expiresAtRef.current - 5_000 &&
        mediaErr?.code !== 3 &&
        mediaErr?.code !== 4;
      if (isExpiredStorage && renewFnRef.current) {
        setStatus('retrying');
        void renewFnRef.current(true);
        return;
      }
      if (resolved) setStatus('failed');
      onError?.(event);
    }} />
    {visibleStatus && message && <div role={status === 'failed' || status === 'unavailable' ? 'alert' : 'status'} className={statusClassName ?? 'bg-black px-4 py-3 text-center text-sm text-slate-200'}>
      <span>{message}</span>
      {(status === 'failed' || status === 'unavailable') && <button type="button" className="ml-3 min-h-11 rounded px-3 font-semibold text-amber-300 underline" onClick={() => setAttempt((value) => value + 1)}>Retry</button>}
    </div>}
  </>;
});
