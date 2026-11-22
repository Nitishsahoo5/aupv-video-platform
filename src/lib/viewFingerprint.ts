// A random tab-session token limits accidental repeat views without storing PII.
// It is client-controlled and is not a security or anti-bot boundary.
const key = 'aupv-view-session';
let fallback: string | null = null;

export function viewFingerprint(): string | null {
  try {
    const stored = sessionStorage.getItem(key);
    if (stored) return stored;
  } catch { /* Storage can be unavailable in privacy modes. */ }
  if (fallback) return fallback;
  if (!globalThis.crypto?.getRandomValues) return null;
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  fallback = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  try { sessionStorage.setItem(key, fallback); } catch { /* Use the in-memory token. */ }
  return fallback;
}
