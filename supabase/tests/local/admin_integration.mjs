import { randomUUID, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
if (process.env.AUPV_LOCAL_TEST_STACK !== 'aupv-test') throw Error('Explicit isolated test stack required');
const api = new URL(process.env.AUPV_LOCAL_API_URL || '');
if (api.protocol !== 'http:' || !['127.0.0.1','localhost','::1'].includes(api.hostname)) throw Error('Refusing non-local endpoint');
const anonKey = process.env.AUPV_LOCAL_ANON_KEY, serviceKey = process.env.AUPV_LOCAL_SERVICE_ROLE_KEY;
if (!anonKey || !serviceKey) throw Error('Local keys required');
const client = key => createClient(api.href, key || anonKey, { auth: { persistSession:false, autoRefreshToken:false } });
const service=client(serviceKey), anonymous=client(), owner=client(), staff=client(), admin=client(), outsider=client();
const run=randomUUID(), password=randomBytes(24).toString('base64url');
const accounts=[]; let videoId, objectPath, reportId;
const ok=(condition,message)=> { if (!condition) throw Error(message); };
let failed=false;
async function check(name,fn) { try { await fn(); console.log(`PASS: ${name}`); } catch (e) { console.log(`FAIL: ${name} (${e.message})`); failed=true; } }
await check('create and login local fixtures',async()=>{
 for (const [c,label] of [[owner,'owner'],[staff,'staff'],[admin,'admin'],[outsider,'outsider']]) {
  const email=`admin-${label}-${run}@example.test`, created=await service.auth.admin.createUser({email,password,email_confirm:true});
  ok(!created.error && created.data.user,`${label} creation`); accounts.push(created.data.user.id);
  const login=await c.auth.signInWithPassword({email,password}); ok(!login.error,`${label} login`);
 }
 for (const [i,role] of [[1,'moderator'],[2,'admin']]) { const update=await service.from('profiles').update({role}).eq('id',accounts[i]); ok(!update.error,'set fixture role'); }
});
await check('upload, public video and report',async()=>{
 ok(accounts.length===4,'missing users'); objectPath=`${accounts[0]}/${run}.mp4`;
 const upload=await owner.storage.from('videos').upload(objectPath,new Uint8Array([0,0,0,24,102,116,121,112,105,115,111,109]),{contentType:'video/mp4'}); ok(!upload.error,'upload');
 const video=await owner.from('videos').insert({user_id:accounts[0],title:'Admin integration',video_url:`storage:videos/${objectPath}`,visibility:'public'}).select('id').single(); ok(!video.error&&video.data,'video insert'); videoId=video.data.id;
 const alias=await owner.from('videos').insert({user_id:accounts[0],title:'Shared file alias',video_url:`storage:videos/${objectPath}`,visibility:'public'}).select('id').single(); ok(!alias.error&&alias.data,'shared reference insert');
 const report=await outsider.from('video_reports').insert({reporter_id:accounts[3],video_id:videoId,reason:'Local test'}).select('id').single(); ok(!report.error&&report.data,'report insert'); reportId=report.data.id;
 const signed=await anonymous.storage.from('videos').createSignedUrl(objectPath,60); ok(!signed.error&&signed.data?.signedUrl,'baseline public signing');
});
await check('ordinary user denied staff controls',async()=>{
 const dash=await outsider.rpc('aupv_admin_dashboard'); ok(!!dash.error,'dashboard allowed');
 const hold=await outsider.rpc('aupv_moderate_video',{p_video_id:videoId,p_hold:true,p_reason:'not allowed'}); ok(!!hold.error,'moderation allowed');
 const elevate=await outsider.rpc('aupv_admin_set_role',{p_user_id:accounts[3],p_role:'admin'}); ok(!!elevate.error,'role escalation allowed');
});
await check('reporters cannot report hidden private videos or choose report status',async()=>{
 const privatePath=`${accounts[0]}/${run}-private.mp4`;
 const upload=await owner.storage.from('videos').upload(privatePath,new Uint8Array([0,0,0,24,102,116,121,112,105,115,111,109]),{contentType:'video/mp4'}); ok(!upload.error,'private upload');
 const video=await owner.from('videos').insert({user_id:accounts[0],title:'Private admin fixture',video_url:`storage:videos/${privatePath}`,visibility:'private'}).select('id').single(); ok(!video.error&&video.data,'private insert');
 const privateReport=await outsider.from('video_reports').insert({reporter_id:accounts[3],video_id:video.data.id,reason:'not allowed'}); ok(!!privateReport.error,'private report accepted');
 const attemptedStatus=await owner.from('video_reports').insert({reporter_id:accounts[0],video_id:videoId,reason:'not allowed',status:'actioned'}); ok(!!attemptedStatus.error,'reporter chose report status');
 const sign=await outsider.storage.from('videos').createSignedUrl(privatePath,60); ok(!!sign.error||!sign.data?.signedUrl,'private storage signed by outsider');
});
await check('moderator report status and hold',async()=>{
 const dashboard=await staff.rpc('aupv_admin_dashboard'); ok(!dashboard.error&&dashboard.data.reports.some(r=>r.id===reportId),'report missing');
 const status=await staff.from('video_reports').update({status:'reviewed'}).eq('id',reportId).select('id').single(); ok(!status.error&&status.data,'status update');
 const role=await staff.rpc('aupv_admin_set_role',{p_user_id:accounts[3],p_role:'admin'}); ok(!!role.error,'moderator role change allowed');
 const hold=await staff.rpc('aupv_moderate_video',{p_video_id:videoId,p_hold:true,p_reason:'Review'}); ok(!hold.error,'hold failed');
});
await check('held video denies outsider metadata and Storage signing',async()=>{
 for (const c of [anonymous,outsider]) { const row=await c.from('videos').select('id').eq('id',videoId); ok(!row.error&&row.data.length===0,'held video visible'); const sign=await c.storage.from('videos').createSignedUrl(objectPath,60); ok(!!sign.error||!sign.data?.signedUrl,'held storage signed'); }
 const sign=await owner.storage.from('videos').createSignedUrl(objectPath,60); ok(!!sign.error||!sign.data?.signedUrl,'held object signed by owner');
 const moved=await owner.from('videos').update({video_url:`storage:videos/${accounts[0]}/${run}-private.mp4`}).eq('id',videoId); ok(!!moved.error,'held video reference changed');
 const deletion=await owner.from('videos').delete().eq('id',videoId); ok(!!deletion.error,'held video deletion allowed');
});
await check('admin role change, release and audit',async()=>{
 const role=await admin.rpc('aupv_admin_set_role',{p_user_id:accounts[3],p_role:'moderator'}); ok(!role.error,'admin role change failed');
 const release=await admin.rpc('aupv_moderate_video',{p_video_id:videoId,p_hold:false,p_reason:''}); ok(!release.error,'release failed');
 const sign=await anonymous.storage.from('videos').createSignedUrl(objectPath,60); ok(!sign.error&&sign.data?.signedUrl,'released storage unavailable');
 const dashboard=await admin.rpc('aupv_admin_dashboard'); ok(!dashboard.error,'dashboard failed');
 for (const action of ['report_status_changed','video_held','video_released','role_changed']) ok(dashboard.data.audit.some(a=>a.action===action),`audit missing ${action}`);
});
if (failed) process.exitCode=1;
