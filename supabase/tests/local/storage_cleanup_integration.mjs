import { createClient } from '@supabase/supabase-js';
import { randomBytes, randomUUID } from 'node:crypto';

// Deletes synthetic fixtures only. Never accepts a non-loopback target.
if (process.env.AUPV_LOCAL_TEST_STACK !== 'aupv-test') throw Error('Explicit isolated test stack required');
const api = new URL(process.env.AUPV_LOCAL_API_URL || '');
if (api.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1'].includes(api.hostname)) throw Error('Refusing non-local endpoint');
const anonKey = process.env.AUPV_LOCAL_ANON_KEY, serviceKey = process.env.AUPV_LOCAL_SERVICE_ROLE_KEY;
if (!anonKey || !serviceKey) throw Error('Local credentials unavailable');
const client = (key) => createClient(api.href, key, { auth: { persistSession: false, autoRefreshToken: false } });
const owner = client(anonKey), admin = client(serviceKey);
const endpoint = new URL('/functions/v1/video-storage-cleanup', api);
const invoke = (key, token, path) => fetch(endpoint, { method: 'POST', headers: { apikey: key, authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ path }) });
// Verify the worker is reachable before creating any synthetic objects.
const preflight = await invoke(serviceKey, serviceKey, `preflight/${randomUUID()}.mp4`);
if (!preflight.ok) throw Error(`Cleanup worker unavailable (HTTP ${preflight.status})`);
const email = `cleanup-${randomUUID()}@example.test`, password = randomBytes(24).toString('base64url');
const signup = await owner.auth.signUp({ email, password });
if (signup.error || !signup.data.user || !signup.data.session) throw Error('Local test signup failed');
const uid = signup.data.user.id;
const ok = (value, message) => { if (!value) throw Error(message); };
const check = async (name, fn) => { try { await fn(); console.log(`PASS: ${name}`); } catch (e) { console.log(`FAIL: ${name}: ${e.message}`); process.exitCode = 1; } };
const exists = async (path) => { const r = await admin.storage.from('videos').download(path); return !r.error && Boolean(r.data); };
const create = async (path) => {
  const up = await owner.storage.from('videos').upload(path, new Uint8Array([1, 2, 3]), { contentType: 'video/mp4' });
  ok(!up.error, 'upload failed');
  const row = await owner.from('videos').insert({ user_id: uid, title: 'cleanup fixture', video_url: `storage:videos/${path}`, visibility: 'private' }).select('id').single();
  ok(!row.error && row.data, 'video creation failed');
  return row.data.id;
};
const del = async (id) => { const r = await owner.from('videos').delete().eq('id', id).select('id').single(); ok(!r.error && r.data, 'video delete failed'); };
const path = `${uid}/${randomUUID()}.mp4`;
let first, second;
await check('shared-object fixtures created', async () => {
  first = await create(path);
  const r = await owner.from('videos').insert({ user_id: uid, title: 'shared fixture', video_url: `storage:videos/${path}`, visibility: 'private' }).select('id').single();
  ok(!r.error && r.data, 'second reference failed'); second = r.data.id;
});
await check('owner direct object deletion cannot remove referenced file', async () => {
  await owner.storage.from('videos').remove([path]); ok(await exists(path), 'direct delete removed referenced object');
});
await check('non-service callers cannot invoke cleanup or claim RPC', async () => {
  const denied = await invoke(anonKey, signup.data.session.access_token, path); ok(denied.status === 401 || denied.status === 403, 'user could invoke worker');
  const claim = await owner.rpc('aupv_claim_storage_cleanup', { p_name: path }); ok(Boolean(claim.error), 'user could claim job');
});
await check('shared reference protects physical object', async () => {
  ok(first && second, 'fixture prerequisite missing'); await del(first);
  const r = await invoke(serviceKey, serviceKey, path); ok(r.ok, `worker HTTP ${r.status}`);
  const body = await r.json(); ok(body.completed === 0 && await exists(path), 'worker removed shared object');
});
await check('service worker cleans unreferenced synthetic object', async () => {
  ok(second, 'fixture prerequisite missing'); await del(second);
  const r = await invoke(serviceKey, serviceKey, path); ok(r.ok, `worker HTTP ${r.status}`);
  const body = await r.json(); ok(body.completed === 1 && !(await exists(path)), 'object still exists or not completed');
});
await check('deleted names cannot be referenced until re-uploaded', async () => {
  const row = () => owner.from('videos').insert({ user_id: uid, title: 'reuse fixture', video_url: `storage:videos/${path}`, visibility: 'private' }).select('id').single();
  const missing = await row(); ok(Boolean(missing.error), 'deleted name accepted a reference');
  const upload = await owner.storage.from('videos').upload(path, new Uint8Array([4, 5, 6]), { contentType: 'video/mp4' });
  ok(!upload.error, 're-upload failed');
  const restored = await row(); ok(!restored.error && restored.data && await exists(path), 're-uploaded name cannot be referenced');
});
await check('simultaneous workers claim an object at most once', async () => {
  const p = `${uid}/${randomUUID()}.mp4`, id = await create(p); await del(id);
  const responses = await Promise.all(Array.from({ length: 8 }, () => invoke(serviceKey, serviceKey, p)));
  ok(responses.every((r) => r.ok), 'worker request failed');
  const bodies = await Promise.all(responses.map((r) => r.json()));
  ok(bodies.reduce((sum, body) => sum + body.completed, 0) === 1, 'multiple workers claimed or cleanup was not completed');
  ok(!(await exists(p)), 'object still exists after successful cleanup');
});
await check('concurrent new references cannot lose their object', async () => {
  for (let i = 0; i < 8; i++) {
    const p = `${uid}/${randomUUID()}.mp4`, id = await create(p); await del(id);
    const [reference, cleanup] = await Promise.all([
      owner.from('videos').insert({ user_id: uid, title: 'race fixture', video_url: `storage:videos/${p}`, visibility: 'private' }).select('id').single(),
      invoke(serviceKey, serviceKey, p),
    ]);
    ok(cleanup.ok, `worker HTTP ${cleanup.status}`);
    if (!reference.error && reference.data) ok(await exists(p), 'live reference points to deleted object');
  }
});
