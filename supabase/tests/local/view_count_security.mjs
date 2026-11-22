import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

// Writes synthetic records only; deliberately leaves them in the isolated stack.
if (process.env.AUPV_LOCAL_TEST_STACK !== 'aupv-test') throw Error('Explicit isolated stack required');
const api = new URL(process.env.AUPV_LOCAL_API_URL || '');
if (api.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1'].includes(api.hostname)) throw Error('Refusing non-local endpoint');
const anonKey = process.env.AUPV_LOCAL_ANON_KEY;
const serviceKey = process.env.AUPV_LOCAL_SERVICE_ROLE_KEY;
if (!anonKey || !serviceKey) throw Error('Local test keys required');
const client = key => createClient(api.href, key, { auth: { persistSession: false, autoRefreshToken: false } });
const admin = client(serviceKey), anonymous = client(anonKey), owner = client(anonKey), other = client(anonKey);
const unique = randomUUID(), password = randomBytes(24).toString('base64url');
function must(value, message) { if (!value) throw Error(message); }
async function account(c, name) {
  const email = `${name}-${unique}@example.test`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  must(!created.error && created.data.user, 'user fixture');
  const signedIn = await c.auth.signInWithPassword({ email, password });
  must(!signedIn.error && signedIn.data.session, 'sign in fixture');
  return created.data.user.id;
}
const user = await account(owner, 'view-owner');
await account(other, 'view-other');
async function video(visibility) {
  const result = await admin.from('videos').insert({ user_id: user, title: 'View security fixture', video_url: `storage:videos/${user}/${unique}-${visibility}.mp4`, visibility }).select('id').single();
  must(!result.error && result.data, 'video fixture');
  return result.data.id;
}
const privateId = await video('private'), publicId = await video('public'), unlistedId = await video('unlisted');
async function count(id) {
  const result = await admin.from('videos').select('view_count').eq('id', id).single();
  must(!result.error, 'read counter');
  return result.data.view_count;
}
async function invoke(c, id, fingerprint) {
  const args = fingerprint === undefined ? { p_video_id: id } : { p_video_id: id, p_fingerprint: fingerprint };
  const result = await c.rpc('increment_view_count', args);
  must(!result.error, 'RPC returned an error');
}
async function check(label, f) {
  try { await f(); console.log(`PASS: ${label}`); }
  catch (err) { console.log(`FAIL: ${label}: ${err.message}`); process.exitCode = 1; }
}
await check('anonymous and other user cannot count private video with either overload', async () => {
  const before = await count(privateId);
  for (const c of [anonymous, other]) for (const fp of [undefined, randomUUID()]) await invoke(c, privateId, fp);
  must(await count(privateId) === before, 'private counter changed');
  const events = await admin.from('view_events').select('id').eq('video_id', privateId);
  must(!events.error && events.data.length === 0, 'private event created');
});
await check('owner counts own private video with both overloads', async () => {
  const before = await count(privateId);
  await invoke(owner, privateId);
  await invoke(owner, privateId, randomUUID());
  must(await count(privateId) === before + 2, 'owner views not counted');
});
await check('anonymous counts public and unlisted videos with both overloads', async () => {
  for (const id of [publicId, unlistedId]) {
    const before = await count(id);
    await invoke(anonymous, id);
    await invoke(anonymous, id, randomUUID());
    must(await count(id) === before + 2, 'visible views not counted');
  }
});
await check('same fingerprint is counted once within one hour', async () => {
  const before = await count(publicId), fingerprint = randomUUID();
  await invoke(anonymous, publicId, fingerprint);
  await invoke(anonymous, publicId, fingerprint);
  must(await count(publicId) === before + 1, 'deduplication failed');
});
