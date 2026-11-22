export function allowLocalDemoSeeding(enabled: string | undefined, supabaseUrl: string | undefined): boolean {
  if (enabled !== 'true' || !supabaseUrl) return false;
  try {
    const url = new URL(supabaseUrl);
    return (url.protocol === 'http:' || url.protocol === 'https:') &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]');
  } catch {
    return false;
  }
}
