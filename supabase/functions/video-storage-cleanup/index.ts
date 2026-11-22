// Invoke from a trusted worker with the Supabase service-role bearer token.
// Jobs that encounter an ambiguous Storage/API failure stay in processing;
// never automatically retry a claimed job because a delayed second delete
// could remove a newly uploaded object after the first attempt completed.
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return new Response('Service not configured', { status: 503 });
  if (req.headers.get('authorization') !== `Bearer ${key}`) return new Response('Unauthorized', { status: 401 });
  let path: unknown;
  try { path = (await req.json()).path; } catch { return new Response('Invalid request', { status: 400 }); }
  if (path !== undefined && (typeof path !== 'string' || path.length < 3 || path.length > 1024 || !path.includes('/'))) {
    return new Response('Invalid path', { status: 400 });
  }
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  let paths: string[];
  if (typeof path === 'string') paths = [path];
  else {
    const jobs = await admin.from('aupv_storage_cleanup_jobs').select('object_name').eq('status', 'pending').order('created_at').limit(20);
    if (jobs.error) return new Response('Queue unavailable', { status: 500 });
    paths = jobs.data.map((job) => job.object_name);
  }
  let completed = 0;
  for (const name of paths) {
    const claim = await admin.rpc('aupv_claim_storage_cleanup', { p_name: name });
    if (claim.error) return new Response('Claim failed', { status: 500 });
    if (!claim.data) continue;
    try {
      const result = await admin.storage.from('videos').remove([name]);
      if (result.error) return new Response('Cleanup requires operator review', { status: 502 });
      const finish = await admin.rpc('aupv_finish_storage_cleanup', { p_name: name });
      if (finish.error || !finish.data) return new Response('Cleanup requires operator review', { status: 502 });
      completed++;
    } catch {
      return new Response('Cleanup requires operator review', { status: 502 });
    }
  }
  return Response.json({ completed });
});
