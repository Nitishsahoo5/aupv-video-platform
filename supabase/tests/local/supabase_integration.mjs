import { randomUUID, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

// This writes synthetic data and deliberately retains it. Supply credentials
// for an explicitly disposable, isolated local test stack only.
if (process.env.AUPV_LOCAL_TEST_STACK !== 'aupv-test') throw Error('Explicit isolated test stack required');
const api = new URL(process.env.AUPV_LOCAL_API_URL || '');
if (api.protocol !== 'http:' || !['127.0.0.1','localhost','::1'].includes(api.hostname)) throw Error('Refusing non-local endpoint');
const anonKey = process.env.AUPV_LOCAL_ANON_KEY;
const secretKey = process.env.AUPV_LOCAL_SERVICE_ROLE_KEY;
if (!anonKey || !secretKey) throw Error('Local test keys not available');
const client = (key = anonKey) => createClient(api.href, key, { auth: { persistSession:false, autoRefreshToken:false } });
const admin = client(secretKey), anonymous = client(), a = client(), b = client();
const runId = randomUUID();
const password = randomBytes(24).toString('base64url');
const emailA = `a-${runId}@example.test`, emailB = `b-${runId}@example.test`;
let failed = false;
async function check(name, fn) {
 try { await fn(); console.log(`PASS: ${name}`); } catch { failed = true; console.log(`FAIL: ${name}`); }
}
function ok(value, label) { if (!value) throw Error(label); }
let userA, userB, videoId;
await check('registration', async () => {
 for (const [c, email] of [[a,emailA],[b,emailB]]) {
  const {data,error}=await c.auth.signUp({email,password,options:{data:{display_name:'Local test'}}});
  ok(!error && data.user, 'signup failed');
  const confirmed=await admin.auth.admin.updateUserById(data.user.id,{email_confirm:true});
  ok(!confirmed.error, 'local confirmation failed');
  if (email === emailA) userA=data.user.id; else userB=data.user.id;
 }
});
await check('login and profile creation', async () => {
 ok(userA && userB,'registration prerequisite missing');
 for (const [c,email] of [[a,emailA],[b,emailB]]) { const {data,error}=await c.auth.signInWithPassword({email,password}); ok(!error && data.session,'login failed'); }
 const {data,error}=await a.from('profiles').select('id,role').eq('id',userA).single(); ok(!error && data.role==='user','profile missing or incorrect');
});
const path=`${userA}/${runId}.mp4`;
await check('upload and private video creation', async () => {
 ok(userA,'registration prerequisite missing');
 const up=await a.storage.from('videos').upload(path,new Uint8Array([0,0,0,24,102,116,121,112,105,115,111,109]),{contentType:'video/mp4'}); ok(!up.error,'upload denied');
 const row=await a.from('videos').insert({user_id:userA,title:'Local storage test',video_url:`storage:videos/${path}`,visibility:'private'}).select('id').single(); ok(!row.error && row.data,'private video insert failed'); videoId=row.data.id;
});
await check('owner signed URL and private object retrieval', async () => {
 ok(videoId,'video prerequisite missing'); const signed=await a.storage.from('videos').createSignedUrl(path,60); ok(!signed.error && signed.data?.signedUrl,'owner signing denied');
 const url=new URL(signed.data.signedUrl); ok(url.hostname===api.hostname && url.port===api.port,'refusing non-local signed URL'); const response=await fetch(url); ok(response.ok,'owner download failed');
});
await check('anonymous and other user denied private access', async () => {
 ok(videoId,'video prerequisite missing');
 for (const c of [anonymous,b]) { const row=await c.from('videos').select('id').eq('id',videoId); ok(!row.error && row.data?.length===0,'private metadata visible'); const signed=await c.storage.from('videos').createSignedUrl(path,60); ok(Boolean(signed.error) || !signed.data?.signedUrl,'private signing allowed'); }
});
await check('private video comments hidden from other users', async () => {
 ok(videoId,'video prerequisite missing');
 const added=await a.from('comments').insert({user_id:userA,video_id:videoId,body:'Private local test'}).select('id').single(); ok(!added.error && added.data,'private comment insert failed');
 for (const c of [anonymous,b]) { const found=await c.from('comments').select('id').eq('id',added.data.id); ok(!found.error && found.data?.length===0,'private comment exposed'); }
});
await check('private video rejects other-user comments and reactions', async () => {
 ok(videoId && userB,'fixture prerequisite missing');
 for (const table of ['comments','boosts','downvotes']) {
  const payload={user_id:userB,video_id:videoId,...(table==='comments'?{body:'not allowed'}:{})};
  const result=await b.from(table).insert(payload); ok(Boolean(result.error),`${table} insert allowed`);
 }
 for (const table of ['boosts','downvotes']) {
  const inserted=await a.from(table).insert({user_id:userA,video_id:videoId}); ok(!inserted.error,`${table} owner insert denied`);
  for (const c of [anonymous,b]) { const result=await c.from(table).select('id').eq('video_id',videoId); ok(!result.error && result.data?.length===0,`${table} exposed`); }
 }
});
await check('private video hidden from public collection items', async () => {
 ok(videoId && userA,'fixture prerequisite missing');
 const c=await a.from('collections').insert({user_id:userA,name:'Local test',is_public:true}).select('id').single(); ok(!c.error && c.data,'collection creation failed');
 const embedded=await anonymous.from('collections').select('id,profile:aupv_collection_profile(id,display_name)').eq('id',c.data.id).single(); ok(!embedded.error && embedded.data?.profile?.id===userA,'collection profile embedding failed');
 const item=await a.from('collection_items').insert({collection_id:c.data.id,video_id:videoId,added_by:userA}).select('id').single(); ok(!item.error && item.data,'collection item insert failed');
 const found=await anonymous.from('collection_items').select('id').eq('id',item.data.id); ok(!found.error && found.data?.length===0,'private item exposed');
});
await check('signed URL expiry and authorized reissuance', async () => {
 ok(videoId,'video prerequisite missing'); const signed=await a.storage.from('videos').createSignedUrl(path,1); ok(!signed.error && signed.data?.signedUrl,'short-lived signing denied');
 const url=new URL(signed.data.signedUrl); ok(url.hostname===api.hostname && url.port===api.port,'non-local URL');
 await new Promise(resolve => setTimeout(resolve, 2500)); ok(!(await fetch(url)).ok,'expired URL still accepted');
 const renewed=await a.storage.from('videos').createSignedUrl(path,60); ok(!renewed.error && renewed.data?.signedUrl,'renewal denied');
 const next=new URL(renewed.data.signedUrl); ok(next.hostname===api.hostname && next.port===api.port,'non-local URL'); ok((await fetch(next)).ok,'renewed URL retrieval failed');
});
await check('unsigned direct object access denied', async () => {
 ok(videoId,'fixture prerequisite missing');
 const {data}=anonymous.storage.from('videos').getPublicUrl(path); const url=new URL(data.publicUrl);
 ok(url.hostname===api.hostname && url.port===api.port,'non-local URL');
 ok(!(await fetch(url)).ok,'unsigned object access allowed');
});
await check('public visibility and anonymous signed retrieval', async () => {
 ok(videoId,'video prerequisite missing'); const update=await a.from('videos').update({visibility:'public'}).eq('id',videoId); ok(!update.error,'public update failed');
 const signed=await anonymous.storage.from('videos').createSignedUrl(path,60); ok(!signed.error && signed.data?.signedUrl,'public signing denied');
 const url=new URL(signed.data.signedUrl); ok(url.hostname===api.hostname && url.port===api.port,'refusing non-local signed URL'); ok((await fetch(url)).ok,'public download failed');
});
await check('video and comment profile embedding', async () => {
 ok(userB && videoId,'fixture prerequisite missing');
 const videos=await anonymous.from('videos').select('id,profile:aupv_video_profile(id,display_name)').eq('id',videoId).single(); ok(!videos.error&&videos.data?.profile?.id===userA,'video profile embedding failed');
 const comment=await b.from('comments').insert({user_id:userB,video_id:videoId,body:'Embedding test'}).select('id').single(); ok(!comment.error&&comment.data,'comment fixture failed');
 const comments=await anonymous.from('comments').select('id,profile:aupv_comment_profile(id,display_name)').eq('id',comment.data.id).single(); ok(!comments.error&&comments.data?.profile?.id===userB,'comment profile embedding failed');
});
await check('view counter rejects anonymous counts and deduplicates signed-in accounts', async () => {
 ok(videoId,'fixture prerequisite missing');
 const before=await a.from('videos').select('view_count').eq('id',videoId).single(); ok(!before.error && before.data,'view count unavailable');
 const anonResult=await anonymous.rpc('increment_view_count',{p_video_id:videoId,p_fingerprint:`anonymous-${runId}`}); ok(!anonResult.error,'anonymous RPC failed');
 const afterAnon=await a.from('videos').select('view_count').eq('id',videoId).single(); ok(!afterAnon.error && afterAnon.data.view_count===before.data.view_count,'anonymous view was counted');
 for(const args of [{p_video_id:videoId},{p_video_id:videoId,p_fingerprint:`local-${runId}`},{p_video_id:videoId,p_fingerprint:`rotated-${runId}`}]){ const result=await b.rpc('increment_view_count',args); ok(!result.error,'view RPC failed'); }
 const after=await a.from('videos').select('view_count').eq('id',videoId).single(); ok(!after.error && after.data.view_count===before.data.view_count+1,'account view deduplication failed');
});
await check('profile owner update and cross-user restriction', async () => {
 ok(userA && userB,'fixture prerequisite missing');
 const own=await a.from('profiles').update({bio:'Local profile test'}).eq('id',userA).select('id').single(); ok(!own.error&&own.data,'profile owner update failed');
 const other=await b.from('profiles').update({bio:'unauthorized'}).eq('id',userA).select('id'); ok(!other.error&&other.data?.length===0,'other user updated profile');
});
await check('public comments, follow and notification', async () => {
 ok(userA && userB && videoId,'fixture prerequisite missing');
 const comment=await b.from('comments').insert({user_id:userB,video_id:videoId,body:'Public local test'}).select('id').single(); ok(!comment.error && comment.data,'public comment failed');
 const found=await anonymous.from('comments').select('id').eq('id',comment.data.id); ok(!found.error && found.data?.length===1,'public comment hidden');
 const follow=await b.from('follows').insert({follower_id:userB,creator_id:userA}); ok(!follow.error,'follow failed');
 const notice=await a.from('notifications').select('id').eq('user_id',userA).eq('type','new_follower'); ok(!notice.error && notice.data?.length>0,'notification missing');
});
await check('self-promotion and counter manipulation denied', async () => {
 ok(userA && videoId,'fixture prerequisite missing'); const role=await a.from('profiles').update({role:'admin'}).eq('id',userA); ok(Boolean(role.error),'self promotion allowed'); const count=await a.from('videos').update({boost_count:1000}).eq('id',videoId); ok(Boolean(count.error),'counter write allowed');
});
await check('visibility change denies new anonymous signed URLs', async () => {
 ok(userA && videoId,'fixture prerequisite missing');
 const prior=await anonymous.storage.from('videos').createSignedUrl(path,15); ok(!prior.error && prior.data?.signedUrl,'public signing failed');
 const update=await a.from('videos').update({visibility:'private'}).eq('id',videoId); ok(!update.error,'private update failed');
 const denied=await anonymous.storage.from('videos').createSignedUrl(path,15); ok(Boolean(denied.error)||!denied.data?.signedUrl,'new anonymous signing allowed');
 const old=new URL(prior.data.signedUrl); ok(old.hostname===api.hostname && old.port===api.port,'non-local URL'); ok((await fetch(old)).ok,'issued URL unexpectedly rejected');
 const owner=await a.storage.from('videos').createSignedUrl(path,15); ok(!owner.error && owner.data?.signedUrl,'owner signing denied');
});
await check('legacy storage URL compatibility and safe privacy conversion', async () => {
 ok(userA,'fixture prerequisite missing');
 const legacyPath=`${userA}/legacy-${runId}.mp4`;
 const upload=await a.storage.from('videos').upload(legacyPath,new Uint8Array([0,0,0,24,102,116,121,112,105,115,111,109]),{contentType:'video/mp4'}); ok(!upload.error,'legacy object upload failed');
 const legacy=a.storage.from('videos').getPublicUrl(legacyPath).data.publicUrl;
 const row=await a.from('videos').insert({user_id:userA,title:'Legacy local test',video_url:legacy,visibility:'public'}).select('id').single(); ok(!row.error&&row.data,'legacy row insert failed');
 const read=await anonymous.storage.from('videos').createSignedUrl(legacyPath,30); ok(!read.error&&read.data?.signedUrl,'legacy public signing failed');
 const unsafe=await a.from('videos').update({visibility:'private'}).eq('id',row.data.id); ok(Boolean(unsafe.error),'legacy URL accepted as private');
 const convert=await a.from('videos').update({visibility:'private',video_url:`storage:videos/${legacyPath}`}).eq('id',row.data.id); ok(!convert.error,'owned legacy conversion failed');
 const denied=await anonymous.storage.from('videos').createSignedUrl(legacyPath,30); ok(Boolean(denied.error)||!denied.data?.signedUrl,'converted private object exposed');
});
await check('admin promotion and moderator privilege restriction', async () => {
 ok(userA && userB,'fixture prerequisite missing');
 const seed=await admin.from('profiles').update({role:'admin'}).eq('id',userA).select('role').single(); ok(!seed.error && seed.data.role==='admin','local admin bootstrap failed');
 const promotion=await a.from('profiles').update({role:'moderator'}).eq('id',userB).select('role').single(); ok(!promotion.error && promotion.data.role==='moderator','admin promotion failed');
 const escalation=await b.from('profiles').update({role:'admin'}).eq('id',userB); ok(Boolean(escalation.error),'moderator escalation allowed');
});
await check('video owner deletion and other-user restriction', async () => {
 ok(userA && videoId,'fixture prerequisite missing');
 const other=await b.from('videos').delete().eq('id',videoId); ok(!other.error,'other user delete request failed unexpectedly');
 const before=await a.from('videos').select('id').eq('id',videoId).single(); ok(!before.error && before.data,'other user deleted video');
 const own=await a.from('videos').delete().eq('id',videoId).select('id').maybeSingle(); ok(!own.error && own.data?.id===videoId,'owner delete failed');
 const after=await a.from('videos').select('id').eq('id',videoId); ok(!after.error && after.data?.length===0,'deleted video still visible');
 const signed=await a.storage.from('videos').createSignedUrl(path,30); ok(Boolean(signed.error)||!signed.data?.signedUrl,'orphan object remained signable');
});
console.log('Only a synthetic video and its cascading test records were deleted; other local test data was retained.');
if (failed) process.exitCode=1;
