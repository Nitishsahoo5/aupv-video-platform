// Run only against an explicitly selected loopback Supabase stack. Creates
// synthetic accounts and videos, which are left in that isolated environment.
import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

if (process.env.AUPV_LOCAL_TEST_STACK !== 'aupv-test') throw Error('Explicit isolated stack required');
const api = new URL(process.env.AUPV_LOCAL_API_URL || '');
if (api.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1'].includes(api.hostname)) throw Error('Refusing non-local endpoint');
const anonKey = process.env.AUPV_LOCAL_ANON_KEY;
const serviceKey = process.env.AUPV_LOCAL_SERVICE_ROLE_KEY;
if (!anonKey || !serviceKey) throw Error('Local test keys required');
const client = key => createClient(api.href, key, { auth: { persistSession: false, autoRefreshToken: false } });
const admin = client(serviceKey), anonymous = client(anonKey), owner = client(anonKey), viewer = client(anonKey);
const unique = randomUUID(), password = randomBytes(24).toString('base64url');
function must(value, message) { if (!value) throw Error(message); }
async function account(c, name) {
  const email = `${name}-${unique}@example.test`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  must(!created.error && created.data.user, 'user fixture failed');
  const signedIn = await c.auth.signInWithPassword({ email, password });
  must(!signedIn.error && signedIn.data.session, 'fixture sign-in failed');
  return created.data.user.id;
}
const ownerId = await account(owner, 'view-integrity-owner');
await account(viewer, 'view-integrity-viewer');
async function video(visibility) {
  const result = await admin.from('videos').insert({ user_id: ownerId, title: 'View integrity test fixture', video_url: `storage:videos/${ownerId}/${unique}-${visibility}.mp4`, visibility }).select('id').single();
  must(!result.error && result.data, 'video fixture failed');
  return result.data.id;
}
const privateId = await video('private'), publicId = await video('public');
async function count(id) {
  const result = await admin.from('videos').select('view_count').eq('id', id).single();
  must(!result.error && result.data, 'counter read failed');
  return result.data.view_count;
}
async function invoke(c, id, fingerprint) {
  const args = fingerprint === undefined ? { p_video_id: id } : { p_video_id: id, p_fingerprint: fingerprint };
  const result = await c.rpc('increment_view_count', args);
  must(!result.error, `RPC failed: ${result.error?.code || 'unknown'}`);
}
async function check(label, f) {
  try { await f(); console.log(`PASS: ${label}`); }
  catch (error) { console.log(`FAIL: ${label}: ${error.message}`); process.exitCode = 1; }
}
await check('anonymous views and unauthorized private views cannot be counted', async () => {
  for (const c of [anonymous, viewer]) for (const fp of [undefined, randomUUID()]) await invoke(c, privateId, fp);
  for (const fp of [undefined, randomUUID()]) await invoke(anonymous, publicId, fp);
  must(await count(privateId) === 0 && await count(publicId) === 0, 'unauthorized counter changed');
});
await check('concurrent fingerprint rotation and one-argument RPC cannot count repeatedly', async () => {
  await Promise.all(Array.from({ length: 24 }, (_, i) => invoke(viewer, publicId, i % 2 ? undefined : randomUUID())));
  must(await count(publicId) === 1, 'concurrent calls were counted more than once');
});
await check('separate accounts and authorized owner can count', async () => {
  await invoke(owner, publicId, randomUUID());
  await invoke(owner, privateId);
  await invoke(owner, privateId, randomUUID());
  must(await count(publicId) === 2 && await count(privateId) === 1, 'account-based count was incorrect');
});
await check('moderation holds prevent outsiders counting while preserving owner access', async () => {
  const heldId = await video('public');
  const held = await admin.from('aupv_video_moderation').insert({ video_id: heldId, actor_id: ownerId, reason: 'view-integrity test fixture' });
  must(!held.error, 'moderation fixture failed');
  await invoke(viewer, heldId);
  await invoke(viewer, heldId, randomUUID());
  must(await count(heldId) === 0, 'outsider counted a held video');
  await invoke(owner, heldId);
  must(await count(heldId) === 1, 'owner could not count own held video');
});
